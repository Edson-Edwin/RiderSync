package com.ridersync.rides.security;

import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.http.HttpMethod;
import org.springframework.security.config.annotation.web.builders.HttpSecurity;
import org.springframework.security.config.annotation.web.configuration.EnableWebSecurity;
import org.springframework.security.config.http.SessionCreationPolicy;
import org.springframework.security.web.SecurityFilterChain;
import org.springframework.security.web.authentication.UsernamePasswordAuthenticationFilter;

@Configuration
@EnableWebSecurity
public class SecurityConfig {

    private final JwtAuthenticationFilter jwtAuthenticationFilter;

    public SecurityConfig(JwtAuthenticationFilter jwtAuthenticationFilter) {
        this.jwtAuthenticationFilter = jwtAuthenticationFilter;
    }

    @Bean
    public SecurityFilterChain securityFilterChain(HttpSecurity http) throws Exception {
        http
                .cors(org.springframework.security.config.Customizer.withDefaults())
                .csrf(csrf -> csrf.disable())
                .exceptionHandling(e -> e.authenticationEntryPoint(new org.springframework.security.web.authentication.HttpStatusEntryPoint(org.springframework.http.HttpStatus.UNAUTHORIZED)))
                .sessionManagement(session -> session.sessionCreationPolicy(SessionCreationPolicy.STATELESS))
                .authorizeHttpRequests(auth -> auth
                        .requestMatchers(HttpMethod.OPTIONS, "/**").permitAll()
                        .requestMatchers(HttpMethod.POST,"/api/v1/rides/shared-recap").permitAll()
                        .requestMatchers("/api/v1/rides/*/recap","/api/v1/rides/*/recap/**").authenticated()
                        .requestMatchers("/api/v1/rides/*/departure-board", "/api/v1/rides/*/departure-board/**",
                                "/api/v1/rides/*/my-buddies").authenticated()
                        .requestMatchers("/api/v1/rides/*/bike-choice","/api/v1/rides/*/shared-bikes").authenticated()
                        .requestMatchers("/api/v1/rides/event-groups/**","/api/v1/rides/*/event-listings").authenticated()
                        .requestMatchers("/api/v1/rides/admin/**").hasRole("ADMIN")
                        .requestMatchers(HttpMethod.GET, "/api/v1/geocoding/**").permitAll()
                        .requestMatchers(HttpMethod.GET,"/api/v1/rides/clubs").permitAll()
                        .requestMatchers("/api/v1/rides/clubs","/api/v1/rides/clubs/**").authenticated()
                        .requestMatchers("/api/v1/rides/me/draft", "/api/v1/rides/me/update-push/**","/api/v1/rides/me/event-trips","/api/v1/rides/me/event-trips/**").authenticated()
                        .requestMatchers("/api/v1/rides/family-shares", "/api/v1/rides/family-shares/**",
                                "/api/v1/rides/*/family-sharing", "/api/v1/rides/*/family-sharing/**").authenticated()
                        .requestMatchers("/api/v1/rides/*/group-sharing","/api/v1/rides/*/group-sharing/**").authenticated()
                        .requestMatchers("/api/v1/rides/*/voice", "/api/v1/rides/*/voice/**").authenticated()
                        .requestMatchers(HttpMethod.GET, "/api/v1/rides", "/api/v1/rides/**").permitAll()
                        .requestMatchers("/health", "/actuator/**", "/error").permitAll()
                        .anyRequest().authenticated()
                )
                .addFilterBefore(jwtAuthenticationFilter, UsernamePasswordAuthenticationFilter.class);

        return http.build();
    }
}
