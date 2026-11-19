package com.ridersync.rides.domain;

import com.fasterxml.jackson.databind.JsonNode;
import com.ridersync.rides.service.RideFieldException;
import jakarta.persistence.Column;
import jakarta.persistence.Embeddable;
import java.time.Clock;
import java.time.OffsetDateTime;
import java.time.ZonedDateTime;
import java.time.format.DateTimeParseException;
import java.util.Set;

@Embeddable
public class RideBriefing {
    @Column(name="experience_level") private String experienceLevel;
    @Column(name="pace_policy") private String pacePolicy;
    @Column(name="terrain") private String terrain;
    @Column(name="estimated_return_at") private OffsetDateTime estimatedReturnAt;
    @Column(name="participant_cap") private Integer participantCap;
    @Column(name="approval_policy", nullable=false) private String approvalPolicy = "OPEN";
    @Column(name="pillion_policy") private String pillionPolicy;
    @Column(name="required_gear") private String requiredGear;

    public String getExperienceLevel() { return experienceLevel; }
    public String getPacePolicy() { return pacePolicy; }
    public String getTerrain() { return terrain; }
    public OffsetDateTime getEstimatedReturnAt() { return estimatedReturnAt; }
    public Integer getParticipantCap() { return participantCap; }
    public String getApprovalPolicy() { return approvalPolicy; }
    public String getPillionPolicy() { return pillionPolicy; }
    public String getRequiredGear() { return requiredGear; }

    public void apply(JsonNode fields, ZonedDateTime departure, Clock clock) {
        if (fields==null || fields.isNull()) return;
        if (!fields.isObject()) throw new RideFieldException("briefing","Supply a ride briefing object.");
        fields.fields().forEachRemaining(entry -> {
            var name=entry.getKey();
            var value=entry.getValue();
            switch (name) {
                case "experience_level" -> experienceLevel=choice(name,value,Set.of("NEW_RIDER_FRIENDLY","SOME_EXPERIENCE","EXPERIENCED"));
                case "pace_policy" -> pacePolicy=choice(name,value,Set.of("SOCIAL","STEADY","REGROUP_AT_STOPS"));
                case "terrain" -> terrain=choice(name,value,Set.of("PAVED","MIXED","UNPAVED"));
                case "pillion_policy" -> pillionPolicy=choice(name,value,Set.of("WELCOME","ASK_FIRST","SOLO_ONLY"));
                case "approval_policy" -> approvalPolicy=value.isNull() ? "OPEN" : choice(name,value,Set.of("OPEN","APPROVAL_REQUIRED"));
                case "participant_cap" -> {
                    if (!value.isNull() && (!value.isIntegralNumber() || !value.canConvertToInt() || value.intValue()<1))
                        throw bad(name,"Enter a positive whole number including the owner.");
                    participantCap=value.isNull() ? null : value.intValue();
                }
                case "required_gear" -> {
                    if (!value.isNull() && (!value.isTextual() || value.textValue().strip().length()>300))
                        throw bad(name,"Enter at most 300 characters of required gear.");
                    requiredGear=value.isNull() || value.textValue().isBlank() ? null : value.textValue().strip();
                }
                case "estimated_return_at" -> {
                    if (value.isNull()) estimatedReturnAt=null;
                    else {
                        if (!value.isTextual()) throw bad(name,"Include a date, time and UTC offset.");
                        try { estimatedReturnAt=OffsetDateTime.parse(value.textValue()).withOffsetSameInstant(java.time.ZoneOffset.UTC); }
                        catch (DateTimeParseException e) { throw bad(name,"Include a date, time and UTC offset."); }
                        if (!estimatedReturnAt.toInstant().isAfter(clock.instant())) throw bad(name,"Choose a future return time.");
                    }
                }
                default -> throw bad(name,"Unknown briefing field.");
            }
        });
        validateDeparture(departure);
    }

    public void validateDeparture(ZonedDateTime departure) {
        if (estimatedReturnAt!=null && departure!=null && !estimatedReturnAt.toInstant().isAfter(departure.toInstant()))
            throw bad("estimated_return_at","Choose a return after the planned departure.");
    }

    private static String choice(String field,JsonNode value,Set<String> choices) {
        if (value.isNull()) return null;
        if (!value.isTextual() || !choices.contains(value.textValue())) throw bad(field,"Select one of the available options.");
        return value.textValue();
    }

    private static RideFieldException bad(String name,String reason) { return new RideFieldException("briefing."+name,reason); }
}
