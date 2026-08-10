package com.ridersync.auth.service;

import com.ridersync.auth.dto.AuthDto;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import static org.junit.jupiter.api.Assertions.*;

public class AuthServiceTest {

    @Test
    @DisplayName("Should correctly map and validate RegisterRequest fields")
    public void testRegisterRequestDTO() {
        AuthDto.RegisterRequest req = new AuthDto.RegisterRequest(
            "rider.india@example.com",
            "Pass123!",
            "Vikram Singh",
            "9876543210"
        );

        assertEquals("rider.india@example.com", req.getEmail());
        assertEquals("Vikram Singh", req.getFullName());
        assertEquals("9876543210", req.getPhoneNumber());
    }

    @Test
    @DisplayName("Should correctly construct EmergencyContactRequest for National SOS Hotline")
    public void testEmergencyContactRequestDTO() {
        AuthDto.EmergencyContactRequest contact = new AuthDto.EmergencyContactRequest(
            "National Emergency Helpline",
            "Official NERS",
            "112"
        );

        assertEquals("National Emergency Helpline", contact.getName());
        assertEquals("112", contact.getPhoneNumber());
    }
}
