package com.ridersync.rides.config;

import java.util.Arrays;
import java.util.List;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.context.annotation.Profile;
import org.springframework.web.cors.CorsConfiguration;
import org.springframework.web.cors.CorsConfigurationSource;
import org.springframework.web.cors.UrlBasedCorsConfigurationSource;

@Configuration
@Profile("render")
public class RenderWebConfig {
    @Bean
    public CorsConfigurationSource corsConfigurationSource(@Value("${CORS_ORIGINS}") String origins) {
        List<String> allowed = Arrays.stream(origins.split(",")).map(String::trim)
                .filter(s -> !s.isEmpty()).toList();
        if (allowed.isEmpty() || allowed.contains("*")) {
            throw new IllegalArgumentException("CORS_ORIGINS must list explicit frontend origins");
        }
        CorsConfiguration config = new CorsConfiguration();
        config.setAllowedOrigins(allowed);
        config.setAllowedMethods(List.of("GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"));
        config.setAllowedHeaders(List.of("Authorization", "Content-Type", "Idempotency-Key", "X-Ride-Sharing-Grant"));
        config.setExposedHeaders(List.of("Retry-After"));
        config.setMaxAge(3600L);
        UrlBasedCorsConfigurationSource source = new UrlBasedCorsConfigurationSource();
        source.registerCorsConfiguration("/**", config);
        return source;
    }
}
