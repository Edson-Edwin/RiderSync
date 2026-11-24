package event

import (
	"errors"
	"regexp"
	"slices"
	"strings"
	"time"
	_ "time/tzdata" // Keep venue zones available in minimal runtime images.
)

const venueWallLayout = "2006-01-02T15:04"

var venueZoneKey = regexp.MustCompile(`^[A-Za-z][A-Za-z0-9_-]*(/[A-Za-z][A-Za-z0-9_-]*)+$`)

// ErrInvalidVenueWallTime identifies a malformed or out-of-range civil time.
var ErrInvalidVenueWallTime = errors.New("enter a local date and time as YYYY-MM-DDTHH:MM")

// VenueTimeCandidate pairs an absolute instant with the venue's civil time.
type VenueTimeCandidate struct {
	Instant   time.Time `json:"instant"`
	VenueTime string    `json:"venue_time"`
}

// LoadVenueTimeZone accepts IANA regional names and links, with UTC as an
// explicit venue choice. An absent zone is handled by callers as legacy data.
func LoadVenueTimeZone(name string) (*time.Location, error) {
	if name == "UTC" || name == "Etc/UTC" {
		return time.UTC, nil
	}
	region, _, _ := strings.Cut(name, "/")
	if len(name) <= 128 && venueZoneKey.MatchString(name) && region != "Etc" &&
		region != "posix" && region != "right" && region != "SystemV" {
		if location, err := time.LoadLocation(name); err == nil {
			return location, nil
		}
	}
	return nil, &FieldError{Field: "venue_time_zone", Message: "Choose a valid venue time zone, such as Asia/Kolkata."}
}

// ResolveVenueWallTime returns every instant that displays the supplied civil
// minute at the venue, ordered from earliest to latest. A skipped minute has no
// candidates. A repeated minute has one for each applicable offset.
func ResolveVenueWallTime(wall string, location *time.Location) ([]VenueTimeCandidate, error) {
	if location == nil {
		return nil, &FieldError{Field: "venue_time_zone", Message: "Choose a venue time zone before entering local times."}
	}
	civil, err := time.Parse(venueWallLayout, wall)
	if err != nil || civil.Year() < 1 || civil.Format(venueWallLayout) != wall {
		return nil, ErrInvalidVenueWallTime
	}

	// Treat the civil fields as UTC and try the real offsets of every zone
	// interval that could contain the corresponding instant. IANA offsets are
	// within 24 hours of UTC, including historical offsets.
	candidates := make([]VenueTimeCandidate, 0, 2)
	seen := make(map[int]bool, 2)
	last := civil.Add(24 * time.Hour)
	for sample := civil.Add(-24 * time.Hour); !sample.After(last); {
		localSample := sample.In(location)
		_, offset := localSample.Zone()
		if !seen[offset] {
			seen[offset] = true
			instant := civil.Add(-time.Duration(offset) * time.Second)
			_, actualOffset := instant.In(location).Zone()
			if actualOffset == offset {
				if instant.Year() > 9999 {
					return nil, ErrInvalidVenueWallTime
				}
				candidates = append(candidates, VenueTimeCandidate{
					Instant:   instant,
					VenueTime: FormatVenueCivilTime(instant, location),
				})
			}
		}
		_, end := localSample.ZoneBounds()
		if end.IsZero() {
			break
		}
		if !end.After(sample) {
			// Go can report a synthetic POSIX year end one day early in leap
			// years. Resume at the next UTC day to reach the next interval.
			end = sample.UTC().Truncate(24 * time.Hour).Add(24 * time.Hour)
		}
		sample = end
	}
	slices.SortFunc(candidates, func(a, b VenueTimeCandidate) int { return a.Instant.Compare(b.Instant) })
	return candidates, nil
}

// FormatVenueCivilTime renders an absolute schedule instant in its venue zone.
// An absent venue zone leaves legacy events with their original instant only.
func FormatVenueCivilTime(instant time.Time, location *time.Location) string {
	if location == nil {
		return ""
	}
	local := instant.In(location)
	if _, offset := local.Zone(); offset%60 != 0 {
		return local.Format("2006-01-02T15:04:05.999999999Z07:00:00")
	}
	return local.Format(time.RFC3339Nano)
}
