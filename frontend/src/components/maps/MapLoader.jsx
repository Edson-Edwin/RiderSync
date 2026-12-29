import React, { useCallback, useEffect, useRef, useState } from "react";
import { useParams, useNavigate } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useRideLeadership } from "../../hooks/useRideLeadership";
import { useEarlyMapRoute } from "../../hooks/useEarlyMapRoute";
import { acceptedRider, applyLeadership, canLeadRide, rideRole } from "../../lib/rideRoles";
import { isTemporaryMapError, projectedMapKey, readRideMap } from "../../lib/rideMapRead";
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
  const fullRefresh = useRef(true);
  useEffect(() => {
    const reset = () => { fullRefresh.current = true; };
    const changed = () => {
      reset();
      setVisible(document.visibilityState !== "hidden");
    };
    document.addEventListener("visibilitychange", changed, true);
    window.addEventListener("online", reset, true);
    return () => {
      document.removeEventListener("visibilitychange", changed, true);
      window.removeEventListener("online", reset, true);
    };
  }, []);
  const mode = import.meta.env.VITE_RIDE_MAP_READ_MODE;
  const projected = Boolean(user?.id && rideId && (mode === 'rest' || mode === 'graphql'));
  const key = projected ? projectedMapKey(mode, rideId, user.id) : ["rides", "map", rideId, user?.id];
  const {
    data: result,
    error,
    isPending,
  } = useQuery({
    queryKey: key,
    enabled: !!rideId,
    queryFn: ({ signal }) => {
      if (!projected) return RidesAPI.get(rideId, { signal });
      const state = client.getQueryState(key);
      const reuse = !fullRefresh.current && !state?.isInvalidated && state?.status === 'success';
      fullRefresh.current = false;
      return readRideMap(rideId, mode, signal, reuse ? state.data : undefined);
    },
    refetchInterval: visible ? 5000 : false,
    refetchOnWindowFocus: "always",
    retry: projected ? (count, err) => count < 1 && ![401, 403, 404].includes(err.status) : 1,
    ...(projected && { gcTime: 0 }),
  });
  const preview = useEarlyMapRoute(projected && isPending, rideId, user?.id, mode);
  const ride = result?.mapError ? null : result || preview;
  const { data: participants = [], isSuccess: participantsLoaded, error: rosterError } = useQuery({
    queryKey: ["rides", "map-participants", rideId, user?.id],
    enabled: !!rideId && !projected,
    queryFn: ({ signal }) => RidesAPI.listParticipants(rideId, { signal }),
    refetchInterval: visible ? 5000 : false,
    refetchOnWindowFocus: "always",
  });
  const rideWithRoster = projected ? ride : ride && {
    ...ride, participants: rosterError ? [] : participants, participantsLoaded, rosterError: rosterError?.message,
  };
  const readLeadership = Boolean(ride && (ride.rosterTemporary || (!rideWithRoster.rosterError && (ride.privacy === 'PRIVATE' || rideRole(rideWithRoster, user?.id)))));
  const leadership = useRideLeadership(rideId, user?.id, readLeadership);
  const deniedLeadership = projected && readLeadership && [401, 403, 404].includes(leadership.error?.status);
  let currentRide = applyLeadership(rideWithRoster, leadership.data);
  if (deniedLeadership) {
    currentRide = { ...ride, participants: [], participantsLoaded: false, rosterError: 'Ride membership changed.' };
  } else if (projected && currentRide && !canLeadRide(rideRole(currentRide, user.id))) {
    // A newer leadership refresh can revoke access to pending rows from the last roster.
    currentRide = { ...currentRide, participants: currentRide.participants.filter(acceptedRider) };
  }
  if (rideId && isPending && !preview) return <p role="status">Loading ride map…</p>;
  const transientRefresh = projected && ride && isTemporaryMapError(error);
  const mapError = result?.mapError || (deniedLeadership && ride.privacy === 'PRIVATE' && leadership.error) || (!transientRefresh && error);
  if (rideId && mapError && (projected || !ride || [401, 403, 404].includes(mapError.status)))
    return (
      <section role="alert">
        <h1>Ride map unavailable</h1>
        <p>{mapError.message}</p>
        <button onClick={() => navigate("/rides")}>Return to rides</button>
      </section>
    );
  if (!deniedLeadership && (transientRefresh || ride?.rosterTemporary)) {
    // Keep the last usable route and draft while suspending membership-dependent work.
    const refreshRole = ride.rosterTemporary && !leadership.data ? undefined : rideRole(currentRide, user?.id);
    currentRide = { ...currentRide, participants: [], participantsLoaded: false, refreshRole, refreshDelayed: true,
      rosterError: 'Showing the last available route until the connection recovers.' };
  }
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
      projected={projected}
      onRideUpdated={(updated) => {
        if (!projected) client.setQueryData(key, updated);
        client.invalidateQueries({ queryKey: ["rides"] });
        client.invalidateQueries({ queryKey: ["my_rides", user.id] });
      }}
    />
  );
}
