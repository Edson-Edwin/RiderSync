import React, { useEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { QRCodeSVG } from "qrcode.react";
import { apiFetch } from "../api";
import { useAuth } from "../context/AuthContext";
import "./AccountControls.css";

export default function AccountControls() {
  const { user } = useAuth(),
    client = useQueryClient();
  const controller = useRef(null);
  useEffect(() => {
    controller.current = new AbortController();
    return () => controller.current.abort();
  }, [user.id]);
  const [password, setPassword] = useState(""),
    [code, setCode] = useState(""),
    [setup, setSetup] = useState(null),
    [recovery, setRecovery] = useState(null),
    [confirmation, setConfirmation] = useState(""),
    [message, setMessage] = useState(""),
    [busy, setBusy] = useState(false);
  const query = (name, path) => ({
    queryKey: ["account-controls", user.id, name],
    queryFn: () => apiFetch(`/users/me/${path}`),
    staleTime: 30000,
    retry: 1,
  });
  const sessions = useQuery(query("sessions", "sessions")),
    events = useQuery(query("events", "security-events")),
    mfa = useQuery(query("mfa", "mfa"));
  const run = async (work) => {
    if (busy) return;
    setBusy(true);
    setMessage("");
    try {
      await work();
      await client.invalidateQueries({
        queryKey: ["account-controls", user.id],
      });
    } catch (e) {
      setMessage(e.message);
    } finally {
      setBusy(false);
      setCode("");
    }
  };
  const post = (path, extra = {}) =>
    apiFetch(`/users/me/${path}`, {
      method: "POST",
      signal: controller.current?.signal,
      body: JSON.stringify({ password, code, ...extra }),
    });
  return (
    <section className="account-controls" aria-label="Devices and privacy">
      <h3>Devices and privacy</h3>
      <p>
        Review signed-in devices, protect your account with an authenticator,
        and manage your data.
      </p>
      <h4>Active device sessions</h4>
      <p>
        Revoking a session prevents renewal. An existing access token can work
        until its short expiry.
      </p>
      {sessions.error && <p role="alert">{sessions.error.message}</p>}
      {sessions.isPending && <p role="status">Loading sessions…</p>}
      {Array.isArray(sessions.data) &&
        sessions.data.map((s) => (
          <article key={s.id}>
            <strong>{s.user_agent || "Unknown device"}</strong>
            <p>
              Last used:{" "}
              {new Date(s.last_used_at || s.created_at).toLocaleString()}
            </p>
            <p>Network address: {s.ip_address || "Unavailable"}</p>
            <button
              disabled={busy}
              onClick={() =>
                run(async () => {
                  await apiFetch(`/users/me/sessions/${s.id}`, {
                    method: "DELETE",
                  });
                  setMessage("Session renewal revoked.");
                })
              }
            >
              Revoke session
            </button>
          </article>
        ))}
      <h4>Confirm sensitive changes</h4>
      <label>
        Account confirmation password
        <input
          autoComplete="current-password"
          type="password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
        />
      </label>
      <label>
        Authenticator or recovery code
        <input
          autoComplete="one-time-code"
          value={code}
          maxLength={32}
          onChange={(e) => setCode(e.target.value.trim())}
        />
      </label>
      <h4>Two-step verification</h4>
      <p>
        Recommended for agency owners and administrators. Save recovery codes
        somewhere safe before signing out.
      </p>
      {mfa.error && <p role="alert">{mfa.error.message}</p>}
      {mfa.data?.enabled ? (
        <>
          <p>Authenticator protection is enabled.</p>
          <button
            disabled={busy || !password || !code}
            onClick={() =>
              run(async () => {
                await post("mfa/disable");
                setSetup(null);
                setRecovery(null);
                setMessage(
                  "Two-step verification disabled. Existing sessions cannot renew.",
                );
              })
            }
          >
            Disable two-step verification
          </button>
        </>
      ) : (
        <button
          disabled={busy || !password || mfa.isPending || !!mfa.error}
          onClick={() =>
            run(async () => {
              setSetup(await post("mfa/setup"));
            })
          }
        >
          Set up authenticator
        </button>
      )}
      {setup && !recovery && (
        <div>
          <QRCodeSVG value={setup.uri} size={180} title="Authenticator setup" />
          <p>
            Manual setup key: <code>{setup.secret}</code>
          </p>
          <p>
            Enter the six-digit code from your authenticator. Setup expires in
            10 minutes.
          </p>
          <button
            disabled={busy || !password || !code}
            onClick={() =>
              run(async () => {
                const result = await post("mfa/enable");
                setRecovery(result.recovery_codes);
                setSetup(null);
                setMessage(
                  "Two-step verification enabled. Save your recovery codes now.",
                );
              })
            }
          >
            Enable two-step verification
          </button>
        </div>
      )}
      {recovery && (
        <div>
          <p>
            Each recovery code works once. These codes are displayed only now.
          </p>
          <pre>{recovery.join("\n")}</pre>
          <button
            onClick={() => {
              setRecovery(null);
              setPassword("");
            }}
          >
            I saved my recovery codes
          </button>
        </div>
      )}
      <h4>Export your account</h4>
      <p>
        Download your profile, garage, emergency contacts, recent security
        events, and support cases. Ride, chat, event and booking records are
        managed separately; request those through Support.
      </p>
      <button
        disabled={busy || !password}
        onClick={() =>
          run(async () => {
            const data = await post("export");
            const url = URL.createObjectURL(
              new Blob([JSON.stringify(data, null, 2)], {
                type: "application/json",
              }),
            );
            const a = document.createElement("a");
            a.href = url;
            a.download = "ridersync-account.json";
            a.click();
            setTimeout(() => URL.revokeObjectURL(url), 1000);
            setMessage("Account export downloaded.");
          })
        }
      >
        Download account export
      </button>
      <h4>Request account deletion</h4>
      <p>
        This creates a tracked deletion request for review of your account,
        active bookings and retained records. Your account remains available
        while the request is reviewed. If you own a club with other members,
        its new owner must accept the handover in Clubs first. Follow your
        deletion request in Support.
      </p>
      <label>
        Type DELETE to request deletion
        <input
          value={confirmation}
          onChange={(e) => setConfirmation(e.target.value)}
        />
      </label>
      <button
        disabled={busy || !password || confirmation !== "DELETE"}
        onClick={() =>
          run(async () => {
            const result = await post("deletion-request", { confirmation });
            setMessage(
              `Deletion request ${result.id} is ${result.status.toLowerCase()}. Track it in Support.`,
            );
            setConfirmation("");
            setPassword("");
          })
        }
      >
        Request account deletion
      </button>
      {message && <p role="status">{message}</p>}
      <h4>Recent account activity</h4>
      {events.error && <p role="alert">{events.error.message}</p>}
      <ul>
        {Array.isArray(events.data) &&
          events.data.map((e, i) => (
            <li key={i}>
              {e.action.replaceAll("_", " ")} ·{" "}
              {new Date(e.created_at).toLocaleString()}
              <small>{e.detail}</small>
            </li>
          ))}
      </ul>
    </section>
  );
}
