package com.ridersync.rides.service;

import java.util.List;
import org.junit.jupiter.api.Test;
import org.springframework.http.*;
import org.springframework.test.util.ReflectionTestUtils;
import org.springframework.test.web.client.MockRestServiceServer;
import org.springframework.web.client.RestTemplate;
import org.springframework.web.server.ResponseStatusException;
import static org.junit.jupiter.api.Assertions.*;
import static org.springframework.test.web.client.match.MockRestRequestMatchers.*;
import static org.springframework.test.web.client.response.MockRestResponseCreators.*;

class MapRoutingServiceTest {
    @Test
    @org.junit.jupiter.api.extension.ExtendWith(org.springframework.boot.test.system.OutputCaptureExtension.class)
    void identifiesTransportFailuresWithoutLoggingSearchesOrCredentials(org.springframework.boot.test.system.CapturedOutput output) {
        var service=service(); var upstream=server(service);
        upstream.expect(anything()).andRespond(withException(new java.net.UnknownHostException("private-key precise-coordinates")));
        var failure=assertThrows(ResponseStatusException.class,()->service.search("Kollam",null,null));
        assertEquals(503,failure.getStatusCode().value());
        assertTrue(output.getOut().contains("Map provider request failed (UnknownHostException)"));
        assertFalse(output.getOut().contains("private-key"));
        assertFalse(output.getOut().contains("precise-coordinates"));
        upstream.verify();
        upstream.reset();
        upstream.expect(anything()).andRespond(withSuccess("{\"features\":[]}",MediaType.APPLICATION_JSON));
        assertTrue(((List<?>)service.search("Kollam",null,null).get("results")).isEmpty());
        upstream.verify();
    }
    @Test void concurrentIdenticalSearchesShareOneProviderRequest() throws Exception {
        var service=service(); var upstream=server(service);
        var entered=new java.util.concurrent.CountDownLatch(1);
        var release=new java.util.concurrent.CountDownLatch(1);
        upstream.expect(org.springframework.test.web.client.ExpectedCount.once(),anything()).andRespond(request -> {
            entered.countDown();
            try { assertTrue(release.await(5,java.util.concurrent.TimeUnit.SECONDS)); }
            catch (InterruptedException e) { Thread.currentThread().interrupt(); throw new java.io.IOException(e); }
            return withSuccess("{\"features\":[]}",MediaType.APPLICATION_JSON).createResponse(request);
        });
        try (var pool=java.util.concurrent.Executors.newFixedThreadPool(2)) {
            var first=pool.submit(() -> service.search("Kochi",9.123456789,76.123456789));
            assertTrue(entered.await(5,java.util.concurrent.TimeUnit.SECONDS));
            var started=new java.util.concurrent.CountDownLatch(1);
            var second=pool.submit(() -> { started.countDown(); return service.search("Kochi",9.123456789,76.123456789); });
            assertTrue(started.await(5,java.util.concurrent.TimeUnit.SECONDS));
            try {
                assertThrows(java.util.concurrent.TimeoutException.class,() -> second.get(200,java.util.concurrent.TimeUnit.MILLISECONDS));
            } finally { release.countDown(); }
            assertEquals(first.get(5,java.util.concurrent.TimeUnit.SECONDS),second.get(5,java.util.concurrent.TimeUnit.SECONDS));
        } finally { release.countDown(); }
        upstream.verify();
    }
    private MapRoutingService service() { return new MapRoutingService("openrouteservice", "https://routes.example", "private-key", "http://graphhopper:8989", "https://places.example"); }
    private MockRestServiceServer server(MapRoutingService service) {
        return MockRestServiceServer.bindTo((RestTemplate) ReflectionTestUtils.getField(service,"http")).build();
    }
    private MapRoutingService.Request stops() {
        return new MapRoutingService.Request(List.of(new MapRoutingService.Point(9.0,76.0),new MapRoutingService.Point(10.0,77.0)),"motorcycle");
    }
    @Test void returnsRoadGeometryAndInstructionsFromEveryLegAndCachesSuccess() {
        var service=service(); var upstream=server(service);
        upstream.expect(requestTo("https://routes.example/v2/directions/driving-car/geojson"))
            .andExpect(method(HttpMethod.POST)).andExpect(header("Authorization","private-key"))
            .andExpect(jsonPath("$.coordinates[0][0]").value(76.0)).andExpect(jsonPath("$.coordinates[0][1]").value(9.0))
            .andExpect(jsonPath("$.coordinates[1][0]").value(77.0)).andExpect(jsonPath("$.coordinates[1][1]").value(10.0))
            .andRespond(withSuccess("{\"features\":[{\"geometry\":{\"type\":\"LineString\",\"coordinates\":[[76,9],[76.5,9.5],[77,10]]},\"properties\":{\"summary\":{\"distance\":25000,\"duration\":2700},\"segments\":[{\"steps\":[{\"instruction\":\"Head north\",\"way_points\":[0,1],\"distance\":10000,\"duration\":1000}]},{\"steps\":[{\"instruction\":\"Arrive\"}]}]}}]}",MediaType.APPLICATION_JSON));
        var result=service.calculate(stops());
        assertEquals(25000.0,result.get("distance_meters"));
        assertEquals(2,((List<?>)result.get("instructions")).size());
        var step = (java.util.Map<?,?>)((List<?>)result.get("instructions")).get(0);
        assertEquals("[0,1]",step.get("interval").toString());
        assertEquals(1000.0,step.get("duration_seconds"));
        assertEquals(result,service.calculate(stops()));
        upstream.verify();
    }
    @Test void neverReplacesProviderFailureWithStraightLineNavigation() {
        var service=service(); var upstream=server(service);
        upstream.expect(anything()).andRespond(withStatus(HttpStatus.TOO_MANY_REQUESTS));
        assertEquals(503,assertThrows(ResponseStatusException.class,()->service.calculate(stops())).getStatusCode().value());
        upstream.verify();
    }
    @org.junit.jupiter.params.ParameterizedTest
    @org.junit.jupiter.params.provider.CsvSource({"401,access was denied", "403,access was denied", "429,request limit", "400,Check the stops", "503,unavailable"})
    void explainsProviderFailuresWithoutExposingProviderDetails(int status, String explanation) {
        var service=service(); var upstream=server(service);
        upstream.expect(anything()).andRespond(withStatus(HttpStatus.valueOf(status))
            .body("private-key https://routes.example precise-coordinates").contentType(MediaType.TEXT_PLAIN));
        var failure=assertThrows(ResponseStatusException.class,()->service.calculate(stops()));
        assertEquals(503,failure.getStatusCode().value());
        assertTrue(failure.getReason().contains(explanation));
        assertFalse(failure.getReason().contains("private-key"));
        assertFalse(failure.getReason().contains("routes.example"));
        assertFalse(failure.getReason().contains("precise-coordinates"));
        upstream.verify();
        upstream.reset();
        upstream.expect(anything()).andRespond(withStatus(HttpStatus.TOO_MANY_REQUESTS));
        assertThrows(ResponseStatusException.class,()->service.calculate(stops()));
        upstream.verify(); // Failures do not enter the successful-route cache.
    }
    @Test void rejectsInvalidCoordinatesBeforeContactingProvider() {
        var service=service(); var upstream=server(service);
        var invalid=new MapRoutingService.Request(List.of(new MapRoutingService.Point(Double.NaN,76.0),new MapRoutingService.Point(10.0,77.0)),"motorcycle");
        assertEquals(400,assertThrows(ResponseStatusException.class,()->service.calculate(invalid)).getStatusCode().value());
        upstream.verify();
    }
    @Test void searchesAndReversesWithTheBrowserAndMobileContract() {
        var service=service(); var upstream=server(service);
        String feature="{\"features\":[{\"geometry\":{\"coordinates\":[76.2,9.9]},\"properties\":{\"name\":\"Fort Kochi\",\"city\":\"Kochi\",\"country\":\"India\"}}]}";
        upstream.expect(requestTo("https://places.example/api/?q=Fort%20Kochi&limit=5")).andRespond(withSuccess(feature,MediaType.APPLICATION_JSON));
        upstream.expect(requestTo("https://places.example/reverse?lat=9.9&lon=76.2&limit=1")).andRespond(withSuccess(feature,MediaType.APPLICATION_JSON));
        assertEquals(1,((List<?>)service.search("Fort Kochi",null,null).get("results")).size());
        assertEquals("Fort Kochi, Kochi, India",service.reverse(9.9,76.2).get("name"));
        upstream.verify();
    }
}
