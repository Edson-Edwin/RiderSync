import React, { useCallback, useEffect, useState } from "react";
import { useParams, useNavigate } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useRideLeadership } from "../../hooks/useRideLeadership";
import { applyLeadership, rideRole } from "../../lib/rideRoles";
import { RidesAPI } from "../../api";
import { readRideMapDraft, saveRideMapDraft } from "../../lib/rideMapDraft";
import { useAuth } from "../../context/AuthContext";
import GeospatialExplorer from "./GeospatialExplorer";

export default function MapLoader({ draftKey }) {
  const { rideId } = useParams(),
    navigate = useNavigate(),
    { user } = useAuth(),
    client = useQueryClient();
  const [rideDraft, setRideDraft] = useState(() => readRideMapDraft(draftKey));
  const changeDraft = useCallback(fields => {
    setRideDraft(current => current && { ...current, ...fields });
  }, []);
  useEffect(() => {
    saveRideMapDraft(draftKey, rideDraft);
  }, [draftKey, rideDraft]);
  const [visible, setVisible] = useState(document.visibilityState !== "hidden");
  useEffect(() => {
    const changed = () => setVisible(document.visibilityState !== "hidden");
    document.addEventListener("visibilitychange", changed);
    return () => document.removeEventListener("visibilitychange", changed);
  }, []);
  const key = ["rides", "map", rideId, user?.id];
  const {
    data: ride,
    error,
    isPending,
  } = useQuery({
    queryKey: key,
    enabled: !!rideId,
    queryFn: () => RidesAPI.get(rideId),
    refetchInterval: visible ? 5000 : false,
    refetchOnWindowFocus: "always",
    retry: 1,
  });
  const { data: participants = [], isSuccess: participantsLoaded } = useQuery({
    queryKey: ["rides", "map-participants", rideId, user?.id],
    enabled: !!rideId,
    queryFn: () => RidesAPI.listParticipants(rideId),
    refetchInterval: visible ? 5000 : false,
    refetchOnWindowFocus: "always",
  });
  const rideWithRoster = ride ? { ...ride, participants, participantsLoaded } : null;
  const leadership = useRideLeadership(rideId, user?.id, Boolean(ride && (ride.privacy === 'PRIVATE' || rideRole(rideWithRoster, user?.id))));
  const currentRide = applyLeadership(rideWithRoster, leadership.data);
  if (rideId && isPending) return <p role="status">Loading ride map…</p>;
  if (rideId && error && (!ride || error.status === 403 || error.status === 404))
    return (
      <section role="alert">
        <h1>Ride map unavailable</h1>
        <p>{error.message}</p>
        <button onClick={() => navigate("/rides")}>Return to rides</button>
      </section>
    );
  return (
    <GeospatialExplorer
      onBackToHome={() => navigate("/")}
      rideDraft={rideDraft}
      onChangeRideDraft={changeDraft}
      onCancelRideDraft={() => {
        saveRideMapDraft(draftKey, null);
        navigate("/maps", { replace: true });
      }}
      onRideCreatedSuccess={created => {
        saveRideMapDraft(draftKey, null);
        client.invalidateQueries({ queryKey: ["rides"] });
        client.invalidateQueries({ queryKey: ["my_rides", user.id] });
        navigate(`/rides/${created.id}`, { replace: true });
      }}
      rideToLoad={currentRide}
      onRideUpdated={(updated) => {
        client.setQueryData(key, updated);
        client.invalidateQueries({ queryKey: ["rides"] });
        client.invalidateQueries({ queryKey: ["my_rides", user.id] });
      }}
    />
  );
}
