package handlers

import (
	"encoding/json"
	"github.com/ridersync/event-service/internal/domain/event"
	"github.com/stretchr/testify/require"
	"testing"
)

func TestEventPriceExactPaise(t *testing.T) {
	for raw, minor := range map[string]int64{"0": 0, "0.01": 1, "9.3": 930, "99999999.99": 9999999999} {
		got, err := ticketPaise(json.RawMessage(raw))
		require.NoError(t, err)
		require.Equal(t, minor, got)
	}
	for _, raw := range []string{"100000000", "-0.01", "0.001", "1e-3", "10.0000000000000001", "9.999", "1.0e999999999", "null", "true", `"100.00"`} {
		_, err := ticketPaise(json.RawMessage(raw))
		require.Error(t, err, raw)
	}
}
func TestEventPriceLegacyEditsAndNewQuotes(t *testing.T) {
	old := event.Event{IsPaid: true, TicketPrice: 15}
	edited := old
	require.NoError(t, setEventQuote(&edited, &old, nil, nil))
	require.NoError(t, setEventQuote(&edited, &old, json.RawMessage("15.00"), nil))
	require.Nil(t, edited.Currency)
	require.Nil(t, edited.TicketPriceMinor)
	require.Error(t, setEventQuote(&edited, &old, json.RawMessage("20.05"), nil))
	inr, usd := "INR", "USD"
	require.Error(t, setEventQuote(&edited, &old, json.RawMessage("20.05"), &usd))
	require.NoError(t, setEventQuote(&edited, &old, json.RawMessage("20.05"), &inr))
	require.Equal(t, int64(2005), *edited.TicketPriceMinor)
	fresh := event.Event{IsPaid: true}
	require.NoError(t, setEventQuote(&fresh, nil, json.RawMessage("0.01"), nil))
	require.Equal(t, "INR", *fresh.Currency)
	require.Equal(t, int64(1), *fresh.TicketPriceMinor)
	free := event.Event{}
	require.Error(t, setEventQuote(&free, nil, json.RawMessage("0.01"), nil))
	require.NoError(t, setEventQuote(&free, nil, json.RawMessage("0"), nil))
	require.Nil(t, free.Currency)
}
