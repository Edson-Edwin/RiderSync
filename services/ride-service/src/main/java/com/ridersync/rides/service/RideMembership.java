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

import java.time.Clock;
import java.time.ZonedDateTime;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.List;
import java.util.Map;
import java.util.Objects;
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
    private final Clock clock;

    RideMembership(RideRepository rideRepository,
            RideParticipantRepository participantRepository,
            RideLocationSnapshotRepository locationSnapshotRepository,
            RideEventPublisher eventPublisher,
            AuthServiceClient authServiceClient,
            RideAccess access,
            RideViews views,
            Clock clock) {
        this.rideRepository = rideRepository;
        this.participantRepository = participantRepository;
        this.locationSnapshotRepository = locationSnapshotRepository;
        this.eventPublisher = eventPublisher;
        this.authServiceClient = authServiceClient;
        this.access = access;
        this.views = views;
        this.clock = clock;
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
        ensureNotRemoved(ride.getId(), user);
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

    void leaveRide(UUID rideId, UUID userId) {
        rideRepository.lockMembershipChanges(rideId, userId);
        Ride ride = rideRepository.findById(rideId)
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "Ride not found"));

        if (RideAccess.isCreator(ride, userId)) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Transfer ownership before leaving this ride.");
        }

        participantRepository.deleteByRideIdAndUserId(rideId, userId);
        locationSnapshotRepository.deleteByRideIdAndUserId(rideId, userId);
    }

    List<RideDto.ParticipantResponse> getRideParticipants(UUID rideId, UUID viewer) {
        var membership = rideRepository.findMembership(rideId, viewer)
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND,"Ride not found"));
        boolean owner = viewer.equals(membership.getCreatorId());
        boolean accepted = "ACCEPTED".equals(membership.getStatus());
        if (!owner && !accepted && !"PUBLIC".equals(membership.getPrivacy())) throw new ResponseStatusException(HttpStatus.FORBIDDEN,"Only accepted members can see this private roster.");
        return enrichedParticipants(rideId, owner || (accepted && "CO_LEADER".equals(membership.getRole())));
    }

    List<RideDto.ParticipantResponse> getRideParticipants(UUID rideId) {
        return enrichedParticipants(rideId,false);
    }

    private List<RideDto.ParticipantResponse> enrichedParticipants(UUID rideId, boolean includePending) {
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

        List<UUID> userIds = participants.stream().map(RideParticipant::getUserId).collect(Collectors.toList());
        List<Map<String, Object>> users = authServiceClient.displayProfiles(userIds);
        Map<UUID, String> avatars = new java.util.HashMap<>();
        for (var profile : users) {
            Object avatar = profile.get("avatar_url") != null ? profile.get("avatar_url") : profile.get("avatarUrl");
            if (profile.get("id") != null && avatar != null) avatars.put(UUID.fromString(profile.get("id").toString()), avatar.toString());
        }

        Map<UUID, String> userNames = users.stream()
            .filter(u -> u.get("id") != null && (u.get("fullName") != null || u.get("full_name") != null))
            .collect(Collectors.toMap(
                u -> UUID.fromString(u.get("id").toString()),
                u -> u.get("fullName") != null ? u.get("fullName").toString() : u.get("full_name").toString()
            ));

        return participants.stream()
                .map(p -> {
                    RideDto.ParticipantResponse res = views.mapToParticipantResponse(p);
                    res.setFullName(userNames.getOrDefault(p.getUserId(), "Unknown"));
                    res.setAvatarUrl(avatars.get(p.getUserId()));
                    return res;
                })
                .collect(Collectors.toList());
    }

    RideDto.ParticipantResponse inviteUser(UUID rideId, UUID inviterId, String email) {
        rideRepository.lockMembershipChanges(rideId, inviterId);
        Ride ride = rideRepository.findById(rideId)
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "Ride not found"));
        access.ensureLeaderAccess(ride, inviterId);

        if (!RideLifecycle.isUnstarted(ride)) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "This ride is no longer accepting invitations");
        }
        if (email == null || email.isBlank() || email.strip().length() > 254) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Enter the rider's account email");
        }
        Map<String, Object> user = authServiceClient.getUserByEmail(email.strip());
        if (user == null || user.get("id") == null) {
            throw new ResponseStatusException(HttpStatus.NOT_FOUND, "No RiderSync account matches that email");
        }
        UUID inviteeId = UUID.fromString(user.get("id").toString());
        if (inviteeId.equals(inviterId) || RideAccess.isCreator(ride, inviteeId)) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "That rider already leads this ride");
        }

        Optional<RideParticipant> existing = participantRepository.findByRideIdAndUserId(rideId, inviteeId);
        if (existing.isPresent()) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "User is already invited or a member");
        }

        if (participantRepository.wasRemoved(rideId, inviteeId)) {
            access.ensureOwner(ride, inviterId);
            participantRepository.clearRemoval(rideId, inviteeId);
        }

        RideParticipant participant = RideParticipant.builder()
                .rideId(rideId)
                .userId(inviteeId)
                .role("RIDER")
                .status("INVITED")
                .build();
        participant.recordInvitation(inviterId, ZonedDateTime.now(clock));
        participant = participantRepository.save(participant);
        return views.mapToParticipantResponse(participant);
    }

    List<RideDto.InvitationResponse> getMyInvitations(UUID userId) {
        List<RideParticipant> candidates = participantRepository.findByUserIdAndStatusIn(userId,
                List.of("INVITED", "REQUESTED", "WAITLISTED"));
        if (candidates.isEmpty()) return List.of();

        Map<UUID, Ride> rides = rideRepository.findAllById(candidates.stream().map(RideParticipant::getRideId).toList())
                .stream()
                .filter(RideLifecycle::isUnstarted)
                .collect(Collectors.toMap(Ride::getId, ride -> ride));
        List<RideParticipant> pending = candidates.stream()
                .filter(participant -> rides.containsKey(participant.getRideId()))
                .sorted(Comparator.comparing(RideMembership::invitationTime, Comparator.nullsLast(Comparator.reverseOrder()))
                        .thenComparing(RideParticipant::getId))
                .toList();
        if (pending.isEmpty()) return List.of();

        List<UUID> senders = pending.stream().map(RideParticipant::getInvitedBy)
                .filter(Objects::nonNull).distinct().toList();
        Map<String, String> names = new java.util.HashMap<>();
        if (!senders.isEmpty()) {
            var profiles = Optional.ofNullable(authServiceClient.displayProfiles(senders)).orElseGet(List::of);
            for (Map<String, Object> profile : profiles) {
                Object id = profile.get("id");
                Object name = profile.getOrDefault("full_name", profile.get("fullName"));
                if (id != null && name instanceof String displayName && !displayName.isBlank()) {
                    names.put(id.toString(), displayName);
                }
            }
        }

        Map<UUID, Long> positions = pending.stream().anyMatch(p -> "WAITLISTED".equals(p.getStatus()))
                ? participantRepository.waitingPositions(userId).stream()
                .collect(Collectors.toMap(row -> (UUID) row[0], row -> ((Number) row[1]).longValue()))
                : Map.of();
        return pending.stream().map(participant -> {
            Ride ride = rides.get(participant.getRideId());
            return new RideDto.InvitationResponse(participant.getId(), ride.getId(), ride.getTitle(),
                    names.get(Objects.toString(participant.getInvitedBy(), "")), participant.getStatus(), invitationTime(participant),
                    positions.get(ride.getId()), ride.getScheduledAt(), ride.getDepartureMode(), meetingSummary(ride));
        }).toList();
    }

    RideDto.RideMembershipResponse getMembership(UUID rideId, UUID userId) {
        var membership = rideRepository.findMembership(rideId, userId)
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "Ride not found"));
        if (membership.getUserId() != null) {
            boolean accepted = "ACCEPTED".equalsIgnoreCase(membership.getStatus());
            var result = new RideDto.RideMembershipResponse(rideId, userId, membership.getRole(), membership.getStatus(), accepted);
            if (accepted) result.setChatRevision(membership.getChatRevision());
            if ("WAITLISTED".equals(membership.getStatus())) result.setQueuePosition(participantRepository.queuePosition(rideId,userId));
            return result;
        }
        if (userId != null && userId.equals(membership.getCreatorId())) {
            var result=new RideDto.RideMembershipResponse(rideId,userId,"CREATOR","ACCEPTED",true);
            result.setChatRevision(membership.getChatRevision());
            return result;
        }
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
        var ids = participantRepository.findByRideId(rideId).stream()
                .filter(p -> "ACCEPTED".equalsIgnoreCase(p.getStatus())).map(RideParticipant::getUserId)
                .collect(Collectors.toCollection(java.util.HashSet::new));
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

        ensureNotRemoved(rideId, participantUserId);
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

        participantRepository.recordRemoval(rideId, participantUserId);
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

    private static ZonedDateTime invitationTime(RideParticipant participant) {
        return participant.getInvitedAt() == null ? participant.getJoinedAt() : participant.getInvitedAt();
    }

    private static String meetingSummary(Ride ride) {
        // Only a disclosure hint. Stop names can contain private addresses even on older rides.
        if ("PRIVATE".equals(ride.getPrivacy())) return "Meeting details are shared with confirmed riders.";
        if ("PUBLIC".equals(ride.getPrivacy())) return "Open the public ride to review its meeting point.";
        return "Ask the organizer about the meeting point.";
    }

    private void ensureNotRemoved(UUID rideId, UUID userId) {
        if (participantRepository.wasRemoved(rideId, userId)) {
            throw new ResponseStatusException(HttpStatus.FORBIDDEN, "You cannot join this ride. Contact support if you need help.");
        }
    }
}
