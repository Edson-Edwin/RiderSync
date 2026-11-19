package com.ridersync.rental;

import io.jsonwebtoken.Jwts;
import io.jsonwebtoken.security.Keys;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.web.client.TestRestTemplate;
import org.springframework.http.*;
import java.nio.charset.StandardCharsets;
import java.util.Map;
import java.util.UUID;
import static org.assertj.core.api.Assertions.assertThat;

class AgencyAccountIntegrationTest extends AbstractIntegrationTest {
    @Autowired TestRestTemplate http;
    @Autowired org.springframework.jdbc.core.JdbcTemplate db;

    @org.junit.jupiter.api.BeforeEach void allowHttpPatch() {
        http.getRestTemplate().setRequestFactory(new org.springframework.http.client.JdkClientHttpRequestFactory());
    }
    private String token(UUID id) {
        return Jwts.builder().subject(id.toString()).claim("role","ROLE_USER").expiration(new java.util.Date(System.currentTimeMillis()+60000))
            .signWith(Keys.hmacShaKeyFor("test-jwt-secret-at-least-32-characters-long-for-testing".getBytes(StandardCharsets.UTF_8))).compact();
    }
    private ResponseEntity<Map> call(HttpMethod method, String path, String token, Map<String,?> body) {
        var headers=new HttpHeaders(); headers.setContentType(MediaType.APPLICATION_JSON);
        if(token!=null)headers.setBearerAuth(token);
        return http.exchange(path,method,new HttpEntity<>(body,headers),Map.class);
    }
    @Test void agencyOnboardingRequiresAnAgencyAndPersistsEditableDepotDetails() {
        String owner=token(UUID.randomUUID()), outsider=token(UUID.randomUUID());
        assertThat(call(HttpMethod.GET,"/api/v1/rent/agencies/me",null,null).getStatusCode()).isEqualTo(HttpStatus.UNAUTHORIZED);
        assertThat(call(HttpMethod.GET,"/api/v1/rent/agencies/me",owner,null).getStatusCode()).isEqualTo(HttpStatus.NOT_FOUND);
        var onboard=call(HttpMethod.POST,"/api/v1/rent/owner/onboard",owner,Map.of("businessName","Apex 24 Rentals","phone","+919876543210"));
        assertThat(onboard.getStatusCode()).isEqualTo(HttpStatus.OK);
        assertThat(onboard.getBody().get("owner")).isEqualTo(false);
        var depot=Map.<String,Object>of("name","Apex 24 Rentals","contactInfo","Pickup desk","licenseNumber","TRADE-123","licensingAuthority","Transport Office","address","Kochi Depot","latitude",9.123456789012,"longitude",76.123456789012);
        var created=call(HttpMethod.POST,"/api/v1/rent/agencies",owner,depot);
        assertThat(created.getStatusCode()).isEqualTo(HttpStatus.OK);
        assertThat(call(HttpMethod.GET,"/api/v1/rent/owner/status",owner,null).getBody().get("owner")).isEqualTo(true);
        assertThat(call(HttpMethod.GET,"/api/v1/rent/agencies/me",outsider,null).getStatusCode()).isEqualTo(HttpStatus.NOT_FOUND);
        var edited=call(HttpMethod.PATCH,"/api/v1/rent/agencies/me",owner,Map.of("name","Apex Touring","address","Updated Depot","latitude",9.123456789999,"longitude",76.123456789999));
        assertThat(edited.getStatusCode()).isEqualTo(HttpStatus.OK);
        assertThat(call(HttpMethod.PATCH,"/api/v1/rent/agencies/me",owner,Map.of("licenseValidity","2027-01-01")).getStatusCode()).isEqualTo(HttpStatus.OK);
        var clearDate=new java.util.HashMap<String,Object>(); clearDate.put("licenseValidity",null);
        assertThat(call(HttpMethod.PATCH,"/api/v1/rent/agencies/me",owner,clearDate).getStatusCode()).isEqualTo(HttpStatus.OK);
        var loaded=call(HttpMethod.GET,"/api/v1/rent/agencies/me",owner,null).getBody();
        assertThat(loaded.get("licenseValidity")).isNull();
        assertThat(loaded.get("name")).isEqualTo("Apex Touring");
        assertThat(loaded.get("licenseNumber")).isEqualTo("TRADE-123");
        assertThat(((Number)loaded.get("latitude")).doubleValue()).isEqualTo(9.123456789999);
        assertThat(call(HttpMethod.POST,"/api/v1/rent/agencies",owner,depot).getStatusCode()).isEqualTo(HttpStatus.BAD_REQUEST);
        assertThat(call(HttpMethod.PATCH,"/api/v1/rent/agencies/me",owner,Map.of("latitude",91,"longitude",76)).getStatusCode()).isEqualTo(HttpStatus.BAD_REQUEST);
        assertThat(call(HttpMethod.PATCH,"/api/v1/rent/agencies/me",owner,Map.of("name"," ")).getStatusCode()).isEqualTo(HttpStatus.BAD_REQUEST);
        var dashboard=call(HttpMethod.GET,"/api/v1/rent/owner/dashboard",owner,null);
        assertThat(dashboard.getStatusCode()).isEqualTo(HttpStatus.OK);
        assertThat((Map)dashboard.getBody().get("overview")).containsEntry("totalBikes",0);
    }
    private Map<String,Object> publishableBike(String agency, String title) {
        var body = new java.util.HashMap<String,Object>();
        body.put("agencyId", agency);
        body.put("make", "Royal Enfield");
        body.put("model", "Classic");
        body.put("year", 2020);
        body.put("latitude", 0);
        body.put("longitude", 0);
        body.put("hasRentalPermission", true);
        body.put("dailyPrice", 100);
        body.put("bikeTitle", title);
        return body;
    }

    @Test void ownerPatchesPreserveOmittedDeclarationsAndRequireExplicitBooleans() {
        String owner = token(UUID.randomUUID());
        String bikes = "/api/v1/rent/bikes";
        String agency = (String) call(HttpMethod.POST, "/api/v1/rent/agencies", owner,
                Map.of("name", "Vehicle records")).getBody().get("id");
        var bike = publishableBike(agency, "Club motorcycle");
        var original = Map.of("hasRc", true, "hasPermit", true, "hasInsurance", true, "hasPuc", true);
        bike.putAll(original);
        String path = bikes + "/" + call(HttpMethod.POST, bikes, owner, bike).getBody().get("id");

        var edited = call(HttpMethod.PATCH, path, owner, Map.of("description", "Weekend pickup"));
        assertThat(edited.getStatusCode()).isEqualTo(HttpStatus.OK);
        assertThat(edited.getBody()).containsAllEntriesOf(original);
        assertThat(call(HttpMethod.GET, path, owner, null).getBody()).containsAllEntriesOf(original);

        // Two editors change different documents. Both changes must survive the row lock.
        var rc = java.util.concurrent.CompletableFuture.supplyAsync(() ->
                call(HttpMethod.PATCH, path, owner, Map.of("hasRc", false)));
        assertThat(call(HttpMethod.PATCH, path, owner, Map.of("hasPuc", false)).getStatusCode()).isEqualTo(HttpStatus.OK);
        assertThat(rc.join().getStatusCode()).isEqualTo(HttpStatus.OK);
        assertThat(call(HttpMethod.GET, path, owner, null).getBody())
                .containsAllEntriesOf(Map.of("hasRc", false, "hasPuc", false, "hasInsurance", true, "hasPermit", true));
        for (String field : original.keySet()) {
            for (Object invalid : java.util.Arrays.asList(null, 0, 1, "false", 0.5)) {
                var bad = new java.util.HashMap<String,Object>();
                bad.put("description", "Should never persist");
                bad.put(field, invalid);
                var rejected = call(HttpMethod.PATCH, path, owner, bad);
                assertThat(rejected.getStatusCode()).as("%s=%s", field, invalid).isEqualTo(HttpStatus.BAD_REQUEST);
                assertThat(rejected.getBody()).containsEntry("field", field);
            }
        }
        for (int retry = 0; retry < 2; retry++) {
            var saved = call(HttpMethod.PATCH, path, owner, Map.of("hasRc", true));
            assertThat(saved.getStatusCode()).isEqualTo(HttpStatus.OK);
            assertThat(saved.getBody()).containsEntry("hasRc", true).containsEntry("hasPuc", false)
                    .containsEntry("description", "Weekend pickup");
        }
        var cleared = call(HttpMethod.PATCH, path, owner, java.util.Collections.singletonMap("description", null));
        assertThat(cleared.getStatusCode()).isEqualTo(HttpStatus.OK);
        var reloaded = call(HttpMethod.GET, path, owner, null).getBody();
        assertThat(reloaded).containsEntry("description", null)
                .containsAllEntriesOf(Map.of("hasRc", true, "hasPuc", false, "hasInsurance", true, "hasPermit", true));
    }

    @Test void onlyAnExplicitFullOwnerReviewResolvesALegacyWarning() {
        String owner = token(UUID.randomUUID()), outsider = token(UUID.randomUUID());
        String agency = (String) call(HttpMethod.POST, "/api/v1/rent/agencies", owner,
                Map.of("name", "Review my documents")).getBody().get("id");
        var saved = call(HttpMethod.POST, "/api/v1/rent/bikes", owner, publishableBike(agency, "Legacy bike")).getBody();
        UUID id = UUID.fromString((String) saved.get("id"));
        String path = "/api/v1/rent/bikes/" + id;
        db.update("UPDATE rental_schema.rental_listings SET document_review_required=true WHERE id=?", id);
        assertThat(call(HttpMethod.GET, path, outsider, null).getBody()).doesNotContainKey("documentReviewRequired");
        var publicFleet = call(HttpMethod.GET, "/api/v1/rent/agencies/" + agency + "/bikes?paginate=true",
                owner, null).getBody();
        assertThat((Map)((java.util.List)publicFleet.get("data")).get(0)).doesNotContainKey("documentReviewRequired");
        var docs = Map.of("hasRc", false, "hasPermit", false, "hasInsurance", false, "hasPuc", false);
        assertThat(call(HttpMethod.PATCH, path, owner, Map.of("description", "Pickup at depot")).getBody())
                .containsEntry("documentReviewRequired", true);
        assertThat(call(HttpMethod.PATCH, path, owner, docs).getBody()).containsEntry("documentReviewRequired", true);
        var review = new java.util.HashMap<String,Object>(docs);
        review.put("documentsReviewed", true);
        for (String field : docs.keySet()) {
            var incomplete = new java.util.HashMap<>(review);
            incomplete.remove(field);
            var rejected = call(HttpMethod.PATCH, path, owner, incomplete);
            assertThat(rejected.getStatusCode()).isEqualTo(HttpStatus.BAD_REQUEST);
            assertThat(rejected.getBody()).containsEntry("field", field);
        }
        assertThat(call(HttpMethod.PATCH, path, outsider, review).getStatusCode()).isEqualTo(HttpStatus.FORBIDDEN);
        assertThat(call(HttpMethod.GET, path, owner, null).getBody()).containsEntry("documentReviewRequired", true);

        // Previously withdrawn drafts can still have an invalid old rate. Only the
        // review of the documents can bypass revalidation of those existing fields.
        db.update("UPDATE rental_schema.rental_listings SET status='INACTIVE',daily_price=-1 WHERE id=?", id);
        var withPrice = new java.util.HashMap<>(review);
        withPrice.put("hourlyPrice", -10);
        assertThat(call(HttpMethod.PATCH, path, owner, withPrice).getStatusCode()).isEqualTo(HttpStatus.BAD_REQUEST);
        assertThat(call(HttpMethod.GET, path, owner, null).getBody()).containsEntry("documentReviewRequired", true);
        for (int retry = 0; retry < 2; retry++) {
            var reviewed = call(HttpMethod.PATCH, path, owner, review);
            assertThat(reviewed.getStatusCode()).isEqualTo(HttpStatus.OK);
            assertThat(reviewed.getBody()).containsAllEntriesOf(docs).doesNotContainKey("documentsReviewed");
        }
        assertThat(call(HttpMethod.GET, path, owner, null).getBody())
                .containsEntry("status", "INACTIVE").containsAllEntriesOf(docs);
        assertThat(db.queryForObject("SELECT document_review_required FROM rental_schema.rental_listings WHERE id=?",
                Boolean.class, id)).isFalse();
    }

    @Test void validatesPublicationBeforeStorageAndOwnersCanRepairTheirPrivateDraft() {
        String owner = token(UUID.randomUUID()), outsider = token(UUID.randomUUID());
        String agency = (String) call(HttpMethod.POST, "/api/v1/rent/agencies", owner, Map.of("name", "Publication test")).getBody().get("id");
        String bikes = "/api/v1/rent/bikes";
        var good = publishableBike(agency, "Club classic");
        var badValues = Map.<String,java.util.List<?>>of(
                "make", java.util.List.of("   ", 17, "x".repeat(101)),
                "model", java.util.List.of(" ", true),
                "year", java.util.List.of(1884, java.time.Year.now().getValue() + 2, 2020.5),
                "displacementCc", java.util.List.of(0, 2.5),
                "latitude", java.util.List.of(90.01, "NaN"), "longitude", java.util.List.of(-180.1),
                "hourlyPrice", java.util.List.of(0, -1, 0.001, "NaN", 100000000));
        for (var entry : badValues.entrySet()) {
            for (Object value : entry.getValue()) {
                var bad = new java.util.HashMap<>(good);
                bad.put(entry.getKey(), value);
                var rejected = call(HttpMethod.POST, bikes, owner, bad);
                assertThat(rejected.getStatusCode()).as("%s=%s", entry.getKey(), value).isEqualTo(HttpStatus.BAD_REQUEST);
                assertThat(rejected.getBody()).containsEntry("field", entry.getKey());
            }
        }
        for (String field : java.util.List.of("make", "model", "year", "latitude", "longitude", "dailyPrice", "hasRentalPermission")) {
            var incomplete = new java.util.HashMap<>(good);
            incomplete.remove(field);
            assertThat(call(HttpMethod.POST, bikes, owner, incomplete).getBody()).containsEntry("field", field);
        }
        var draft = call(HttpMethod.POST, bikes, owner, Map.of("status","INACTIVE", "agencyId", agency)).getBody();
        assertThat(draft).containsEntry("status", "INACTIVE");
        String path = bikes + "/" + draft.get("id");
        assertThat(call(HttpMethod.GET, path, owner, null).getStatusCode()).isEqualTo(HttpStatus.OK);
        assertThat(call(HttpMethod.GET, path, null, null).getStatusCode()).isEqualTo(HttpStatus.NOT_FOUND);
        assertThat(call(HttpMethod.GET, path + "/photos", outsider, null).getStatusCode()).isEqualTo(HttpStatus.NOT_FOUND);
        assertThat(call(HttpMethod.GET, "/api/v1/rent/agencies/" + agency + "/bikes?paginate=true", null, null).getBody()).containsEntry("total", 0);
        assertThat(call(HttpMethod.PATCH, path + "/status?status=ACTIVE", owner, null).getBody()).containsEntry("field", "make");
        good.put("make", " Royal Enfield　");
        good.put("status", "ACTIVE");
        var saved = call(HttpMethod.PATCH, path, owner, good);
        assertThat(saved.getStatusCode()).isEqualTo(HttpStatus.OK);
        assertThat(saved.getBody()).containsEntry("make", "Royal Enfield").containsEntry("motorcycleId", draft.get("motorcycleId"));
        var removeRate = new java.util.HashMap<String,Object>();
        removeRate.put("dailyPrice", null);
        assertThat(call(HttpMethod.PATCH, path, owner, removeRate).getBody()).containsEntry("field", "dailyPrice");
        assertThat(call(HttpMethod.GET, path, null, null).getBody()).containsEntry("status", "ACTIVE");
        assertThat(call(HttpMethod.PATCH, path, owner, Map.of("longitude", 25)).getBody()).containsEntry("field", "latitude");
        removeRate.put("monthlyPrice", 0.01);
        var updated = call(HttpMethod.PATCH, path, owner, removeRate).getBody();
        assertThat(updated.get("dailyPrice")).isNull();
        assertThat(updated).containsEntry("monthlyPrice", 0.01);
        assertThat(call(HttpMethod.GET, "/api/v1/rent/agencies/" + agency + "/bikes?paginate=true", null, null).getBody()).containsEntry("total", 1);
    }

    @Test void onlyTheListingOwnerCanReadOrChangePrivatePickupFields() {
        String owner = token(UUID.randomUUID()), other = token(UUID.randomUUID());
        String agency = (String) call(HttpMethod.POST, "/api/v1/rent/agencies", owner, Map.of("name", "Kochi Rides")).getBody().get("id");
        var bike = publishableBike(agency, "Himalayan");
        bike.put("pickupAddress", "  Door 12  ");
        bike.put("pickupInstructions", "Use the staff entrance");
        bike.put("pickupContact", "dispatch@example.test");
        bike.put("rentalTerms", "Return with a full tank");
        var saved = call(HttpMethod.POST, "/api/v1/rent/bikes", owner, bike).getBody();
        String url = "/api/v1/rent/bikes/" + saved.get("id");
        assertThat(saved).containsEntry("pickupAddress", "Door 12");
        for (String viewer : new String[]{null, other}) {
            var publicBike = call(HttpMethod.GET, url, viewer, null).getBody();
            assertThat(publicBike.get("pickupAddress")).isNull();
            assertThat(publicBike.get("pickupInstructions")).isNull();
            assertThat(publicBike.get("pickupContact")).isNull();
            assertThat(publicBike).containsEntry("rentalTerms", "Return with a full tank");
        }
        var clear = Map.of("pickupInstructions", "  ");
        assertThat(call(HttpMethod.PATCH, url, other, clear).getStatusCode()).isEqualTo(HttpStatus.FORBIDDEN);
        assertThat(call(HttpMethod.PATCH, url, owner, Map.of("pickupAddress", "x".repeat(1001))).getStatusCode()).isEqualTo(HttpStatus.BAD_REQUEST);
        var edited = call(HttpMethod.PATCH, url, owner, clear).getBody();
        assertThat(edited.get("pickupInstructions")).isNull();
        assertThat(edited).containsEntry("pickupAddress", "Door 12").containsEntry("pickupContact", "dispatch@example.test");
    }

    @Test void publicAgencyFleetIsPaginatedAndExcludesInactiveAndOtherAgencyBikes() {
        String owner=token(UUID.randomUUID()), other=token(UUID.randomUUID());
        String agency=(String)call(HttpMethod.POST,"/api/v1/rent/agencies",owner,Map.of("name","Fleet Agency")).getBody().get("id");
        String otherAgency=(String)call(HttpMethod.POST,"/api/v1/rent/agencies",other,Map.of("name","Other Agency")).getBody().get("id");
        for (int i=0;i<3;i++) {
            var body=publishableBike(i==2?otherAgency:agency, "Fleet Bike "+i);
            body.put("status",i==1?"INACTIVE":"ACTIVE");
            assertThat(call(HttpMethod.POST,"/api/v1/rent/bikes",i==2?other:owner,body).getStatusCode()).isEqualTo(HttpStatus.OK);
        }
        var found=http.getForEntity("/api/v1/rent/agencies/"+agency+"/bikes?page=0&limit=1",java.util.List.class);
        assertThat(found.getStatusCode()).isEqualTo(HttpStatus.OK);
        assertThat(found.getBody()).hasSize(1);
        assertThat((Map)found.getBody().get(0)).containsEntry("bikeTitle","Fleet Bike 0").containsEntry("status","ACTIVE");
        assertThat(http.getForEntity("/api/v1/rent/agencies/"+agency+"/bikes?page=1&limit=1",java.util.List.class).getBody()).isEmpty();
        assertThat(call(HttpMethod.GET,"/api/v1/rent/agencies/"+agency+"/bikes?limit=1000",null,null).getStatusCode()).isEqualTo(HttpStatus.BAD_REQUEST);
    }

    @Test void ownerBookingLifecycleUpdatesDashboardAndRejectsOtherAccounts() {
        String owner=token(UUID.randomUUID()), renter=token(UUID.randomUUID()), other=token(UUID.randomUUID());
        String agency=(String)call(HttpMethod.POST,"/api/v1/rent/agencies",owner,Map.of("name","Booking Agency")).getBody().get("id");
        var listing=call(HttpMethod.POST,"/api/v1/rent/bikes",owner,publishableBike(agency,"Touring Motorcycle"));
        var start=java.time.ZonedDateTime.now().plusDays(2);
        var booking=call(HttpMethod.POST,"/api/v1/rent/bookings",renter,Map.of("listingId",listing.getBody().get("id"),"startTime",start.toString(),"endTime",start.plusDays(1).toString(),"pricingUnit","DAILY"));
        assertThat(booking.getStatusCode()).isEqualTo(HttpStatus.OK);
        String id=(String)booking.getBody().get("id");
        assertThat(call(HttpMethod.PATCH,"/api/v1/rent/bookings/"+id+"/status?status=CONFIRMED",other,null).getStatusCode()).isEqualTo(HttpStatus.FORBIDDEN);
        assertThat(call(HttpMethod.PATCH,"/api/v1/rent/bookings/"+id+"/status?status=CONFIRMED",renter,null).getStatusCode()).isEqualTo(HttpStatus.FORBIDDEN);
        for (String status:java.util.List.of("CONFIRMED","ACTIVE","COMPLETED")) assertThat(call(HttpMethod.PATCH,"/api/v1/rent/bookings/"+id+"/status?status="+status,owner,null).getStatusCode()).isEqualTo(HttpStatus.OK);
        var dashboard=call(HttpMethod.GET,"/api/v1/rent/owner/dashboard",owner,null).getBody();
        assertThat((Map)dashboard.get("overview")).containsEntry("completedRentals",1).containsEntry("pendingBookings",0).containsEntry("activeRentals",0);
    }

    @Test void agencyVerificationRequiresIndependentAdminAndCurrentLicenceAndResetsAfterEdits() {
        UUID ownerId=UUID.randomUUID(),adminId=UUID.randomUUID();String owner=token(ownerId);
        String admin=Jwts.builder().subject(adminId.toString()).claim("role","ROLE_ADMIN").expiration(new java.util.Date(System.currentTimeMillis()+60000))
            .signWith(Keys.hmacShaKeyFor("test-jwt-secret-at-least-32-characters-long-for-testing".getBytes(StandardCharsets.UTF_8))).compact();
        String selfAdmin=Jwts.builder().subject(ownerId.toString()).claim("role","ROLE_ADMIN").expiration(new java.util.Date(System.currentTimeMillis()+60000))
            .signWith(Keys.hmacShaKeyFor("test-jwt-secret-at-least-32-characters-long-for-testing".getBytes(StandardCharsets.UTF_8))).compact();
        String id=(String)call(HttpMethod.POST,"/api/v1/rent/agencies",owner,Map.of("name","Review Agency")).getBody().get("id");
        String path="/api/v1/rent/admin/agencies/"+id;var outcome=Map.of("status","VERIFIED","note","Licence checked against issuing authority");
        assertThat(call(HttpMethod.PATCH,path,owner,outcome).getStatusCode()).isEqualTo(HttpStatus.FORBIDDEN);
        assertThat(call(HttpMethod.PATCH,path,selfAdmin,outcome).getStatusCode()).isEqualTo(HttpStatus.FORBIDDEN);
        assertThat(call(HttpMethod.PATCH,path,admin,outcome).getStatusCode()).isEqualTo(HttpStatus.CONFLICT);
        call(HttpMethod.PATCH,"/api/v1/rent/agencies/me",owner,Map.of("licenseNumber","VALID-123","licensingAuthority","Transport Office","licenseValidity",java.time.LocalDate.now().plusYears(1).toString()));
        assertThat(call(HttpMethod.PATCH,path,admin,outcome).getStatusCode()).isEqualTo(HttpStatus.OK);
        assertThat(call(HttpMethod.GET,"/api/v1/rent/agencies/me",owner,null).getBody()).containsEntry("verificationStatus","VERIFIED");
        call(HttpMethod.PATCH,"/api/v1/rent/agencies/me",owner,Map.of("licenseNumber","CHANGED-456"));
        assertThat(call(HttpMethod.GET,"/api/v1/rent/agencies/me",owner,null).getBody()).containsEntry("verificationStatus","PENDING");
    }

}
