---
tags: [rentals, booking, payment, refund, event, rsvp, waitlist, concurrency]
---
# Bookings, payments and event capacity

**Rental checkout.** The rental service creates the booking with an unpaid payment status. An owner confirming the reservation changes its booking lifecycle. Any claim that money was collected needs a payment record. The service scopes the booking idempotency key to the renter and serializes matching booking intents. Keep retries for the same intent distinct from two people competing for the same bike.

**Event admission.** The event service owns attendance and ticket handling. A waitlisted rider has a different state from a confirmed attendee. The paid-event checkout handler in the cited implementation returns a payments-unavailable error. A registration, reservation or ticket screen alone cannot establish a charge or refund.

**What to verify.** Repeat the same rental submission after a lost response and compare booking IDs and payment status. Separately submit two requests for the last available event place and inspect both attendee states plus the final count. Use the integration tests for persistence and concurrency. See [Request routing](Request-routing.md) if the UI and service disagree about the resource.

## Evidence

- [Rental booking implementation](../../services/rental-service/src/main/java/com/ridersync/rental/service/BookingService.java) `PaymentStatus.UNPAID`
- [Rental retry integration test](../../services/rental-service/src/test/java/com/ridersync/rental/BookingRetryIntegrationTest.java) `BookingRetryIntegrationTest`
- [Ticket checkout implementation](../../services/event-service/internal/application/ticket/ticket_service.go) `ErrPaymentsUnavailable`
- [Event concurrency test](../../services/event-service/tests/concurrency_test.go) `TestRSVPConcurrency`
