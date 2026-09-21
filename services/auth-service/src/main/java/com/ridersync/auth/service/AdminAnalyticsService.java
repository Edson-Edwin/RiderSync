package com.ridersync.auth.service;

import com.ridersync.auth.dto.DailyCount;
import com.ridersync.auth.repository.UserRepository;
import org.springframework.stereotype.Service;
import org.springframework.web.client.RestTemplate;

import java.time.ZonedDateTime;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

@Service
public class AdminAnalyticsService {

    private final UserRepository userRepository;
    private final RestTemplate restTemplate;

    public AdminAnalyticsService(UserRepository userRepository) {
        this.userRepository = userRepository;
        this.restTemplate = new RestTemplate();
    }

    public List<DailyCount> getUserGrowthStats(int daysAgo) {
        ZonedDateTime startDate = ZonedDateTime.now().minusDays(daysAgo);
        return userRepository.getUserGrowthStats(startDate);
    }

    @SuppressWarnings("null")
    public Map<String, String> getSystemHealth() {
        Map<String, String> healthStatus = new HashMap<>();
        
        // Define services to check (Docker container names)
        Map<String, String> services = new HashMap<>();
        services.put("auth-service", "http://auth-service:8081/");
        services.put("ride-service", "http://ride-service:8082/");
        services.put("gps-service", "http://gps-service:8083/");
        services.put("websocket-service", "http://websocket-service:8084/");
        services.put("chat-service", "http://chat-service:8085/");
        services.put("ai-service", "http://ai-service:8086/");
        services.put("routing-service", "http://routing-service:8087/");
        services.put("media-service", "http://media-service:8088/");
        services.put("notification-service", "http://notification-service:8089/");

        for (Map.Entry<String, String> entry : services.entrySet()) {
            try {
                restTemplate.getForEntity(entry.getValue(), String.class);
                healthStatus.put(entry.getKey(), "UP");
            } catch (org.springframework.web.client.HttpStatusCodeException e) {
                // If it returns a 4xx or 5xx, the service is still UP
                healthStatus.put(entry.getKey(), "UP");
            } catch (Exception e) {
                healthStatus.put(entry.getKey(), "DOWN");
            }
        }

        return healthStatus;
    }
}
