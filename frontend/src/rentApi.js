/**
 * rentApi.js — Rental-service API module
 *
 * Follows the exact same conventions as api.js:
 *  - All requests through apiFetch() for auth, retry, timeout
 *  - TanStack Query hooks exported alongside raw API objects
 *  - No hardcoded URLs, no fake data, no duplicated JWT logic
 *
 * Backend contract (rental-service controllers):
 *   POST /api/v1/rent/bikes                  — create listing
 *   GET  /api/v1/rent/bikes/nearby           — nearby listings
 *   POST /api/v1/rent/bookings               — create booking (Idempotency-Key header)
 *   PATCH /api/v1/rent/bookings/:id/status   — update booking status
 *   POST /api/v1/rent/agencies               — create agency
 *   GET  /api/v1/rent/agencies               — list agencies
 *
 * Endpoints NOT yet implemented in backend (graceful stubs only):
 *   GET  /api/v1/rent/bikes/:id
 *   GET  /api/v1/rent/bookings/me
 *   GET  /api/v1/rent/my/listings
 *   GET  /api/v1/rent/agencies/nearby
 *   GET  /api/v1/rent/agencies/:id
 */

import { apiFetch } from './api';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { v4 as uuidv4 } from 'uuid';

// ─── Query Key Factory ────────────────────────────────────────────────────────
export const rentalQueryKeys = {
  nearbyBikes: (lat, lon, radius) => ['rent', 'bikes', 'nearby', { lat, lon, radius }],
  bikeDetail: (id) => ['rent', 'bikes', id],
  nearbyAgencies: (lat, lon, radius) => ['rent', 'agencies', 'nearby', { lat, lon, radius }],
  myBookings: () => ['rent', 'bookings', 'me'],
  myListings: () => ['rent', 'listings', 'me'],
  agencyDetail: (id) => ['rent', 'agencies', id],
};

// ─── Raw API ──────────────────────────────────────────────────────────────────
export const RentalListingsAPI = {
  /**
   * GET /api/v1/rent/bikes/nearby
   * Returns listings near a given lat/lon within radius meters.
   */
  nearby: async ({ lat, lon, radius = 10000 }) => {
    return await apiFetch(
      `/rent/bikes/nearby?lat=${lat}&lon=${lon}&radius=${radius}`
    );
  },

  /**
   * GET /api/v1/rent/bikes/:id  (NOT YET implemented in backend)
   * Fetch a single listing's full details.
   */
  get: async (id) => {
    return await apiFetch(`/rent/bikes/${id}`);
  },

  /**
   * POST /api/v1/rent/bikes
   * Create a new rental listing for the authenticated user.
   */
  create: async (listingData) => {
    return await apiFetch('/rent/bikes', {
      method: 'POST',
      body: JSON.stringify(listingData),
    });
  },

  /**
   * PATCH /api/v1/rent/bikes/:id  (NOT YET implemented in backend)
   */
  update: async (id, listingData) => {
    return await apiFetch(`/rent/bikes/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(listingData),
    });
  },

  /**
   * GET /api/v1/rent/my/listings  (NOT YET implemented in backend)
   */
  myListings: async () => {
    return await apiFetch('/rent/my/listings');
  },

  /**
   * PATCH /api/v1/rent/bikes/:id/status  (NOT YET implemented in backend)
   */
  updateStatus: async (id, status) => {
    return await apiFetch(`/rent/bikes/${id}/status`, {
      method: 'PATCH',
      body: JSON.stringify({ status }),
    });
  },

  /**
   * DELETE /api/v1/rent/bikes/:id  (NOT YET implemented in backend)
   */
  delete: async (id) => {
    return await apiFetch(`/rent/bikes/${id}`, { method: 'DELETE' });
  },
};

export const RentalAgenciesAPI = {
  /**
   * POST /api/v1/rent/agencies
   * Create an agency for the authenticated user.
   */
  create: async (agencyData) => {
    return await apiFetch('/rent/agencies', {
      method: 'POST',
      body: JSON.stringify(agencyData),
    });
  },

  /**
   * GET /api/v1/rent/agencies  (partially implemented)
   */
  list: async () => {
    return await apiFetch('/rent/agencies');
  },

  /**
   * GET /api/v1/rent/agencies/nearby  (NOT YET implemented in backend)
   */
  nearby: async ({ lat, lon, radius = 10000 }) => {
    return await apiFetch(
      `/rent/agencies/nearby?lat=${lat}&lon=${lon}&radius=${radius}`
    );
  },

  /**
   * GET /api/v1/rent/agencies/:id  (NOT YET implemented in backend)
   */
  get: async (id) => {
    return await apiFetch(`/rent/agencies/${id}`);
  },
};

export const RentalBookingsAPI = {
  /**
   * POST /api/v1/rent/bookings
   * Creates a booking with an idempotency key to handle retries safely.
   * Backend uses Idempotency-Key header per BookingController contract.
   */
  create: async (bookingData) => {
    const idempotencyKey = uuidv4();
    return await apiFetch('/rent/bookings', {
      method: 'POST',
      headers: { 'Idempotency-Key': idempotencyKey },
      body: JSON.stringify(bookingData),
    });
  },

  /**
   * GET /api/v1/rent/bookings/me  (NOT YET implemented in backend)
   */
  mine: async () => {
    return await apiFetch('/rent/bookings/me');
  },

  /**
   * PATCH /api/v1/rent/bookings/:id/status
   * Update booking status. Owner-only for CONFIRMED/ACTIVE/COMPLETED transitions.
   */
  updateStatus: async (bookingId, status) => {
    return await apiFetch(`/rent/bookings/${bookingId}/status?status=${status}`, {
      method: 'PATCH',
    });
  },
};

// ─── TanStack Query Hooks ─────────────────────────────────────────────────────

/**
 * Query for bikes near a lat/lon within radius meters.
 * Only fires when lat/lon are available.
 */
export function useNearbyBikesQuery({ lat, lon, radius = 10000 }, options = {}) {
  return useQuery({
    queryKey: rentalQueryKeys.nearbyBikes(lat, lon, radius),
    queryFn: () => RentalListingsAPI.nearby({ lat, lon, radius }),
    enabled: lat != null && lon != null,
    staleTime: 2 * 60 * 1000, // 2 minutes
    ...options,
  });
}

/**
 * Query for a single bike's full details.
 */
export function useBikeDetailQuery(id, options = {}) {
  return useQuery({
    queryKey: rentalQueryKeys.bikeDetail(id),
    queryFn: () => RentalListingsAPI.get(id),
    enabled: Boolean(id),
    staleTime: 60 * 1000, // 1 minute
    ...options,
  });
}

/**
 * Query for agencies near a lat/lon.
 */
export function useNearbyAgenciesQuery({ lat, lon, radius = 10000 }, options = {}) {
  return useQuery({
    queryKey: rentalQueryKeys.nearbyAgencies(lat, lon, radius),
    queryFn: () => RentalAgenciesAPI.nearby({ lat, lon, radius }),
    enabled: lat != null && lon != null,
    staleTime: 5 * 60 * 1000,
    ...options,
  });
}

/**
 * Query for the authenticated user's own bookings.
 */
export function useMyBookingsQuery(options = {}) {
  return useQuery({
    queryKey: rentalQueryKeys.myBookings(),
    queryFn: () => RentalBookingsAPI.mine(),
    staleTime: 60 * 1000,
    ...options,
  });
}

/**
 * Query for the authenticated user's own listings.
 */
export function useMyListingsQuery(options = {}) {
  return useQuery({
    queryKey: rentalQueryKeys.myListings(),
    queryFn: () => RentalListingsAPI.myListings(),
    staleTime: 60 * 1000,
    ...options,
  });
}

/**
 * Mutation for creating a new rental listing.
 */
export function useCreateListingMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (listingData) => RentalListingsAPI.create(listingData),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['rent', 'listings', 'me'] });
      queryClient.invalidateQueries({ queryKey: ['rent', 'bikes'] });
    },
  });
}

/**
 * Mutation for creating a booking.
 * Invalidates both my-bookings AND the listing details so availability is re-fetched.
 */
export function useCreateBookingMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (bookingData) => RentalBookingsAPI.create(bookingData),
    onSuccess: (_, variables) => {
      queryClient.invalidateQueries({ queryKey: rentalQueryKeys.myBookings() });
      if (variables.listingId) {
        queryClient.invalidateQueries({
          queryKey: rentalQueryKeys.bikeDetail(variables.listingId),
        });
      }
    },
  });
}

/**
 * Mutation for updating a booking's status.
 */
export function useUpdateBookingStatusMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ bookingId, status }) =>
      RentalBookingsAPI.updateStatus(bookingId, status),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: rentalQueryKeys.myBookings() });
    },
  });
}

/**
 * Mutation for updating a listing's status.
 */
export function useUpdateListingStatusMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, status }) => RentalListingsAPI.updateStatus(id, status),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: rentalQueryKeys.myListings() });
      queryClient.invalidateQueries({ queryKey: ['rent', 'bikes'] });
    },
  });
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

/** Format a price for display — INR by default */
export function formatPrice(amount, currency = '₹') {
  if (amount == null) return null;
  return `${currency}${Number(amount).toLocaleString('en-IN')}`;
}

/** Compute estimated total from unit price + duration */
export function estimateTotal(unitPrice, pricingUnit, startTime, endTime) {
  if (!unitPrice || !startTime || !endTime) return null;
  const ms = new Date(endTime) - new Date(startTime);
  if (ms <= 0) return null;
  const hours = ms / (1000 * 60 * 60);
  let units;
  switch (pricingUnit) {
    case 'HOURLY': units = Math.ceil(hours); break;
    case 'DAILY': units = Math.ceil(hours / 24); break;
    case 'MONTHLY': units = Math.ceil(hours / (24 * 30)); break;
    default: return null;
  }
  return Number(unitPrice) * Math.max(1, units);
}

/** Format distance in meters to readable string */
export function formatDistance(meters) {
  if (!meters && meters !== 0) return null;
  if (meters < 1000) return `${Math.round(meters)} m`;
  return `${(meters / 1000).toFixed(1)} km`;
}

/** Human-readable pricing unit label */
export function pricingUnitLabel(unit) {
  switch (unit) {
    case 'HOURLY': return '/hr';
    case 'DAILY': return '/day';
    case 'MONTHLY': return '/mo';
    default: return '';
  }
}
