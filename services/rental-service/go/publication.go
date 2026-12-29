package main

import (
	"encoding/json"
	"fmt"
	"math"
	"math/big"
	"slices"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/google/uuid"
)

type photo struct {
	MediaURL *string `json:"mediaUrl"`
	Order    *int32  `json:"displayOrder"`
}

type bike struct {
	agency, motorcycle                                     *string
	status                                                 string
	title, makeName, model, image, description             *string
	year, cc                                               *int32
	latitude, longitude                                    *float64
	hourly, daily, monthly                                 *string
	address, contact, instructions, terms                  *string
	permission, rc, permit, insurance, puc, reviewRequired bool
	photos                                                 []photo
}

type patch map[string]json.RawMessage

func (p patch) read(key string, dst any) error {
	if raw, ok := p[key]; ok {
		if err := json.Unmarshal(raw, dst); err != nil {
			return wrongType(key)
		}
	}
	return nil
}

func (p patch) rate(key string, dst **string) error {
	raw, ok := p[key]
	if !ok {
		return nil
	}
	if string(raw) == "null" {
		*dst = nil
		return nil
	}
	if raw[0] == '"' {
		return wrongType(key)
	}
	var n json.Number
	if json.Unmarshal(raw, &n) != nil {
		return wrongType(key)
	}
	s := n.String()
	*dst = &s
	return nil
}

func (p patch) optionalText(key string, dst **string, limit int) error {
	if p[key] == nil {
		return nil
	}
	if err := p.read(key, dst); err != nil {
		return err
	}
	if *dst == nil {
		return nil
	}
	s := strings.TrimSpace(**dst)
	if utf8.RuneCountInString(s) > limit || strings.ContainsRune(s, 0) {
		return invalid(key, fmt.Sprintf("Use plain text up to %d characters.", limit))
	}
	if s == "" {
		*dst = nil
	} else {
		*dst = &s
	}
	return nil
}
func (b *bike) derivedTitle() string {
	var parts []string
	for _, v := range []*string{b.makeName, b.model} {
		if v != nil {
			parts = append(parts, *v)
		}
	}
	if b.year != nil {
		parts = append(parts, fmt.Sprintf("(%d)", *b.year))
	}
	s := strings.TrimSpace(strings.Join(parts, " "))
	if s == "" {
		return "Motorcycle Listing"
	}
	return s
}

var documentFields = []string{"hasRc", "hasPermit", "hasInsurance", "hasPuc"}

// The DTO tracks supplied properties. Clearing a field and omitting it
// have different meanings, especially for rates and document declarations.
func (b *bike) apply(p patch, create bool) error {
	oldTitle := b.derivedTitle()
	if create {
		b.status = "ACTIVE"
	}
	if err := p.read("status", &b.status); err != nil {
		return err
	}
	if b.status != "ACTIVE" && b.status != "INACTIVE" {
		return wrongType("status")
	}
	var kind *string
	if err := p.read("listingType", &kind); err != nil {
		return err
	}
	if kind != nil && *kind != "AGENCY" && *kind != "INDIVIDUAL" {
		return wrongType("listingType")
	}
	if err := p.read("agencyId", &b.agency); err != nil {
		return err
	}
	if err := p.read("motorcycleId", &b.motorcycle); err != nil {
		return err
	}
	for field, value := range map[string]*string{"agencyId": b.agency, "motorcycleId": b.motorcycle} {
		if value != nil {
			id, err := uuid.Parse(*value)
			if err != nil {
				return wrongType(field)
			}
			*value = id.String()
		}
	}
	if create && b.agency == nil {
		return invalid("agencyId", "Choose your rental agency.")
	}
	if create && (b.motorcycle == nil || *b.motorcycle == uuid.Nil.String()) {
		id := uuid.NewString()
		b.motorcycle = &id
	}
	if err := p.optionalText("pickupAddress", &b.address, 1000); err != nil {
		return err
	}
	if err := p.optionalText("pickupContact", &b.contact, 1000); err != nil {
		return err
	}
	if err := p.optionalText("pickupInstructions", &b.instructions, 2000); err != nil {
		return err
	}
	if err := p.optionalText("rentalTerms", &b.terms, 4000); err != nil {
		return err
	}

	var title *string
	var reviewed bool
	onlyDocs := true
	for _, field := range []struct {
		name string
		out  any
	}{
		{"make", &b.makeName}, {"model", &b.model}, {"year", &b.year}, {"displacementCc", &b.cc},
		{"bikeTitle", &title}, {"description", &b.description}, {"hasRentalPermission", &b.permission},
		{"hasRc", &b.rc}, {"hasPermit", &b.permit}, {"hasInsurance", &b.insurance}, {"hasPuc", &b.puc},
		{"documentsReviewed", &reviewed}, {"photos", &b.photos},
	} {
		if raw, ok := p[field.name]; ok {
			if _, primitive := field.out.(*bool); primitive && string(raw) == "null" {
				return wrongType(field.name)
			}
			if err := p.read(field.name, field.out); err != nil {
				return err
			}
			if field.name != "documentsReviewed" && field.name != "photos" && !slices.Contains(documentFields, field.name) {
				onlyDocs = false
			}
		}
	}
	if title != nil {
		s := strings.TrimSpace(*title)
		b.title = &s
	}
	if string(p["primaryImageUrl"]) != "null" {
		if err := p.read("primaryImageUrl", &b.image); err != nil {
			return err
		}
	}
	if err := p.rate("hourlyPrice", &b.hourly); err != nil {
		return err
	}
	if err := p.rate("dailyPrice", &b.daily); err != nil {
		return err
	}
	if err := p.rate("monthlyPrice", &b.monthly); err != nil {
		return err
	}

	if reviewed {
		for _, field := range documentFields {
			if p[field] == nil {
				return invalid(field, "Supply the current declaration for each document to finish the review.")
			}
		}
		b.reviewRequired = false
	}
	if p["latitude"] != nil || p["longitude"] != nil {
		b.latitude = nil
		b.longitude = nil
		if err := p.read("latitude", &b.latitude); err != nil {
			return err
		}
		if err := p.read("longitude", &b.longitude); err != nil {
			return err
		}
		if !(p["latitude"] != nil && p["longitude"] != nil && b.latitude == nil && b.longitude == nil) {
			if b.latitude == nil || math.Abs(*b.latitude) > 90 {
				return invalid("latitude", "Supply a pickup latitude between −90 and 90 together with longitude.")
			}
			if b.longitude == nil || math.Abs(*b.longitude) > 180 {
				return invalid("longitude", "Supply a pickup longitude between −180 and 180 together with latitude.")
			}
		}
	}
	for _, key := range []string{"status", "primaryImageUrl", "pickupAddress", "pickupContact", "pickupInstructions", "rentalTerms", "latitude", "longitude", "hourlyPrice", "dailyPrice", "monthlyPrice"} {
		if p[key] != nil {
			onlyDocs = false
		}
	}
	// V10 can leave invalid legacy rates on withdrawn bikes. A document-only
	// review is allowed to clear V11's audit flag without republishing.
	if create || b.status != "INACTIVE" || !reviewed || !onlyDocs {
		if err := b.validate(); err != nil {
			return err
		}
	}
	if b.title == nil || strings.TrimSpace(*b.title) == "" || (title == nil && *b.title == oldTitle) {
		derived := b.derivedTitle()
		b.title = &derived
	}
	return nil
}

func validateRate(value string) bool {
	// Integer paise only. Do not round fractional paise at the DB boundary.
	if len(value) > 1000 {
		return false
	}
	if i := strings.IndexAny(value, "eE"); i >= 0 {
		exp, err := strconv.Atoi(value[i+1:])
		if err != nil || exp < -1000 || exp > 1000 {
			return false
		}
	}
	n, ok := new(big.Rat).SetString(value)
	if !ok || n.Sign() <= 0 {
		return false
	}
	n.Mul(n, big.NewRat(100, 1))
	return n.IsInt() && n.Num().Cmp(big.NewInt(9999999999)) <= 0
}

func (b *bike) validate() error {
	publish := b.status == "ACTIVE"
	for _, f := range []struct {
		name string
		dst  **string
	}{{"make", &b.makeName}, {"model", &b.model}} {
		s := ""
		if *f.dst != nil {
			s = strings.TrimSpace(**f.dst)
		}
		if publish && s == "" || utf8.RuneCountInString(s) > 100 {
			return invalid(f.name, "Enter a "+f.name+" between 1 and 100 characters.")
		}
		if s == "" {
			*f.dst = nil
		} else {
			*f.dst = &s
		}
	}
	last := int32(time.Now().UTC().Year() + 1)
	if publish && b.year == nil || b.year != nil && (*b.year < 1885 || *b.year > last) {
		return invalid("year", fmt.Sprintf("Enter a model year between 1885 and %d.", last))
	}
	if b.cc != nil && (*b.cc < 1 || *b.cc > 10000) {
		return invalid("displacementCc", "Enter an engine size between 1 and 10,000 cc.")
	}
	if publish && b.latitude == nil {
		return invalid("latitude", "Choose the bike's pickup location before publishing.")
	}
	if b.title != nil && utf8.RuneCountInString(*b.title) > 255 {
		return invalid("bikeTitle", "Enter a listing title of up to 255 characters.")
	}
	for _, rate := range []struct {
		name  string
		value *string
	}{{"hourlyPrice", b.hourly}, {"dailyPrice", b.daily}, {"monthlyPrice", b.monthly}} {
		if rate.value != nil && !validateRate(*rate.value) {
			return invalid(rate.name, "Enter a rate from ₹0.01 to ₹99,999,999.99 with at most two decimal places.")
		}
	}
	if publish && b.hourly == nil && b.daily == nil && b.monthly == nil {
		return invalid("dailyPrice", "Set at least one hourly, daily, or monthly rate before publishing.")
	}
	if publish && !b.permission {
		return invalid("hasRentalPermission", "Confirm that this motorcycle has rental permission before publishing.")
	}
	return nil
}
