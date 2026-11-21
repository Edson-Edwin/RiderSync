package com.ridersync.rides.controller;

import com.ridersync.rides.service.RideBikeChoiceService;
import java.util.UUID;
import org.springframework.http.CacheControl;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api/v1/rides/{ride}")
public class RideBikeChoiceController {
    private final RideBikeChoiceService choices;
    public RideBikeChoiceController(RideBikeChoiceService choices) { this.choices=choices; }

    @GetMapping("/bike-choice")
    public ResponseEntity<RideBikeChoiceService.Mine> mine(@PathVariable UUID ride,@AuthenticationPrincipal UUID rider) {
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(choices.mine(ride,rider));
    }
    @PutMapping("/bike-choice")
    public ResponseEntity<Void> save(@PathVariable UUID ride,@AuthenticationPrincipal UUID rider,@RequestBody RideBikeChoiceService.Edit edit) {
        choices.save(ride,rider,edit);
        return ResponseEntity.noContent().cacheControl(CacheControl.noStore()).build();
    }
    @GetMapping("/shared-bikes")
    public ResponseEntity<RideBikeChoiceService.SharedPage> shared(@PathVariable UUID ride,@AuthenticationPrincipal UUID rider,
                                                               @RequestParam(defaultValue="0") int page) {
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(choices.shared(ride,rider,page));
    }
}
