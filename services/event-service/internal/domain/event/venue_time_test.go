package event

import (
	"encoding/json"
	"errors"
	"testing"
	"time"
)

func TestLoadVenueTimeZone(t *testing.T) {
	for _, name := range []string{"Asia/Kolkata", "Asia/Calcutta", "Asia/Kathmandu", "America/Argentina/Buenos_Aires", "UTC", "Etc/UTC"} {
		if location, err := LoadVenueTimeZone(name); err != nil || location == nil {
			t.Errorf("LoadVenueTimeZone(%q) = %v, %v", name, location, err)
		}
	}
	for _, name := range []string{"", "Local", "IST", "+05:30", "GMT-05:30", "Etc/GMT+5", "Asia/Unknown", "Asia/../UTC", "right/Asia/Kolkata", " Asia/Kolkata"} {
		location, err := LoadVenueTimeZone(name)
		var field *FieldError
		if location != nil || !errors.As(err, &field) || field.Field != "venue_time_zone" {
			t.Errorf("LoadVenueTimeZone(%q) = %v, %v, want venue_time_zone validation error", name, location, err)
		}
	}
}

func TestResolveVenueWallTime(t *testing.T) {
	tests := []struct {
		name       string
		zone, wall string
		instants   []string
		venueTimes []string
	}{
		{
			name: "half-hour offset", zone: "Asia/Kolkata", wall: "2027-04-11T07:15",
			instants: []string{"2027-04-11T01:45:00Z"}, venueTimes: []string{"2027-04-11T07:15:00+05:30"},
		},
		{
			name: "quarter-hour offset", zone: "Asia/Kathmandu", wall: "2027-04-11T07:15",
			instants: []string{"2027-04-11T01:30:00Z"}, venueTimes: []string{"2027-04-11T07:15:00+05:45"},
		},
		{
			name: "historical offset with seconds", zone: "Asia/Kathmandu", wall: "1900-04-11T07:15",
			instants: []string{"1900-04-11T01:33:44Z"}, venueTimes: []string{"1900-04-11T07:15:00+05:41:16"},
		},
		{
			name: "UTC", zone: "UTC", wall: "2027-04-11T07:15",
			instants: []string{"2027-04-11T07:15:00Z"}, venueTimes: []string{"2027-04-11T07:15:00Z"},
		},
		{
			name: "DST gap", zone: "America/New_York", wall: "2027-03-14T02:30",
		},
		{
			name: "last minute before DST gap", zone: "America/New_York", wall: "2027-03-14T01:59",
			instants: []string{"2027-03-14T06:59:00Z"}, venueTimes: []string{"2027-03-14T01:59:00-05:00"},
		},
		{
			name: "first minute after DST gap", zone: "America/New_York", wall: "2027-03-14T03:00",
			instants: []string{"2027-03-14T07:00:00Z"}, venueTimes: []string{"2027-03-14T03:00:00-04:00"},
		},
		{
			name: "DST overlap", zone: "America/New_York", wall: "2027-11-07T01:30",
			instants:   []string{"2027-11-07T05:30:00Z", "2027-11-07T06:30:00Z"},
			venueTimes: []string{"2027-11-07T01:30:00-04:00", "2027-11-07T01:30:00-05:00"},
		},
		{
			name: "half-hour overlap", zone: "Australia/Lord_Howe", wall: "2027-04-04T01:45",
			instants:   []string{"2027-04-03T14:45:00Z", "2027-04-03T15:15:00Z"},
			venueTimes: []string{"2027-04-04T01:45:00+11:00", "2027-04-04T01:45:00+10:30"},
		},
		{
			name: "half-hour gap", zone: "Australia/Lord_Howe", wall: "2027-10-03T02:15",
		},
		{
			name: "skipped civil date", zone: "Pacific/Apia", wall: "2011-12-30T12:00",
		},
		{
			name: "extended DST rules at leap year end", zone: "America/New_York", wall: "2104-12-31T23:30",
			instants: []string{"2105-01-01T04:30:00Z"}, venueTimes: []string{"2104-12-31T23:30:00-05:00"},
		},
	}
	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			location, err := LoadVenueTimeZone(test.zone)
			if err != nil {
				t.Fatal(err)
			}
			candidates, err := ResolveVenueWallTime(test.wall, location)
			if err != nil || candidates == nil || len(candidates) != len(test.instants) {
				t.Fatalf("ResolveVenueWallTime(%q, %q) = %v, %v, want %d candidates", test.wall, test.zone, candidates, err, len(test.instants))
			}
			for i, candidate := range candidates {
				if got := candidate.Instant.Format(time.RFC3339); got != test.instants[i] {
					t.Errorf("candidate %d instant = %q, want %q", i, got, test.instants[i])
				}
				if candidate.VenueTime != test.venueTimes[i] {
					t.Errorf("candidate %d venue time = %q, want %q", i, candidate.VenueTime, test.venueTimes[i])
				}
			}
		})
	}
}

func TestResolveVenueWallTimeRejectsMalformedCivilValues(t *testing.T) {
	for _, wall := range []string{"", "0000-01-01T12:00", "2027-02-29T15:04", "2027-01-01T3:04", "2027-01-01T24:00", "2027-01-01 15:04", "2027-01-01T15:04:00", "2027-01-01T15:04Z", "2027-01-01T15:04+05:30"} {
		if _, err := ResolveVenueWallTime(wall, time.UTC); !errors.Is(err, ErrInvalidVenueWallTime) {
			t.Errorf("ResolveVenueWallTime(%q) error = %v, want ErrInvalidVenueWallTime", wall, err)
		}
	}
	var field *FieldError
	if _, err := ResolveVenueWallTime("2027-01-01T15:04", nil); !errors.As(err, &field) || field.Field != "venue_time_zone" {
		t.Errorf("missing zone error = %v, want venue_time_zone validation error", err)
	}
}

func TestFormatVenueCivilTimeKeepsLegacyInstant(t *testing.T) {
	instant := time.Date(2027, 4, 11, 1, 45, 21, 123000000, time.UTC)
	if got := FormatVenueCivilTime(instant, nil); got != "" {
		t.Errorf("legacy venue time = %q, want no venue time", got)
	}
	location, err := LoadVenueTimeZone("Asia/Kolkata")
	if err != nil {
		t.Fatal(err)
	}
	venueTime := FormatVenueCivilTime(instant, location)
	if want := "2027-04-11T07:15:21.123+05:30"; venueTime != want {
		t.Errorf("venue time = %q, want %q", venueTime, want)
	}
	raw, err := json.Marshal(VenueTimeCandidate{Instant: instant, VenueTime: venueTime})
	if err != nil || string(raw) != `{"instant":"2027-04-11T01:45:21.123Z","venue_time":"2027-04-11T07:15:21.123+05:30"}` {
		t.Errorf("candidate JSON = %s, %v", raw, err)
	}
}
