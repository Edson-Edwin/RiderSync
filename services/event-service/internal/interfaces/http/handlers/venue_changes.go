package handlers

import (
	"context"
	"net/http"

	"github.com/gin-gonic/gin"
	"github.com/google/uuid"
	"github.com/ridersync/event-service/internal/domain/attendee"
	"github.com/ridersync/event-service/internal/interfaces/http/middleware"
)

// VenueChanges returns only notices belonging to the authenticated attendee.
func VenueChanges(list func(context.Context, uuid.UUID) ([]attendee.VenueChange, error)) gin.HandlerFunc {
	return func(c *gin.Context) {
		userID := middleware.GetAuthenticatedUserID(c)
		if userID == uuid.Nil {
			c.AbortWithStatus(http.StatusUnauthorized)
			return
		}
		c.Header("Cache-Control", "private, no-store")
		changes, err := list(c.Request.Context(), userID)
		if err != nil {
			c.JSON(http.StatusInternalServerError, gin.H{"error": "could not load venue changes"})
			return
		}
		c.JSON(http.StatusOK, changes)
	}
}
