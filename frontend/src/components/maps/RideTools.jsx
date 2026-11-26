import React, { useEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { QRCodeSVG } from "qrcode.react";
import { apiFetch } from "../../api";
import useDialogAccessibility from "../../hooks/useDialogAccessibility";
import "./RideTools.css";
import { PlanReviewDialog } from '../rides/RidePlanUpdates';
import { normalizeWaypoints } from '../../lib/navigation';
import { rideRole } from '../../lib/rideRoles';

const labels = {
  READY: "Ready",
  STOPPING: "Stopping",
  NEED_FUEL: "Need fuel",
  NEED_HELP: "Need help",
  RIDING: "Riding",
};
export function RiderDetails({ rider, connection, onClose }) {
  const [now, setNow] = useState(performance.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(performance.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  if (!rider) return null;
  return (
    <aside className="rider-details" aria-label="Selected rider details">
      <button onClick={onClose} aria-label="Close rider details">
        ×
      </button>
      <strong>{rider.displayName}</strong>
      <p>
        {rider.offline ? 'Last GPS fix' : 'Update received'}{" "}
        {Math.max(0, Math.floor((now - rider.receivedAt) / 1000))} seconds ago
      </p>
      <p>
        GPS accuracy:{" "}
        {Number.isFinite(rider.accuracy)
          ? `within ${Math.round(rider.accuracy)} m`
          : "not supplied by this device"}
      </p>
      <p>
        {rider.offline ? "Offline · last known location" : connection === "live"
          ? "Live connection"
          : "Connection recovering · positions may be delayed"}
      </p>
      {rider.offline && <p>Check roll call for an explicit check-in.</p>}
      {!rider.offline && <p>{Number(rider.speed).toFixed(1)} km/h</p>}
    </aside>
  );
}
export default function RideTools({ ride, userId, waypoints }) {
  const [open, setOpen] = useState(false),
    [sharing, setSharing] = useState(false),
    [busy, setBusy] = useState(false),
    [message, setMessage] = useState("");
  const [directions, setDirections] = useState(null);
  const [selected, setSelected] = useState(0),
    dialog = useRef(null),
    client = useQueryClient();
  useDialogAccessibility(sharing, () => setSharing(false), dialog);
  const { data: statuses = [], error: statusError } = useQuery({
    queryKey: ["ride-statuses", ride.id, userId],
    queryFn: async () => {
      const data = await apiFetch(`/rides/${ride.id}/statuses`);
      if (!Array.isArray(data)) throw new Error("Rider statuses are temporarily unavailable.");
      return data;
    },
    refetchInterval: 5000,
    retry: 1,
  });
  const setStatus = async (status) => {
    setBusy(true);
    setMessage("");
    try {
      await apiFetch(`/rides/${ride.id}/statuses/me`, {
        method: "PUT",
        body: JSON.stringify({ status }),
      });
      await client.invalidateQueries({ queryKey: ["ride-statuses", ride.id] });
      setMessage(`Shared: ${labels[status]}`);
    } catch (e) {
      setMessage(e.message);
    } finally {
      setBusy(false);
    }
  };
  const point = waypoints[selected] || waypoints[0];
  const riderName = (id) => {
    const p = ride.participants?.find(
      (p) => String(p.userId || p.user_id) === id,
    );
    return id === userId ? "You" : p?.fullName || p?.full_name || "Rider";
  };
  const alerts = statuses.filter(
    (s) =>
      s.user_id !== userId &&
      ["STOPPING", "NEED_FUEL", "NEED_HELP"].includes(s.status),
  );
  const url = point
    ? `https://www.google.com/maps/dir/?api=1&destination=${point.lat},${point.lon}`
    : "";
  const text = point
    ? `${ride.title}: ${point.name}\n${point.lat.toFixed(6)}, ${point.lon.toFixed(6)}\n${url}\nRide: ${window.location.origin}/maps/${ride.id}`
    : "";
  return (
    <div className="ride-tools">
      <button onClick={() => setOpen((v) => !v)} aria-expanded={open}>
        Ride tools
      </button>
      {!open && alerts.length > 0 && (
        <section aria-live="polite">
          {alerts.map((s) => (
            <p key={s.user_id}>
              {riderName(s.user_id)}: {labels[s.status]}
            </p>
          ))}
        </section>
      )}
      {open && (
        <section aria-label="Ride coordination">
          <h2>Ride coordination</h2>
          {statusError && <p role="alert">{statusError.message}</p>}
          <div className="quick-statuses">
            {Object.entries(labels).map(([key, label]) => (
              <button key={key} disabled={busy} onClick={() => setStatus(key)}>
                {label}
              </button>
            ))}
          </div>
          <small>
            Statuses expire after 30 minutes. “Need help” informs riders; it
            does not contact emergency services.
          </small>
          <ul>
            {statuses.map((s) => (
              <li key={s.user_id}>
                {riderName(s.user_id)}: {labels[s.status]} ·{" "}
                {new Date(s.updated_at).toLocaleTimeString([], {
                  hour: "2-digit",
                  minute: "2-digit",
                })}
              </li>
            ))}
          </ul>
          <button disabled={!point} onClick={() => setSharing(true)}>
            Share meeting point
          </button>
          {message && <p role="status">{message}</p>}
        </section>
      )}
      {sharing && point && (
        <div className="ride-tool-backdrop" onClick={() => setSharing(false)}>
          <section
            ref={dialog}
            tabIndex={-1}
            role="dialog"
            aria-modal="true"
            aria-label="Share meeting point"
            onClick={(e) => e.stopPropagation()}
          >
            <button
              onClick={() => setSharing(false)}
              aria-label="Close meeting point"
            >
              ×
            </button>
            <h2>Share meeting point</h2>
            <label>
              Choose a shared stop
              <select
                value={selected}
                onChange={(e) => setSelected(Number(e.target.value))}
              >
                {waypoints.map((w, i) => (
                  <option value={i} key={w.id}>
                    {w.name}
                  </option>
                ))}
              </select>
            </label>
            <p>{point.name}</p>
            <p>
              {point.lat.toFixed(6)}, {point.lon.toFixed(6)}
            </p>
            <QRCodeSVG
              value={url}
              size={180}
              title={`Directions to ${point.name}`}
            />
            <button type="button" onClick={() => { setDirections(point); setSharing(false); }}>Open directions</button>
            <button
              onClick={async () => {
                try {
                  if (navigator.share)
                    await navigator.share({
                      title: "Ride meeting point",
                      text,
                      url,
                    });
                  else {
                    await navigator.clipboard.writeText(text);
                    setMessage("Meeting point copied");
                  }
                } catch (e) {
                  if (e.name !== "AbortError")
                    setMessage(
                      "Unable to share automatically. Copy the coordinates shown here.",
                    );
                }
              }}
            >
              Share or copy details
            </button>
            <p role="status">{message}</p>
          </section>
        </div>
      )}
      {directions && <PlanReviewDialog ride={ride} member={Boolean(rideRole(ride, userId))} userId={userId}
        onClose={() => setDirections(null)} onContinue={latest => {
          const fresh = normalizeWaypoints(latest).find(w => w.id === directions.id);
          if (!fresh || fresh.lat !== directions.lat || fresh.lon !== directions.lon) {
            setDirections(null); setMessage('This stop changed. Select the updated meeting point.'); return;
          }
          window.location.assign('https://www.google.com/maps/dir/?api=1&destination=' + fresh.lat + ',' + fresh.lon);
        }} />}
    </div>
  );
}
