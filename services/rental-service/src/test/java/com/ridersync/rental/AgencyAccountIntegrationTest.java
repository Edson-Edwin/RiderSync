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
    private String token(UUID id) {
        return Jwts.builder().subject(id.toString()).claim("role","ROLE_USER").expiration(new java.util.Date(System.currentTimeMillis()+60000))
            .signWith(Keys.hmacShaKeyFor("test-jwt-secret-at-least-32-characters-long-for-testing".getBytes(StandardCharsets.UTF_8))).compact();
    }
    private ResponseEntity<Map> call(HttpMethod method, String path, String token, Map<String,?> body) {
        http.getRestTemplate().setRequestFactory(new org.springframework.http.client.JdkClientHttpRequestFactory());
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
    @Test void publicAgencyFleetIsPaginatedAndExcludesInactiveAndOtherAgencyBikes() {
        String owner=token(UUID.randomUUID()), other=token(UUID.randomUUID());
        String agency=(String)call(HttpMethod.POST,"/api/v1/rent/agencies",owner,Map.of("name","Fleet Agency")).getBody().get("id");
        String otherAgency=(String)call(HttpMethod.POST,"/api/v1/rent/agencies",other,Map.of("name","Other Agency")).getBody().get("id");
        for (int i=0;i<3;i++) {
            var body=Map.<String,Object>of("agencyId",i==2?otherAgency:agency,"motorcycleId",UUID.randomUUID().toString(),"hasRentalPermission",true,"dailyPrice",100,"bikeTitle","Fleet Bike "+i,"status",i==1?"INACTIVE":"ACTIVE");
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
        var listing=call(HttpMethod.POST,"/api/v1/rent/bikes",owner,Map.of("agencyId",agency,"motorcycleId",UUID.randomUUID().toString(),"hasRentalPermission",true,"dailyPrice",100,"bikeTitle","Touring Motorcycle"));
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
