import React, { useEffect, useState } from "react";
import { useParams, useNavigate } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { RidesAPI } from "../../api";
import { useAuth } from "../../context/AuthContext";
import GeospatialExplorer from "./GeospatialExplorer";

export default function MapLoader({
  onBackToHome,
  rideToLoad,
  setRideToLoad,
  ...rest
}) {
  const { rideId } = useParams(),
    navigate = useNavigate(),
    { user } = useAuth(),
    client = useQueryClient();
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
    refetchInterval: visible ? 15000 : false,
  });
  if (rideId && isPending) return <p role="status">Loading ride map…</p>;
  if (rideId && !ride && error)
    return (
      <section role="alert">
        <h1>Ride map unavailable</h1>
        <p>{error.message}</p>
        <button onClick={() => navigate("/rides")}>Return to rides</button>
      </section>
    );
  return (
    <GeospatialExplorer
      key={rideId || "solo"}
      onBackToHome={onBackToHome || (() => navigate("/"))}
      {...rest}
      rideToLoad={
        rideId ? (ride ? { ...ride, participants, participantsLoaded } : null) : rideToLoad
      }
      onRideUpdated={(updated) => {
        setRideToLoad?.(updated);
        client.setQueryData(key, updated);
        client.invalidateQueries({ queryKey: ["rides"] });
      }}
    />
  );
}
