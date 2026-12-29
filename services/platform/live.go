package platform

import (
	"os"
	"strings"
)

// LiveAuthorityEnabled is a coordinated migration switch shared by the
// realtime, GPS and Rides services. Never fall back to old rows in this mode.
func LiveAuthorityEnabled() bool {
	return strings.EqualFold(strings.TrimSpace(os.Getenv("REALTIME_AUTHORITY_ENABLED")), "true")
}

// LivePrefix keeps a ride's keys in one Redis Cluster slot.
func LivePrefix(ride string) string { return "ride:tracking:{" + ride + "}" }
