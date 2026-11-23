package handlers

import (
	"context"
	"net/http"
	"strconv"

	"github.com/gin-gonic/gin"
	"github.com/google/uuid"
	"github.com/ridersync/event-service/internal/domain/event"
	"github.com/ridersync/event-service/internal/interfaces/http/middleware"
)

func HostedEvents(list func(context.Context, uuid.UUID, int) (event.HostedPage, error)) gin.HandlerFunc {
	return func(c *gin.Context) {
		c.Header("Cache-Control", "private, no-store")
		organizer := middleware.GetAuthenticatedUserID(c)
		if organizer == uuid.Nil {
			c.JSON(http.StatusUnauthorized, gin.H{"error": "authentication required"})
			return
		}
		offset, err := strconv.ParseUint(c.DefaultQuery("offset", "0"), 10, 31)
		if err != nil {
			c.JSON(http.StatusBadRequest, gin.H{"error": "offset must be a non-negative integer"})
			return
		}
		page, err := list(c.Request.Context(), organizer, int(offset))
		if err != nil {
			c.JSON(http.StatusInternalServerError, gin.H{"error": "Hosted events could not be loaded."})
			return
		}
		c.JSON(http.StatusOK, page)
	}
}
