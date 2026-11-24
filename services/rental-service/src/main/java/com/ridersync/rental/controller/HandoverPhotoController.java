package com.ridersync.rental.controller;

import com.fasterxml.jackson.core.JsonFactory;
import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.core.JsonToken;
import com.ridersync.rental.service.HandoverImage;
import com.ridersync.rental.service.HandoverPhotoService;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import java.io.IOException;
import java.io.InputStream;
import java.util.UUID;
import java.util.concurrent.Semaphore;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.security.core.Authentication;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.server.ResponseStatusException;

@RestController
@RequestMapping("/api/v1/rent/bookings/{bookingId}/handover/{stage}/photos")
public class HandoverPhotoController {
    private static final int MAX_BODY = 4*((HandoverImage.MAX_BYTES+2)/3)+512;
    private static final JsonFactory JSON = new JsonFactory();
    private final HandoverPhotoService photos;
    private final Semaphore uploads = new Semaphore(1);

    public HandoverPhotoController(HandoverPhotoService photos) { this.photos = photos; }

    @ModelAttribute
    public void privateResponse(HttpServletResponse response) {
        response.setHeader("Cache-Control","private, no-store");
        response.setHeader("X-Content-Type-Options","nosniff");
    }

    private static UUID actor(Authentication auth) { return UUID.fromString(auth.getName()); }
    private static boolean admin(Authentication auth) {
        return auth.getAuthorities().stream().anyMatch(a->a.getAuthority().equals("ROLE_ADMIN"));
    }

    record Upload(UUID id, String data) {
        @Override public String toString() { return "Private upload " + id; }
    }
    private static ResponseStatusException invalid() {
        return new ResponseStatusException(HttpStatus.BAD_REQUEST,"Supply a photo ID and a base64 JPEG or PNG.");
    }
    static Upload readUpload(long length, InputStream input) throws IOException {
        if (length>MAX_BODY) throw tooLarge();
        byte[] body = input.readNBytes(MAX_BODY+1);
        if (body.length>MAX_BODY) throw tooLarge();
        // Read only the two known string fields, including on chunked requests.
        try (var parser=JSON.createParser(body)) {
            if (parser.nextToken()!=JsonToken.START_OBJECT) throw invalid();
            UUID id=null;
            String data=null;
            while (parser.nextToken()==JsonToken.FIELD_NAME) {
                String key=parser.currentName();
                if (parser.nextToken()!=JsonToken.VALUE_STRING) throw invalid();
                if ("id".equals(key) && id==null) {
                    String value=parser.getText();
                    id=UUID.fromString(value);
                    if (!id.toString().equalsIgnoreCase(value)) throw invalid();
                } else if ("data".equals(key) && data==null) data=parser.getText();
                else throw invalid();
            }
            if (parser.currentToken()!=JsonToken.END_OBJECT || parser.nextToken()!=null || id==null || data==null) throw invalid();
            return new Upload(id,data);
        } catch (JsonProcessingException | IllegalArgumentException e) {
            throw invalid();
        }
    }

    private static ResponseStatusException tooLarge() {
        return new ResponseStatusException(HttpStatus.PAYLOAD_TOO_LARGE,"Choose a JPEG or PNG photo of at most 1 MiB.");
    }

    @PostMapping(consumes=MediaType.APPLICATION_JSON_VALUE)
    public HandoverPhotoService.Metadata stage(@PathVariable UUID bookingId, @PathVariable String stage,
            Authentication auth, HttpServletRequest request) throws IOException {
        UUID actor=actor(auth);
        photos.requireUploader(bookingId,stage,actor);
        if (!uploads.tryAcquire()) throw new ResponseStatusException(HttpStatus.TOO_MANY_REQUESTS,"Another photo is processing. Retry in a moment.");
        try {
            Upload upload=readUpload(request.getContentLengthLong(),request.getInputStream());
            return photos.store(bookingId,stage,actor,upload.id(),HandoverImage.fromBase64(upload.data()));
        } finally { uploads.release(); }
    }

    @GetMapping
    public HandoverPhotoService.Photos list(@PathVariable UUID bookingId,@PathVariable String stage,Authentication auth) {
        return photos.list(bookingId,stage,actor(auth),admin(auth));
    }

    @GetMapping("/{id}")
    public HandoverPhotoService.Photo get(@PathVariable UUID bookingId,@PathVariable String stage,@PathVariable UUID id,Authentication auth) {
        return photos.get(bookingId,stage,actor(auth),admin(auth),id);
    }

    @DeleteMapping("/{id}")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    public void deleteDraft(@PathVariable UUID bookingId,@PathVariable String stage,@PathVariable UUID id,Authentication auth) {
        photos.deleteDraft(bookingId,stage,actor(auth),id);
    }
}
