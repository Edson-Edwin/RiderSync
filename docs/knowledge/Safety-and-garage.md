---
tags: [sos, safety, sms, contact, emergency, acknowledgment, garage, motorcycle, privacy]
---
# SOS, trusted contacts and garage privacy

**What the current screens establish.** The mobile SOS screen loads the rider's emergency contacts and can open the phone dialer or copy a location. The web contact tests check the manual calling link and the explanation shown when a rider saves a contact. Opening the dialer establishes only that the handoff took place. A person answering or acknowledging help requires separate evidence.

**Product decision for #41.** The requested SOS flow uses the rider's SMS app, selected trusted contacts and explicit recipient acknowledgment. To verify such a flow, use two consenting testers and a clearly marked test message. Cancel the first draft and inspect the sender's status. Send the second draft and check which status the sender sees before and after the recipient explicitly responds. On iPhone, the messaging app returns whether the rider cancelled, submission failed, or Messages accepted the SMS for sending. Auth stores this optional outcome per recipient. Old clients can still post a composer-opened or failed-to-open attempt. An explicit contact acknowledgment takes precedence on refresh. Exercise each platform before making a delivery claim.

**Product decision for #53.** A rider may choose to share their motorcycle's make and model with confirmed participants for one ride. Private garage fields include the plate, documents, service history and odometer. To verify the boundary, inspect the participant-facing API response with a second account, then repeat for a different ride where sharing was never enabled. The mobile garage test below exercises editing the owner's motorcycle against a mock API. Participant visibility needs its own two-account check.

## Evidence

- [Durable SMS composer outcome](../../services/auth-service/src/main/java/com/ridersync/auth/service/ManualSosService.java) `composer_outcome`
- [iPhone Messages and offline-retry tests](../../mobile/test/manual_sos_test.dart) `SosComposeResult.cancelled`
- [Mobile SOS screen](../../mobile/lib/screens/emergency_sos_screen.dart) `Uri(scheme: 'tel', path: phone)`
- [Web safety contact tests](../../frontend/src/components/__tests__/EmergencyContactsView.test.jsx) `expectManualSafetyLimits`
- [Owner garage edit test](../../mobile/test/garage_clear_fields_test.dart) `/api/v1/users/me/motorcycles/bike`
