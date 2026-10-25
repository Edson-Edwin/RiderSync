"""Generate RiderSync's current, A4 portrait, source-backed use case diagram."""
from pathlib import Path
OUT = Path(__file__).resolve().parent

LEFT = [
 ('Login', 'Sign in'),
 ('Account', 'Register / verify email\\nor reset password'),
 ('Profile', 'Manage profile, motorcycles\\nand safety contacts'),
 ('RideJoin', 'Discover, join or leave rides'),
 ('Navigate', 'Plan routes and navigate\\nwith voice directions'),
 ('Tracking', 'Share/view live GPS, nearby\\nriders and off-route status'),
 ('Chat', 'Ride group chat: messages,\\nreplies, reactions and receipts'),
 ('Events', 'Discover / manage own events,\\nRSVP, bookmarks and tickets'),
 ('Rent', 'Find rental bikes, book\\nor cancel own bookings'),
 ('Security', 'Manage MFA, sessions, export,\\nsupport or deletion requests'),
 ('Lead', 'Create / edit / schedule rides\\nand manage membership'),
 ('RideState', 'Start / end rides\\nand optimize waypoints'),
 ('Pin', 'Pin / unpin ride chat messages'),
]
RIGHT = [
 ('Credentials', 'Verify credentials'),
 ('Mfa', 'Verify MFA code'),
 ('Users', 'Manage users and roles'),
 ('AgencyReview', 'Review agency verification'),
 ('Cases', 'Resolve support, moderation\\nand dispute cases'),
 ('Monitor', 'Inspect health, growth, audit\\nand notification failures'),
 ('Agency', 'Onboard / manage own agency'),
 ('Listings', 'Manage bike listings,\\nprices and photos'),
 ('OwnerBookings', 'Manage bookings and calendar'),
 ('Analytics', 'View owner dashboard\\nand rental analytics'),
 ('AI', 'Request AI route optimization\\nor riding safety score'),
 ('Media', 'Upload / retrieve images'),
]

text = '''@startuml
' Current implementation, 19 October 2026. Print on A4 portrait, 10 mm margins.
' Source evidence: current frontend routes and auth/ride/rental/event controllers;
' chat-service handlers, GPS/websocket handlers, ai-service/main.py and media-service/main.go.
left to right direction
title RiderSync - Use Case Diagram
scale max 1400*1950
skinparam dpi 180
skinparam backgroundColor white
skinparam shadowing false
skinparam defaultFontName SansSerif
skinparam defaultFontSize 14
skinparam usecaseFontSize 14
skinparam actorFontSize 14
skinparam rectangleFontSize 17
skinparam ArrowFontSize 12
skinparam nodesep 18
skinparam ranksep 35
skinparam linetype polyline
skinparam usecaseBackgroundColor white
skinparam usecaseBorderColor #222222
skinparam rectangleBorderColor #444444
skinparam actorBorderColor #222222
skinparam ArrowColor #333333

actor "User / Rider" as User
actor "Ride leader" as Leader
actor "Administrator" as Admin
actor "Rental owner" as Owner
actor "API client" as Client
rectangle "RiderSync" as System {
'''
for alias,label in LEFT+RIGHT:
    text += f'  usecase "{label}" as UC{alias}\n'
for column in (LEFT,RIGHT):
    for first,second in zip(column,column[1:]):
        text += f'  UC{first[0]} -[hidden]right-> UC{second[0]}\n'
text += '  UCLogin -[hidden]down-> UCCredentials\n'
text += '  UCPin -[hidden]down-> UCMedia\n'
text += '}\n'
for alias,_ in LEFT[:10]:
    text += f'User --> UC{alias}\n'
for alias,_ in LEFT[10:]:
    text += f'Leader --> UC{alias}\n'
for alias,_ in RIGHT[2:6]:
    text += f'UC{alias} <-- Admin\n'
for alias,_ in RIGHT[6:10]:
    text += f'UC{alias} <-- Owner\n'
for alias,_ in RIGHT[10:]:
    text += f'UC{alias} <-- Client\n'
text += '''
UCLogin .> UCCredentials : <<include>>
UCMfa .> UCLogin : <<extend>>\\n[when MFA is enabled]
User -[hidden]right-> Leader
Admin -[hidden]right-> Owner
Owner -[hidden]right-> Client
legend bottom
  Leaders, owners and administrators also act as users for account and shared features.
  Chat includes mentions, meeting points, delivery/read receipts and clearing personal history.
  Safety contacts support manual calling/location sharing. Emails support OTP, resets and login alerts.
  AI is exposed through APIs. Paid event checkout and group VoIP are unavailable in the current source.
endlegend
@enduml
'''
(OUT/'ridersync-use-case-latest.puml').write_text(text)
print('Generated one RiderSync boundary, 5 actors and', len(LEFT)+len(RIGHT), 'use cases')
