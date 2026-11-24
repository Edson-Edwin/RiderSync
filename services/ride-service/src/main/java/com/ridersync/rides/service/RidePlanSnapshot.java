package com.ridersync.rides.service;

import com.ridersync.rides.domain.Ride;
import com.ridersync.rides.domain.Waypoint;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Objects;

/** Immutable projection of rider-facing fields. New row IDs and routing estimates are not announcements. */
public record RidePlanSnapshot(String departure,String meeting,String route,Map<String,String> briefing) {
    public record Change(String field,String before,String after) {}

    static RidePlanSnapshot capture(Ride ride) {
        var points=ride.getWaypoints().stream().sorted(Comparator.comparingInt(Waypoint::getSequenceOrder)).toList();
        var first=points.isEmpty()? null : points.getFirst();
        String meeting=withLabel(ride.getStartLocationName(),first);
        var route=new ArrayList<String>();
        for (int i=1;i<points.size();i++) {
            var point=points.get(i);
            route.add(withLabel(i==points.size()-1?ride.getEndLocationName():null,point));
        }
        if (points.size()<2 && ride.getEndLocationName()!=null) route.add(ride.getEndLocationName());
        var briefing=ride.getBriefing();
        var fields=new LinkedHashMap<String,String>();
        fields.put("Experience",words(briefing.getExperienceLevel()));
        fields.put("Pace",words(briefing.getPacePolicy()));
        fields.put("Terrain",words(briefing.getTerrain()));
        fields.put("Return",briefing.getEstimatedReturnAt()==null?null:briefing.getEstimatedReturnAt().toInstant().toString());
        fields.put("Rider limit",Objects.toString(briefing.getParticipantCap(),null));
        fields.put("Approval",words(briefing.getApprovalPolicy()));
        fields.put("Pillions",words(briefing.getPillionPolicy()));
        fields.put("Required gear",briefing.getRequiredGear());
        String departure=ride.getScheduledAt()!=null?ride.getScheduledAt().toInstant().toString():
                ("IMMEDIATE".equals(ride.getDepartureMode())?"Leave now":"Not scheduled");
        return new RidePlanSnapshot(departure,meeting,route.isEmpty()?"No further stops":String.join(" → ",route),fields);
    }

    private static String withLabel(String label,Waypoint point) {
        if (point==null) return label==null || label.isBlank()?"Not specified":label;
        String name=Objects.toString(point.getLocationName(),"Unnamed stop");
        if(label!=null && !label.isBlank() && !label.equals(name)) name=label+" · "+name;
        var parts=new ArrayList<String>();
        parts.add(name+" ("+point.getLatitude()+", "+point.getLongitude()+")");
        if (Boolean.TRUE.equals(point.getIsStopover())) parts.add("Stopover");
        var plan=point.getStopPlan();
        if (plan!=null) {
            if (plan.kind()!=null) parts.add(words(plan.kind()));
            if (plan.dwellMinutes()!=null) parts.add(plan.dwellMinutes()+" min");
            if (plan.facilities()!=null) parts.add(plan.facilities());
        }
        return String.join(" · ",parts);
    }
    private static String words(String value) {
        return value==null?null:value.toLowerCase(Locale.ROOT).replace('_',' ');
    }

    List<Change> changesTo(RidePlanSnapshot next) {
        var result=new ArrayList<Change>();
        add(result,"DEPARTURE",departure,next.departure);
        add(result,"MEETING_POINT",meeting,next.meeting);
        add(result,"ROUTE",route,next.route);
        for (var field:briefing.keySet()) {
            String before=briefing.get(field), after=next.briefing.get(field);
            if (!Objects.equals(before,after)) result.add(new Change("BRIEFING",
                    field+" · "+Objects.toString(before,"Not specified"),field+" · "+Objects.toString(after,"Not specified")));
        }
        return result;
    }
    private static void add(List<Change> result,String field,String before,String after) {
        if(!Objects.equals(before,after)) result.add(new Change(field,before,after));
    }
}
