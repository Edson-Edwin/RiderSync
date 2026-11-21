package com.ridersync.rental.controller;

import java.io.ByteArrayInputStream;
import java.nio.charset.StandardCharsets;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.web.server.ResponseStatusException;
import static org.junit.jupiter.api.Assertions.*;

class HandoverPhotoRequestTest {
    private ByteArrayInputStream input(String text) {
        return new ByteArrayInputStream(text.getBytes(StandardCharsets.UTF_8));
    }

    @Test
    void boundedStreamingJsonRejectsChunkedOversizeDuplicatesAndTrailingObjects() throws Exception {
        UUID id=UUID.randomUUID();
        String json="{\"id\":\""+id+"\",\"data\":\"aA==\"}";
        assertEquals(id,HandoverPhotoController.readUpload(-1,input(json)).id());
        assertThrows(ResponseStatusException.class,()->HandoverPhotoController.readUpload(-1,input(json+"{}")));
        assertThrows(ResponseStatusException.class,()->HandoverPhotoController.readUpload(-1,input(json.replace("\"data\":","\"data\":\"wrong\",\"data\":"))));
        assertThrows(ResponseStatusException.class,()->HandoverPhotoController.readUpload(-1,input(json.replace("\"data\":","\"name\":"))));
        assertEquals(413,assertThrows(ResponseStatusException.class,()->HandoverPhotoController.readUpload(-1,
            new ByteArrayInputStream(new byte[1_399_000]))).getStatusCode().value());
        assertEquals(413,assertThrows(ResponseStatusException.class,()->HandoverPhotoController.readUpload(1_399_000,
            input(""))).getStatusCode().value());
    }
}
