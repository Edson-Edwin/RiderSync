package com.ridersync.auth.service;

import com.fasterxml.jackson.databind.ObjectMapper;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpMethod;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.test.util.ReflectionTestUtils;
import org.springframework.test.web.client.MockRestServiceServer;
import org.springframework.web.client.RestTemplate;
import static org.junit.jupiter.api.Assertions.*;
import static org.springframework.test.web.client.match.MockRestRequestMatchers.*;
import static org.springframework.test.web.client.response.MockRestResponseCreators.*;

class RenderEmailDeliveryTest {
    @Test void deletionEmailUsesTheCapturedAddressAndDoesNotRequireAnOtpOrExistingAccount() throws Exception {
        var delivery=delivery("key","sender@example.com","https://email.example/send");
        var server=MockRestServiceServer.bindTo((RestTemplate)ReflectionTestUtils.getField(delivery,"client")).build();
        var id=UUID.randomUUID(); assertTrue(delivery.supports("account.deleted"));
        server.expect(requestTo("https://email.example/send"))
                .andExpect(jsonPath("$.to[0].email").value("deleted@example.com"))
                .andExpect(jsonPath("$.subject").value("Your RiderSync account was deleted by an administrator"))
                .andExpect(jsonPath("$.headers.idempotencyKey").value(id.toString()))
                .andExpect(jsonPath("$.textContent").value(org.hamcrest.Matchers.containsString("A RiderSync administrator has deleted your account.")))
                .andRespond(withSuccess("{\"messageId\":\"accepted\"}",MediaType.APPLICATION_JSON));
        delivery.send(id,"account.deleted","{\"email\":\"deleted@example.com\",\"deletedBy\":\"ADMIN\"}");
        server.verify(); org.mockito.Mockito.verify(tokens,org.mockito.Mockito.never()).findByEmail("deleted@example.com");
    }
    private final com.ridersync.auth.repository.OtpTokenRepository tokens = org.mockito.Mockito.mock(com.ridersync.auth.repository.OtpTokenRepository.class);
    private final org.springframework.security.crypto.password.PasswordEncoder passwords = new org.springframework.security.crypto.bcrypt.BCryptPasswordEncoder(4);

    private RenderEmailDelivery delivery(String key, String sender, String endpoint) {
        var token = new com.ridersync.auth.domain.OtpToken("user@example.com", passwords.encode("123456"), java.time.ZonedDateTime.now().plusMinutes(10));
        org.mockito.Mockito.when(tokens.findByEmail("user@example.com")).thenReturn(java.util.Optional.of(token));
        return new RenderEmailDelivery(new ObjectMapper(), key, sender, endpoint, tokens, passwords);
    }

    @Test
    void supersededAndConsumedCodesNeverReachTheProvider() throws Exception {
        RenderEmailDelivery delivery = delivery("key", "sender@example.com", "https://email.example/send");
        MockRestServiceServer server = MockRestServiceServer.bindTo((RestTemplate) ReflectionTestUtils.getField(delivery, "client")).build();
        delivery.send(UUID.randomUUID(), "otp.requested", "{\"email\":\"user@example.com\",\"otp\":\"654321\"}");
        org.mockito.Mockito.when(tokens.findByEmail("user@example.com")).thenReturn(java.util.Optional.empty());
        delivery.send(UUID.randomUUID(), "otp.requested", "{\"email\":\"user@example.com\",\"otp\":\"123456\"}");
        server.verify();
    }

    @Test
    void sendsOtpOverHttpsAndRetainsFailuresForOutboxRetry() throws Exception {
        RenderEmailDelivery delivery = delivery("test-key", "verified@example.com", "https://email.example/send");
        RestTemplate client = (RestTemplate) ReflectionTestUtils.getField(delivery, "client");
        MockRestServiceServer server = MockRestServiceServer.bindTo(client).build();
        UUID id = UUID.randomUUID();
        server.expect(requestTo("https://email.example/send")).andExpect(method(HttpMethod.POST))
                .andExpect(header("api-key", "test-key"))
                .andExpect(jsonPath("$.to[0].email").value("user@example.com"))
                .andExpect(jsonPath("$.headers.idempotencyKey").value(id.toString()))
                .andExpect(jsonPath("$.textContent").value("Your verification code is: 123456\nIt expires in 10 minutes."))
                .andRespond(withSuccess("{\"messageId\":\"accepted\"}", MediaType.APPLICATION_JSON));
        delivery.send(id, "otp.requested", "{\"email\":\"user@example.com\",\"otp\":\"123456\"}");
        server.verify();
        server.reset();
        server.expect(requestTo("https://email.example/send"))
                .andRespond(withStatus(HttpStatus.TOO_MANY_REQUESTS).body("sensitive provider response"));
        Exception failure = assertThrows(IllegalStateException.class, () -> delivery.send(id,
                "password.reset.requested", "{\"email\":\"user@example.com\",\"resetToken\":\"reset-token\"}"));
        assertFalse(failure.getMessage().contains("sensitive"));
        server.verify();
    }
    @Test
    void expiredCredentialsAreNotSent() throws Exception {
        RenderEmailDelivery delivery = delivery("key", "sender@example.com", "https://email.example/send");
        MockRestServiceServer server = MockRestServiceServer.bindTo((RestTemplate) ReflectionTestUtils.getField(delivery, "client")).build();
        delivery.send(UUID.randomUUID(), "otp.requested", "{\"email\":\"rider@example.com\",\"otp\":\"123456\",\"expiresAt\":\"2000-01-01T00:00:00Z\"}");
        server.verify();
    }

    @Test
    void providerPermissionAndIpFailuresHaveSafeActionableDiagnostics() {
        for (String[] scenario : new String[][] {
                {"permission_denied", "api key secret-value is not authorized for resource smtp", "transactional email sending access"},
                {"unauthorized", "unrecognised IP address 192.0.2.5 secret-value", "Authorized IPs"},
                {"unexpected", "private-user@example.com secret-value", "Brevo access denied"}}) {
            RenderEmailDelivery delivery = delivery("secret-value", "sender@example.com", "https://email.example/send");
            MockRestServiceServer server = MockRestServiceServer.bindTo((RestTemplate) ReflectionTestUtils.getField(delivery, "client")).build();
            server.expect(requestTo("https://email.example/send"))
                    .andRespond(withStatus(HttpStatus.FORBIDDEN).contentType(MediaType.APPLICATION_JSON)
                            .body("{\"code\":\"" + scenario[0] + "\",\"message\":\"" + scenario[1] + "\"}"));
            Exception failure = assertThrows(IllegalStateException.class, () -> delivery.send(UUID.randomUUID(),
                    "otp.requested", "{\"email\":\"user@example.com\",\"otp\":\"123456\"}"));
            assertTrue(failure.getMessage().contains(scenario[2]));
            assertFalse(failure.getMessage().contains("secret-value"));
            assertFalse(failure.getMessage().contains("192.0.2.5"));
            assertFalse(failure.getMessage().contains("private-user"));
            assertNull(failure.getCause());
            server.verify();
        }
    }
}
