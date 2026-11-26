package com.ridersync.rides.client;

import com.ridersync.rides.dto.RideDto;
import java.util.List;
import org.junit.jupiter.api.Test;
import org.springframework.http.MediaType;
import org.springframework.test.util.ReflectionTestUtils;
import org.springframework.test.web.client.MockRestServiceServer;
import org.springframework.web.client.RestTemplate;
import org.springframework.web.server.ResponseStatusException;
import static org.junit.jupiter.api.Assertions.*;
import static org.springframework.test.web.client.match.MockRestRequestMatchers.*;
import static org.springframework.test.web.client.response.MockRestResponseCreators.*;

class HostedRoutingTest {
    @Test void localPlannerCanKeepStopsWithoutInventingUnavailableRoadTotals() {
        GraphHopperClient client=new GraphHopperClient("http://unused");
        var server=MockRestServiceServer.bindTo((RestTemplate)ReflectionTestUtils.getField(client,"restTemplate")).build();
        var a=new RideDto.WaypointRequest(); a.setLatitude(9.0);a.setLongitude(76.0);
        var b=new RideDto.WaypointRequest(); b.setLatitude(10.0);b.setLongitude(77.0);
        server.expect(anything()).andRespond(withSuccess("{\"paths\":[{}]}",MediaType.APPLICATION_JSON));
        var unknown=client.calculateRoute(List.of(a,b));
        assertNull(unknown.getDistanceKm());assertNull(unknown.getDurationMin());assertEquals("unavailable",unknown.getProvider());
        server.verify();
    }
    @Test
    void usesLongitudeLatitudeAndConvertsRoadUnitsWithOneMatrixRequest() {
        GraphHopperClient client = new GraphHopperClient("http://unused");
        ReflectionTestUtils.setField(client, "provider", "openrouteservice");
        ReflectionTestUtils.setField(client, "routingApiUrl", "https://routes.example");
        ReflectionTestUtils.setField(client, "routingApiKey", "test-key");
        ReflectionTestUtils.setField(client, "allowEstimates", false);
        MockRestServiceServer server = MockRestServiceServer.bindTo((RestTemplate) ReflectionTestUtils.getField(client, "restTemplate")).build();
        RideDto.WaypointRequest first = new RideDto.WaypointRequest();
        first.setLatitude(9.0); first.setLongitude(76.0);
        RideDto.WaypointRequest second = new RideDto.WaypointRequest();
        second.setLatitude(10.0); second.setLongitude(77.0);
        List<RideDto.WaypointRequest> points = List.of(first, second);
        server.expect(requestTo("https://routes.example/v2/directions/driving-car"))
                .andExpect(header("Authorization", "test-key"))
                .andExpect(jsonPath("$.coordinates[0][0]").value(76.0))
                .andRespond(withSuccess("{\"routes\":[{\"summary\":{\"distance\":25000,\"duration\":2700}}]}", MediaType.APPLICATION_JSON));
        GraphHopperClient.RouteCalculationResult result = client.calculateRoute(points);
        assertEquals(25.0, result.getDistanceKm()); assertEquals(45.0, result.getDurationMin());
        server.verify(); server.reset();
        server.expect(requestTo("https://routes.example/v2/matrix/driving-car"))
                .andExpect(jsonPath("$.locations[1][1]").value(10.0))
                .andRespond(withSuccess("{\"distances\":[[0,100],[150,0]]}", MediaType.APPLICATION_JSON));
        double[][] matrix = client.calculateDistanceMatrix(points);
        assertEquals(100, matrix[0][1]); assertEquals(150, matrix[1][0]);
        server.verify(); server.reset();
        server.expect(requestTo("https://routes.example/v2/directions/driving-car")).andRespond(withServerError());
        assertThrows(ResponseStatusException.class, () -> client.calculateRoute(points));
        server.verify();
    }
    @Test void osrmReturnsAnAsymmetricMatrixInOneCallAndRoadTotalsInRouteUnits() {
        var client=new GraphHopperClient("http://unused");
        ReflectionTestUtils.setField(client,"provider","osrm");
        ReflectionTestUtils.setField(client,"routingApiUrl","http://local-osrm");
        var server=MockRestServiceServer.bindTo((RestTemplate)ReflectionTestUtils.getField(client,"restTemplate")).build();
        var a=new RideDto.WaypointRequest(); a.setLatitude(9.0); a.setLongitude(76.0);
        var b=new RideDto.WaypointRequest(); b.setLatitude(10.0); b.setLongitude(77.0);
        server.expect(requestTo("http://local-osrm/table/v1/driving/76.0,9.0;77.0,10.0?annotations=distance"))
            .andRespond(withSuccess("{\"code\":\"Ok\",\"distances\":[[0,100],[150,0]]}",MediaType.APPLICATION_JSON));
        server.expect(requestTo("http://local-osrm/route/v1/driving/76.0,9.0;77.0,10.0?overview=false"))
            .andRespond(withSuccess("{\"code\":\"Ok\",\"routes\":[{\"distance\":1000,\"duration\":120}]}",MediaType.APPLICATION_JSON));
        assertTrue(client.usesHostedMatrix());
        var matrix=client.calculateDistanceMatrix(List.of(a,b));
        assertEquals(100,matrix[0][1]); assertEquals(150,matrix[1][0]);
        var route=client.calculateRoute(List.of(a,b));
        assertEquals(1.0,route.getDistanceKm()); assertEquals(2.0,route.getDurationMin());
        server.verify();
    }
}
