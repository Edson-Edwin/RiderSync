package com.ridersync.rental.controller;

import com.ridersync.rental.service.HandoverService;
import com.ridersync.rental.service.HandoverService.CaseInput;
import com.ridersync.rental.service.HandoverService.Checklist;
import com.ridersync.rental.service.HandoverService.Note;
import java.util.UUID;
import org.springframework.http.CacheControl;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.Authentication;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api/v1/rent")
public class HandoverController {
    private static final String HANDOVER = "/bookings/{booking}/handover";
    private static final String SUPPORT = "/admin/handover-disputes";
    private final HandoverService service;

    public HandoverController(HandoverService service) { this.service = service; }

    private static UUID actor(Authentication auth) { return UUID.fromString(auth.getName()); }
    private static boolean admin(Authentication auth) {
        return auth.getAuthorities().stream().anyMatch(a -> a.getAuthority().equals("ROLE_ADMIN"));
    }
    private ResponseEntity<Void> saved() { return ResponseEntity.noContent().cacheControl(CacheControl.noStore()).build(); }

    @GetMapping(HANDOVER)
    public ResponseEntity<HandoverService.Summary> evidence(@PathVariable UUID booking, Authentication auth) {
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(service.summary(booking,actor(auth),admin(auth)));
    }

    @PutMapping(HANDOVER+"/{stage}/revisions/{revision}")
    public ResponseEntity<Void> submit(@PathVariable UUID booking,@PathVariable String stage,@PathVariable int revision,
                                       @RequestBody Checklist input,Authentication auth) {
        service.submit(booking,actor(auth),stage,revision,input);
        return saved();
    }

    @PostMapping(HANDOVER+"/{stage}/revisions/{revision}/acknowledge")
    public ResponseEntity<Void> acknowledge(@PathVariable UUID booking,@PathVariable String stage,@PathVariable int revision,
                                            Authentication auth) {
        service.acknowledge(booking,actor(auth),stage,revision);
        return saved();
    }

    @PutMapping(HANDOVER+"/dispute")
    public ResponseEntity<Void> open(@PathVariable UUID booking,@RequestBody CaseInput input,Authentication auth) {
        service.open(booking,actor(auth),input);
        return saved();
    }

    @PostMapping(HANDOVER+"/dispute/escalate")
    public ResponseEntity<Void> escalate(@PathVariable UUID booking,@RequestParam UUID caseId,@RequestBody Note input,Authentication auth) {
        service.escalate(booking,caseId,actor(auth),input);
        return saved();
    }

    @PutMapping(HANDOVER+"/dispute/responses/{id}")
    public ResponseEntity<Void> respond(@PathVariable UUID booking,@RequestParam UUID caseId,@PathVariable UUID id,@RequestBody Note input,Authentication auth) {
        service.respond(booking,caseId,actor(auth),admin(auth),id,input);
        return saved();
    }

    @GetMapping(SUPPORT)
    public ResponseEntity<HandoverService.Queue> queue(@RequestParam(defaultValue="0") int page,Authentication auth) {
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(service.queue(actor(auth),page));
    }

    @PostMapping(SUPPORT+"/{booking}/claim")
    public ResponseEntity<Void> claim(@PathVariable UUID booking,@RequestParam UUID caseId,Authentication auth) {
        service.claim(booking,caseId,actor(auth));
        return saved();
    }

    @PostMapping(SUPPORT+"/{booking}/resolve")
    public ResponseEntity<Void> resolve(@PathVariable UUID booking,@RequestParam UUID caseId,@RequestBody Note input,Authentication auth) {
        service.resolve(booking,caseId,actor(auth),input);
        return saved();
    }
}
