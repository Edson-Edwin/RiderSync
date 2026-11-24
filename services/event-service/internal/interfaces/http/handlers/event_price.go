package handlers

import (
	"encoding/json"
	"strconv"
	"strings"

	"github.com/ridersync/event-service/internal/domain/event"
)

// Read the original JSON number. Parsing a float first would turn a price such
// as 10.0000000000000001 into exactly ten rupees before validating it.
func ticketPaise(raw json.RawMessage) (int64, error) {
	text := strings.TrimSpace(string(raw))
	invalid := &event.FieldError{Field: "ticket_price", Message: "Enter a price between 0 and 99999999.99 with up to two decimal places."}
	if len(text) > 96 {
		return 0, invalid
	}
	// JSON encoders may use exponent notation. Shift the decimal point using
	// whole digits so legitimate exponents never round a fraction of a paise.
	exponent := int64(0)
	if index := strings.IndexAny(text, "eE"); index >= 0 {
		var err error
		exponent, err = strconv.ParseInt(text[index+1:], 10, 8)
		if err != nil {
			return 0, invalid
		}
		text = text[:index]
	}
	whole, fraction, decimal := strings.Cut(text, ".")
	if whole == "" || (len(whole) > 1 && whole[0] == '0') || (decimal && fraction == "") {
		return 0, invalid
	}
	digits := whole + fraction
	for _, digit := range digits {
		if digit < '0' || digit > '9' {
			return 0, invalid
		}
	}
	shift := 2 + int(exponent) - len(fraction)
	if shift < 0 {
		return 0, invalid
	}
	digits = strings.TrimLeft(digits, "0")
	if digits == "" {
		return 0, nil
	}
	if len(digits)+shift > 10 {
		return 0, invalid
	}
	return strconv.ParseInt(digits+strings.Repeat("0", shift), 10, 64)
}

func setEventQuote(e *event.Event, previous *event.Event, rawPrice json.RawMessage, currency *string) error {
	if currency != nil && *currency != "INR" {
		return &event.FieldError{Field: "currency", Message: "New paid event prices must use INR."}
	}
	if !e.IsPaid {
		if previous != nil && !previous.IsPaid && len(rawPrice) == 0 && currency == nil {
			return nil
		}
		if len(rawPrice) > 0 {
			amount, err := ticketPaise(rawPrice)
			if err != nil {
				return err
			}
			if amount != 0 {
				return &event.FieldError{Field: "ticket_price", Message: "Set the ticket price to zero for a free event."}
			}
		}
		if currency != nil {
			return &event.FieldError{Field: "currency", Message: "A free event does not need a ticket currency."}
		}
		e.TicketPrice = 0
		e.Currency = nil
		e.TicketPriceMinor = nil
		return nil
	}
	if len(rawPrice) == 0 {
		if previous != nil && previous.IsPaid && currency == nil {
			return nil
		}
		return &event.FieldError{Field: "ticket_price", Message: "Enter a positive ticket price in INR."}
	}
	amount, err := ticketPaise(rawPrice)
	if err != nil {
		return err
	}
	if amount == 0 {
		return &event.FieldError{Field: "ticket_price", Message: "A paid event needs a positive ticket price."}
	}
	major := float64(amount) / 100
	if previous != nil && previous.IsPaid && previous.Currency == nil && currency == nil {
		// Older clients can resubmit an unchanged price without establishing
		// the currency of a historical quote.
		if major == previous.TicketPrice {
			return nil
		}
		return &event.FieldError{Field: "currency", Message: "Choose INR explicitly when replacing a legacy price of unknown currency."}
	}
	inr := "INR"
	e.Currency = &inr
	e.TicketPriceMinor = &amount
	e.TicketPrice = major
	return nil
}
