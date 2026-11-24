package handlers

import (
	"errors"
	"net/http"

	"github.com/gin-gonic/gin"
	"github.com/google/uuid"
	"github.com/ridersync/event-service/internal/application/ticket"
	"github.com/ridersync/event-service/internal/domain/event"
	"github.com/ridersync/event-service/internal/interfaces/http/middleware"
)

type TicketHandler struct {
	service ticket.TicketService
}

func NewTicketHandler(service ticket.TicketService) *TicketHandler {
	return &TicketHandler{service: service}
}

// CheckoutTicket godoc
// POST /api/v1/events/:id/tickets/checkout
func (h *TicketHandler) CheckoutTicket(c *gin.Context) {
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

	t, err := h.service.Checkout(c.Request.Context(), userID, eventID)
	if errors.Is(err, event.ErrEventNotFound) {
		c.JSON(http.StatusNotFound, gin.H{"error": event.ErrEventNotFound.Error()})
		return
	}
	if errors.Is(err, ticket.ErrPaymentsUnavailable) {
		var quote *ticket.CheckoutUnavailable
		response := gin.H{"error": ticket.ErrPaymentsUnavailable.Error(), "code": "PAID_CHECKOUT_UNAVAILABLE", "currency": nil, "ticket_price_minor": nil,
			"checkout_available": false, "refund_available": false}
		if errors.As(err, &quote) {
			response["currency"] = quote.Currency
			response["ticket_price_minor"] = quote.PriceMinor
		}
		c.JSON(http.StatusServiceUnavailable, response)
		return
	}
	if err != nil {
		c.JSON(http.StatusUnprocessableEntity, gin.H{"error": err.Error()})
		return
	}

	c.JSON(http.StatusOK, t)
}

// GetMyTickets godoc
// GET /api/v1/users/me/tickets
func (h *TicketHandler) GetMyTickets(c *gin.Context) {
	userID := middleware.GetAuthenticatedUserID(c)
	if userID == uuid.Nil {
		c.JSON(http.StatusUnauthorized, gin.H{"error": "authentication required"})
		return
	}

	tickets, err := h.service.GetMyTickets(c.Request.Context(), userID)
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "failed to fetch tickets"})
		return
	}

	c.JSON(http.StatusOK, tickets)
}
