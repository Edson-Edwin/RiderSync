package com.ridersync.rental.controller;

import com.ridersync.rental.service.FleetAvailabilityService;
import com.ridersync.rental.service.FleetAvailabilityService.Availability;
import com.ridersync.rental.service.FleetAvailabilityService.BlockInput;
import com.ridersync.rental.service.FleetAvailabilityService.Page;
import com.ridersync.rental.service.FleetAvailabilityService.ScheduleConflict;
import java.time.Instant;
import java.util.Map;
import java.util.UUID;
import org.springframework.http.CacheControl;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.Authentication;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api/v1/rent")
public class FleetAvailabilityController {
    private final FleetAvailabilityService fleet;
    public FleetAvailabilityController(FleetAvailabilityService fleet) {this.fleet = fleet;}

    @GetMapping("/bikes/{unit}/availability")
    public ResponseEntity<Availability> available(@PathVariable UUID unit, @RequestParam Instant startTime, @RequestParam Instant endTime) {
        return fresh(fleet.check(unit,startTime,endTime));
    }

    @GetMapping("/owner/bikes/{unit}/blocks")
    public ResponseEntity<Page> blocks(Authentication auth,@PathVariable UUID unit,@RequestParam(defaultValue="0") int page) {
        return fresh(fleet.list(owner(auth),unit,page));
    }

    @GetMapping("/owner/bikes/{unit}/blocks/history")
    public ResponseEntity<Page> history(Authentication auth,@PathVariable UUID unit,@RequestParam(defaultValue="0") int page) {
        return fresh(fleet.history(owner(auth),unit,page));
    }

    @GetMapping("/owner/calendar/blocks")
    public ResponseEntity<Page> calendar(Authentication auth,@RequestParam Instant startTime,@RequestParam Instant endTime,
                                         @RequestParam(defaultValue="0") int page) {
        return fresh(fleet.calendar(owner(auth),startTime,endTime,page));
    }

    @PutMapping("/owner/bikes/{unit}/blocks/{id}")
    public ResponseEntity<Void> save(Authentication auth,@PathVariable UUID unit,@PathVariable UUID id,@RequestBody BlockInput input) {
        fleet.save(owner(auth),unit,id,input);
        return ResponseEntity.noContent().cacheControl(CacheControl.noStore()).build();
    }

    @DeleteMapping("/owner/bikes/{unit}/blocks/{id}")
    public ResponseEntity<Void> remove(Authentication auth,@PathVariable UUID unit,@PathVariable UUID id,@RequestParam long expectedRevision) {
        fleet.remove(owner(auth),unit,id,expectedRevision);
        return ResponseEntity.noContent().cacheControl(CacheControl.noStore()).build();
    }

    @ExceptionHandler(ScheduleConflict.class)
    public ResponseEntity<Map<String,Object>> conflict(ScheduleConflict conflict) {
        return ResponseEntity.status(409).cacheControl(CacheControl.noStore()).body(Map.of(
                "message",conflict.getMessage(),"code",conflict.code,"conflicts",conflict.conflicts,"hasMore",conflict.hasMore));
    }
    private static UUID owner(Authentication auth) {return UUID.fromString(auth.getName());}
    private static <T> ResponseEntity<T> fresh(T value) {return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(value);}
}
