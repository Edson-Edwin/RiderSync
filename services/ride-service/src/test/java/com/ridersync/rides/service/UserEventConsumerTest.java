package com.ridersync.rides.service;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.springframework.boot.test.context.runner.ApplicationContextRunner;
import org.springframework.boot.test.system.CapturedOutput;
import org.springframework.boot.test.system.OutputCaptureExtension;

import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;

class UserEventConsumerTest {
    private final ApplicationContextRunner context = new ApplicationContextRunner()
            .withUserConfiguration(UserEventConsumer.class);

    @Test
    void profileReadsDoNotRequireAUserCreatedListener() {
        context.run(beans -> assertThat(beans).doesNotHaveBean(UserEventConsumer.class));
    }

    @Test
    @ExtendWith(OutputCaptureExtension.class)
    void diagnosticsOmitAccountDataAndDoNotClaimProfileSync(CapturedOutput output) {
        context.withPropertyValues("ridersync.user.created.listener.enabled=true").run(beans -> {
            assertThat(beans).hasSingleBean(UserEventConsumer.class);
            beans.getBean(UserEventConsumer.class).consumeUserCreatedEvent(
                    Map.of("userId", "fixture-id", "fullName", "Fixture Name", "email", "test@example.invalid"));
            assertThat(output.getAll()).doesNotContain("fixture-id", "Fixture Name", "test@example.invalid", "synced");
        });
    }
}
