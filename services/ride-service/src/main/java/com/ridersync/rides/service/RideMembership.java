package com.ridersync.rides.service;

import com.ridersync.rides.client.AuthServiceClient;
import com.ridersync.rides.domain.Ride;
import com.ridersync.rides.domain.RideParticipant;
import com.ridersync.rides.dto.RideDto;
import com.ridersync.rides.event.RideEventPublisher;
import com.ridersync.rides.repository.RideLocationSnapshotRepository;
import com.ridersync.rides.repository.RideParticipantRepository;
import com.ridersync.rides.repository.RideRepository;

import org.springframework.http.HttpStatus;
import org.springframework.web.server.ResponseStatusException;

import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;
import java.util.stream.Collectors;

final class RideMembership {
    private final RideRepository rideRepository;
    private final RideParticipantRepository participantRepository;
    private final RideLocationSnapshotRepository locationSnapshotRepository;
    private final RideEventPublisher eventPublisher;
    private final AuthServiceClient authServiceClient;
    private final RideAccess access;
    private final RideViews views;
    private final Optional<RealtimeLocationAuthority> realtime;

    RideMembership(RideRepository rideRepository,
            RideParticipantRepository participantRepository,
            RideLocationSnapshotRepository locationSnapshotRepository,
            RideEventPublisher eventPublisher,
            AuthServiceClient authServiceClient,
            RideAccess access,
            RideViews views, Optional<RealtimeLocationAuthority> realtime) {
        this.realtime = realtime;
        this.rideRepository = rideRepository;
        this.participantRepository = participantRepository;
        this.locationSnapshotRepository = locationSnapshotRepository;
        this.eventPublisher = eventPublisher;
        this.authServiceClient = authServiceClient;
        this.access = access;
        this.views = views;
    }

    RideDto.ParticipantResponse joinRide(UUID rideId, UUID userId) {
        Ride ride = rideRepository.findForUpdate(rideId)
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "Ride not found"));

        if (!"PLANNED".equalsIgnoreCase(ride.getStatus()) && !"PUBLISHED".equalsIgnoreCase(ride.getStatus())) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "Ride is no longer accepting new members");
        }

        Optional<RideParticipant> existingParticipant = participantRepository.findByRideIdAndUserId(rideId, userId);
        if (existingParticipant.isPresent() && "ACCEPTED".equalsIgnoreCase(existingParticipant.get().getStatus())) {
            return views.mapToParticipantResponse(existingParticipant.get());
        }
        if (!"PUBLIC".equals(ride.getPrivacy())) {
            throw new ResponseStatusException(HttpStatus.FORBIDDEN, "Use the private ride code or accept your invitation to join");
        }
        return requestSeat(ride,userId,existingParticipant);
    }

    private RideDto.ParticipantResponse requestSeat(Ride ride, UUID user, Optional<RideParticipant> existing) {
        if (existing.isPresent()) {
            if (List.of("ACCEPTED","REQUESTED","WAITLISTED").contains(existing.get().getStatus())) {
                return views.mapToParticipantResponse(existing.get());
            }
            throw new ResponseStatusException(HttpStatus.CONFLICT, "Respond to the invitation or ask the organizer to review your membership.");
        }
        boolean owner = RideAccess.isCreator(ride,user);
        boolean needsApproval = "APPROVAL_REQUIRED".equals(ride.getBriefing().getApprovalPolicy());
        String status = owner ? "ACCEPTED" : needsApproval ? "REQUESTED" : availableSeatStatus(ride);
        RideParticipant participant = RideParticipant.builder().rideId(ride.getId()).userId(user)
                .role(owner ? "LEADER" : "RIDER").status(status).build();
        participant = participantRepository.save(participant);
        if ("ACCEPTED".equals(status)) eventPublisher.publishParticipantJoined(ride.getId(),user);
        return views.mapToParticipantResponse(participant);
    }

    private String availableSeatStatus(Ride ride) {
        Integer cap = ride.getBriefing().getParticipantCap();
        if (cap != null && participantRepository.countByRideId(ride.getId()) >= cap) return "WAITLISTED";
        return "ACCEPTED";
    }

    private void revokeTracking(UUID rideId, UUID userId) {
        // A repeated leave or a removal for an unknown UUID must not grow the fence set.
        if (realtime.isPresent() && participantRepository.findByRideIdAndUserId(rideId, userId)
                .filter(p -> "ACCEPTED".equalsIgnoreCase(p.getStatus())).isPresent()) {
            realtime.get().revoke(rideId, userId);
        }
    }

    void leaveRide(UUID rideId, UUID userId) {
        rideRepository.lockMembershipChanges(rideId, userId);
        Ride ride = rideRepository.findById(rideId)
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "Ride not found"));

        if (RideAccess.isCreator(ride, userId)) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Transfer ownership before leaving this ride.");
        }

        revokeTracking(rideId, userId);
        participantRepository.deleteByRideIdAndUserId(rideId, userId);
        locationSnapshotRepository.deleteByRideIdAndUserId(rideId, userId);
    }

    List<RideDto.ParticipantResponse> getRideParticipants(UUID rideId, UUID viewer) {
        return enrichProfiles(visibleRoster(rideId, viewer), true, authServiceClient::getUsersBatch);
    }

    List<RideDto.ParticipantResponse> visibleRoster(UUID rideId, UUID viewer) {
        var membership = rideRepository.findMembership(rideId, viewer)
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND,"Ride not found"));
        boolean owner = viewer.equals(membership.getCreatorId());
        boolean accepted = "ACCEPTED".equals(membership.getStatus());
        if (!owner && !accepted && !"PUBLIC".equals(membership.getPrivacy())) throw new ResponseStatusException(HttpStatus.FORBIDDEN,"Only accepted members can see this private roster.");
        return roster(rideId, owner || (accepted && "CO_LEADER".equals(membership.getRole())));
    }

    List<RideDto.ParticipantResponse> getRideParticipants(UUID rideId) {
        return enrichProfiles(roster(rideId, false), true, authServiceClient::getUsersBatch);
    }

    private List<RideDto.ParticipantResponse> roster(UUID rideId, boolean includePending) {
        Ride ride = rideRepository.findById(rideId).orElse(null);
        List<RideParticipant> participants = new java.util.ArrayList<>(participantRepository.findByRideId(rideId));
        if (!includePending) participants.removeIf(person -> !"ACCEPTED".equals(person.getStatus()));

        if (ride != null && ride.getCreatorId() != null) {
            boolean creatorExists = participants.stream()
                .anyMatch(p -> p.getUserId().equals(ride.getCreatorId()));
            if (!creatorExists) {
                RideParticipant creator = RideParticipant.builder()
                    .rideId(rideId)
                    .userId(ride.getCreatorId())
                    .role("LEADER")
                    .status("ACCEPTED")
                    .joinedAt(ride.getCreatedAt())
                    .build();
                creator.setId(UUID.randomUUID()); // Give it a dummy ID for response mapping
                participants.add(creator);
            }
        }

        return participants.stream().map(views::mapToParticipantResponse).toList();
    }

    List<RideDto.ParticipantResponse> enrichMapProfiles(List<RideDto.ParticipantResponse> roster, boolean includeAvatars) {
        return enrichProfiles(roster, includeAvatars, authServiceClient::getUsersBatchForMap);
    }

    private List<RideDto.ParticipantResponse> enrichProfiles(List<RideDto.ParticipantResponse> participants,
            boolean includeAvatars, java.util.function.Function<List<UUID>, List<Map<String, Object>>> fetchProfiles) {
        List<UUID> userIds = participants.stream().map(RideDto.ParticipantResponse::getUserId).toList();
        List<Map<String, Object>> users = fetchProfiles.apply(userIds);
        Map<UUID, Map<String, Object>> byId = new java.util.HashMap<>();
        for (var profile : users) {
            if (profile.get("id") != null) byId.put(UUID.fromString(profile.get("id").toString()), profile);
        }
        for (var person : participants) {
            var profile = byId.getOrDefault(person.getUserId(), Map.of());
            var name = profile.get("fullName") != null ? profile.get("fullName") : profile.get("full_name");
            person.setFullName(name == null ? "Unknown" : name.toString());
            if (includeAvatars) {
                var avatar = profile.get("avatar_url") != null ? profile.get("avatar_url") : profile.get("avatarUrl");
                person.setAvatarUrl(avatar == null ? null : avatar.toString());
            }
        }
        return participants;
    }

    RideDto.ParticipantResponse inviteUser(UUID rideId, UUID inviterId, String email) {
        rideRepository.lockMembershipChanges(rideId, inviterId);
        Ride ride = rideRepository.findById(rideId)
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "Ride not found"));
        access.ensureLeaderAccess(ride, inviterId);

        Map<String, Object> user = authServiceClient.getUserByEmail(email);
        if (user == null || user.get("id") == null) {
            throw new ResponseStatusException(HttpStatus.NOT_FOUND, "User not found");
        }
        UUID inviteeId = UUID.fromString(user.get("id").toString());

        Optional<RideParticipant> existing = participantRepository.findByRideIdAndUserId(rideId, inviteeId);
        if (existing.isPresent()) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "User is already invited or a member");
        }

        RideParticipant participant = RideParticipant.builder()
                .rideId(rideId)
                .userId(inviteeId)
                .role("RIDER")
                .status("INVITED")
                .build();
        participant = participantRepository.save(participant);
        return views.mapToParticipantResponse(participant);
    }

    List<RideDto.InvitationResponse> getMyInvitations(UUID userId) {
        List<RideParticipant> invitations = participantRepository.findByUserId(userId).stream()
                .filter(p -> List.of("INVITED","REQUESTED","WAITLISTED").contains(p.getStatus()))
                .collect(Collectors.toList());

        if (invitations.isEmpty()) return Collections.emptyList();

        List<UUID> rideIds = invitations.stream().map(RideParticipant::getRideId).collect(Collectors.toList());
        Map<UUID, Ride> rides = rideRepository.findAllById(rideIds).stream()
                .collect(Collectors.toMap(Ride::getId, r -> r));

        Map<UUID,Long> positions = participantRepository.waitingPositions(userId).stream()
                .collect(Collectors.toMap(row -> (UUID) row[0],row -> ((Number) row[1]).longValue()));
        return invitations.stream().map(p -> {
            Ride ride = rides.get(p.getRideId());
            String rideTitle = ride != null ? ride.getTitle() : "Unknown Ride";
            var item = new RideDto.InvitationResponse(p.getId(), p.getRideId(), rideTitle, "Ride Leader", p.getStatus(), p.getJoinedAt());
            item.setQueuePosition(positions.get(p.getRideId()));
            return item;
        }).collect(Collectors.toList());
    }

    RideDto.RideMembershipResponse getMembership(UUID rideId, UUID userId) {
        var membership = rideRepository.findMembership(rideId, userId)
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "Ride not found"));
        if (membership.getUserId() != null) {
            boolean accepted = "ACCEPTED".equalsIgnoreCase(membership.getStatus());
            var result = new RideDto.RideMembershipResponse(rideId, userId, membership.getRole(), membership.getStatus(), accepted);
            if ("WAITLISTED".equals(membership.getStatus())) result.setQueuePosition(participantRepository.queuePosition(rideId,userId));
            return result;
        }
        if (userId != null && userId.equals(membership.getCreatorId())) return new RideDto.RideMembershipResponse(rideId, userId, "CREATOR", "ACCEPTED", true);
        return new RideDto.RideMembershipResponse(rideId, userId, "GUEST", "NOT_MEMBER", false);
    }

    boolean isRideMember(UUID rideId, UUID userId) {
        if (userId == null) {
            return false;
        }
        Ride ride = rideRepository.findById(rideId).orElse(null);
        if (ride != null && RideAccess.isCreator(ride, userId)) {
            return true;
        }
        return participantRepository.findByRideIdAndUserId(rideId, userId)
                .filter(p -> "ACCEPTED".equalsIgnoreCase(p.getStatus()))
                .isPresent();
    }

    List<UUID> trackingMembers(UUID rideId, UUID viewer) {
        var membership=rideRepository.findMembership(rideId,viewer)
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND,"Ride not found"));
        boolean creator=viewer != null && viewer.equals(membership.getCreatorId());
        if (!creator && (membership.getUserId()==null || !"ACCEPTED".equalsIgnoreCase(membership.getStatus())))
            throw new ResponseStatusException(HttpStatus.FORBIDDEN, "Accepted ride membership required");
        var ids = new java.util.HashSet<>(participantRepository.trackingRiderIds(rideId));
        if (membership.getCreatorId()!=null) ids.add(membership.getCreatorId());
        return ids.stream().sorted().toList();
    }

    RideDto.ParticipantResponse acceptParticipant(UUID rideId, UUID requesterId, UUID participantUserId) {
        rideRepository.lockMembershipChanges(rideId, requesterId);
        Ride ride = rideRepository.findById(rideId)
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "Ride not found"));

        if (!requesterId.equals(participantUserId)) {
            access.ensureLeaderAccess(ride, requesterId);
        }

        RideParticipant participant = participantRepository.findForUpdate(rideId, participantUserId)
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "Participant not found in this ride"));

        if (!List.of("PLANNED", "PUBLISHED").contains(ride.getStatus())) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "Ride is no longer accepting members");
        }
        if ("REQUESTED".equals(participant.getStatus())) {
            access.ensureLeaderAccess(ride,requesterId);
        } else if (!"INVITED".equals(participant.getStatus())) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "An outstanding invitation or request is required");
        }
        participant.setStatus(availableSeatStatus(ride));
        participant.setRole("RIDER");
        participant = participantRepository.save(participant);
        if ("ACCEPTED".equals(participant.getStatus())) eventPublisher.publishParticipantJoined(rideId,participantUserId);
        return views.mapToParticipantResponse(participant);
    }

    RideDto.ParticipantResponse rejectParticipant(UUID rideId, UUID requesterId, UUID participantUserId) {
        rideRepository.lockMembershipChanges(rideId, requesterId);
        Ride ride = rideRepository.findById(rideId)
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "Ride not found"));

        if (!requesterId.equals(participantUserId)) {
            access.ensureLeaderAccess(ride, requesterId);
        }

        RideParticipant participant = participantRepository.findByRideIdAndUserId(rideId, participantUserId)
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "Participant not found in this ride"));

        if (List.of("REQUESTED","WAITLISTED").contains(participant.getStatus())) {
            access.ensureLeaderAccess(ride,requesterId);
        } else if (!"INVITED".equals(participant.getStatus())) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "An outstanding invitation or request is required");
        }
        participant.setStatus("REJECTED");
        participant = participantRepository.save(participant);
        return views.mapToParticipantResponse(participant);
    }

    void removeParticipant(UUID rideId, UUID leaderId, UUID participantUserId) {
        rideRepository.lockMembershipChanges(rideId, leaderId);
        Ride ride = rideRepository.findById(rideId)
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "Ride not found"));

        access.ensureOwner(ride, leaderId);

        if (RideAccess.isCreator(ride, participantUserId)) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Cannot remove the ride creator");
        }

        revokeTracking(rideId, participantUserId);
        participantRepository.deleteByRideIdAndUserId(rideId, participantUserId);
        locationSnapshotRepository.deleteByRideIdAndUserId(rideId, participantUserId);
    }

    RideDto.ParticipantResponse joinRideByCode(String joinCode, UUID userId) {
        Ride ride = rideRepository.findPrivateForJoin(joinCode)
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "Invalid join code"));
        if (!List.of("PLANNED", "PUBLISHED").contains(ride.getStatus())) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "Ride is no longer accepting members");
        }

        Optional<RideParticipant> existingParticipant = participantRepository.findByRideIdAndUserId(ride.getId(), userId);
        return requestSeat(ride,userId,existingParticipant);
    }
}
