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
            .andRespond(withSuccess("{\"features\":[{\"geometry\":{\"type\":\"LineString\",\"coordinates\":[[76,9],[76.5,9.5],[77,10]]},\"properties\":{\"summary\":{\"distance\":25000,\"duration\":2700},\"segments\":[{\"steps\":[{\"instruction\":\"Head north\"}]},{\"steps\":[{\"instruction\":\"Arrive\"}]}]}}]}",MediaType.APPLICATION_JSON));
        var result=service.calculate(stops());
        assertEquals(25000.0,result.get("distance_meters"));
        assertEquals(2,((List<?>)result.get("instructions")).size());
        assertEquals(result,service.calculate(stops()));
        upstream.verify();
    }
    @Test void neverReplacesProviderFailureWithStraightLineNavigation() {
        var service=service(); var upstream=server(service);
        upstream.expect(anything()).andRespond(withStatus(HttpStatus.TOO_MANY_REQUESTS));
        assertEquals(503,assertThrows(ResponseStatusException.class,()->service.calculate(stops())).getStatusCode().value());
        upstream.verify();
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
