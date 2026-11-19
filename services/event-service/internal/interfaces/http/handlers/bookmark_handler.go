package handlers

import (
	"errors"
	"net/http"

	"github.com/gin-gonic/gin"
	"github.com/google/uuid"
	"github.com/ridersync/event-service/internal/domain/event"
	"github.com/ridersync/event-service/internal/infrastructure/postgres"
	"github.com/ridersync/event-service/internal/interfaces/http/middleware"
)

type BookmarkHandler struct {
	repo *postgres.BookmarkRepository
}

func NewBookmarkHandler(repo *postgres.BookmarkRepository) *BookmarkHandler {
	return &BookmarkHandler{repo: repo}
}

// AddBookmark godoc
// POST /api/v1/events/:id/bookmark
// Requires auth
func (h *BookmarkHandler) AddBookmark(c *gin.Context) {
	userID := middleware.GetAuthenticatedUserID(c)
	if userID == uuid.Nil {
		c.JSON(http.StatusUnauthorized, gin.H{"error": "authentication required"})
		return
	}

	eventID, err := uuid.Parse(c.Param("id"))
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "invalid event ID"})
		return
	}

	if err := h.repo.AddBookmark(c.Request.Context(), eventID, userID); err != nil {
		if errors.Is(err, event.ErrEventNotFound) {
			c.JSON(http.StatusNotFound, gin.H{"error": event.ErrEventNotFound.Error()})
			return
		}
		c.JSON(http.StatusInternalServerError, gin.H{"error": "failed to bookmark event"})
		return
	}

	c.JSON(http.StatusOK, gin.H{"bookmarked": true, "event_id": eventID})
}

// RemoveBookmark godoc
// DELETE /api/v1/events/:id/bookmark
// Requires auth
func (h *BookmarkHandler) RemoveBookmark(c *gin.Context) {
	userID := middleware.GetAuthenticatedUserID(c)
	if userID == uuid.Nil {
		c.JSON(http.StatusUnauthorized, gin.H{"error": "authentication required"})
		return
	}

	eventID, err := uuid.Parse(c.Param("id"))
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "invalid event ID"})
		return
	}

	if err := h.repo.RemoveBookmark(c.Request.Context(), eventID, userID); err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "failed to remove bookmark"})
		return
	}

	c.JSON(http.StatusOK, gin.H{"bookmarked": false, "event_id": eventID})
}
