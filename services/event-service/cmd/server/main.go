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
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/redis/go-redis/v9"
	"go.uber.org/zap"

	"github.com/ridersync/event-service/internal/application/attendee"
	"github.com/ridersync/event-service/internal/application/discovery"
	"github.com/ridersync/event-service/internal/application/event"
	"github.com/ridersync/event-service/internal/application/ticket"
	"github.com/ridersync/event-service/internal/infrastructure/kafka"
	"github.com/ridersync/event-service/internal/infrastructure/postgres"
	"github.com/ridersync/event-service/internal/interfaces/http/handlers"
	"github.com/ridersync/event-service/internal/interfaces/http/middleware"
	"github.com/ridersync/event-service/migrations"
	"github.com/ridersync/event-service/observability"
)

func main() {
	observability.InitLogger()
	defer observability.Sync()
	if err := validateHostedConfig(); err != nil {
		zap.L().Fatal("Invalid hosted configuration", zap.Error(err))
	}
	zap.L().Info("Starting Event Service")

	// Database connection
	dbURL := os.Getenv("DB_URL")
	if dbURL == "" {
		dbURL = os.Getenv("DATABASE_URL")
	}
	if dbURL == "" {
		dbURL = "postgres://roadsync:roadsync_password@localhost:5433/event_db?sslmode=disable"
	}

	ctx, cancel := context.WithTimeout(context.Background(), 120*time.Second)
	defer cancel()

	// Configure pgxpool with explicit connection limits.
	// pgxpool.New() defaults to max(4, runtime.NumCPU()) = 18 connections on this
	// 18-core server. event-service handles low-frequency requests (event browsing,
	// ticketing) — 3 connections is sufficient and reduces PostgreSQL overhead.
	poolConfig, err := pgxpool.ParseConfig(dbURL)
	if err != nil {
		zap.L().Fatal("Failed to parse database URL", zap.Error(err))
	}
	poolConfig.MaxConns = 3
	poolConfig.MinConns = 0
	poolConfig.MaxConnIdleTime = 5 * time.Minute
	schema := os.Getenv("DB_SCHEMA")
	if schema == "" {
		schema = "public"
	}
	poolConfig.ConnConfig.RuntimeParams["search_path"] = pgx.Identifier{schema}.Sanitize() + ", public"

	pool, err := pgxpool.NewWithConfig(ctx, poolConfig)
	if err != nil {
		zap.L().Fatal("Unable to connect to database", zap.Error(err))
	}
	defer pool.Close()

	if err := pool.Ping(ctx); err != nil {
		zap.L().Fatal("Database ping failed", zap.Error(err))
	}
	zap.L().Info("Database connected")
	if os.Getenv("MIGRATIONS_ENABLED") == "true" {
		if err := migrations.Apply(ctx, pool, schema); err != nil {
			zap.L().Fatal("Database migration failed", zap.Error(err))
		}
	}

	// Redis connection
	redisAddr := os.Getenv("REDIS_ADDR")
	if redisAddr == "" {
		redisAddr = "localhost:6379"
	}
	redisOptions := &redis.Options{Addr: redisAddr}
	if redisURL := os.Getenv("REDIS_URL"); redisURL != "" {
		redisOptions, err = redis.ParseURL(redisURL)
		if err != nil {
			zap.L().Fatal("Invalid REDIS_URL")
		}
	}
	redisOptions.PoolSize = 3
	redisOptions.MinIdleConns = 0
	redisOptions.DialTimeout = 5 * time.Second
	redisOptions.ReadTimeout = 2 * time.Second
	redisOptions.WriteTimeout = 2 * time.Second
	rdb := redis.NewClient(redisOptions)
	defer rdb.Close()
	if err := rdb.Ping(ctx).Err(); err != nil {
		zap.L().Warn("Redis unavailable — caching disabled", zap.Error(err))
	}

	// Kafka Outbox Publisher
	kafkaBroker := os.Getenv("KAFKA_BROKER")
	if kafkaBroker == "" {
		kafkaBroker = os.Getenv("KAFKA_BOOTSTRAP_SERVERS")
	}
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

	bookmarkRepo := postgres.NewBookmarkRepository(pool)
	bookmarkHandler := handlers.NewBookmarkHandler(bookmarkRepo)

	ticketRepo := postgres.NewTicketRepository(pool)
	ticketService := ticket.NewTicketService(ticketRepo, eventRepo)
	ticketHandler := handlers.NewTicketHandler(ticketService)

	// Setup Gin Router
	gin.SetMode(gin.ReleaseMode)
	r := gin.New()
	r.Use(gin.Recovery())
	if origins := os.Getenv("CORS_ORIGINS"); origins != "" {
		r.Use(middleware.CORS(origins))
	}
	r.SetTrustedProxies(nil)

	// CORS is now handled centrally by the NGINX API Gateway

	// Health endpoints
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

	// Public routes (with optional auth for personalized results)
	public := r.Group("/api/v1/events")
	public.Use(middleware.OptionalAuth())
	{
		// Discovery & listing — lat/lon optional
		public.GET("", discoveryHandler.Discover)

		// Metadata endpoints
		public.GET("/categories", discoveryHandler.GetCategories)
		public.GET("/stats", discoveryHandler.GetStats)
		public.GET("/popular-locations", discoveryHandler.GetPopularLocations)

		// Event detail
		public.GET("/:id", eventHandler.GetEvent)
	}

	// Protected routes (require valid JWT)
	protected := r.Group("/api/v1/events")
	protected.Use(middleware.AuthRequired())
	{
		protected.GET("/venue-changes", handlers.VenueChanges(attendeeRepo.VenueChanges))

		// Event CRUD
		protected.POST("", eventHandler.CreateEvent)
		protected.PATCH("/:id", eventHandler.UpdateEvent)
		protected.DELETE("/:id", eventHandler.DeleteEvent)

		// RSVP (join/leave)
		protected.POST("/:id/rsvp", rsvpHandler.RSVP)
		protected.DELETE("/:id/rsvp", rsvpHandler.CancelRSVP)

		// Bookmarks
		protected.POST("/:id/bookmark", bookmarkHandler.AddBookmark)
		protected.DELETE("/:id/bookmark", bookmarkHandler.RemoveBookmark)

		// Tickets
		protected.POST("/:id/tickets/checkout", ticketHandler.CheckoutTicket)
	}

	// User Routes (require valid JWT)
	users := r.Group("/api/v1/users/me")
	users.Use(middleware.AuthRequired())
	{
		users.GET("/tickets", ticketHandler.GetMyTickets)
	}

	// Server startup
	port := os.Getenv("PORT")
	if port == "" {
		port = "8090"
	}

	srv := &http.Server{
		Addr:         fmt.Sprintf(":%s", port),
		Handler:      r,
		ReadTimeout:  15 * time.Second,
		WriteTimeout: 15 * time.Second,
	}

	go func() {
		zap.L().Info("Event Service listening", zap.String("port", port))
		if err := srv.ListenAndServe(); err != nil && err != http.ErrServerClosed {
			zap.L().Fatal("Server listen error", zap.Error(err))
		}
	}()

	// Graceful shutdown
	quit := make(chan os.Signal, 1)
	signal.Notify(quit, syscall.SIGINT, syscall.SIGTERM)
	<-quit
	zap.L().Info("Shutting down server...")

	ctxShutdown, cancelShutdown := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancelShutdown()
	if err := srv.Shutdown(ctxShutdown); err != nil {
		zap.L().Fatal("Server forced to shutdown", zap.Error(err))
	}

	zap.L().Info("Server exited cleanly")
}
