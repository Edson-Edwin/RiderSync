package com.ridersync.auth.service;

import com.fasterxml.jackson.databind.DeserializationFeature;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.PropertyNamingStrategies;
import com.fasterxml.jackson.databind.json.JsonMapper;
import com.ridersync.auth.domain.Motorcycle;
import com.ridersync.auth.dto.AuthDto;
import com.ridersync.auth.repository.MotorcycleRepository;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.http.HttpStatus;
import org.springframework.web.server.ResponseStatusException;
import java.time.Year;
import java.time.ZoneOffset;

import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

class MotorcycleOptionalFieldsTest {
    private final ObjectMapper json = JsonMapper.builder()
            .propertyNamingStrategy(PropertyNamingStrategies.SNAKE_CASE)
            .disable(DeserializationFeature.FAIL_ON_UNKNOWN_PROPERTIES).build();
    private final UUID userId = UUID.randomUUID();
    private final UUID bikeId = UUID.randomUUID();
    private Motorcycle bike;
    private UserService service;
    private MotorcycleRepository motorcycles;

    @BeforeEach void setUp() {
        bike = Motorcycle.builder().id(bikeId).userId(userId).make("Honda")
                .model("CB350").year(2025).licensePlate("KL 01 AB 1234")
                .color("Blue").displacementCc(350).ownerName("Jamie Rider")
                .isPrimary(true).build();
        motorcycles = mock(MotorcycleRepository.class);
        when(motorcycles.findByIdAndUserId(bikeId, userId)).thenReturn(Optional.of(bike));
        when(motorcycles.findByUserId(userId)).thenAnswer(ignored -> List.of(bike));
        when(motorcycles.save(any(Motorcycle.class))).thenAnswer(call -> call.getArgument(0));
        service = new UserService(null, motorcycles, null, null, null, null, json, null, null);
    }

    private AuthDto.MotorcycleRequest request(String extraFields) throws Exception {
        return json.readValue("{\"make\":\"Honda\",\"model\":\"CB350\",\"year\":2025" + extraFields + "}",
                AuthDto.MotorcycleRequest.class);
    }

    private Map<String, Object> values(AuthDto.MotorcycleResponse response) {
        return json.convertValue(response, new com.fasterxml.jackson.core.type.TypeReference<>() {});
    }

    @ParameterizedTest
    @ValueSource(strings = {"license_plate", "color", "engine_cc", "owner_name"})
    void explicitNullClearsOnlyThatSuppliedOptionalField(String field) throws Exception {
        var original = values(service.getUserMotorcycles(userId).getFirst());
        var result = values(service.updateMotorcycle(userId, bikeId, request(",\"" + field + "\":null")));
        assertThat(result).containsEntry(field, null);
        original.forEach((key, value) -> {
            if (!key.equals(field)) assertThat(result).containsEntry(key, value);
        });
        assertThat(values(service.getUserMotorcycles(userId).getFirst())).containsEntry(field, null);
    }

    @Test void omittedOptionalFieldsSurviveAnUnrelatedUpdate() throws Exception {
        var original = values(service.getUserMotorcycles(userId).getFirst());
        var update = request("");
        update.setModel("CB350 RS");
        var result = values(service.updateMotorcycle(userId, bikeId, update));
        assertThat(result).containsEntry("model", "CB350 RS");
        for (var field : List.of("license_plate", "color", "engine_cc", "owner_name", "is_primary")) {
            assertThat(result).containsEntry(field, original.get(field));
        }
    }

    @Test void explicitlyUnsettingPrimaryPreservesOmittedOptionalDetails() throws Exception {
        var result = values(service.updateMotorcycle(userId, bikeId, request(",\"is_primary\":false")));
        assertThat(result).containsEntry("is_primary", false).containsEntry("engine_cc", 350)
                .containsEntry("license_plate", "KL 01 AB 1234").containsEntry("color", "Blue")
                .containsEntry("owner_name", "Jamie Rider");
    }

    @Test void suppliedValuesStillReplaceTheCurrentDetails() throws Exception {
        var result = values(service.updateMotorcycle(userId, bikeId,
                request(",\"license_plate\":\"KL 02 CD 5678\",\"color\":\"Green\",\"engine_cc\":650,\"owner_name\":\"Alex Rider\"")));
        assertThat(result).containsEntry("license_plate", "KL 02 CD 5678")
                .containsEntry("color", "Green").containsEntry("engine_cc", 650)
                .containsEntry("owner_name", "Alex Rider");
    }

    @Test void completeConstructorTreatsNullArgumentsAsExplicitClears() {
        var update = new AuthDto.MotorcycleRequest("Honda", "CB350", 2025, null, null, null, null, null);
        var result = values(service.updateMotorcycle(userId, bikeId, update));
        for (var field : List.of("license_plate", "color", "engine_cc", "owner_name")) {
            assertThat(result).containsEntry(field, null);
        }
        assertThat(result).containsEntry("is_primary", true);
    }

    @Test void presenceMetadataIsNotAClientWritableOrSerializedField() throws Exception {
        var update = request(",\"license_plate_supplied\":true,\"color_supplied\":true,\"displacement_cc_supplied\":true,\"owner_name_supplied\":true");
        var result = values(service.updateMotorcycle(userId, bikeId, update));
        assertThat(result).containsEntry("license_plate", "KL 01 AB 1234")
                .containsEntry("color", "Blue").containsEntry("engine_cc", 350)
                .containsEntry("owner_name", "Jamie Rider");
        var serialized = json.readTree(json.writeValueAsString(update));
        assertThat(serialized.has("license_plate_supplied")).isFalse();
        assertThat(serialized.has("color_supplied")).isFalse();
        assertThat(serialized.has("displacement_cc_supplied")).isFalse();
        assertThat(serialized.has("owner_name_supplied")).isFalse();
    }
    private AuthDto.MotorcycleRequest numbers(String fields) throws Exception {
        return json.readValue("{\"make\":\"Demo\",\"model\":\"Bike\"" + fields + "}",
                AuthDto.MotorcycleRequest.class);
    }

    @Test void supportsOptionalNumbersForElectricBikesAndExplicitYearClear() throws Exception {
        var electric = service.addMotorcycle(userId, numbers(""));
        assertThat(electric.getYear()).isNull();
        assertThat(electric.getDisplacementCc()).isNull();

        service.updateMotorcycle(userId, bikeId, numbers(""));
        assertThat(bike.getYear()).isEqualTo(2025);
        service.updateMotorcycle(userId, bikeId, numbers(",\"year\":null"));
        assertThat(bike.getYear()).isNull();
        assertThat(bike.getDisplacementCc()).isEqualTo(350);
    }

    @Test void preservesLegacyRowsAndDisplaysImpossibleNumbersAsUnknown() throws Exception {
        bike.setYear(-1);
        bike.setDisplacementCc(-100);
        var result = service.updateMotorcycle(userId, bikeId, numbers(""));
        assertThat(result.getYear()).isNull();
        assertThat(result.getDisplacementCc()).isNull();
        assertThat(bike.getYear()).isEqualTo(-1);
        assertThat(bike.getDisplacementCc()).isEqualTo(-100);
    }

    @Test void acceptsOldBikesAndInclusiveUpperLimits() throws Exception {
        int nextYear = Year.now(ZoneOffset.UTC).getValue() + 1;
        var vintage = service.addMotorcycle(userId, numbers(",\"year\":1885,\"engine_cc\":1"));
        assertThat(vintage.getYear()).isEqualTo(1885);
        assertThat(vintage.getDisplacementCc()).isOne();
        var nextModel = service.updateMotorcycle(userId, bikeId,
                numbers(",\"year\":" + nextYear + ",\"engine_cc\":10000"));
        assertThat(nextModel.getYear()).isEqualTo(nextYear);
        assertThat(nextModel.getDisplacementCc()).isEqualTo(10000);
    }

    @ParameterizedTest
    @ValueSource(strings = {"year", "engine_cc"})
    void rejectsMalformedOrOutOfRangeValuesBeforeUpdatingAnyMotorcycle(String field) throws Exception {
        int tooLarge = field.equals("year") ? Year.now(ZoneOffset.UTC).getValue() + 2 : 10001;
        String belowRange = field.equals("year") ? "1884" : "0";
        for (String value : List.of("-1", belowRange, String.valueOf(tooLarge), "2.5", "2e3",
                "true", "[]", "{}", "\"2020\"", "\"abc\"", "\"\"", "99999999999999999")) {
            var bad = numbers(",\"is_primary\":true,\"" + field + "\":" + value);
            for (Runnable write : List.<Runnable>of(() -> service.addMotorcycle(userId, bad),
                    () -> service.updateMotorcycle(userId, bikeId, bad))) {
                assertThatThrownBy(write::run).as("%s=%s", field, value)
                        .isInstanceOfSatisfying(ResponseStatusException.class, error -> {
                            assertThat(error.getStatusCode()).isEqualTo(HttpStatus.BAD_REQUEST);
                            assertThat(error.getReason()).contains(field);
                        });
            }
        }
        verify(motorcycles, never()).findByUserIdAndIsPrimaryTrue(userId);
        verify(motorcycles, never()).save(any());
        assertThat(bike.getMake()).isEqualTo("Honda");
    }
}
