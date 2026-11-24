import React, { useState } from "react";
import { Link, useLocation, useParams } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useAuth } from "../context/AuthContext";
import { apiFetch } from "../api";
import "./AccountControls.css";
const pages = {
  privacy: {
    title: "Privacy and your data",
    sections: [
      [
        "Account information",
        "RiderSync stores the profile details you provide, your garage and emergency contacts, authentication records, and activity needed to operate rides, chats, events and rentals. Passwords are stored as hashes. Authenticator setup secrets are encrypted; recovery codes are stored as hashes.",
      ],
      [
        "Family location invitations",
        "During an active ride, choose the verified accounts that may see your exact position and when sharing should end. Each viewer signs in with their invited account. They see your latest measurement for up to 30 seconds. A family invitation gives access to one rider and no travel history. You can remove a viewer or stop the session. While disconnected, an earlier measurement can remain visible until it expires.",
      ],
      [
        "Saved plans and help requests",
        "An offline ride pack contains the planned stops and any contacts you selected. Downloaded files stay with whoever saved them until they delete them. Family location updates are excluded. A manual SOS can include a location in your own SMS. RiderSync keeps the acknowledgment records for about two days. Copies of sent messages remain on the recipients’ phones.",
      ],
      [
        "Group location and maps",
        "When you allow location access and enable ride sharing, your coordinates and available speed, heading and accuracy are sent to RiderSync and shown to accepted members of that ride. Group sharing needs a separate confirmation for each active ride. It expires after one hour or when you stop sharing, leave, or the ride ends. Group members can see a grey last-known point only while the sharing grant remains active. RiderSync may retain a private backup measurement for up to 24 hours. Map, place-search and routing providers receive the map requests or coordinates needed to provide their services. Opening external directions shares the selected destination with that provider.",
      ],
      [
        "Group and marketplace information",
        "Messages are available to authorized ride members. A group message may remain in other members’ history after you clear your own chat. Agency and listing details are visible to marketplace visitors. The assigned support reviewer can read your case and its verified reference.",
      ],
      [
        "Storage choices",
        "Essential browser storage supports sign-in and requested features. Optional preferences follow your cookie settings. Private API responses are not intended for shared HTTP caches. See the storage page for details and change your choices using Cookie settings.",
      ],
      [
        "Your controls",
        "Edit your profile, stop location sharing, revoke sessions, download your account profile export, or submit a deletion request from Account Security. Contact Support for ride, message, event or booking data requests. Deletion requests are reviewed for active transactions and records that need to be retained; submitting a request does not immediately erase all service records.",
      ],
      [
        "Service providers and support",
        "RiderSync uses hosting, database, email, mapping and routing services to operate the product. Avoid posting passwords, authentication codes, payment-card data or unnecessary identity documents in chat or support requests. Use the support form below to raise privacy questions.",
      ],
    ],
  },
  terms: {
    title: "Terms of use",
    sections: [
      [
        "Using RiderSync",
        "Use your own account and provide accurate ride, agency and listing information. Keep credentials private. Do not impersonate another rider, misuse live locations, post abusive material, or attempt to access another person’s account or private ride.",
      ],
      [
        "Riding and navigation",
        "Follow road signs, local rules and actual road conditions. Plan and change your route while stopped safely. Route estimates and device GPS can be inaccurate or delayed. RiderSync does not guarantee road access, arrival times, continuous tracking, rescue or emergency dispatch.",
      ],
      [
        "Organizers and agencies",
        "Organizers are responsible for communicating ride or event changes. Agencies must provide accurate licence, vehicle, price and rental terms. A verification status records a platform review of supplied details; it does not guarantee a vehicle’s condition or replace your own checks.",
      ],
      [
        "Bookings and payments",
        "Read the displayed booking details and confirm agency terms before arranging a rental. A reservation status is separate from payment status. Do not assume a charge or refund succeeded without confirmation from the payment provider or agency. Features marked unavailable cannot take payment.",
      ],
      [
        "Reports and account requests",
        "Use Support to report misconduct, disputed bookings or privacy concerns. Administrators review reports and record their decisions. You can request account deletion from Account Security.",
      ],
    ],
  },
  cancellations: {
    title: "Cancellations and booking changes",
    sections: [
      [
        "Cancel a rental booking",
        "Open My Bookings and select an eligible pending or confirmed reservation. If cancellation is unavailable for the current rental stage, contact the agency and open a dispute through Support. Wait for the updated booking status before assuming cancellation is complete.",
      ],
      [
        "Payments and refunds",
        "Cancelling a booking does not itself confirm a refund. If you paid an agency separately, ask that agency about the terms agreed before payment. Include the booking reference in a support case if you need help. RiderSync does not promise a universal refund amount or automatic refund timing.",
      ],
      [
        "Events and rides",
        "Review the organizer’s information before joining. Leave a ride through its ride details. Contact the organizer about event changes; use Support if the available controls cannot resolve the issue. Paid event checkout remains unavailable until a complete payment flow is enabled.",
      ],
    ],
  },
  "location-sharing": {
    title: "How location sharing works",
    sections: [
      [
        "Start and stop sharing",
        "The ride map requests location access and may start sharing for the selected ride after permission is granted. Check the sharing status on the map. Use the GPS sharing control to stop. Permission in your browser alone does not mean an upload succeeded.",
      ],
      [
        "Who can see you",
        "Accepted members of the same ride can view shared live positions. A meeting-point link shares the chosen stop, not a public feed of your live GPS. Share links only with people you intend to inform.",
      ],
      [
        "Freshness and accuracy",
        "After 30 seconds without updates, a rider’s avatar turns grey while their sharing grant is still active. Grey markers are excluded from the live count. Select a marker to inspect available GPS accuracy and update age. A new GPS update restores its live colour. A confirmed stop-sharing request removes it; if the server is unreachable, updates stop on your device and the last fix can remain until your grant expires. Navigation waits for adequate fixes and confirms off-route movement before rerouting. Treat last-known information as potentially outdated.",
      ],
      [
        "Background limitations",
        "A mobile browser or operating system can pause location updates when the screen locks or the app is backgrounded. Native mobile tracking in this release is foreground-only. Keep the ride view active and check its status; do not rely on it as a guaranteed safety service.",
      ],
      [
        "Help and emergencies",
        "“Need help” is a ride-group status. It does not contact emergency services. Emergency-contact tools let you call or share information manually. Use your phone’s emergency facilities when urgent assistance is needed.",
      ],
    ],
  },
  support: {
    title: "Support and reports",
    sections: [
      [
        "Get help",
        "Submit a support request, report misconduct, or raise a booking dispute. Include the ride, booking, message or agency reference and explain what happened. Do not include passwords, authentication codes or full payment-card details. Support handles requests as staff are available. We do not promise a response time or dispatch emergency help.",
      ],
    ],
  },
};
const statusLabel = {
  OPEN: "Awaiting assignment",
  IN_REVIEW: "Assigned to a reviewer",
  RESOLVED: "Resolved",
  REJECTED: "Closed without action",
};

function SupportCases({ initialLink, user }) {
  const client = useQueryClient();
  const [category, setCategory] = useState(initialLink?.category || "SUPPORT");
  const [subject, setSubject] = useState("");
  const [reference, setReference] = useState("");
  const [referenceType, setReferenceType] = useState(initialLink?.type || "");
  const [referenceId, setReferenceId] = useState(initialLink?.id || "");
  const [reportedUserId, setReportedUserId] = useState(initialLink?.reportedUserId || "");
  const [description, setDescription] = useState("");
  const [appealing, setAppealing] = useState(null);
  const [reason, setReason] = useState("");
  const [message, setMessage] = useState("");
  const [failure, setFailure] = useState("");
  const [busy, setBusy] = useState(false);
  const queryKey = ["support-cases", user.id];
  const cases = useQuery({
    queryKey,
    queryFn: ({ signal }) => apiFetch("/users/me/support-cases", { signal }),
    retry: 1,
    gcTime: 0,
  });
  const submit = async (event) => {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setMessage("");
    setFailure("");
    try {
      const result = await apiFetch("/users/me/support-cases", {
        method: "POST",
        body: JSON.stringify({
          category, subject, reference, description,
          ...(referenceType && {
            reference_type: referenceType, reference_id: referenceId,
            ...(referenceType === "RIDE" && category === "MODERATION" && reportedUserId && { reported_user_id: reportedUserId }),
          }),
        }),
      });
      setMessage(`Request submitted. Keep this reference ${result.id}.`);
      setSubject("");
      setReference("");
      setReferenceType("");
      setReferenceId("");
      setReportedUserId("");
      setDescription("");
      await client.invalidateQueries({ queryKey });
    } catch (error) {
      setFailure(error.message);
    } finally {
      setBusy(false);
    }
  };
  const appeal = async (event) => {
    event.preventDefault();
    if (busy || !reason.trim()) return;
    setBusy(true);
    setMessage("");
    setFailure("");
    try {
      await apiFetch(`/users/me/support-cases/${encodeURIComponent(appealing)}/appeal`, {
        method: "POST", body: JSON.stringify({ reason }),
      });
      setAppealing(null);
      setReason("");
      setMessage("Appeal submitted for a different reviewer.");
      await client.invalidateQueries({ queryKey });
    } catch (error) {
      setFailure(error.message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <form aria-label="Support request" onSubmit={submit}>
        <label>Request type
          <select value={category} onChange={(event) => setCategory(event.target.value)}>
            <option value="SUPPORT">General support</option>
            <option value="MODERATION">Report misconduct</option>
            <option value="DISPUTE">Booking dispute</option>
          </select>
        </label>
        <label>Subject
          <input required maxLength={160} value={subject} onChange={(event) => setSubject(event.target.value)} />
        </label>
        <label>Link to a RiderSync record (optional)
          <select value={referenceType} onChange={(event) => {
            setReferenceType(event.target.value);
            setReferenceId("");
            setReportedUserId("");
          }}>
            <option value="">No linked record</option>
            <option value="RIDE">Ride</option>
            <option value="MESSAGE">Ride message</option>
            <option value="BOOKING">Rental booking</option>
          </select>
        </label>
        {referenceType && (
          <label>{referenceType === "BOOKING" ? "Booking ID" : referenceType === "MESSAGE" ? "Message ID" : "Ride ID"}
            <input required maxLength={200} value={referenceId} onChange={(event) => {
              setReferenceId(event.target.value);
              setReportedUserId("");
            }} />
          </label>
        )}
        {referenceType === "RIDE" && category === "MODERATION" && (
          <label>Reported rider ID (optional)
            <input maxLength={36} value={reportedUserId} onChange={(event) => setReportedUserId(event.target.value)} />
          </label>
        )}
        {!referenceType && (
          <label>Other reference (optional)
            <input maxLength={200} value={reference} onChange={(event) => setReference(event.target.value)} />
          </label>
        )}
        <label>What happened?
          <textarea required rows={5} maxLength={4000} value={description} onChange={(event) => setDescription(event.target.value)} />
        </label>
        <p>Only your assigned reviewer sees the report and linked reference. RiderSync checks your access before saving a linked record.</p>
        <button disabled={busy}>Submit request</button>
      </form>
      {message && <p role="status">{message}</p>}
      {failure && <p role="alert">{failure}</p>}
      <h2>Your requests</h2>
      {cases.error && <p role="alert">{cases.error.message}</p>}
      {cases.isPending && <p role="status">Loading your requests…</p>}
      {cases.data?.map((item) => (
        <article key={item.id}>
          <strong>{item.subject}</strong>
          <p>{statusLabel[item.status] || item.status} · {item.id}</p>
          <p>{item.team?.replaceAll("_", " ").toLowerCase()} · {item.severity?.toLowerCase()} priority</p>
          {item.resolution && <p>{item.resolution}</p>}
          {item.appealed && <p>Appeal submitted. Previous decision {statusLabel[item.original_outcome] || item.original_outcome}.</p>}
          {appealing === item.id ? (
            <form aria-label="Appeal decision" onSubmit={appeal}>
              <label>Why should we reconsider?
                <textarea required maxLength={2000} value={reason} onChange={(event) => setReason(event.target.value)} />
              </label>
              <button disabled={busy || !reason.trim()}>Submit appeal</button>
              <button type="button" disabled={busy} onClick={() => { setAppealing(null); setReason(""); }}>Cancel</button>
            </form>
          ) : !item.appealed && ["RESOLVED", "REJECTED"].includes(item.status) && (
            <button disabled={busy} onClick={() => { setAppealing(item.id); setReason(""); }}>Appeal decision</button>
          )}
        </article>
      ))}
    </>
  );
}

export default function HelpCenter() {
  const { topic } = useParams(),
    location = useLocation(),
    key = topic || location.pathname.split("/")[1],
    content = pages[key] || pages.support;
  const { user, setShowAuthModal } = useAuth();
  const bookingReference = location.state?.bookingReference;
  const initialLink = typeof bookingReference === "string"
    ? { type: "BOOKING", id: bookingReference.slice(0, 200), category: "DISPUTE" }
    : location.state?.supportReference;
  return (
    <main className="help-page">
      <nav aria-label="Help topics">
        {Object.entries(pages).map(([key, value]) => (
          <Link key={key} to={`/${key}`}>
            {value.title}
          </Link>
        ))}
        <Link to="/storage">Cookies and storage</Link>
      </nav>
      <h1>{content.title}</h1>
      {content.sections.map(([title, text]) => (
        <section key={title}>
          <h2>{title}</h2>
          <p>{text}</p>
        </section>
      ))}
      {key === "support" && (
        <>
          <h2>Contact support</h2>
          {!user ? (
            <button onClick={() => setShowAuthModal(true)}>
              Sign in to submit a request
            </button>
          ) : (
            <SupportCases key={`${user.id}:${location.key}`} user={user} initialLink={initialLink} />
          )}
        </>
      )}
    </main>
  );
}
