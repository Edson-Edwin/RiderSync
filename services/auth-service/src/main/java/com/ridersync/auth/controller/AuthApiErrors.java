package com.ridersync.auth.controller;

import java.util.Map;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.RestControllerAdvice;
import org.springframework.web.server.ResponseStatusException;

@RestControllerAdvice
public class AuthApiErrors {
    @ExceptionHandler(ResponseStatusException.class)
    public ResponseEntity<Map<String, String>> expectedFailure(ResponseStatusException failure) {
        var response = ResponseEntity.status(failure.getStatusCode()).headers(failure.getHeaders());
        String reason = failure.getReason();
        return reason == null ? response.build() : response.body(Map.of("message", reason));
    }
}
