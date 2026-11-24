import { installBuiltAssets } from './assets';

export const mobileUser = { id: 'mobile-user', full_name: 'Mobile Test Rider', fullName: 'Mobile Test Rider', email: 'rider.with.a.long.email.address@example.com', role: 'ROLE_ADMIN', phone_number: '+919876543210' };
export const mobileBike = { id: 'bike-one', make: 'Royal Enfield', model: 'Himalayan', year: 2025, license_plate: 'KL 01 AB 1234', engine_cc: 450, is_primary: true };
export const mobileListing = { motorcycleId: mobileBike.id, ownerUserId: 'agency-owner', bikeTitle: 'Royal Enfield Himalayan 450', listingType: 'AGENCY', agencyName: 'Touring Rentals', status: 'ACTIVE', dailyPrice: 1200, hourlyPrice: 200, latitude: 9.93, longitude: 76.26, photos: [], ...mobileBike, displacementCc: mobileBike.engine_cc, id: 'listing-one' };
export const mobileEvent = { id: 'event-one', title: 'Weekend Riders Meetup', event_type: 'MEETUP', description: 'Meet other riders and plan a safe group ride.', start_date: '2027-01-15T09:00:00Z', end_date: '2027-01-15T12:00:00Z', venue_name: 'Riders Cafe', city: 'Kochi', country: 'India', latitude: 9.93, longitude: 76.26, is_paid: false, attendees_count: 4, capacity: 30, organizer_id: 'another-user', status: 'PUBLISHED' };

const today = new Date();
today.setHours(10, 0, 0, 0);
const tomorrow = new Date(today.getTime() + 86400000);
export const mobileBooking = { id: 'booking-one', bookingId: 'booking-one', listingId: 'listing-one', bikeTitle: mobileListing.bikeTitle, renterUserId: mobileUser.id, paymentStatus: 'PAID', renterName: mobileUser.fullName, renterEmail: mobileUser.email, status: 'CONFIRMED', startTime: today.toISOString(), endTime: tomorrow.toISOString(), pricingUnit: 'DAILY', unitPrice: 1200, totalAmount: 1200 };
const ownerFinancialSummary = { bookedValue: mobileBooking.totalAmount, outstandingAmount: 0, collectedAmount: null, refundedAmount: null, payoutAmount: null };

export const mobileRide = { id: 'ride-one', title: 'Weekend Western Ghats Group Ride', description: 'A relaxed group ride with friends.', creator_id: mobileUser.id, status: 'PUBLISHED', scheduled_at: '2027-01-15T09:00:00Z', total_distance_km: 80, estimated_duration_min: 120, participant_count: 2, start_location_name: 'Kochi', end_location_name: 'Munnar', participants: [], waypoints: [] };

export async function installMobileFixtures(page, { storageConsent = true } = {}) {
  await installBuiltAssets(page);
  if (storageConsent) await page.addInitScript(() => {
    if (!localStorage.getItem('ridersync_storage_consent')) localStorage.setItem('ridersync_storage_consent', JSON.stringify({
      value: { necessary: true, preferences: false }, version: '1', updatedAt: new Date().toISOString(),
    }));
  });
  await page.addInitScript(() => localStorage.setItem('ridersync_token', 'mobile-fixture-token'));
  let accountDraft = { revision: 0, draft: null };
  await page.route('**/api/v1/**', route => {
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname.replace('/api/v1', '');
    let json = [];
    if (path === '/users/me') json = mobileUser;
    else if (path === '/users/me/motorcycles') json = [mobileBike];
    else if (path === '/users/me/emergency-contacts') json = [{ id: 'contact-one', name: 'Emergency Contact', relationship: 'Family', phone_number: '+919876543211' }];
    else if (path === '/rent/owner/status') json = { isOwner: true, businessName: 'Touring Rentals' };
    else if (path === '/rent/owner/dashboard') json = { overview: { totalBikes: 1, pendingBookings: 0, confirmedBookings: 1, activeRentals: 0, completedRentals: 0, utilizationRate: 0 }, financialSummary: ownerFinancialSummary, alerts: [], upcomingBookings: [], activeRentals: [], bikePerformance: [] };
    else if (path === '/rent/owner/bookings' || path === '/rent/owner/calendar' || path === '/rent/bookings/me') json = [mobileBooking];
    else if (path === '/rent/owner/calendar/blocks') json = { items: [], hasMore: false };
    else if (path === '/rides') json = [mobileRide];
    else if (path === '/rides/me/draft') {
      const method = request.method();
      if (method === 'PUT' || method === 'DELETE') {
        const update = method === 'PUT' ? request.postDataJSON() : null;
        const expectedRevision = method === 'PUT' ? update.expected_revision : Number(url.searchParams.get('expected_revision'));
        if (expectedRevision !== accountDraft.revision) {
          return route.fulfill({ status: 409, json: { message: 'The account draft changed.' } });
        }
        accountDraft = { revision: accountDraft.revision + 1, draft: update?.draft ?? null };
      }
      json = accountDraft;
    }
    else if (path === '/rides/ride-one') json = mobileRide;
    else if (path === '/chat/conversations') json = { version: 1, conversations: [{ ride_id: mobileRide.id, title: mobileRide.title, created_at: '2026-10-18T09:00:00Z', last_message: null, unread_count: 0 }], has_more: false, page: 0 };
    else if (path === '/chat/inbox') json = { messages: [], next_page: 0 };
    else if (path === '/users/me/tickets') json = [{ id: 'ticket-one', event_id: mobileEvent.id, status: 'CONFIRMED', purchase_date: today.toISOString(), price_paid: 0, qr_code_hash: 'test-ticket-fixture' }];
    else if (path === '/rent/owner/analytics') json = { financialSummary: ownerFinancialSummary, bookingsByStatus: { CONFIRMED: 1 } };
    else if (path === '/rent/bikes/listing-one') json = mobileListing;
    else if (path === '/rent/bikes/nearby' || path === '/rent/my/listings') json = [mobileListing];
    else if (path === '/rent/agencies/nearby') json = [{ id: 'agency-one', name: 'Touring Rentals', businessName: 'Touring Rentals', city: 'Kochi', latitude: 9.93, longitude: 76.26 }];
    else if (path === '/rent/agencies/me') json = { id: 'agency-one', businessName: 'Touring Rentals' };
    else if (path === '/events') json = { data: [mobileEvent], has_more: false };
    else if (path === '/events/event-one') json = mobileEvent;
    else if (path === '/events/stats') json = { total_events: 1, total_attendees: 4 };
    else if (path === '/admin/users') json = [mobileUser];
    else if (path === '/admin/health') json = { status: 'UP', uptime_seconds: 1000 };
    else if (path === '/rides/stats/me') json = {};
    return route.fulfill({ json });
  });
  await page.route('https://basemaps.cartocdn.com/**', route => route.fulfill({ json: { version: 8, sources: {}, layers: [{ id: 'background', type: 'background', paint: { 'background-color': '#eef5f3' } }] } }));
  await page.route('https://nominatim.openstreetmap.org/**', route => route.fulfill({ json: { address: { city: 'Kochi' } } }));
}
