"""Compact reference-style object view. Slots use current model field names."""


def overview():
    records = [
        ("leader", "User", ["id : U1", 'fullName : "Aarav"', 'role : "ROLE_USER"', "isVerified : true"]),
        ("rider", "User", ["id : U2", 'fullName : "Diya"', 'role : "ROLE_USER"', "isVerified : true"]),
        ("ride", "Ride", ["id : R1", "creatorId : U1", 'title : "Morning Ride"', 'status : "ACTIVE"', 'privacy : "PUBLIC"']),
        ("bike", "Motorcycle", ["id : B1", "userId : U1", 'make : "Royal Enfield"', 'model : "Classic 350"']),
        ("member", "RideParticipant", ["id : P2", "rideId : R1", "userId : U2", 'role : "RIDER"', 'status : "ACCEPTED"']),
        ("stop", "Waypoint", ["id : W1", "ride : ride", "sequenceOrder : 1", 'locationName : "Fuel stop"', "isStopover : true"]),
        ("listing", "RentalListing", ["id : L1", "motorcycleId : B1", "ownerUserId : U1", 'status : "ACTIVE"', "dailyPrice : 1200.00"]),
        ("message", "ChatMessage", ["ID : M1", "RideID : R1", "SenderID : U2", 'Content : "At fuel stop"', "Pinned : false"]),
        ("location", "RideLocationSnapshot", ["id : G1", "rideId : R1", "userId : U2", "latitude : 12.9716", "longitude : 77.5946"]),
        ("booking", "Booking", ["id : BK1", "listing : listing", "renterUserId : U2", 'status : "PENDING"', 'paymentStatus : "UNPAID"', "totalAmount : 2400.00"]),
        ("receipt", "message_recipients", ["message_id : M1", "user_id : U1", 'delivered_at : "09:09 IST"', 'read_at : "09:10 IST"']),
        ("event", "Event", ["ID : E1", "CreatorID : U1", 'Title : "Rider Meetup"', 'Status : "PUBLISHED"', "IsPaid : false"]),
        ("attendee", "Attendee", ["EventID : E1", "UserID : U2", 'Status : "GOING"']),
    ]
    text = """@startuml ridersync-object-latest
' Current models checked 20 October 2026; fictional example instances.
' Source: auth/domain/User.java, Motorcycle.java; rides/domain/Ride.java,
' RideParticipant.java, Waypoint.java, RideLocationSnapshot.java;
' chat-service/main.go, postgres.go; rental/domain/RentalListing.java,
' Booking.java; event-service/internal/domain/event and attendee.
' Reference-style record boxes; A4 portrait with 10 mm margins.
title RiderSync - Object Diagram
top to bottom direction
skinparam dpi 180
skinparam backgroundColor white
skinparam shadowing false
skinparam defaultFontName SansSerif
skinparam defaultFontSize 13
skinparam objectFontSize 14
skinparam objectBackgroundColor white
skinparam objectBorderColor #222222
skinparam objectFontColor #111111
skinparam classAttributeIconSize 0
skinparam ArrowColor #333333
skinparam linetype ortho
skinparam nodesep 45
skinparam ranksep 50
"""
    for name, typ, slots in records:
        text += f'object "<u>{name} : {typ}</u>" as {name} {{\n'
        text += "\n".join(f"  - {slot}" for slot in slots) + "\n}\n"
    text += """
' Visible links are selected references; other references remain explicit in slots.
leader -down- bike
bike -down- listing
listing -down- booking
rider -down- member
ride -down- stop
ride -down- location
message -down- receipt
event -down- attendee
leader -[norank]- ride
ride -down- member
ride -down- message
leader -[norank]- event

' Invisible constraints keep three compact columns without adding relationships.
leader -[hidden]right- ride
ride -[hidden]right- rider
bike -[hidden]right- stop
stop -[hidden]right- member
listing -[hidden]right- location
location -[hidden]right- message
booking -[hidden]right- event
event -[hidden]right- receipt
member -[hidden]down- message
stop -[hidden]down- location
location -[hidden]down- event

legend bottom
  Illustrative objects; short IDs stand for UUIDs where required. Selected fields and links.
  U1 is leader / listing owner; U2 is rider / renter. Matching IDs identify other references.
  message_recipients is a SQL row. Further snapshots are in the companion detail sheets.
endlegend
@enduml
"""
    return text
