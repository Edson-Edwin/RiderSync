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
        "When you allow location access and enable ride sharing, your coordinates and available speed, heading and accuracy are sent to RiderSync and shown to accepted members of that ride. Your last shared position may remain visible in grey for up to 24 hours after updates stop. A confirmed stop-sharing request removes it. Map, place-search and routing providers receive the map requests or coordinates needed to provide their services. Opening external directions shares the selected destination with that provider.",
      ],
      [
        "Group and marketplace information",
        "Messages are available to authorized ride members. A group message may remain in other members’ history after you clear your own chat. Agency and listing details are visible to marketplace visitors. Support cases and verification material are available to authorized administrators.",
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
        "After 30 seconds without updates, a rider’s avatar turns grey and their last measured position remains visible for up to 24 hours. Grey markers are excluded from the live count. Select a marker to inspect available GPS accuracy and update age. A new GPS update restores its live colour. A confirmed stop-sharing request removes it; if the server is unreachable, removal cannot be confirmed and the last fix may remain until it expires. Navigation waits for adequate fixes and confirms off-route movement before rerouting. Treat last-known information as potentially outdated.",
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
        "Submit a support request, report misconduct, or raise a booking dispute. Include the ride, booking, message or agency reference and explain what happened. Do not include passwords, authentication codes or full payment-card details. This queue is not monitored as an emergency dispatch service.",
      ],
    ],
  },
};
export default function HelpCenter() {
  const { topic } = useParams(),
    location = useLocation(),
    key = topic || location.pathname.split("/")[1],
    content = pages[key] || pages.support;
  const { user, setShowAuthModal } = useAuth(),
    client = useQueryClient();
  const [category, setCategory] = useState("SUPPORT"),
    [subject, setSubject] = useState(""),
    [reference, setReference] = useState(() => typeof location.state?.bookingReference === "string" ? location.state.bookingReference.slice(0, 200) : ""),
    [description, setDescription] = useState(""),
    [message, setMessage] = useState(""),
    [busy, setBusy] = useState(false);
  const cases = useQuery({
    queryKey: ["support-cases", user?.id],
    enabled: !!user,
    queryFn: () => apiFetch("/users/me/support-cases"),
    retry: 1,
  });
  const submit = async (e) => {
    e.preventDefault();
    setBusy(true);
    setMessage("");
    try {
      const result = await apiFetch("/users/me/support-cases", {
        method: "POST",
        body: JSON.stringify({ category, subject, reference, description }),
      });
      setMessage(`Request submitted. Reference: ${result.id}`);
      setSubject("");
      setReference("");
      setDescription("");
      await client.invalidateQueries({ queryKey: ["support-cases", user.id] });
    } catch (e) {
      setMessage(e.message);
    } finally {
      setBusy(false);
    }
  };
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
            <>
              <form aria-label="Support request" onSubmit={submit}>
                <label>
                  Request type
                  <select
                    value={category}
                    onChange={(e) => setCategory(e.target.value)}
                  >
                    <option value="SUPPORT">General support</option>
                    <option value="MODERATION">Report misconduct</option>
                    <option value="DISPUTE">Booking dispute</option>
                  </select>
                </label>
                <label>
                  Subject
                  <input
                    required
                    maxLength={160}
                    value={subject}
                    onChange={(e) => setSubject(e.target.value)}
                  />
                </label>
                <label>
                  Ride, booking, message or agency reference
                  <input
                    maxLength={200}
                    value={reference}
                    onChange={(e) => setReference(e.target.value)}
                  />
                </label>
                <label>
                  What happened?
                  <textarea
                    required
                    rows={5}
                    maxLength={4000}
                    value={description}
                    onChange={(e) => setDescription(e.target.value)}
                  />
                </label>
                <button disabled={busy}>
                  {busy ? "Submitting…" : "Submit request"}
                </button>
              </form>
              {message && <p role="status">{message}</p>}
              <h2>Your requests</h2>
              {cases.error && <p role="alert">{cases.error.message}</p>}
              {Array.isArray(cases.data) &&
                cases.data.map((c) => (
                  <article key={c.id}>
                    <strong>{c.subject}</strong>
                    <p>
                      {c.status.replaceAll("_", " ")} · Reference: {c.id}
                    </p>
                    <p>{c.resolution || "Awaiting review"}</p>
                  </article>
                ))}
            </>
          )}
        </>
      )}
    </main>
  );
}
