"""Source-backed RiderSync activities, with separate portrait detail sheets.

Run this generator, then render its .puml files with PlantUML. Sources are
recorded in each chart; these describe current behavior, not the legacy UML.
"""
from pathlib import Path

OUT = Path(__file__).resolve().parent
STYLE = """skinparam dpi 180
skinparam backgroundColor white
skinparam shadowing false
skinparam defaultFontName SansSerif
skinparam defaultFontSize 14
skinparam ArrowColor #333333
skinparam ArrowFontSize 12
skinparam activity {
  BackgroundColor white
  BorderColor #333333
  FontColor #111111
  DiamondBackgroundColor #F6F6F6
  DiamondBorderColor #333333
  StartColor #222222
  EndColor #222222
  BarColor #333333
}
skinparam noteBackgroundColor white
skinparam noteBorderColor #888888
"""


def chart(name, title, body, sources, scope):
    return (f"@startuml {name}\n' Verified current source: 19 October 2026.\n"
            f"' Source: {sources}\n' Export at A4 portrait with 10 mm margins.\n"
            f"title {title}\n{STYLE}{body}\nlegend bottom\n  "
            + scope.replace("\n", "\n  ") + "\nendlegend\n@enduml\n")


def main():
    main_chart = chart("ridersync-activity-latest", "RiderSync - Rider Activity Diagram", r"""
start
:Open RiderSync and sign in;
if (Account, credentials and\nrequired MFA valid?) then (yes)
  :Create session; display home;
else (no)
  :Show authentication error;
  stop
endif
:Browse and select a ride;
if (Already an accepted member?) then (yes)
else (no)
  :Join public ride / use code /\naccept existing invitation;
  if (Membership accepted?) then (yes)
  else (no)
    :Show reason; stay outside ride;
    stop
  endif
endif
:Open ride map, route and group;
if (Enable location sharing?) then (yes)
  if (Location access available?) then (yes)
    :Start GPS updates; show group positions;
  else (no)
    :Show location-access error;
  endif
endif
if (Use ride group chat?) then (yes)
  :View / send authorized messages;\nshow receipts and chat actions;
endif
:Continue ride activities as needed;
:Leave session / log out;
:Stop local location sharing;\nclear local account and cached data;
:Request server session revocation;
stop
""", "AuthService.java; AuthContext.jsx; RideService.java; LiveTrackingContext.jsx; services/chat-service",
        "Main sheet: one rider session. Rejected attempts end this shown attempt.\n"
        "Other activities and decisions are expanded in the companion sheets.\n"
        "Logout clears the local session immediately; server revocation is asynchronous.")
    (OUT / "ridersync-activity-latest.puml").write_text(main_chart)
    details = []

    details.append(chart("ridersync-activity-detail-01", "RiderSync - Account and Security Activity", r"""
start
if (New account?) then (yes)
  :Submit registration details;
  :Save pending OTP challenge;\nqueue verification email;
  :Enter emailed OTP;
  if (OTP valid?) then (yes)
    :Create verified user and session;
  else (no)
    :Show verification error;
    stop
  endif
else (no)
  :Submit credentials and MFA if enabled;
  if (Credentials, account and MFA valid?) then (yes)
    :Issue tokens; save refresh session;
  else (no)
    :Show authentication error;
    stop
  endif
endif
:Open account controls;
if (Manage security / profile?) then (yes)
  :Manage profile, bikes and emergency contacts;\nupdate password / MFA;\nview security events or revoke sessions;
endif
if (Request account data?) then (yes)
  :Generate authorized account export;
endif
if (Submit support / deletion request?) then (yes)
  :Validate request; create case and audit;\ndisplay case status;
endif
:Log out; clear local session;\nrequest server token revocation;
stop
""", "AuthService.java; AccountSecurityService.java; AccountControlController.java; AuthContext.jsx",
        "Account actions apply their own authorization and confirmation checks.\n"
        "Support includes moderation and disputes. Deletion begins with a request."))

    details.append(chart("ridersync-activity-detail-02", "RiderSync - Ride and Membership Activity", r"""
start
:Authenticate user;
if (Create a ride?) then (yes)
  :Choose route, stops and schedule;\ncalculate / optimize route;
  :Validate and save PLANNED ride;\nadd creator as ACCEPTED LEADER;
else (no)
  :Discover ride; join public ride / code\nor accept an existing invitation;
  :Check ride is PLANNED / PUBLISHED\nand membership is eligible;
  if (Eligible or already accepted?) then (yes)
    :Return ACCEPTED membership;
  else (no)
    :Show join error;
    stop
  endif
endif
if (Acting as ride leader?) then (yes)
  :Manage route / invitations / participants;
  if (Start pre-start ride?) then (yes)
    :Set ride ACTIVE;
  endif
endif
:View route, voice directions and group;\nuse GPS, quick status and chat;
if (Leader chooses to end ACTIVE ride?) then (yes)
  :Set ride COMPLETED;
endif
if (Delete ride as creator / admin?) then (yes)
  :Remove ride record;
else (no)
  if (Non-creator chooses to leave?) then (yes)
    :Remove own participant record;
  endif
endif
stop
""", "RideService.java; RideController.java; MapRoutingService.java; JspritOptimizerService.java",
        "Operations validate role, ownership and applicable ride state.\n"
        "Invited members cannot bypass invitation acceptance with a join code.\n"
        "PLANNED is the create default. No public publish/cancel operation is assumed."))

    details.append(chart("ridersync-activity-detail-03", "RiderSync - Live Location Activity", r"""
start
:Select ride; enable sharing;
if (Browser GPS available and permitted?) then (yes)
  :Start foreground GPS watch;
else (no)
  :Show location error;
  stop
endif
repeat
  :Request a fresh position\nfrom watch / heartbeat;
  if (Valid, fresh and ordered fix?) then (yes)
    :Send authenticated ride location;
    if (Token or membership rejected?) then (yes)
      :Release GPS watch; show error;
      stop
    else (no)
      if (Update accepted?) then (yes)
        :Show sharing status;\nrefresh authorized group positions;
      else (no)
        :Show reconnecting; retry later;
      endif
    endif
  else (no)
    :Skip stale / invalid fix;
  endif
repeat while (Sharing still requested\nand session active?) is (yes) not (no)
:Release local GPS watch;\nclear sharing state;
:Send stop-sharing update;
stop
""", "LiveTrackingContext.jsx; frontend/src/api.js TrackingAPI; websocket ingest; ride snapshots",
        "Foreground fixes and heartbeat repeat while sharing is enabled.\n"
        "Shared latest positions and stored ride snapshots use separate paths.\n"
        "Ride snapshots are recorded only for accepted members of an ACTIVE ride."))

    details.append(chart("ridersync-activity-detail-04", "RiderSync - Ride Group Chat Activity", r"""
start
:Open ride chat with access token;
if (Accepted ride member?) then (yes)
  :Fetch authorized message history;
else (no)
  :Reject chat access;
  stop
endif
if (Send message / reply / meeting point?) then (yes)
  :Validate content, membership,\nmentions and message metadata;
  if (Message valid and persistence succeeds?) then (yes)
    :Commit message and recipient receipts;
    :Return saved message;\npublish room change notice;
  else (no)
    :Show validation / conflict / storage error;
  endif
endif
:Receive change notice or poll;
:Recheck membership; fetch message page;
:Display messages; record own\ndelivered / read receipts;
if (Use additional chat action?) then (yes)
  :Search / filter history; react;\npin or unpin if leader;\nclear own history view if requested;
endif
:Leave chat view;
stop
""", "chat_handlers.go; security.go; chat_features.go; chat_events.go; chat_postgres.go",
        "The diagram shows one chat interaction; chat actions may repeat.\n"
        "Change notices contain no message content. Fetches recheck membership.\n"
        "Clearing history affects the requesting user's view, not group records."))

    details.append(chart("ridersync-activity-detail-05", "RiderSync - Rental Booking Activity", r"""
start
:Search bikes / agencies; select listing;
:Choose dates and hour / day / month unit;
:Submit authenticated booking request;
if (Existing booking for idempotency key?) then (yes)
  :Return existing booking;
  stop
endif
:Validate ACTIVE listing, period\nand positive unit price;
if (Request valid?) then (yes)
  :Round duration up to pricing units;\ncalculate total;
else (no)
  :Show validation error;
  stop
endif
:Insert booking and outbox in transaction;
if (Period conflicts with reservation?) then (yes)
  :Roll back; show availability conflict;
  stop
else (no)
  :Commit PENDING / UNPAID booking;
endif
if (Owner confirms booking?) then (yes)
  :Set CONFIRMED;
  if (Owner starts rental?) then (yes)
    :Set ACTIVE;
    if (Owner completes rental?) then (yes)
      :Set COMPLETED;
    endif
  endif
endif
:Display current booking status;
stop
""", "services/rental-service BookingService.java; BookingController.java; booking schema constraints",
        "Owner or renter may separately cancel PENDING / CONFIRMED bookings.\n"
        "Owner may set PENDING to EXPIRED. All other transitions are checked.\n"
        "Booking creation records a quote and reservation; payment stays UNPAID."))

    details.append(chart("ridersync-activity-detail-06", "RiderSync - Event Participation Activity", r"""
start
:Discover events using location,\ndate and category filters;
if (Create / manage own event?) then (yes)
  :Validate dates and ownership;\nsave event / edits or soft-delete;
endif
:Open selected event;
if (Bookmark / view existing tickets?) then (yes)
  :Update bookmark / show own ticket list;
endif
if (Request RSVP?) then (yes)
  :Lock event; check published, future,\nfree, privacy and existing attendance;
  if (RSVP eligible?) then (yes)
    if (Capacity available / unlimited?) then (yes)
      :Save GOING; update attendance count;
    else (no)
      :Save WAITLISTED;
    endif
    :Commit attendance; show result;
  else (no)
    :Show eligibility error;
  endif
endif
if (Cancel active attendance?) then (yes)
  :Save CANCELLED;
  if (Freed a finite-capacity GOING place?) then (yes)
    :Promote earliest waitlisted attendee\nif one exists; update counts;
  endif
endif
stop
""", "services/event-service event handlers; attendee/bookmark repositories; ticket service",
        "New events default to PUBLISHED. Creator-only checks protect private RSVP.\n"
        "Paid checkout currently returns unavailable; no successful payment is shown.\n"
        "Cancelling a waitlisted entry does not free a GOING place."))

    details.append(chart("ridersync-activity-detail-07", "RiderSync - Owner and Admin Activity", r"""
start
:Authenticate; select portal activity;
if (Rental-owner action?) then (yes)
  :Check role and resource ownership;
  if (Authorized?) then (yes)
    :Onboard / update agency;\nmanage listings, photos and pricing;
    :Review calendar / bookings;\napply valid booking transitions;
    :View owner dashboard and analytics;
  else (no)
    :Reject owner operation;
  endif
  stop
endif
:Verify administrator role;
if (Administrator?) then (yes)
else (no)
  :Reject admin operation;
  stop
endif
:Review users, cases, agency queue,\nhealth and notification failures;
if (Review an agency?) then (yes)
  :Check non-owner reviewer and note;\nvalidate licence for VERIFIED;
  if (Review valid?) then (yes)
    :Save verification result and audit;
  else (no)
    :Show review validation error;
  endif
else (other action)
  :Apply authorized user / case action;\nrecord resolution and audit;
endif
:Display operation result;
stop
""", "rental owner/agency/listing controllers; agency review; auth admin operations controllers",
        "The owner and administrator paths are alternative portal activities.\n"
        "Case actions cover support, moderation, disputes and deletion requests.\n"
        "Agency reviews may set PENDING / VERIFIED / REJECTED with validation."))

    details.append(chart("ridersync-activity-detail-08", "RiderSync - AI and Media API Activity", r"""
start
:Client selects an API operation;
if (AI calculation?) then (yes)
  :Submit route points / riding metrics;
  :Validate calculation input;
  if (Valid input?) then (yes)
    :Compute heuristic route ordering\nor riding safety score;
    :Return calculated result;
  else (no)
    :Return validation error;
  endif
  stop
endif
if (Upload an image?) then (yes)
  :Validate access token, file size\nand supported image type;
  if (Valid upload?) then (yes)
    :Generate safe file name;\nwrite configured media directory;
    :Return media URL;
  else (no)
    :Return upload error;
  endif
else (read image)
  :Validate requested media path;
  :Return image bytes or not-found error;
endif
:Client displays result;
stop
""", "services/ai-service/main.py; services/media-service/main.go",
        "These are API activities; an additional AI application screen is not assumed.\n"
        "Media uses configured file storage. AI results are computed by current heuristics."))

    (OUT / "ridersync-activity-details.puml").write_text("\n".join(details))
    print(f"Generated main activity and {len(details)} detail sheets")


if __name__ == "__main__":
    main()
