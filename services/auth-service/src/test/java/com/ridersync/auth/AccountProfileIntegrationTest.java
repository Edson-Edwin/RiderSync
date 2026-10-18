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
