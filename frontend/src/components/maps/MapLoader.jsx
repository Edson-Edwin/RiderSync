import React, { useCallback, useEffect, useState } from "react";
import { useParams, useNavigate } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useRideLeadership } from "../../hooks/useRideLeadership";
import { applyLeadership, rideRole } from "../../lib/rideRoles";
import { RidesAPI } from "../../api";
import { readRideMapDraft, saveRideMapDraft } from '../../lib/rideMapDraft';
import { draftCoverUrl, draftDeparture, formPatch, newRideDraft, normalizeDraft } from '../../lib/accountRideDraft';
import { DraftBoundary, DraftControls, useAccountRideDraft } from '../rides/AccountRideDraft';
import { useAuth } from "../../context/AuthContext";
import GeospatialExplorer from "./GeospatialExplorer";

function DraftMap({ editor, state, legacyKey }) {
  const navigate = useNavigate();
  const client = useQueryClient();
  const { user } = useAuth();
  const [legacy] = useState(() => readRideMapDraft(legacyKey));
  const [migrationError, setMigrationError] = useState('');
  const [importing, setImporting] = useState(false);
  const change = useCallback(fields => {
    editor.edit(current => {
      if (!current) return current;
      const patch = {};
      if (fields.mapWaypoints) patch.waypoints = fields.mapWaypoints.map(w => ({
        id: String(w.id), name: w.name ?? '', latitude: w.lat ?? null, longitude: w.lon ?? null, stop_plan: w.stop_plan ?? null,
      }));
      for (const field of ['briefing','privacy','departure_mode']) if (field in fields) patch[field] = fields[field];
      if ('rideDate' in fields) patch.departure_date = fields.rideDate;
      if ('rideTime' in fields) patch.departure_time = fields.rideTime;
      return formPatch(current, patch);
    });
  }, [editor]);
  const back = () => navigate('/rides?draft=1');
  if (legacyKey && legacy) {
    const migrate = async () => {
      setImporting(true);
      try {
        const oldPoints = legacy.mapWaypoints || legacy.waypoints;
        const cover = draftCoverUrl(legacy.imageUrl || legacy.image_url);
        const draft = normalizeDraft({ ...newRideDraft(), title: legacy.title, description: legacy.description || '',
          privacy: legacy.privacy ?? '', vehicle_profile: legacy.vehicleProfile || 'motorcycle',
          departure_mode: legacy.departure_mode || 'SCHEDULED', departure_date: legacy.rideDate ?? '', departure_time: legacy.rideTime ?? '',
          briefing: legacy.briefing || {}, image_url: cover, cover_upload_pending: Boolean((legacy.imageUrl || legacy.image_url) && !cover),
          step: 2, waypoints: oldPoints.map(w => ({ id: w.id, name: w.name ?? '', latitude: w.latitude ?? w.lat ?? null,
            longitude: w.longitude ?? w.lon ?? null, stop_plan: w.stop_plan ?? null })) });
        await editor.flush();
        await editor.replace(draft, state.revision);
        saveRideMapDraft(legacyKey, null);
        navigate('/maps?draft=1', { replace: true });
      } catch (err) { setMigrationError(err.message); } finally { setImporting(false); }
    };
    return <section><h1>Recover previous map draft</h1><p>{legacy.title}</p>
      {state.draft && <p>Importing replaces your current account draft.</p>}
      {migrationError && <p role="alert">{migrationError}</p>}
      <button type="button" disabled={importing} onClick={migrate}>{state.draft ? 'Replace account draft and import' : 'Import into my account'}</button>
      <button type="button" onClick={() => navigate('/maps?draft=1', { replace: true })}>Use account draft instead</button></section>;
  }
  if (!state.draft) return <section><p>No ride draft is saved.</p><button onClick={back}>Open ride form</button></section>;
  const onPublished = created => {
        client.invalidateQueries({ queryKey: ['rides'] }); client.invalidateQueries({ queryKey: ['my_rides', user.id] });
        navigate(`/rides/${created.id}`, { replace: true, state: { publishedRideId: created.id } });
      };
  const d = state.draft;
  const mapDraft = { ...d, ...draftDeparture(d), vehicleProfile: d.vehicle_profile, imageUrl: d.image_url,
    mapWaypoints: d.waypoints.map(w => ({ id: w.id, name: w.name, lat: w.latitude, lon: w.longitude, stop_plan: w.stop_plan })) };
  return <>
    <GeospatialExplorer key={state.epoch} rideDraft={mapDraft} onChangeRideDraft={change}
      onBackToHome={back} onCancelRideDraft={back} publishAccountDraft={editor.publish}
      draftPublishBlocked={d.cover_upload_pending || ['conflict','load-error','loading'].includes(state.status)}
      onRideCreatedSuccess={onPublished} />
    <aside className="map-draft-controls">
      <DraftControls editor={editor} state={state} onDiscard={back} onPublished={onPublished} />
      {d.cover_upload_pending && <p>Return to the ride form to reselect or remove the interrupted cover.</p>}
      <button type="button" onClick={back}>Back to ride form</button>
    </aside>
  </>;
}

export default function MapLoader({ editingDraft, legacyKey }) {
  const editor = useAccountRideDraft();
  if (editingDraft && editor) return <DraftBoundary editor={editor}>{state => <DraftMap editor={editor} state={state} legacyKey={legacyKey} />}</DraftBoundary>;
  return <RideMap />;
}

function RideMap() {
  const { rideId } = useParams(), navigate = useNavigate(), { user } = useAuth(), client = useQueryClient();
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
      rideToLoad={currentRide}
      onRideUpdated={(updated) => {
        client.setQueryData(key, updated);
        client.invalidateQueries({ queryKey: ["rides"] });
        client.invalidateQueries({ queryKey: ["my_rides", user.id] });
      }}
    />
  );
}
