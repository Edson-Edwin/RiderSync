package com.ridersync.rides;

import java.time.Clock;
import org.springframework.context.annotation.Bean;
import org.springframework.boot.SpringApplication;
import org.springframework.boot.autoconfigure.SpringBootApplication;

@org.springframework.scheduling.annotation.EnableScheduling
@SpringBootApplication
public class RideServiceApplication {

    @Bean
    Clock rideClock() {
        return Clock.systemUTC();
    }

    public static void main(String[] args) {
        SpringApplication.run(RideServiceApplication.class, args);
    }
}
