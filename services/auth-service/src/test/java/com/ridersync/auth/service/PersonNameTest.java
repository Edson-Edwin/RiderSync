package com.ridersync.auth.service;

import static org.junit.jupiter.api.Assertions.*;

import com.ridersync.auth.dto.AuthDto;
import java.util.List;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpStatus;
import org.springframework.web.server.ResponseStatusException;

class PersonNameTest {
    @Test
    void preservesRealNamesAndDoesNotRequireASurnameOrMultipleLetters() {
        for (String name : List.of(
                "A", "അനു വർഗീസ്", "അവ്\u200D", "அருண்", "आर्या", "José D'Souza",
                "Jose\u0301 D’Souza", "Anne-Marie", "Anne\u2011Marie", "J. R. P.",
                "Rider \"Test\"", "راد‌نیا")) {
            assertEquals(name, PersonName.required(name));
        }
        assertEquals("José  D’Souza", PersonName.required(" \u00A0José\u202F D’Souza\u2002"));
    }

    @Test
    void rejectsControlsSpoofingCharactersAndOverlongNames() {
        String supplementary = "𐐀";
        assertEquals(supplementary.repeat(255), PersonName.required(supplementary.repeat(255)));
        for (String name : List.of(
                "", "\u00A0", "A\tB", "\nName", "Name\n", "A\u0007B", "A\u202EB",
                "\u200DName", "Name\u200D", "नाम\u200D\u200C", "123", "Rider 2", "' . -",
                "\u0301", "<script>", supplementary.repeat(256))) {
            assertInvalid(name);
        }
        assertInvalid(null);
    }

    @Test
    void unrelatedProfileUpdatesPreserveLegacyNames() {
        assertNull(PersonName.changed(null, "Rider 7"));
        assertNull(PersonName.changed("Rider 7", "Rider 7"));
        assertNull(PersonName.optional(" \u00A0"));
        assertEquals("அருண்", PersonName.changed(" அருண் ", "Rider 7"));
        assertEquals("अजय", PersonName.optional("अजय"));
        assertThrows(ResponseStatusException.class, () -> PersonName.changed("Rider 8", "Rider 7"));
    }

    @Test
    void invalidSelfRegistrationStopsBeforeCreatingAnOtpChallenge() {
        // An invalid name is rejected before any repository, provider or hashing interaction.
        var service = new AuthService(null, null, null, null, null, null, null, null, null, null);
        var request = new AuthDto.RegisterRequest("name@example.test", "password-123", "A\nB", null);
        var error = assertThrows(ResponseStatusException.class, () -> service.register(request, "test", "test"));
        assertEquals(HttpStatus.BAD_REQUEST, error.getStatusCode());
        assertTrue(error.getReason().startsWith("full_name:"));
    }

    private static void assertInvalid(String name) {
        var error = assertThrows(ResponseStatusException.class, () -> PersonName.required(name));
        assertEquals(HttpStatus.BAD_REQUEST, error.getStatusCode());
        assertTrue(error.getReason().startsWith("full_name:"));
    }
}
