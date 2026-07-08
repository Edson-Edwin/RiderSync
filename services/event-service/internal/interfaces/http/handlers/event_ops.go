package handlers

import (
	"errors"
	"net/http"
	"strconv"

	"github.com/gin-gonic/gin"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/ridersync/event-service/internal/infrastructure/postgres"
	"github.com/ridersync/event-service/internal/interfaces/http/middleware"
)

func EventOpsRoutes(protected *gin.RouterGroup, pool *pgxpool.Pool) {
	repo := postgres.NewEventOps(pool)
	staffEvents := func(c *gin.Context) {
		actor := middleware.GetAuthenticatedUserID(c)
		page, ok := opsPage(c)
		if !ok {
			return
		}
		rows, err := repo.StaffEvents(c.Request.Context(), actor, page)
		opsReply(c, opsList("events", rows), err)
	}
	protected.GET("/me/staff", staffEvents)
	g := protected.Group("/:id/ops", func(c *gin.Context) {
		c.Header("Cache-Control", "private, no-store")
		if _, err := uuid.Parse(c.Param("id")); err != nil {
			c.AbortWithStatusJSON(http.StatusBadRequest, gin.H{"error": "invalid event ID"})
			return
		}
	})
	g.GET("/me", func(c *gin.Context) {
		event, actor := opsIDs(c)
		role, err := repo.Role(c.Request.Context(), event, actor)
		opsReply(c, role, err)
	})
	g.GET("/staff", func(c *gin.Context) {
		event, actor := opsIDs(c)
		page, ok := opsPage(c)
		if !ok {
			return
		}
		rows, err := repo.Staff(c.Request.Context(), event, actor, page)
		opsReply(c, opsList("staff", rows), err)
	})
	g.PUT("/staff/:userId", func(c *gin.Context) {
		event, actor := opsIDs(c)
		target, ok := opsTarget(c)
		if !ok {
			return
		}
		role, ok := opsRole(c)
		if !ok {
			return
		}
		opsReply(c, nil, repo.SetStaff(c.Request.Context(), event, actor, target, role))
	})
	g.DELETE("/staff/:userId", func(c *gin.Context) {
		event, actor := opsIDs(c)
		target, ok := opsTarget(c)
		if !ok {
			return
		}
		opsReply(c, nil, repo.RemoveStaff(c.Request.Context(), event, actor, target))
	})
	g.POST("/accept", func(c *gin.Context) {
		event, actor := opsIDs(c)
		role, ok := opsRole(c)
		if !ok {
			return
		}
		opsReply(c, nil, repo.Accept(c.Request.Context(), event, actor, role))
	})
	guests := func(export bool) gin.HandlerFunc {
		return func(c *gin.Context) {
			event, actor := opsIDs(c)
			page, ok := opsPage(c)
			if !ok {
				return
			}
			rows, err := repo.Guests(c.Request.Context(), event, actor, page, export)
			if export {
				type guestExport struct {
					GuestRef  string `json:"guest_ref"`
					Status    string `json:"status"`
					CheckedIn bool   `json:"checked_in"`
				}
				result := make([]guestExport, 0, len(rows))
				for _, row := range rows {
					result = append(result, guestExport{row.GuestRef, row.Status, row.CheckedIn})
				}
				opsReply(c, opsList("guests", result), err)
				return
			}
			opsReply(c, opsList("guests", rows), err)
		}
	}
	g.GET("/guests", guests(false))
	g.GET("/export", guests(true))
	guestAction := func(approve bool) gin.HandlerFunc {
		return func(c *gin.Context) {
			event, actor := opsIDs(c)
			target, ok := opsTarget(c)
			if !ok {
				return
			}
			opsReply(c, nil, repo.Moderate(c.Request.Context(), event, actor, target, approve))
		}
	}
	g.POST("/guests/:userId/approve", guestAction(true))
	g.POST("/guests/:userId/cancel", guestAction(false))
}

func opsIDs(c *gin.Context) (uuid.UUID, uuid.UUID) {
	return uuid.MustParse(c.Param("id")), middleware.GetAuthenticatedUserID(c)
}
func opsTarget(c *gin.Context) (uuid.UUID, bool) {
	target, err := uuid.Parse(c.Param("userId"))
	if err != nil || target == uuid.Nil {
		c.AbortWithStatusJSON(http.StatusBadRequest, gin.H{"error": "invalid user ID"})
		return uuid.Nil, false
	}
	return target, true
}
func opsRole(c *gin.Context) (string, bool) {
	var body struct {
		Role string `json:"role"`
	}
	if c.ShouldBindJSON(&body) != nil || (body.Role != "COHOST" && body.Role != "CHECK_IN") {
		c.AbortWithStatusJSON(http.StatusBadRequest, gin.H{"error": "choose COHOST or CHECK_IN"})
		return "", false
	}
	return body.Role, true
}
func opsPage(c *gin.Context) (int, bool) {
	page, err := strconv.Atoi(c.DefaultQuery("page", "0"))
	if err != nil || page < 0 || page > 100000 {
		c.AbortWithStatusJSON(http.StatusBadRequest, gin.H{"error": "invalid page"})
		return 0, false
	}
	return page, true
}
func opsList[T any](key string, rows []T) gin.H {
	more := len(rows) > postgres.OpsPageSize
	if more {
		rows = rows[:postgres.OpsPageSize]
	}
	if rows == nil {
		rows = []T{}
	}
	return gin.H{key: rows, "has_more": more}
}
func opsReply(c *gin.Context, value any, err error) {
	c.Header("Cache-Control", "private, no-store")
	if err != nil {
		status := http.StatusInternalServerError
		message := "event operation could not be completed"
		switch {
		case errors.Is(err, postgres.ErrOpsUnavailable):
			status = http.StatusNotFound
			message = postgres.ErrOpsUnavailable.Error()
		case errors.Is(err, postgres.ErrOpsConflict), errors.Is(err, postgres.ErrOpsWaitlist):
			status = http.StatusConflict
			message = err.Error()
		}
		c.JSON(status, gin.H{"error": message})
		return
	}
	if value == nil {
		c.Status(http.StatusNoContent)
		return
	}
	c.JSON(http.StatusOK, value)
}
