package main

import (
	"context"
	"fmt"
	"net/http"
	"os"
	"os/signal"
	"syscall"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/redis/go-redis/v9"
	"go.uber.org/zap"
	
	"github.com/ridersync/event-service/internal/application/attendee"
	"github.com/ridersync/event-service/internal/application/discovery"
	"github.com/ridersync/event-service/internal/application/event"
	"github.com/ridersync/event-service/internal/infrastructure/kafka"
	"github.com/ridersync/event-service/internal/infrastructure/postgres"
	"github.com/ridersync/event-service/internal/interfaces/http/handlers"
	"github.com/ridersync/event-service/observability"
)

func main() {
	observability.InitLogger()
	defer observability.Sync()
	zap.L().Info("Starting Event Service (RiderSync FAANG Platform)...")

	// DB Connection
	dbURL := os.Getenv("DB_URL")
	if dbURL == "" {
		dbURL = "postgres://roadsync:roadsync_password@localhost:5433/event_db?sslmode=disable"
	}
	
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	
	pool, err := pgxpool.New(ctx, dbURL)
	if err != nil {
		zap.L().Fatal("Unable to connect to database", zap.Error(err))
	}
	defer pool.Close()
	
	// Redis Connection
	redisAddr := os.Getenv("REDIS_ADDR")
	if redisAddr == "" {
		redisAddr = "localhost:6379"
	}
	rdb := redis.NewClient(&redis.Options{
		Addr: redisAddr,
	})
	if err := rdb.Ping(ctx).Err(); err != nil {
		zap.L().Warn("Redis unavailable", zap.Error(err))
	}

	// Kafka Outbox Publisher
	kafkaBroker := os.Getenv("KAFKA_BROKER")
	if kafkaBroker == "" {
		kafkaBroker = "localhost:9092"
	}
	outbox, err := kafka.NewOutboxPublisher(pool, kafkaBroker)
	if err != nil {
		zap.L().Warn("Kafka publisher unavailable", zap.Error(err))
	} else {
		outboxCtx, outboxCancel := context.WithCancel(context.Background())
		defer outboxCancel()
		go outbox.Start(outboxCtx)
	}

	// Wire dependencies
	eventRepo := postgres.NewEventRepository(pool)
	eventService := event.NewEventService(eventRepo)
	eventHandler := handlers.NewEventHandler(eventService)
	
	discoveryRepo := postgres.NewDiscoveryRepository(pool)
	discoveryService := discovery.NewDiscoveryService(discoveryRepo, rdb)
	discoveryHandler := handlers.NewDiscoveryHandler(discoveryService)
	
	attendeeRepo := postgres.NewAttendeeRepository(pool)
	rsvpService := attendee.NewRSVPService(attendeeRepo)
	rsvpHandler := handlers.NewRSVPHandler(rsvpService)

	// Setup Gin Router
	gin.SetMode(gin.ReleaseMode)
	r := gin.Default()

	r.GET("/health/live", func(c *gin.Context) {
		c.JSON(http.StatusOK, gin.H{"status": "alive"})
	})
	
	r.GET("/health/ready", func(c *gin.Context) {
		if err := pool.Ping(c.Request.Context()); err != nil {
			c.JSON(http.StatusServiceUnavailable, gin.H{"status": "database unavailable"})
			return
		}
		c.JSON(http.StatusOK, gin.H{"status": "ready"})
	})

	api := r.Group("/api/v1/events")
	{
		api.POST("", eventHandler.CreateEvent)
		api.GET("/:id", eventHandler.GetEvent)
		api.GET("", discoveryHandler.Discover)
		
		api.POST("/:id/rsvp", rsvpHandler.RSVP)
		api.DELETE("/:id/rsvp", rsvpHandler.CancelRSVP)
	}

	port := os.Getenv("PORT")
	if port == "" {
		port = "8090"
	}
	
	srv := &http.Server{
		Addr:    fmt.Sprintf(":%s", port),
		Handler: r,
	}

	go func() {
		if err := srv.ListenAndServe(); err != nil && err != http.ErrServerClosed {
			zap.L().Fatal("Server listen error", zap.Error(err))
		}
	}()

	// Graceful Shutdown
	quit := make(chan os.Signal, 1)
	signal.Notify(quit, syscall.SIGINT, syscall.SIGTERM)
	<-quit
	zap.L().Info("Shutting down server...")

	ctxShutdown, cancelShutdown := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancelShutdown()
	if err := srv.Shutdown(ctxShutdown); err != nil {
		zap.L().Fatal("Server forced to shutdown", zap.Error(err))
	}

	zap.L().Info("Server exiting")
}
