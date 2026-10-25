"""Current RiderSync state machines, with source evidence and A4 portrait output."""
from pathlib import Path

OUT = Path(__file__).resolve().parent
STYLE = """top to bottom direction
scale max 1200*1700
skinparam dpi 180
skinparam backgroundColor white
skinparam shadowing false
skinparam defaultFontName SansSerif
skinparam defaultFontSize 14
skinparam stateFontSize 15
skinparam ArrowFontSize 13
skinparam nodesep 55
skinparam ranksep 55
skinparam linetype polyline
skinparam state {
  BackgroundColor white
  BorderColor #333333
  FontColor #111111
  StartColor #111111
  EndColor #111111
}
skinparam ArrowColor #333333
skinparam noteBackgroundColor #FAFAFA
skinparam noteBorderColor #888888
"""


def chart(name, title, body, source, explanation):
    return (f"@startuml {name}\n' Current source, 19 October 2026. A4 portrait, 10 mm margins.\n"
            f"' Source: {source}\ntitle {title}\n" + STYLE + body
            + "\nlegend bottom\n  " + explanation.replace("\n", "\n  ") + "\nendlegend\n@enduml\n")


def main():
    ride = chart("ridersync-state-latest", "RiderSync - Ride State Chart", r"""
state "Ready to start" as Ready {
  state "Stored pre-start status" as InitialStatus <<choice>>
  state "PLANNED" as Planned
  state "PUBLISHED" as Published
  [*] --> InitialStatus
  InitialStatus --> Planned : [new / PLANNED]
  InitialStatus --> Published : [stored PUBLISHED]
}
state "ACTIVE" as Active
state "COMPLETED" as Completed
state "Record removed" as Removed

[*] --> Ready : create / load pre-start ride
Ready --> Active : startRide() [ride leader]
Active --> Completed : endRide() [ride leader]
Ready -right-> Removed : deleteRide()\n[creator or admin]
Active -right-> Removed : deleteRide()\n[creator or admin]
Completed -right-> Removed : deleteRide()\n[creator or admin]
Removed --> [*]

Planned : Default for new rides.
Published : Existing pre-start status.
Ready : Eligible joins / invitation acceptance.
Active : Ride in progress.
Completed : Ride has ended.
Removed : No persisted ride record.
""", "services/ride-service/src/main/java/com/ridersync/rides/service/RideService.java; RideController.java",
        "Scope: current public create/start/end/delete endpoints. [condition] labels are guards.\n"
        "Record removed is conceptual; the final marker represents deletion, not ride completion.\n"
        "Membership, tracking, chat, bookings and other states appear in the companion charts.")
    (OUT/"ridersync-state-latest.puml").write_text(ride)

    details = []
    details.append(chart("ridersync-state-detail-01", "RiderSync - Ride Membership", r"""
state "No participant record" as None
state "INVITED" as Invited
state "ACCEPTED" as Accepted
state "REJECTED" as Rejected
[*] --> None
None --> Invited : leader invites user
None -right-> Accepted : public join / valid join code\n[PLANNED or PUBLISHED]
Invited --> Accepted : accept invitation\n[self or leader; ride pre-start]
Invited --> Rejected : reject invitation\n[self or leader]
Accepted --> Rejected : rejectParticipant()\n[self or leader]
Accepted --> [*] : leave [non-creator]\nor leader removes [non-creator]
Invited --> [*] : leave / remove record
Rejected --> [*] : leave / remove record
note right of Accepted
  The creator is inserted as
  ACCEPTED with role LEADER.
  Other joins use role RIDER.
end note
""", "services/ride-service/src/main/java/com/ridersync/rides/service/RideService.java",
        "No participant record and the final marker describe record absence, not persisted statuses.\n"
        "Only an INVITED row can be accepted. A retained REJECTED row cannot directly rejoin.\n"
        "rejectParticipant() currently has no source-status guard, so ACCEPTED can also become REJECTED."))

    details.append(chart("ridersync-state-detail-02", "RiderSync - Rental Booking", r"""
state "PENDING" as Pending
state "CONFIRMED" as Confirmed
state "ACTIVE" as Active
state "COMPLETED" as Completed
state "CANCELLED" as Cancelled
state "EXPIRED" as Expired
[*] --> Pending : createBooking()\n[active listing; valid available period]
Pending --> Confirmed : owner confirms
Confirmed --> Active : owner starts rental
Active --> Completed : owner completes rental
Pending --> Cancelled : cancel [owner or renter]
Confirmed -right-> Cancelled : cancel [owner or renter]
Pending -left-> Expired : owner sets EXPIRED
Completed --> [*]
Cancelled --> [*]
Expired --> [*]

""", "services/rental-service/src/main/java/com/ridersync/rental/service/BookingService.java; domain/BookingStatus.java",
        "These are the transitions enforced by updateBookingStatus(). Other transitions are rejected.\n"
        "EXPIRED is owner-set here; no automatic expiry timer is implied.\n"
        "PaymentStatus is separate. New bookings begin PENDING and UNPAID."))

    details.append(chart("ridersync-state-detail-03", "RiderSync - Event RSVP", r"""
state "RSVP capacity decision" as Capacity <<choice>>
state "GOING" as Going
state "WAITLISTED" as Waitlisted
state "CANCELLED" as Cancelled
[*] --> Capacity : valid RSVP request
Capacity --> Going : [capacity available / unlimited]
Capacity -right-> Waitlisted : [capacity reached]
Waitlisted --> Going : a GOING attendee cancels\n[first in waitlist; finite capacity]
Going --> Cancelled : cancel RSVP
Waitlisted --> Cancelled : cancel RSVP
Cancelled -left-> Capacity : RSVP again\n[registration still eligible]
note right of Capacity
  Event must be PUBLISHED,
  start in the future, be free,
  and allow this user's access.
end note
""", "services/event-service/internal/infrastructure/postgres/attendee_repository.go",
        "GOING / WAITLISTED duplicate RSVP requests are rejected without changing state.\n"
        "Cancelled attendees may RSVP again while eligible. Waitlist promotion follows creation order.\n"
        "Cancellation persists CANCELLED; it is not treated as a terminal state."))

    details.append(chart("ridersync-state-detail-04", "RiderSync - Group Location Sharing", r"""
left to right direction
skinparam nodesep 25
skinparam ranksep 30
state "idle" as Idle
state "Live sharing session" as Session {
  state "locating" as Locating
  state "sharing" as Sharing
  state "reconnecting" as Reconnecting
  [*] --> Locating
  Locating --> Sharing : send succeeds
  Locating -right-> Reconnecting : send fails
  Sharing --> Reconnecting : send\nfails
  Reconnecting --> Sharing : retry\nsucceeds
}
state "error" as Error
[*] --> Idle
Idle -down-> Session : startTracking(rideId)\n[group ride; GPS available]
Session -left-> Session : GPS error\n/ locating
Session -up-> Idle : stop / logout /\npermission denied\n/ stop local GPS
Session -down-> Error : 401 / 403\n/ stop watch\nshow session / membership error
Error -up-> Session : retry sharing
Error --> Idle : stop / clear
""", "frontend/src/context/LiveTrackingContext.jsx",
        "Actual group-ride sharingStatus values; solo mode uses local separately.\n"
        "Missing GPS fixes keep locating. Failed sends reconnect and retry.\n"
        "Client sharing state is separate from the stored ride lifecycle."))

    details.append(chart("ridersync-state-detail-05", "RiderSync - Chat Receipt State", r"""
state "Undelivered to this recipient" as Undelivered
state "Delivered" as Delivered
state "Read" as Read
[*] --> Undelivered : message committed\n/ recipient receipt created
Undelivered --> Delivered : delivered receipt
Delivered --> Read : read receipt
Undelivered -right-> Read : read receipt\n/ set delivered=true and read=true
note right of Read
  Receipt progress is monotonic.
  A later delivered receipt
  does not reset read=true.
end note
""", "services/chat-service/chat_memory.go; chat_postgres.go; chat_handlers.go",
        "Derived states of each message-recipient receipt, not an enum on ChatMessage.\n"
        "SSE carries change notices; authorized clients fetch messages and report delivery/read status.\n"
        "Read is not final: history and receipts remain queryable. Personal clear does not delete group history."))

    details.append(chart("ridersync-state-detail-06", "RiderSync - Agency Verification", r"""
state "Agency record" as Record {
  state "PENDING" as Pending
  state "VERIFIED" as Verified
  state "REJECTED" as Rejected
  Pending -[hidden]down-> Verified
  Verified -[hidden]down-> Rejected
}
state "Admin review outcome" as Review <<choice>>
[*] --> Pending : create agency
Record -[norank]-> Review : admin review\n[from any contained state]
Review -[hidden]right-> Verified
Review -[norank]-> Pending : [PENDING]
Review -[norank]-> Verified : [VERIFIED; current licence]
Review -[norank]-> Rejected : [REJECTED]
""", "services/rental-service/src/main/java/com/ridersync/rental/controller/AgencyReviewController.java; domain/Agency.java",
        "A non-owner administrator must provide a reason. VERIFIED needs a current licence and authority.\n"
        "Every existing agency can be reviewed again, with an audit entry for each accepted outcome.\n"
        "The choice node is transient review control, not a stored verification status.\n"
        "Every accepted outcome records an audit entry; invalid requests preserve the old state."))

    details.append(chart("ridersync-state-detail-07", "RiderSync - Support and Moderation Cases", r"""
state "Support case record" as Record {
  state "OPEN" as Open
  state "IN_REVIEW" as InReview
  state "RESOLVED" as Resolved
  state "REJECTED" as Rejected
  Open -[hidden]down-> InReview
  InReview -[hidden]down-> Resolved
  Resolved -[hidden]down-> Rejected
}
state "Admin status selection" as Select <<choice>>
[*] --> Open : submit case
Record -[norank]-> Select : admin update with resolution note\n[from any contained state]
Select -[hidden]right-> InReview
Select -[norank]-> Open : [OPEN]
Select -[norank]-> InReview : [IN_REVIEW]
Select -[norank]-> Resolved : [RESOLVED]
Select -[norank]-> Rejected : [REJECTED]
""", "services/auth-service/src/main/java/com/ridersync/auth/controller/AdminOperationsController.java; AccountControlController.java",
        "The current controller accepts any of the four statuses from any previous status.\n"
        "RESOLVED and REJECTED are therefore not terminal; a case can be reopened.\n"
        "Resolving an account deletion request does not itself erase the user's account."))

    (OUT/"ridersync-state-details.puml").write_text("\n".join(details))
    print("Generated ride state chart and", len(details), "companion state machines")


if __name__ == "__main__":
    main()
