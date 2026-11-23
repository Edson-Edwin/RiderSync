import React, { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { apiFetch } from "../api";
import { useAuth } from "../context/AuthContext";
import "./AccountControls.css";
import HandoverDisputeQueue from "./rent/handover/HandoverDisputeQueue";
import AppPagination from "./core/AppPagination";
export default function AdminOperations() {
  const { user } = useAuth();
  return user?.id ? <OperationsConsole key={user.id} user={user} /> : null;
}

function OperationsConsole({ user }) {
  const client = useQueryClient();
  const [tab, setTab] = useState("cases"),
    [status, setStatus] = useState("OPEN"),
    [page, setPage] = useState(0),
    [note, setNote] = useState(""),
    [selected, setSelected] = useState(null),
    [outcome, setOutcome] = useState("IN_REVIEW"),
    [busy, setBusy] = useState(false),
    [message, setMessage] = useState("");
  const path =
    tab === "agencies"
      ? `/rent/admin/agencies?status=${status}&page=${page}&paginate=true`
      : tab === "agency-audit"
        ? "/rent/admin/agencies/audit"
        : `/admin/operations/${tab}${tab === "cases" ? `?status=${status}&page=${page}&paginate=true` : tab === "audit" ? `?page=${page}&paginate=true` : ""}`;
  const {
    data = [],
    error,
    isPending,
  } = useQuery({
    queryKey: ["admin-operations", user.id, path],
    queryFn: ({ signal }) => apiFetch(path, { signal }),
    gcTime: 0,
    retry: 1,
    enabled: tab !== "handover-disputes",
  });
  const choose = (key) => {
    setTab(key);
    setStatus(key === "agencies" ? "PENDING" : "OPEN");
    setPage(0);
    setSelected(null);
    setMessage("");
  };
  const rows = Array.isArray(data) ? data : data.items || [];
  const activeReview = selected && (tab === "agencies" ||
    rows.some((row) => row.id === selected.id && row.claimed_by_me && row.revision === selected.revision));
  const save = async () => {
    setBusy(true);
    setMessage("");
    try {
      await apiFetch(
        tab === "agencies"
          ? `/rent/admin/agencies/${selected.id}`
          : `/admin/operations/cases/${selected.id}`,
        {
          method: "PATCH",
          body: JSON.stringify(
            tab === "agencies"
              ? { status: outcome, note }
              : { status: outcome, resolution: note, revision: selected.revision },
          ),
        },
      );
      setSelected(null);
      setNote("");
      await client.invalidateQueries({ queryKey: ["admin-operations"] });
      setMessage("Review saved and recorded in the audit history.");
    } catch (e) {
      setMessage(e.message);
      if (e.status === 409) await client.invalidateQueries({ queryKey: ["admin-operations"] });
    } finally {
      setBusy(false);
    }
  };
  const claim = async (id) => {
    setBusy(true);
    setMessage("");
    try {
      await apiFetch(`/admin/operations/cases/${id}/claim`, { method: "POST" });
      setSelected(null);
      setStatus("IN_REVIEW");
      setPage(0);
      await client.invalidateQueries({ queryKey: ["admin-operations"] });
      setMessage("Case assigned to you. Open it to review the report.");
    } catch (error) {
      setMessage(error.message);
      await client.invalidateQueries({ queryKey: ["admin-operations"] });
    } finally {
      setBusy(false);
    }
  };
  return (
    <section className="admin-operations" aria-label="Operations console">
      <h2>Operations console</h2>
      <nav className="admin-operation-tabs" aria-label="Operations sections">
        {[
          ["cases", "Support, moderation & disputes"],
          ["handover-disputes", "Rental handover disputes"],
          ["agencies", "Agency verification"],
          ["audit", "Account audit trail"],
          ["agency-audit", "Agency audit trail"],
          ["notification-failures", "Notification failures"],
        ].map(([key, label]) => (
          <button
            key={key}
            aria-pressed={tab === key}
            onClick={() => choose(key)}
          >
            {label}
          </button>
        ))}
      </nav>
      {tab === "handover-disputes" ? <HandoverDisputeQueue key={user.id} userId={user.id} /> : <>
      {(tab === "cases" || tab === "agencies") && (
        <label>
          Queue status
          <select
            value={status}
            onChange={(e) => {
              setStatus(e.target.value);
              setPage(0);
              setSelected(null);
            }}
          >
            {(tab === "cases"
              ? ["OPEN", "IN_REVIEW", "RESOLVED", "REJECTED"]
              : ["PENDING", "VERIFIED", "REJECTED"]
            ).map((value) => (
              <option key={value}>{value}</option>
            ))}
          </select>
        </label>
      )}
      {tab === "notification-failures" && (
        <p>
          These are authentication email handoff failures. RETRYING means
          automatic retries continue. HANDED_OFF means the provider or broker
          accepted the event; it does not confirm inbox delivery.
        </p>
      )}
      {error && <p role="alert">{error.message}</p>}
      {isPending && <p role="status">Loading operations…</p>}
      {!isPending && !error && !rows.length && <p>No records in this view.</p>}
      {rows.map((row) => (
        <article key={row.id}>
          <strong>
            {row.subject || row.name || row.action || row.topic || row.status}
          </strong>
          <p>{row.category || row.verification_status || row.delivery_state}</p>
          {row.description && <p>{row.description}</p>}
          {row.reference && <p>Reference: {row.reference}</p>}
          {row.reference_type && <p>Verified {row.reference_type.toLowerCase()} reference {row.reference_id}</p>}
          {row.appeal_reason && <p>Appeal reason {row.appeal_reason}</p>}
          {row.original_resolution && <p>Previous response {row.original_resolution}</p>}
          {tab === "cases" && (
            <p>{row.team?.replaceAll("_", " ").toLowerCase()} · {row.severity?.toLowerCase()} priority
              {row.claimed_by_me ? " · Assigned to you" : row.claimable ? " · Awaiting reviewer" : " · Restricted case"}
              {row.appealed && " · Appeal"}
            </p>
          )}
          {row.detail && <p>{row.detail}</p>}
          {row.resolution && <p>Resolution: {row.resolution}</p>}
          {row.license_number && (
            <p>
              Licence: {row.license_number} · Valid through{" "}
              {row.license_validity} · {row.licensing_authority}
            </p>
          )}
          {row.note && <p>{row.note}</p>}
          {row.error_count != null && <p>Failed attempts: {row.error_count}</p>}
          <small>
            {row.id} ·{" "}
            {new Date(row.created_at || row.updated_at).toLocaleString()}
          </small>
          {tab === "cases" && row.claimable && (
            <button type="button" disabled={busy} onClick={() => void claim(row.id)}>Claim for review</button>
          )}
          {(tab === "agencies" || (tab === "cases" && row.claimed_by_me && row.status === "IN_REVIEW")) && (
            <button
              onClick={() => {
                setSelected(row);
                setNote("");
                setOutcome(tab === "agencies" ? "VERIFIED" : "IN_REVIEW");
              }}
            >
              Review
            </button>
          )}
        </article>
      ))}
      {activeReview && (
        <form
          aria-label="Review record"
          onSubmit={(e) => {
            e.preventDefault();
            void save();
          }}
        >
          <h3>Review {selected.subject || selected.name}</h3>
          <label>
            Outcome
            <select
              value={outcome}
              onChange={(e) => setOutcome(e.target.value)}
            >
              {(tab === "agencies"
                ? ["PENDING", "VERIFIED", "REJECTED"]
                : ["OPEN", "IN_REVIEW", "RESOLVED", "REJECTED"]
              ).map((v) => (
                <option key={v}>{v}</option>
              ))}
            </select>
          </label>
          <label>
            {tab === "cases" ? "Response visible to the reporter" : "Reason and action taken"}
            <textarea
              required
              maxLength={2000}
              value={note}
              onChange={(e) => setNote(e.target.value)}
            />
          </label>
          {tab === "cases" && <p>Keep reporter details out of any message sent to the reported person. Return a case to Open if it needs another reviewer.</p>}
          <p>
            Record only actions you actually completed. Resolving a case does
            not issue a refund or erase an account automatically.
          </p>
          <button disabled={busy || !note.trim()}>Save review</button>
          <button
            type="button"
            disabled={busy}
            onClick={() => setSelected(null)}
          >
            Cancel review
          </button>
        </form>
      )}
      {message && <p role="status">{message}</p>}
      {["cases", "agencies", "audit"].includes(tab) && (
        <AppPagination
          label="Operations pagination"
          page={page + 1}
          pageCount={data.page_count || 1}
          onPageChange={(value) => setPage(value - 1)}
          busy={isPending}
        />
      )}
      </>}
    </section>
  );
}
