package com.ridersync.auth.security;

import org.junit.jupiter.api.Test;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.mock.web.MockHttpServletResponse;
import static org.junit.jupiter.api.Assertions.*;

class InternalServiceFilterTest {
    @Test
    void protectsPublicInternalLookupButAllowsHealthAndValidServiceToken() throws Exception {
        String token = "test-internal-token-with-at-least-32-characters";
        InternalServiceFilter filter = new InternalServiceFilter(token);
        MockHttpServletRequest request = new MockHttpServletRequest("GET", "/api/v1/internal/users/by-email");
        MockHttpServletResponse response = new MockHttpServletResponse();
        filter.doFilter(request, response, (req, res) -> fail("Anonymous internal lookup must be rejected"));
        assertEquals(401, response.getStatus());
        request = new MockHttpServletRequest("GET", "/api/v1/internal/users/batch");
        request.addHeader("X-Service-Token", token);
        response = new MockHttpServletResponse();
        filter.doFilter(request, response, (req, res) -> res.getWriter().write("allowed"));
        assertEquals("allowed", response.getContentAsString());
        request = new MockHttpServletRequest("GET", "/health");
        response = new MockHttpServletResponse();
        filter.doFilter(request, response, (req, res) -> res.getWriter().write("healthy"));
        assertEquals("healthy", response.getContentAsString());
    }
}
