package com.ridersync.rides.controller;

import com.ridersync.rides.service.RideMemberViewService;
import com.ridersync.rides.service.RideMemberViewService.MemberView;
import java.util.UUID;
import org.springframework.http.CacheControl;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RestController;

@RestController
public class RideMemberViewController {
    private final RideMemberViewService views;

    public RideMemberViewController(RideMemberViewService views) {
        this.views = views;
    }

    @GetMapping("/api/v1/rides/{rideId}/member-view")
    public ResponseEntity<MemberView> read(@PathVariable UUID rideId, @AuthenticationPrincipal UUID viewer) {
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(views.read(rideId, viewer));
    }
}
