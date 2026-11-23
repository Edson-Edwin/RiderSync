package com.ridersync.auth;

import com.ridersync.auth.domain.User;
import com.ridersync.auth.repository.UserRepository;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.web.client.TestRestTemplate;
import org.springframework.http.*;
import org.springframework.security.crypto.password.PasswordEncoder;
import java.util.Map;
import java.util.UUID;
import static org.assertj.core.api.Assertions.assertThat;

class AccountProfileIntegrationTest extends AbstractIntegrationTest {
    @Autowired TestRestTemplate http;
    @Autowired UserRepository users;
    @Autowired PasswordEncoder passwords;
    @org.junit.jupiter.api.BeforeEach void supportPatch() { http.getRestTemplate().setRequestFactory(new org.springframework.http.client.JdkClientHttpRequestFactory()); }
    private ResponseEntity<Map> call(HttpMethod method, String path, String token, Map<String, ?> body) {
        var headers = new HttpHeaders(); headers.setContentType(MediaType.APPLICATION_JSON);
        if (token != null) headers.setBearerAuth(token);
        return http.exchange(path, method, new HttpEntity<>(body, headers), Map.class);
    }
    private Map login(String email, String password) {
        var result = call(HttpMethod.POST,"/api/v1/auth/login",null,Map.of("email",email,"password",password));
        assertThat(result.getStatusCode()).isEqualTo(HttpStatus.OK);
        return result.getBody();
    }
    @Test void profileRoundTripsAllFieldsAndExplicitlyClearsDateWithoutChangingOtherAccounts() {
        var owner=users.save(User.builder().email(UUID.randomUUID()+"@example.com").fullName("Original Rider").hashedPassword(passwords.encode("Original123!")).isVerified(true).build());
        var other=users.save(User.builder().email(UUID.randomUUID()+"@example.com").fullName("Other Rider").hashedPassword(passwords.encode("Original123!")).isVerified(true).build());
        String token=(String)login(owner.getEmail(),"Original123!").get("access_token");
        var fields=Map.<String,Object>of("full_name","Updated Rider","phone_number","+919876543210","avatar_url","https://example.com/avatar.jpg","nationality","Indian","blood_group","O+","gender","Female","date_of_birth","1999-04-05","address","Kochi Depot");
        var saved=call(HttpMethod.PATCH,"/api/v1/users/me",token,fields);
        assertThat(saved.getStatusCode()).isEqualTo(HttpStatus.OK);
        var loaded=call(HttpMethod.GET,"/api/v1/users/me",token,null);
        fields.forEach((key,value) -> assertThat(loaded.getBody().get(key)).isEqualTo(value));
        assertThat(loaded.getBody()).doesNotContainKeys("hashed_password","password");
        assertThat(users.findById(other.getId()).orElseThrow().getFullName()).isEqualTo("Other Rider");
        var cleared=new java.util.HashMap<String,Object>(); cleared.put("date_of_birth",null);
        assertThat(call(HttpMethod.PATCH,"/api/v1/users/me",token,cleared).getStatusCode()).isEqualTo(HttpStatus.OK);
        assertThat(users.findById(owner.getId()).orElseThrow().getDateOfBirth()).isNull();
        assertThat(call(HttpMethod.PATCH,"/api/v1/users/me",token,Map.of("full_name"," ")).getStatusCode()).isEqualTo(HttpStatus.BAD_REQUEST);
        assertThat(call(HttpMethod.PATCH,"/api/v1/users/me",token,Map.of("date_of_birth","2999-01-01")).getStatusCode()).isEqualTo(HttpStatus.BAD_REQUEST);
        assertThat(call(HttpMethod.PATCH,"/api/v1/users/me",token,Map.of("avatar_url","javascript:alert(1)")).getStatusCode()).isEqualTo(HttpStatus.BAD_REQUEST);
        assertThat(call(HttpMethod.PATCH,"/api/v1/users/me",null,fields).getStatusCode().value()).isIn(401,403);
    }
    @Test void profileSupportsUnicodeAndPreservesUntouchedLegacyNames() {
        var user = users.save(User.builder().email(UUID.randomUUID() + "@example.com").fullName("Rider 7")
                .hashedPassword(passwords.encode("Original123!")).isVerified(true).build());
        String token = (String) login(user.getEmail(), "Original123!").get("access_token");
        String path = "/api/v1/users/me";
        assertThat(call(HttpMethod.PATCH, path, token, Map.of("full_name", "Rider 7", "address", "Kochi"))
                .getBody()).containsEntry("full_name", "Rider 7").containsEntry("address", "Kochi");
        String fullName = "அருண்";
        assertThat(call(HttpMethod.PATCH, path, token, Map.of("full_name", " \u00A0" + fullName + " "))
                .getBody()).containsEntry("full_name", fullName);
        var invalid = call(HttpMethod.PATCH, path, token, Map.of("full_name", "आर्या\u202E"));
        assertThat(invalid.getStatusCode()).isEqualTo(HttpStatus.BAD_REQUEST);
        assertThat(invalid.getBody().get("message").toString()).contains("full_name");
        assertThat(users.findById(user.getId()).orElseThrow().getFullName()).isEqualTo(fullName);

        String longest = "𐐀".repeat(255);
        assertThat(call(HttpMethod.PATCH, path, token, Map.of("full_name", longest)).getBody())
                .containsEntry("full_name", longest);
    }

    @Test void garageRejectsInvalidNumbersAndPersistsUnknownYearAndDisplacement() {
        var rider = users.save(User.builder().email(UUID.randomUUID() + "@example.com")
                .fullName("Garage rider").hashedPassword(passwords.encode("Original123!"))
                .isVerified(true).build());
        String token = (String) login(rider.getEmail(), "Original123!").get("access_token");
        String path = "/api/v1/users/me/motorcycles";
        var invalid = call(HttpMethod.POST, path, token,
                Map.of("make", "Demo", "model", "Electric", "year", "2020"));
        assertThat(invalid.getStatusCode()).isEqualTo(HttpStatus.BAD_REQUEST);
        assertThat(invalid.getBody().get("message").toString()).contains("year");

        var created = call(HttpMethod.POST, path, token, Map.of("make", "Demo", "model", "Electric"));
        assertThat(created.getStatusCode()).isEqualTo(HttpStatus.OK);
        assertThat(created.getBody()).containsEntry("year", null).containsEntry("engine_cc", null);

        String bikePath = path + "/" + created.getBody().get("id");
        var update = call(HttpMethod.PUT, bikePath, token,
                Map.of("make", "Demo", "model", "Electric", "year", 2020, "engine_cc", -100));
        assertThat(update.getStatusCode()).isEqualTo(HttpStatus.BAD_REQUEST);
        assertThat(update.getBody().get("message").toString()).contains("engine_cc");

        var headers = new HttpHeaders();
        headers.setBearerAuth(token);
        var loaded = http.exchange(path, HttpMethod.GET, new HttpEntity<>(headers), Map[].class);
        assertThat(loaded.getBody()).hasSize(1);
        assertThat(loaded.getBody()[0]).containsEntry("year", null).containsEntry("engine_cc", null);
    }
    private String contactTestToken() {
        var rider = users.save(User.builder().email(UUID.randomUUID() + "@example.test")
                .fullName("Test rider").hashedPassword(passwords.encode("Original123!"))
                .isVerified(true).build());
        return (String) login(rider.getEmail(), "Original123!").get("access_token");
    }

    private Map<String, String> contact(String phone) {
        return Map.of("name", "Ride contact", "relationship", "Friend", "phone_number", phone);
    }

    @Test void contactNumbersAreValidatedAndUniquePerRiderEvenForConcurrentCreates() {
        String path = "/api/v1/users/me/emergency-contacts";
        String token = contactTestToken();
        for (String bad : java.util.List.of("not-a-phone", "   ", "1234", "+91 987654321A", "+999123456789")) {
            var rejected = call(HttpMethod.POST, path, token, contact(bad));
            assertThat(rejected.getStatusCode()).isEqualTo(HttpStatus.BAD_REQUEST);
            assertThat(rejected.getBody().get("message").toString()).contains("phone_number");
        }

        var first = java.util.concurrent.CompletableFuture.supplyAsync(
                () -> call(HttpMethod.POST, path, token, contact("098765 43210")));
        var second = java.util.concurrent.CompletableFuture.supplyAsync(
                () -> call(HttpMethod.POST, path, token, contact(" +91 (98765) 43210 ")));
        var results = java.util.List.of(first.join(), second.join());
        assertThat(results).extracting(ResponseEntity::getStatusCode)
                .containsExactlyInAnyOrder(HttpStatus.OK, HttpStatus.CONFLICT);
        var saved = results.stream().filter(r -> r.getStatusCode().is2xxSuccessful()).findFirst().orElseThrow();
        assertThat(saved.getBody()).containsEntry("phone_number", "+919876543210");
        var other = call(HttpMethod.POST, path, token, contact("+44 20 7946 0958"));
        assertThat(other.getBody()).containsEntry("phone_number", "+442079460958");
        String updatePath = path + "/" + other.getBody().get("id");
        assertThat(call(HttpMethod.PUT, updatePath, token, contact("+91 98765 43210")).getStatusCode())
                .isEqualTo(HttpStatus.CONFLICT);
        assertThat(call(HttpMethod.PUT, updatePath, token, contact("invalid")).getStatusCode())
                .isEqualTo(HttpStatus.BAD_REQUEST);

        var headers = new HttpHeaders();
        headers.setBearerAuth(token);
        var loaded = http.exchange(path, HttpMethod.GET, new HttpEntity<>(headers), Map[].class);
        assertThat(loaded.getBody()).extracting(c -> c.get("phone_number"))
                .containsExactlyInAnyOrder("+919876543210", "+442079460958");
        assertThat(call(HttpMethod.POST, path, contactTestToken(), contact("9876543210")).getStatusCode())
                .isEqualTo(HttpStatus.OK);
    }

    @Test void profilePhoneCanBeNormalizedOmittedAndCleared() {
        String token = contactTestToken();
        String path = "/api/v1/users/me";
        var saved = call(HttpMethod.PATCH, path, token, Map.of("phone_number", "(98765) 43210"));
        assertThat(saved.getBody()).containsEntry("phone_number", "+919876543210");
        var invalid = call(HttpMethod.PATCH, path, token, Map.of("phone_number", "not-a-phone"));
        assertThat(invalid.getStatusCode()).isEqualTo(HttpStatus.BAD_REQUEST);
        assertThat(invalid.getBody().get("message").toString()).contains("phone_number");
        assertThat(call(HttpMethod.PATCH, path, token, Map.of("full_name", "Updated")).getBody())
                .containsEntry("phone_number", "+919876543210");
        assertThat(call(HttpMethod.PATCH, path, token, java.util.Collections.singletonMap("phone_number", null)).getBody())
                .containsEntry("phone_number", null);
    }

    @Test void passwordChangeRejectsBadInputChangesLoginAndRevokesRefreshSessions() {
        var user=users.save(User.builder().email(UUID.randomUUID()+"@example.com").fullName("Password Rider").hashedPassword(passwords.encode("Original123!")).isVerified(true).build());
        var one=login(user.getEmail(),"Original123!"); var two=login(user.getEmail(),"Original123!");
        String token=(String)one.get("access_token");
        String path="/api/v1/users/me/change-password";
        for (var body : java.util.List.of(Map.of("current_password","wrong","new_password","Updated123!"),Map.of("current_password","Original123!","new_password","short"),Map.of("current_password","Original123!","new_password","Original123!"),Map.of("current_password","Original123!","new_password","é".repeat(37)))) {
            assertThat(call(HttpMethod.POST,path,token,body).getStatusCode()).isEqualTo(HttpStatus.BAD_REQUEST);
        }
        assertThat(call(HttpMethod.POST,path,token,Map.of("current_password","Original123!","new_password","Updated123!")).getStatusCode()).isEqualTo(HttpStatus.OK);
        assertThat(call(HttpMethod.POST,"/api/v1/auth/login",null,Map.of("email",user.getEmail(),"password","Original123!")).getStatusCode().value()).isIn(400,401,403);
        login(user.getEmail(),"Updated123!");
        for(var session:java.util.List.of(one,two)) assertThat(call(HttpMethod.POST,"/api/v1/auth/refresh",null,Map.of("refresh_token",session.get("refresh_token"))).getStatusCode()).isEqualTo(HttpStatus.UNAUTHORIZED);
        assertThat(passwords.matches("Updated123!",users.findById(user.getId()).orElseThrow().getHashedPassword())).isTrue();
    }
}
