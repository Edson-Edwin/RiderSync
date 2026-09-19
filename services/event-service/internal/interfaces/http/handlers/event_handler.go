package handlers

import (
	"net/http"

	"github.com/gin-gonic/gin"
	"github.com/google/uuid"
	application "github.com/ridersync/event-service/internal/application/event"
	domain "github.com/ridersync/event-service/internal/domain/event"
)

type EventHandler struct {
	service application.EventService
}

func NewEventHandler(service application.EventService) *EventHandler {
	return &EventHandler{service: service}
}

func (h *EventHandler) CreateEvent(c *gin.Context) {
	var e domain.Event
	if err := c.ShouldBindJSON(&e); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "invalid request format"})
		return
	}

	// Mocking CreatorID for now until JWT middleware is fully hooked
	e.CreatorID = uuid.New()

	if err := h.service.CreateEvent(c.Request.Context(), &e); err != nil {
		c.JSON(http.StatusUnprocessableEntity, gin.H{"error": err.Error()})
		return
	}

	c.JSON(http.StatusCreated, e)
}

func (h *EventHandler) GetEvent(c *gin.Context) {
	idStr := c.Param("id")
	id, err := uuid.Parse(idStr)
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "invalid event ID format"})
		return
	}

	e, err := h.service.GetEvent(c.Request.Context(), id)
	if err != nil {
		c.JSON(http.StatusNotFound, gin.H{"error": "EVENT_NOT_FOUND"})
		return
	}

	c.JSON(http.StatusOK, e)
}
