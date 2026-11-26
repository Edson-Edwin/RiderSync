package main

import "github.com/ridersync/platform/identity"

func bearerUserID(header, legacySecret string) string {
	return identity.BearerUserID(header, legacySecret)
}
