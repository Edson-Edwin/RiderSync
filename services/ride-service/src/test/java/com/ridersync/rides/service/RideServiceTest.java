package com.ridersync.rides.service;

import com.ridersync.rides.client.GraphHopperClient;
import com.ridersync.rides.domain.Ride;
import com.ridersync.rides.domain.RideLocationSnapshot;
import com.ridersync.rides.domain.RideParticipant;
import com.ridersync.rides.dto.RideDto;
import com.ridersync.rides.event.RideEventPublisher;
import com.ridersync.rides.repository.RideLocationSnapshotRepository;
import com.ridersync.rides.repository.RideParticipantRepository;
import com.ridersync.rides.repository.RideRepository;
import com.ridersync.rides.repository.WaypointRepository;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.springframework.web.server.ResponseStatusException;

import java.util.Arrays;
import java.util.List;
import java.util.Optional;
import java.util.UUID;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.*;

@ExtendWith(MockitoExtension.class)
@SuppressWarnings("null")
class RideServiceTest {

    @Test void deletedLeaderIsNotInventedAsAParticipantAndCannotGrantLeadership() {
        UUID rideId=UUID.randomUUID(), member=UUID.randomUUID();
        var ride=Ride.builder().id(rideId).creatorId(null).title("Retained ride").status("CANCELLED").privacy("PRIVATE").build();
        var participant=RideParticipant.builder().userId(member).rideId(rideId).role("RIDER").status("ACCEPTED").build();
        when(rideRepository.findById(rideId)).thenReturn(Optional.of(ride));
        when(participantRepository.findByRideId(rideId)).thenReturn(List.of(participant));
        when(authServiceClient.displayProfiles(List.of(member))).thenReturn(List.of(java.util.Map.of("id",member.toString(),"full_name","Remaining rider","avatar_url","https://example.com/rider.webp")));
        var people=rideService.getRideParticipants(rideId);
        assertEquals("https://example.com/rider.webp",people.get(0).getAvatarUrl());
        assertEquals(1,people.size()); assertEquals(member,people.get(0).getUserId());
        when(participantRepository.findByRideIdAndUserId(rideId,member)).thenReturn(Optional.of(participant));
        assertEquals(403,assertThrows(ResponseStatusException.class,()->rideService.inviteUser(rideId,member,"friend@example.com")).getStatusCode().value());
        verify(authServiceClient,never()).getUserByEmail(anyString());
        rideService.leaveRide(rideId,member);
        verify(participantRepository).deleteByRideIdAndUserId(rideId,member);
    }

    @Test void leaderlessPrivateHistoryIsReadableOnlyByRemainingMembers() {
        UUID rideId=UUID.randomUUID(), member=UUID.randomUUID();
        var ride=Ride.builder().id(rideId).creatorId(null).title("Private history").status("COMPLETED").privacy("PRIVATE").build();
        when(rideRepository.findByIdWithWaypoints(rideId)).thenReturn(Optional.of(ride));
        when(rideRepository.findById(rideId)).thenReturn(Optional.of(ride));
        when(participantRepository.findByRideIdAndUserId(rideId,member)).thenReturn(Optional.of(RideParticipant.builder().userId(member).rideId(rideId).status("ACCEPTED").build()));
        assertNull(rideService.getRideById(rideId,member).getCreatorId());
        assertEquals(401,assertThrows(ResponseStatusException.class,()->rideService.getRideById(rideId,null)).getStatusCode().value());
        assertEquals(403,assertThrows(ResponseStatusException.class,()->rideService.getRideById(rideId,UUID.randomUUID())).getStatusCode().value());
    }

    @Test void removedRiderCannotRejoinWithPublicJoinOrCodeAndOnlyOwnerCanRestore() {
        UUID rideId=UUID.randomUUID(), owner=UUID.randomUUID(), member=UUID.randomUUID(), coLeader=UUID.randomUUID();
        var ride=Ride.builder().id(rideId).creatorId(owner).title("Morning ride").status("PLANNED").privacy("PUBLIC").build();
        when(rideRepository.findById(rideId)).thenReturn(Optional.of(ride));
        rideService.removeParticipant(rideId,owner,member);
        var writes=inOrder(participantRepository,locationSnapshotRepository);
        writes.verify(participantRepository).recordRemoval(rideId,member);
        writes.verify(participantRepository).deleteByRideIdAndUserId(rideId,member);
        writes.verify(locationSnapshotRepository).deleteByRideIdAndUserId(rideId,member);

        when(rideRepository.findForUpdate(rideId)).thenReturn(Optional.of(ride));
        when(participantRepository.wasRemoved(rideId,member)).thenReturn(true);
        assertEquals(403,assertThrows(ResponseStatusException.class,()->rideService.joinRide(rideId,member)).getStatusCode().value());
        when(rideRepository.findPrivateForJoin("old-code")).thenReturn(Optional.of(ride));
        assertEquals(403,assertThrows(ResponseStatusException.class,()->rideService.joinRideByCode("old-code",member)).getStatusCode().value());

        when(participantRepository.findByRideIdAndUserId(rideId,coLeader)).thenReturn(Optional.of(
                RideParticipant.builder().userId(coLeader).status("ACCEPTED").role("CO_LEADER").build()));
        when(authServiceClient.getUserByEmail("rider@example.test")).thenReturn(java.util.Map.of("id",member.toString()));
        assertEquals(403,assertThrows(ResponseStatusException.class,
                ()->rideService.inviteUser(rideId,coLeader,"rider@example.test")).getStatusCode().value());
        verify(participantRepository,never()).clearRemoval(rideId,member);

        when(participantRepository.save(any(RideParticipant.class))).thenAnswer(invocation->invocation.getArgument(0));
        assertEquals("INVITED",rideService.inviteUser(rideId,owner,"rider@example.test").getStatus());
        verify(participantRepository).clearRemoval(rideId,member);
    }

    @Test void invitationsKeepTheActualSenderAndRedactMeetingDetails() {
        UUID owner=UUID.randomUUID(), coLeader=UUID.randomUUID(), rider=UUID.randomUUID();
        UUID future=UUID.randomUUID(), old=UUID.randomUUID(), cancelled=UUID.randomUUID();
        var date=java.time.ZonedDateTime.parse("2026-12-13T07:00:00+05:30");
        var scheduled=Ride.builder().id(future).creatorId(owner).title("Sunday ride")
                .status("PLANNED").privacy("PRIVATE").scheduledAt(date)
                .startLocationName("Private exact address").joinCode("never-send-this").build();
        var legacy=Ride.builder().id(old).creatorId(owner).title("Another ride").status("PLANNED").privacy("PUBLIC").build();
        var closed=Ride.builder().id(cancelled).creatorId(owner).title("Cancelled ride").status("CANCELLED").build();
        when(rideRepository.findById(future)).thenReturn(Optional.of(scheduled));
        when(participantRepository.findByRideIdAndUserId(future,coLeader)).thenReturn(Optional.of(
                RideParticipant.builder().userId(coLeader).status("ACCEPTED").role("CO_LEADER").build()));
        when(authServiceClient.getUserByEmail("friend@example.test")).thenReturn(java.util.Map.of("id",rider.toString()));
        var saved=org.mockito.ArgumentCaptor.forClass(RideParticipant.class);
        when(participantRepository.save(saved.capture())).thenAnswer(invocation->invocation.getArgument(0));
        assertEquals("INVITED",rideService.inviteUser(future,coLeader," friend@example.test ").getStatus());
        RideParticipant sent=saved.getValue();
        sent.setId(UUID.randomUUID());
        assertEquals(coLeader,sent.getInvitedBy());
        assertNotNull(sent.getInvitedAt());

        var waitlisted=RideParticipant.builder().id(UUID.randomUUID()).rideId(old).userId(rider)
                .status("WAITLISTED").joinedAt(sent.getInvitedAt().minusDays(1)).build();
        var withdrawn=RideParticipant.builder().id(UUID.randomUUID()).rideId(cancelled).userId(rider).status("INVITED").build();
        var states=List.of("INVITED","REQUESTED","WAITLISTED");
        when(participantRepository.findByUserIdAndStatusIn(rider,states)).thenReturn(List.of(waitlisted,withdrawn,sent));
        when(rideRepository.findAllById(List.of(old,cancelled,future))).thenReturn(List.of(scheduled,legacy,closed));
        when(authServiceClient.displayProfiles(List.of(coLeader))).thenReturn(List.of(
                java.util.Map.of("id",coLeader.toString(),"full_name","Asha Rider","email","hidden@example.test")));
        when(participantRepository.waitingPositions(rider)).thenReturn(java.util.Collections.singletonList(new Object[]{old,2L}));
        var items=rideService.getMyInvitations(rider);
        assertEquals(2,items.size());
        assertEquals("Asha Rider",items.getFirst().inviterName());
        assertEquals(date,items.getFirst().scheduledAt());
        assertEquals("SCHEDULED",items.getFirst().departureMode());
        assertEquals(sent.getInvitedAt(),items.getFirst().invitedAt());
        assertEquals("Meeting details are shared with confirmed riders.",items.getFirst().meetingSummary());
        assertFalse(items.getFirst().toString().contains("Private exact address"));
        assertFalse(items.getFirst().toString().contains("never-send-this"));
        assertFalse(items.getFirst().toString().contains("hidden@example.test"));
        assertNull(items.getLast().inviterName());
        assertEquals(2L,items.getLast().queuePosition());

        when(participantRepository.findByRideIdAndUserId(future,rider)).thenReturn(Optional.of(sent));
        assertEquals(409,assertThrows(ResponseStatusException.class,
                ()->rideService.inviteUser(future,owner,"friend@example.test")).getStatusCode().value());
        assertEquals(coLeader,sent.getInvitedBy(),"a duplicate must not change the recorded sender");
        verify(participantRepository,times(1)).save(any(RideParticipant.class));
    }

    @Test void reschedulesOnlyAnUnstartedRideAndPublishesItsDepartureWithoutRouting() {
        UUID owner=UUID.randomUUID(), someoneElse=UUID.randomUUID(), id=UUID.randomUUID();
        var now=java.time.ZonedDateTime.now(java.time.ZoneOffset.UTC);
        var revision=now.minusMinutes(2);
        var ride=Ride.builder().id(id).creatorId(owner).status("PLANNED").title("Morning club ride")
                .scheduledAt(now.minusHours(1)).updatedAt(revision).build();
        when(rideRepository.findForUpdate(id)).thenReturn(Optional.of(ride));
        assertEquals(403, assertThrows(ResponseStatusException.class, () ->
                rideService.updateDeparture(id,someoneElse,revision,now.plusDays(1))).getStatusCode().value());
        assertEquals(409, assertThrows(ResponseStatusException.class, () ->
                rideService.updateDeparture(id,owner,revision.minusSeconds(1),now.plusDays(1))).getStatusCode().value());
        assertThrows(RideFieldException.class, () -> rideService.updateDeparture(id,owner,revision,now.minusDays(1)));

        var tomorrow=now.plusDays(1).withZoneSameInstant(java.time.ZoneId.of("Asia/Kolkata"));
        var result=rideService.updateDeparture(id,owner,revision,tomorrow);
        assertEquals(tomorrow.truncatedTo(java.time.temporal.ChronoUnit.MICROS),result.getScheduledAt());
        assertEquals("PLANNED",result.getStatus());
        assertEquals("UPCOMING",result.getScheduleState());
        verify(rideRepository,times(1)).saveAndFlush(ride);
        verify(eventPublisher,times(1)).publishPlanChanged(eq(id),eq(owner),anyList());
        verifyNoInteractions(graphHopperClient,waypointRepository);

        ride.setStatus("ACTIVE");
        assertEquals(409, assertThrows(ResponseStatusException.class, () ->
                rideService.updateDeparture(id,owner,revision,now.plusDays(2))).getStatusCode().value());
    }

    @Mock
    private RideRepository rideRepository;

    @Mock
    private WaypointRepository waypointRepository;

    @Mock
    private RideParticipantRepository participantRepository;

    @Mock
    private RideLocationSnapshotRepository locationSnapshotRepository;

    @Mock
    private GraphHopperClient graphHopperClient;

    @Mock
    private RideEventPublisher eventPublisher;

    @Mock
    private JspritOptimizerService optimizerService;

    @Mock
    private com.ridersync.rides.client.AuthServiceClient authServiceClient;

    private RideService rideService;

    @BeforeEach
    void setUp() {
        rideService = new RideService(
                rideRepository,
                waypointRepository,
                participantRepository,
                locationSnapshotRepository,
                graphHopperClient,
                eventPublisher,
                optimizerService,
                authServiceClient, org.mockito.Mockito.mock(org.springframework.transaction.PlatformTransactionManager.class), java.time.Clock.systemUTC(),
                org.mockito.Mockito.mock(RideDraftService.class), org.mockito.Mockito.mock(org.springframework.jdbc.core.JdbcTemplate.class)
        );
    }

    @Test
    @DisplayName("Should correctly create CreateRideRequest DTO for Indian touring ride (Manali - Leh)")
    public void testCreateRideRequestDTO() {
        RideDto.WaypointRequest wp1 = new RideDto.WaypointRequest(1, "Manali Mall Road", 32.2432, 77.1892, false);
        RideDto.WaypointRequest wp2 = new RideDto.WaypointRequest(2, "Rohtang Pass", 32.3716, 77.2466, true);
        RideDto.WaypointRequest wp3 = new RideDto.WaypointRequest(3, "Khardung La Finish", 34.2787, 77.6047, false);

        List<RideDto.WaypointRequest> waypoints = Arrays.asList(wp1, wp2, wp3);

        RideDto.CreateRideRequest request = new RideDto.CreateRideRequest(
            "Trans-Himalayan Expedition",
            "Epic motorcycle ride from Manali to Khardung La, Leh",
            "PRIVATE",
            "Manali",
            "Leh",
            "motorcycle",
            null,
            null,
            waypoints
        );

        assertEquals("Trans-Himalayan Expedition", request.getTitle());
        assertEquals("PRIVATE", request.getPrivacy());
        assertEquals(3, request.getWaypoints().size());
        assertEquals(34.2787, request.getWaypoints().get(2).getLatitude());
        assertTrue(request.getWaypoints().get(1).getIsStopover());
    }

    @Test
    @DisplayName("Should correctly calculate INR fuel split per rider for group ride")
    public void testInrFuelSplitCalculation() {
        double totalDistanceKm = 480.0;
        double mileageKpl = 30.0;
        double petrolPriceInr = 100.0;
        int riderCount = 4;

        double totalLiters = totalDistanceKm / mileageKpl;
        double totalCostInr = totalLiters * petrolPriceInr;
        double costPerRiderInr = totalCostInr / riderCount;

        assertEquals(16.0, totalLiters, 0.001);
        assertEquals(1600.0, totalCostInr, 0.001);
        assertEquals(400.0, costPerRiderInr, 0.001);
    }

    @Test
    @DisplayName("Should allow accepted ride member to upload live location while ride is active")
    void shouldAllowAcceptedRideMemberToUploadLiveLocation() {
        UUID rideId = UUID.randomUUID();
        UUID creatorId = UUID.randomUUID();
        UUID riderId = UUID.randomUUID();

        Ride ride = Ride.builder()
                .id(rideId)
                .creatorId(creatorId)
                .title("Night Ride")
                .status("ACTIVE")
                .build();

        RideParticipant participant = RideParticipant.builder()
                .rideId(rideId)
                .userId(riderId)
                .role("RIDER")
                .status("ACCEPTED")
                .build();

        org.mockito.Mockito.lenient().when(rideRepository.findById(rideId)).thenReturn(Optional.of(ride));
        org.mockito.Mockito.lenient().when(rideRepository.findByIdWithWaypoints(rideId)).thenReturn(Optional.of(ride));
        when(participantRepository.findByRideIdAndUserId(rideId, riderId)).thenReturn(Optional.of(participant));
        when(locationSnapshotRepository.findByRideIdAndUserId(rideId, riderId)).thenReturn(Optional.of(
                RideLocationSnapshot.builder().rideId(rideId).userId(riderId).latitude(12.4).longitude(76.7).build()));

        RideLocationSnapshot snapshot = rideService.saveLocationSnapshot(rideId, riderId, 12.4, 76.7, 32.0, 90.0);

        assertNotNull(snapshot);
        assertEquals(rideId, snapshot.getRideId());
        assertEquals(riderId, snapshot.getUserId());
        assertEquals(12.4, snapshot.getLatitude());
        assertEquals(76.7, snapshot.getLongitude());
        org.mockito.Mockito.verify(locationSnapshotRepository).upsertLatest(any(UUID.class), eq(rideId), eq(riderId),
                eq(12.4), eq(76.7), eq(32.0), eq(90.0), any(java.time.ZonedDateTime.class));
    }

    @Test
    @DisplayName("Should reject live location upload for non-accepted ride member")
    void shouldRejectLiveLocationUploadForNonAcceptedMember() {
        UUID rideId = UUID.randomUUID();
        UUID riderId = UUID.randomUUID();
        UUID creatorId = UUID.randomUUID();

        Ride ride = Ride.builder()
                .id(rideId)
                .creatorId(creatorId)
                .title("Day Ride")
                .status("ACTIVE")
                .build();

        RideParticipant participant = RideParticipant.builder()
                .rideId(rideId)
                .userId(riderId)
                .role("RIDER")
                .status("REJECTED")
                .build();

        org.mockito.Mockito.lenient().when(rideRepository.findById(rideId)).thenReturn(Optional.of(ride));
        org.mockito.Mockito.lenient().when(rideRepository.findByIdWithWaypoints(rideId)).thenReturn(Optional.of(ride));
        when(participantRepository.findByRideIdAndUserId(rideId, riderId)).thenReturn(Optional.of(participant));

        ResponseStatusException exception = assertThrows(ResponseStatusException.class,
                () -> rideService.saveLocationSnapshot(rideId, riderId, 11.0, 77.0, 20.0, 45.0));

        assertEquals(403, exception.getStatusCode().value());
    }

    @Test
    @DisplayName("Should support create-join-start-end backend ride lifecycle flow")
    void shouldSupportRideLifecycleFlow() {
        UUID creatorId = UUID.randomUUID();
        UUID riderId = UUID.randomUUID();
        UUID rideId = UUID.randomUUID();

        RideDto.CreateRideRequest request = new RideDto.CreateRideRequest(
                "Weekend Group Ride",
                "Local loop",
                "PUBLIC",
                "Start",
                "Finish",
                "motorcycle",
                null,
                null,
                List.of(
                        new RideDto.WaypointRequest(1, "Start", 12.0, 77.0, false),
                        new RideDto.WaypointRequest(2, "Finish", 13.0, 78.0, false)
                )
        );

        Ride ride = Ride.builder()
                .id(rideId)
                .creatorId(creatorId)
                .title(request.getTitle())
                .description(request.getDescription())
                .status("PLANNED")
                .privacy("PUBLIC")
                .startLocationName(request.getStartLocationName())
                .endLocationName(request.getEndLocationName())
                .build();

        RideParticipant creatorParticipant = RideParticipant.builder()
                .rideId(rideId)
                .userId(creatorId)
                .role("LEADER")
                .status("ACCEPTED")
                .build();

        RideParticipant riderParticipant = RideParticipant.builder()
                .rideId(rideId)
                .userId(riderId)
                .role("RIDER")
                .status("ACCEPTED")
                .build();

        when(graphHopperClient.calculateRoute(anyList())).thenReturn(new GraphHopperClient.RouteCalculationResult(25.0, 45.0));
        when(rideRepository.save(any(Ride.class))).thenReturn(ride);
        when(participantRepository.saveAndFlush(any(RideParticipant.class))).thenReturn(creatorParticipant);
        when(participantRepository.save(any(RideParticipant.class))).thenReturn(riderParticipant);
        org.mockito.Mockito.lenient().when(rideRepository.findById(rideId)).thenReturn(Optional.of(ride));
        when(rideRepository.findForUpdate(rideId)).thenReturn(Optional.of(ride));
        org.mockito.Mockito.lenient().when(rideRepository.findByIdWithWaypoints(rideId)).thenReturn(Optional.of(ride));
        
        // Mock findByRideIdAndUserId to return empty when joining, and then return the participant after joining
        when(participantRepository.findByRideIdAndUserId(rideId, riderId))
            .thenReturn(Optional.empty()) // for joinRide
            .thenReturn(Optional.of(riderParticipant)); // for saveLocationSnapshot
            
        when(locationSnapshotRepository.findByRideIdAndUserId(rideId, riderId)).thenReturn(Optional.of(
                RideLocationSnapshot.builder().rideId(rideId).userId(riderId).latitude(12.3).longitude(77.1).build()));

        org.mockito.Mockito.lenient().when(rideRepository.updateStatusConditional(eq(rideId), eq("ACTIVE"), anyList())).thenReturn(1);
        org.mockito.Mockito.lenient().when(rideRepository.updateStatusConditional(eq(rideId), eq("COMPLETED"), anyList())).thenReturn(1);

        RideDto.RideResponse created = rideService.createRide(creatorId, request);
        RideDto.ParticipantResponse joined = rideService.joinRide(rideId, riderId);
        RideDto.RideResponse started = rideService.startRide(rideId, creatorId);
        RideLocationSnapshot snapshot = rideService.saveLocationSnapshot(rideId, riderId, 12.3, 77.1, 18.5, 65.0);
        RideDto.RideResponse ended = rideService.endRide(rideId, creatorId);

        assertEquals("Weekend Group Ride", created.getTitle());
        assertEquals("RIDER", joined.getRole());
        assertEquals("ACTIVE", started.getStatus());
        assertEquals(rideId, snapshot.getRideId());
        assertEquals("COMPLETED", ended.getStatus());
    }

    @Test
    @DisplayName("Should reject access to private ride for non-members")
    void shouldRejectAccessToPrivateRideForNonMembers() {
        UUID rideId = UUID.randomUUID();
        UUID creatorId = UUID.randomUUID();
        UUID requesterId = UUID.randomUUID();

        Ride ride = Ride.builder()
                .id(rideId)
                .creatorId(creatorId)
                .privacy("PRIVATE")
                .build();

        org.mockito.Mockito.lenient().when(rideRepository.findById(rideId)).thenReturn(Optional.of(ride));
        org.mockito.Mockito.lenient().when(rideRepository.findByIdWithWaypoints(rideId)).thenReturn(Optional.of(ride));
        when(participantRepository.findByRideIdAndUserId(rideId, requesterId)).thenReturn(Optional.empty());

        ResponseStatusException exception = assertThrows(ResponseStatusException.class,
                () -> rideService.getRideById(rideId, requesterId));

        assertEquals(403, exception.getStatusCode().value());
    }

    @Test
    @DisplayName("Should allow member to view private ride but hide join code")
    void shouldAllowMemberToViewPrivateRideButHideJoinCode() {
        UUID rideId = UUID.randomUUID();
        UUID creatorId = UUID.randomUUID();
        UUID requesterId = UUID.randomUUID();

        Ride ride = Ride.builder()
                .id(rideId)
                .creatorId(creatorId)
                .privacy("PRIVATE")
                .joinCode("SECRET58")
                .build();

        RideParticipant participant = RideParticipant.builder()
                .rideId(rideId)
                .userId(requesterId)
                .status("ACCEPTED")
                .build();

        org.mockito.Mockito.lenient().when(rideRepository.findById(rideId)).thenReturn(Optional.of(ride));
        org.mockito.Mockito.lenient().when(rideRepository.findByIdWithWaypoints(rideId)).thenReturn(Optional.of(ride));
        when(participantRepository.findByRideIdAndUserId(rideId, requesterId)).thenReturn(Optional.of(participant));

        RideDto.RideResponse response = rideService.getRideById(rideId, requesterId);

        assertNotNull(response);
        assertNull(response.getJoinCode());
    }

    @Test
    @DisplayName("Should expose join code only to ride creator")
    void shouldExposeJoinCodeToRideCreator() {
        UUID rideId = UUID.randomUUID();
        UUID creatorId = UUID.randomUUID();

        Ride ride = Ride.builder()
                .id(rideId)
                .creatorId(creatorId)
                .privacy("PRIVATE")
                .joinCode("SECRET58")
                .build();

        org.mockito.Mockito.lenient().when(rideRepository.findById(rideId)).thenReturn(Optional.of(ride));
        org.mockito.Mockito.lenient().when(rideRepository.findByIdWithWaypoints(rideId)).thenReturn(Optional.of(ride));

        RideDto.RideResponse response = rideService.getRideById(rideId, creatorId);

        assertNotNull(response);
        assertEquals("SECRET58", response.getJoinCode());
    }

    @Test
    @DisplayName("Should only return PUBLIC rides on global feed")
    void shouldOnlyReturnPublicRidesOnGlobalFeed() {
        UUID userId=UUID.randomUUID();
        Ride publicRide = Ride.builder().id(UUID.randomUUID()).privacy("PUBLIC").build();

        when(rideRepository.findVisibleRideIds(eq(null),eq(false),eq(userId),eq(""),eq("all"),any(java.time.ZonedDateTime.class),any())).thenReturn(List.of(publicRide.getId()));
        when(rideRepository.findAllWithWaypoints(List.of(publicRide.getId()))).thenReturn(List.of(publicRide));

        List<RideDto.RideResponse> responses = rideService.getAllRides(null, false, userId);

        assertEquals(1, responses.size());
        assertEquals("PUBLIC", responses.get(0).getPrivacy());
        verify(rideRepository).findVisibleRideIds(eq(null),eq(false),eq(userId),eq(""),eq("all"),any(java.time.ZonedDateTime.class),any());
    }
    @Test
    void privateRideCannotBeJoinedByIdWithoutInvitationOrCode() {
        UUID id=UUID.randomUUID(), user=UUID.randomUUID();
        Ride ride=Ride.builder().id(id).creatorId(UUID.randomUUID()).privacy("PRIVATE").status("PLANNED").build();
        when(rideRepository.findForUpdate(id)).thenReturn(Optional.of(ride));
        when(participantRepository.findByRideIdAndUserId(id,user)).thenReturn(Optional.empty());
        ResponseStatusException error=assertThrows(ResponseStatusException.class,()->rideService.joinRide(id,user));
        assertEquals(403,error.getStatusCode().value());
        verify(participantRepository,never()).save(any());
    }

    @Test
    void acceptedPrivateMemberCanRepeatJoinWithoutCreatingAnotherParticipant() {
        UUID id=UUID.randomUUID(), user=UUID.randomUUID();
        Ride ride=Ride.builder().id(id).creatorId(UUID.randomUUID()).privacy("PRIVATE").status("PLANNED").build();
        RideParticipant member=RideParticipant.builder().rideId(id).userId(user).status("ACCEPTED").role("RIDER").build();
        when(rideRepository.findForUpdate(id)).thenReturn(Optional.of(ride));
        when(participantRepository.findByRideIdAndUserId(id,user)).thenReturn(Optional.of(member));
        assertEquals(user,rideService.joinRide(id,user).getUserId());
        verify(participantRepository,never()).save(any());
    }

    @Test
    void ridePageFetchesAssociationsInBatchesAndPreservesPageOrder() {
        UUID first=UUID.randomUUID(), second=UUID.randomUUID(),user=UUID.randomUUID();
        when(rideRepository.findVisibleRideIds(eq(null),eq(false),eq(user),eq(""),eq("all"),any(java.time.ZonedDateTime.class),any())).thenReturn(List.of(first,second));
        Ride a=Ride.builder().id(first).creatorId(user).title("first").privacy("PUBLIC").build();
        Ride b=Ride.builder().id(second).creatorId(user).title("second").privacy("PUBLIC").build();
        when(rideRepository.findAllWithWaypoints(List.of(first,second))).thenReturn(List.of(b,a));
        when(rideRepository.countParticipantsByRideIds(List.of(first,second))).thenReturn(List.of());
        List<RideDto.RideResponse> result=rideService.getAllRides(null,false,user,0,24,"","all");
        assertEquals(List.of(first,second),result.stream().map(RideDto.RideResponse::getId).toList());
        verify(participantRepository,never()).countByRideId(any());
    }

    @Test
    void rejectedRiderCannotRestoreTheirOwnPrivateMembership() {
        UUID id=UUID.randomUUID(), user=UUID.randomUUID();
        Ride ride=Ride.builder().id(id).creatorId(UUID.randomUUID()).privacy("PRIVATE").status("PLANNED").build();
        RideParticipant rejected=RideParticipant.builder().rideId(id).userId(user).status("REJECTED").role("RIDER").build();
        when(rideRepository.findById(id)).thenReturn(Optional.of(ride));
        when(participantRepository.findForUpdate(id,user)).thenReturn(Optional.of(rejected));
        assertEquals(409,assertThrows(ResponseStatusException.class,()->rideService.acceptParticipant(id,user,user)).getStatusCode().value());
        verify(participantRepository,never()).save(any());
    }
    @Test
    void invitedRiderCanAcceptTheirOwnInvitation() {
        UUID id=UUID.randomUUID(), user=UUID.randomUUID();
        Ride ride=Ride.builder().id(id).creatorId(UUID.randomUUID()).privacy("PRIVATE").status("PLANNED").build();
        RideParticipant invited=RideParticipant.builder().rideId(id).userId(user).status("INVITED").role("RIDER").build();
        when(rideRepository.findById(id)).thenReturn(Optional.of(ride));
        when(participantRepository.findForUpdate(id,user)).thenReturn(Optional.of(invited));
        when(participantRepository.save(invited)).thenReturn(invited);
        assertEquals("ACCEPTED",rideService.acceptParticipant(id,user,user).getStatus());
    }

    @Test void staleLeaderEditsAreRejectedBeforeRouting() {
        UUID id=UUID.randomUUID(), owner=UUID.randomUUID();
        Ride ride=Ride.builder().id(id).creatorId(owner).title("Shared ride").build();
        ride.setUpdatedAt(java.time.ZonedDateTime.now());
        when(rideRepository.findByIdWithWaypoints(id)).thenReturn(Optional.of(ride));
        var request=new RideDto.CreateRideRequest();request.setExpectedUpdatedAt(ride.getUpdatedAt().minusSeconds(5));
        assertEquals(409,assertThrows(ResponseStatusException.class,()->rideService.updateRide(id,owner,request)).getStatusCode().value());
        verifyNoInteractions(graphHopperClient);
    }
}
