"""Reference-style deployment overview; hosting platforms are explicitly grouped."""
import re


def overview():
    source = r"""@startuml ridersync-deployment-latest
' Current hybrid deployment configuration, checked 20 October 2026.
' Source: render.hybrid.production.yaml; deploy/catalyst/.env.example;
' frontend/vercel.json; frontend/src/apiRouting.js; docs/HYBRID_DEPLOYMENT.md.
' Presentation follows the user's user/device/Internet/host/storage reference.
title RiderSync - Deployment Diagram
top to bottom direction
skinparam dpi 180
skinparam backgroundColor white
skinparam shadowing false
skinparam defaultFontName SansSerif
skinparam defaultFontSize 16
skinparam ArrowFontSize 12
skinparam legendFontSize 12
skinparam actorStyle awesome
skinparam actorBackgroundColor white
skinparam actorBorderColor #333333
skinparam rectangleBackgroundColor white
skinparam rectangleBorderColor #333333
skinparam artifactBackgroundColor white
skinparam artifactBorderColor #333333
skinparam cloudBackgroundColor white
skinparam cloudBorderColor #333333
skinparam nodeBackgroundColor white
skinparam nodeBorderColor #333333
skinparam databaseBackgroundColor white
skinparam databaseBorderColor #333333
skinparam ArrowColor #333333
skinparam nodesep 45
skinparam ranksep 35
skinparam linetype polyline

actor "User" as User
rectangle "<&monitor>
Client Device
Desktop / mobile browser" as Client <<device>>
artifact "RiderSync Web Application
React SPA" as App
cloud "Internet" as Internet

node "Cloud Hosting Platforms
Vercel: React web assets
Render: Auth, Rides, Rentals,
Events, Chat and Realtime
Catalyst AppSail: GPS" as Hosts <<logical host group>>

database "Aiven PostgreSQL
+ PostGIS
Application records" as SQL
database "Aiven Valkey
Live locations / cache" as Cache
database "Aiven Kafka
Domain event topics" as Kafka

User .down.> Client : uses
Client .down.> App : runs
App .down.> Internet : HTTPS
Internet .down.> Hosts : HTTPS / SSE / WSS
Hosts .down.> SQL : SQL over TLS
Hosts .down.> Cache : Redis protocol / TLS
Hosts .down.> Kafka : SASL_SSL
SQL -[hidden]right- Cache
Cache -[hidden]right- Kafka

legend bottom
  Reference-style overview of the configured hybrid topology.
  The host group represents separate cloud platforms and service instances.
  GPS uses Valkey and rides HTTPS; SQL and Kafka links apply to the relevant Render services.
  Route, geocoding and email providers are expanded in the hosted detail diagram.
endlegend
@enduml
"""
    return re.sub(r'"([^"]*)"', lambda match: '"' + match[1].replace("\n", r"\n") + '"', source)
