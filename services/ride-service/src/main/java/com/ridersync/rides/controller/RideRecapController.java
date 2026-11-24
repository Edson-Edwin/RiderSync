package com.ridersync.rides.controller;

import com.fasterxml.jackson.databind.DeserializationFeature;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.ridersync.rides.service.RecapImage;
import com.ridersync.rides.service.RideRecapService;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import java.io.IOException;
import java.util.UUID;
import org.springframework.http.HttpStatus;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.server.ResponseStatusException;

@RestController
@RequestMapping("/api/v1/rides")
public class RideRecapController {
    private static final String ROOT="/{ride}/recap";
    private final RideRecapService service;
    private final ObjectMapper json;

    public RideRecapController(RideRecapService service,ObjectMapper json) {
        this.service=service;
        this.json=json;
    }
    public record Preparation(Boolean includeRoute,UUID revision) {}
    public record Decision(Boolean enabled,UUID revision) {}
    public record Arrival(Boolean reported) {}
    public record Photo(UUID revision,String image) {}
    public record Link(UUID token) {}

    @ModelAttribute
    void privateResponse(HttpServletResponse response) {
        response.setHeader("Cache-Control","private, no-store");
        response.setHeader("Referrer-Policy","no-referrer");
        response.setHeader("X-Robots-Tag","noindex, noarchive");
    }

    @GetMapping(ROOT)
    public RideRecapService.State state(@PathVariable UUID ride,@AuthenticationPrincipal UUID actor) {
        return service.state(ride,actor);
    }
    @GetMapping(ROOT+"/draft-template")
    public ObjectNode template(@PathVariable UUID ride,@AuthenticationPrincipal UUID actor) {
        return service.draftTemplate(ride,actor,json);
    }
    @PutMapping(ROOT+"/arrival") @ResponseStatus(HttpStatus.NO_CONTENT)
    public void arrival(@PathVariable UUID ride,@AuthenticationPrincipal UUID actor,@RequestBody Arrival input) {
        service.arrival(ride,actor,explicit(input.reported()));
    }
    @PutMapping(ROOT+"/prepare") @ResponseStatus(HttpStatus.NO_CONTENT)
    public void prepare(@PathVariable UUID ride,@AuthenticationPrincipal UUID actor,@RequestBody Preparation input) {
        service.prepare(ride,actor,explicit(input.includeRoute()),input.revision());
    }
    @PutMapping(ROOT+"/approval") @ResponseStatus(HttpStatus.NO_CONTENT)
    public void approval(@PathVariable UUID ride,@AuthenticationPrincipal UUID actor,@RequestBody Decision input) {
        service.approve(ride,actor,input.revision(),explicit(input.enabled()));
    }
    @PutMapping(ROOT+"/publication") @ResponseStatus(HttpStatus.NO_CONTENT)
    public void publish(@PathVariable UUID ride,@AuthenticationPrincipal UUID actor,@RequestBody Decision input) {
        service.publish(ride,actor,input.revision(),explicit(input.enabled()));
    }
    @PostMapping("/shared-recap")
    public RideRecapService.Preview readLink(@RequestBody Link link) { return service.shared(link.token()); }

    @PutMapping(ROOT+"/photos/{photo}") @ResponseStatus(HttpStatus.NO_CONTENT)
    public void photo(@PathVariable UUID ride,@PathVariable UUID photo,@AuthenticationPrincipal UUID actor,
                      HttpServletRequest request) throws IOException {
        int max=4*((RecapImage.MAX_BYTES+2)/3)+256;
        if(request.getContentLengthLong()>max) throw new ResponseStatusException(HttpStatus.PAYLOAD_TOO_LARGE);
        byte[] input=request.getInputStream().readNBytes(max+1);
        if(input.length>max) throw new ResponseStatusException(HttpStatus.PAYLOAD_TOO_LARGE);
        Photo value;
        try {
            value=json.readerFor(Photo.class).with(DeserializationFeature.FAIL_ON_TRAILING_TOKENS).readValue(input);
        } catch(com.fasterxml.jackson.core.JsonProcessingException invalid) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST,"Send a revision and photo.");
        }
        if(value==null) throw new ResponseStatusException(HttpStatus.BAD_REQUEST);
        service.putPhoto(ride,actor,photo,value.revision(),value.image());
    }
    @DeleteMapping(ROOT+"/photos/{photo}") @ResponseStatus(HttpStatus.NO_CONTENT)
    public void remove(@PathVariable UUID ride,@PathVariable UUID photo,@AuthenticationPrincipal UUID actor,
                       @RequestParam UUID revision) {service.removePhoto(ride,actor,photo,revision);}

    private static boolean explicit(Boolean choice) {
        if(choice==null) throw new ResponseStatusException(HttpStatus.BAD_REQUEST,"Choose an option.");
        return choice;
    }
}
