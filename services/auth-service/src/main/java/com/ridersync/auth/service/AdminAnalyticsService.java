package com.ridersync.auth.service;

import com.ridersync.auth.dto.DailyCount;
import com.ridersync.auth.repository.UserRepository;
import java.net.URI;
import java.net.http.*;
import java.time.Duration;
import java.time.ZonedDateTime;
import java.util.*;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.TimeUnit;
import org.springframework.core.env.Environment;
import org.springframework.stereotype.Service;

@Service
public class AdminAnalyticsService {
    private final UserRepository userRepository;
    private final Environment environment;
    private final HttpClient http = HttpClient.newBuilder().connectTimeout(Duration.ofMillis(750)).build();

    public AdminAnalyticsService(UserRepository userRepository, Environment environment) {
        this.userRepository = userRepository;
        this.environment = environment;
    }

    public List<DailyCount> getUserGrowthStats(int daysAgo) {
        return userRepository.getUserGrowthStats(ZonedDateTime.now().minusDays(daysAgo));
    }

    private CompletableFuture<String> probe(String name,int port,String path) {
        try {
            String fallback=environment.getProperty(name.toUpperCase(Locale.ROOT).replace('-','_')+"_URL",
                    "http://"+name+":"+port).replaceAll("/+$","")+path;
            var url=environment.getProperty("admin.health."+name,fallback);
            var request=HttpRequest.newBuilder(URI.create(url)).timeout(Duration.ofSeconds(2)).GET().build();
            return http.sendAsync(request,HttpResponse.BodyHandlers.discarding())
                    .orTimeout(2,TimeUnit.SECONDS).handle((response,failure)->{
                        if(failure!=null || response.statusCode()>=500) return "DOWN";
                        return response.statusCode()>=200 && response.statusCode()<300 ? "UP" : "DEGRADED";
                    });
        } catch (IllegalArgumentException invalidConfiguration) {
            return CompletableFuture.completedFuture("DOWN");
        }
    }

    public Map<String,String> getSystemHealth() {
        var probes=new LinkedHashMap<String,CompletableFuture<String>>();
        probes.put("auth-service",probe("auth-service",8081,"/health"));
        probes.put("ride-service",probe("ride-service",8082,"/health"));
        probes.put("rental-service",probe("rental-service",8080,"/health"));
        probes.put("gps-service",probe("gps-service",8083,"/health/ready"));
        probes.put("websocket-service",probe("websocket-service",8084,"/health/ready"));
        probes.put("chat-service",probe("chat-service",8085,"/health/ready"));
        probes.put("ai-service",probe("ai-service",8086,"/health"));
        probes.put("routing-service",probe("routing-service",8087,"/health"));
        probes.put("media-service",probe("media-service",8088,"/health"));
        probes.put("notification-service",probe("notification-service",8089,"/health"));
        probes.put("event-service",probe("event-service",8090,"/health/ready"));
        var result=new LinkedHashMap<String,String>();
        probes.forEach((name,probe)->result.put(name,probe.join()));
        return result;
    }
}
