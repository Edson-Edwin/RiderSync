package com.ridersync.auth;

import java.util.List;
import org.flywaydb.core.Flyway;
import org.springframework.boot.SpringApplication;
import org.springframework.boot.autoconfigure.SpringBootApplication;
import org.springframework.scheduling.annotation.EnableScheduling;

@SpringBootApplication
@EnableScheduling
public class AuthServiceApplication {

    public static void main(String[] args) {
        String root = System.getenv("RIDERSYNC_MIGRATION_ROOT");
        if (root != null) {
            for (String schema : List.of("auth_schema", "rides_schema", "rental_schema")) {
                Flyway.configure()
                        .dataSource(System.getenv("SPRING_DATASOURCE_URL"),
                                System.getenv("SPRING_DATASOURCE_USERNAME"),
                                System.getenv("SPRING_DATASOURCE_PASSWORD"))
                        .schemas(schema).defaultSchema(schema)
                        .outOfOrder(Boolean.parseBoolean(System.getenv("SPRING_FLYWAY_OUT_OF_ORDER")))
                        .locations("filesystem:" + root + "/" + schema).load().migrate();
            }
            return;
        }
        SpringApplication.run(AuthServiceApplication.class, args);
    }
}
