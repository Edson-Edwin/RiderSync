import { usePagedRows } from './hooks/usePagedRows';
import { readPage, pendingPage } from './lib/pagination';
/**
 * rentApi.js — Rental-service API module
 *
 * Follows the exact conventions as api.js:
 *  - All requests through apiFetch() for auth, retry, timeout
 *  - TanStack Query hooks exported alongside raw API objects
 *  - Real backend endpoints connected through API Gateway
 */

import { apiFetch } from './api';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { v4 as uuidv4 } from 'uuid';

// ─── Query Key Factory ────────────────────────────────────────────────────────
export const rentalQueryKeys = {
  nearbyBikes: (lat, lon, radius) => ['rent', 'bikes', 'nearby', { lat, lon, radius }],
  bikeDetail: (id) => ['rent', 'bikes', id],
  nearbyAgencies: (lat, lon, radius) => ['rent', 'agencies', 'nearby', { lat, lon, radius }],
  bookingDetail: (id) => ['rent', 'booking-detail', id],
  myBookings: () => ['rent', 'bookings', 'me'],
  myListings: () => ['rent', 'listings', 'me'],
  agencyDetail: (id) => ['rent', 'agencies', id],
  myAgency: () => ['rent', 'agencies', 'me'],
  bikePhotos: (id) => ['rent', 'bikes', id, 'photos'],
  ownerStatus: () => ['rent', 'owner', 'status'],
  ownerDashboard: () => ['rent', 'owner', 'dashboard'],
  ownerBookings: (filters) => ['rent', 'owner', 'bookings', filters],
  ownerCalendar: () => ['rent', 'owner', 'calendar'],
  ownerAnalytics: () => ['rent', 'owner', 'analytics'],
};

// ─── Raw APIs ─────────────────────────────────────────────────────────────────

export const RentalListingsAPI = {
  nearby: async ({ lat, lon, radius, page, limit, pricing, sort, paginate, startTime, endTime }, options = {}) => {
    const query = new URLSearchParams({ lat, lon });
    for (const [key, value] of Object.entries({ radius, page, limit, pricing, sort, paginate, startTime, endTime })) {
      if (value != null) query.set(key, String(value));
    }
    return await apiFetch(`/rent/bikes/nearby?${query.toString()}`, options);
  },

  get: async (id) => {
    return await apiFetch(`/rent/bikes/${id}`);
  },

  availability: async (listingId, startTime, endTime, signal) => {
    const query = new URLSearchParams({ startTime, endTime });
    const result = await apiFetch(`/rent/bikes/${encodeURIComponent(listingId)}/availability?${query}`, { signal, cache: 'no-store' }, 0);
    if (typeof result?.available !== 'boolean') throw new Error('Availability response was incomplete.');
    return result.available;
  },

  create: async (listingData) => {
    return await apiFetch('/rent/bikes', {
      method: 'POST',
      body: JSON.stringify(listingData),
    });
  },

  update: async (id, listingData) => {
    return await apiFetch(`/rent/bikes/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(listingData),
    });
  },

  myListings: async () => {
    return await apiFetch('/rent/my/listings');
  },

  updateStatus: async (id, status) => {
    return await apiFetch(`/rent/bikes/${id}/status?status=${status}`, {
      method: 'PATCH',
    });
  },

  delete: async (id) => {
    return await apiFetch(`/rent/bikes/${id}`, { method: 'DELETE' });
  },

  getPhotos: async (listingId) => {
    return await apiFetch(`/rent/bikes/${listingId}/photos`);
  },

  addPhoto: async (listingId, { mediaUrl, displayOrder }) => {
    return await apiFetch(`/rent/bikes/${listingId}/photos`, {
      method: 'POST',
      body: JSON.stringify({ mediaUrl, displayOrder }),
    });
  },

  deletePhoto: async (listingId, photoId) => {
    return await apiFetch(`/rent/bikes/${listingId}/photos/${photoId}`, {
      method: 'DELETE',
    });
  },

  reorderPhotos: async (listingId, photoIds) => {
    return await apiFetch(`/rent/bikes/${listingId}/photos/reorder`, {
      method: 'PATCH',
      body: JSON.stringify(photoIds),
    });
  },
};

export const RentalAgenciesAPI = {
  listingsPage: async (id, page = 0, limit = 24, options = {}) => readPage(await apiFetch(`/rent/agencies/${encodeURIComponent(id)}/bikes?page=${page}&limit=${limit}&paginate=true`, options), limit),
  listings: async (id, page = 0, limit = 24) => apiFetch(`/rent/agencies/${encodeURIComponent(id)}/bikes?page=${page}&limit=${limit}`),
  create: async (agencyData) => {
    return await apiFetch('/rent/agencies', {
      method: 'POST',
      body: JSON.stringify(agencyData),
    });
  },

  me: async () => {
    try { return await apiFetch('/rent/agencies/me'); }
    catch (error) { if (error.status === 404) return null; throw error; }
  },

  updateMe: async (agencyData) => {
    return await apiFetch('/rent/agencies/me', {
      method: 'PATCH',
      body: JSON.stringify(agencyData),
    });
  },

  deleteMe: async () => {
    return await apiFetch('/rent/agencies/me', {
      method: 'DELETE',
    });
  },

  nearby: async ({ lat, lon, radius = 10000 }) => {
    return await apiFetch(
      `/rent/agencies/nearby?lat=${lat}&lon=${lon}&radius=${radius}`
    );
  },

  get: async (id) => {
    return await apiFetch(`/rent/agencies/${id}`);
  },

  // alias
  register: async (agencyData) => {
    return await apiFetch('/rent/agencies', {
      method: 'POST',
      body: JSON.stringify(agencyData),
    });
  },
};

export const RentalBookingsAPI = {
  create: async (bookingData, idempotencyKey = uuidv4(), signal) => {
    return await apiFetch('/rent/bookings', {
      method: 'POST',
      headers: { 'Idempotency-Key': idempotencyKey },
      signal,
      body: JSON.stringify(bookingData),
    });
  },

  get: (id, options = {}) => apiFetch(`/rent/bookings/${encodeURIComponent(id)}`, options),

  mine: async () => {
    return await apiFetch('/rent/bookings/me');
  },

  updateStatus: async (bookingId, status) => {
    return await apiFetch(`/rent/bookings/${bookingId}/status?status=${status}`, {
      method: 'PATCH',
    });
  },
};

export const RentalOwnerAPI = {
  getStatus: async () => {
    return await apiFetch('/rent/owner/status');
  },

  onboard: async (data) => {
    return await apiFetch('/rent/owner/onboard', {
      method: 'POST',
      body: JSON.stringify(data),
    });
  },

  getDashboard: async () => {
    return await apiFetch('/rent/owner/dashboard');
  },

  getBookings: async (params = {}, signal) => {
    const query = new URLSearchParams();
    if (params.status) query.set('status', params.status);
    if (params.listingId) query.set('listingId', params.listingId);
    if (params.after) query.set('after', params.after);
    else if (params.page != null) query.set('page', params.page);
    if (params.size != null) query.set('size', params.size);
    const qs = query.toString() ? `?${query.toString()}` : '';
    return await apiFetch(`/rent/owner/bookings${qs}`, {signal});
  },

  getCalendar: async (after, size=50, signal) => {
    const query = new URLSearchParams({size});
    if (after) query.set('after', after);
    return await apiFetch('/rent/owner/calendar?' + query, {signal});
  },

  getAnalytics: async () => {
    return await apiFetch('/rent/owner/analytics');
  },
};

// ─── TanStack Query Hooks ─────────────────────────────────────────────────────

export function useNearbyBikesPageQuery(params, options = {}) {
  return useQuery({ queryKey: ['rent', 'bikes', 'nearby', { ...params, paginate: true }],
    queryFn: async ({ signal }) => readPage(await RentalListingsAPI.nearby({ ...params, limit: params.limit ?? 24, paginate: true }, { signal }), params.limit ?? 24),
    placeholderData: pendingPage, enabled: params.lat != null && params.lon != null, staleTime: 30000, gcTime: 60000, ...options });
}

export function useNearbyBikesQuery(params, options = {}) {
  return useQuery({
    queryKey: ['rent', 'bikes', 'nearby', params],
    queryFn: () => RentalListingsAPI.nearby(params),
    enabled: params.lat != null && params.lon != null,
    staleTime: 2 * 60 * 1000,
    gcTime: 60000,
    ...options,
  });
}

export function useBikeDetailQuery(id, options = {}) {
  return useQuery({
    queryKey: rentalQueryKeys.bikeDetail(id),
    queryFn: () => RentalListingsAPI.get(id),
    enabled: Boolean(id),
    staleTime: 60 * 1000,
    ...options,
  });
}

export function useNearbyAgenciesQuery({ lat, lon, radius = 10000 }, options = {}) {
  return useQuery({
    queryKey: rentalQueryKeys.nearbyAgencies(lat, lon, radius),
    queryFn: () => RentalAgenciesAPI.nearby({ lat, lon, radius }),
    enabled: lat != null && lon != null,
    staleTime: 5 * 60 * 1000,
    ...options,
  });
}

export function useMyAgencyQuery(options = {}) {
  return useQuery({
    queryKey: rentalQueryKeys.myAgency(),
    queryFn: () => RentalAgenciesAPI.me(),
    staleTime: 5 * 60 * 1000,
    ...options,
  });
}

export function useMyBookingsQuery(options = {}) {
  return useQuery({
    queryKey: rentalQueryKeys.myBookings(),
    queryFn: () => RentalBookingsAPI.mine(),
    staleTime: 60 * 1000,
    ...options,
  });
}

export function useBookingDetailQuery(id, userId) {
  return useQuery({
    queryKey: [...rentalQueryKeys.bookingDetail(id), userId],
    queryFn: ({ signal }) => RentalBookingsAPI.get(id, { signal }),
    enabled: Boolean(id && userId),
    retry: false,
  });
}

export function useMyListingsQuery(options = {}) {
  return useQuery({
    queryKey: rentalQueryKeys.myListings(),
    queryFn: () => RentalListingsAPI.myListings(),
    staleTime: 60 * 1000,
    ...options,
  });
}

// ─── Owner Query Hooks ────────────────────────────────────────────────────────

export function useOwnerStatusQuery(options = {}) {
  return useQuery({
    queryKey: rentalQueryKeys.ownerStatus(),
    queryFn: async () => {
      const res = await RentalOwnerAPI.getStatus();
      if (res) {
        const isOwnerVal = Boolean(res.isOwner ?? res.owner);
        return { ...res, isOwner: isOwnerVal, owner: isOwnerVal };
      }
      return res;
    },
    staleTime: 2 * 60 * 1000,
    ...options,
  });
}

export function useOwnerDashboardQuery(options = {}) {
  return useQuery({
    queryKey: rentalQueryKeys.ownerDashboard(),
    queryFn: () => RentalOwnerAPI.getDashboard(),
    staleTime: 30 * 1000, // 30s fresh
    ...options,
  });
}

export function useOwnerBookingsQuery(filters = {}, options = {}) {
  return usePagedRows(rentalQueryKeys.ownerBookings(filters), (after,size,signal) => RentalOwnerAPI.getBookings({...filters,after,size},signal), row => row.cursor, {
    staleTime: 30 * 1000,
    ...options,
  });
}

export function useOwnerCalendarQuery(options = {}) {
  return usePagedRows(rentalQueryKeys.ownerCalendar(), RentalOwnerAPI.getCalendar, row => row.cursor, {
    staleTime: 60 * 1000,
    ...options,
  });
}

export function useOwnerAnalyticsQuery(options = {}) {
  return useQuery({
    queryKey: rentalQueryKeys.ownerAnalytics(),
    queryFn: () => RentalOwnerAPI.getAnalytics(),
    staleTime: 2 * 60 * 1000,
    ...options,
  });
}

export function useBikePhotosQuery(listingId, options = {}) {
  return useQuery({
    queryKey: rentalQueryKeys.bikePhotos(listingId),
    queryFn: () => RentalListingsAPI.getPhotos(listingId),
    enabled: Boolean(listingId),
    staleTime: 60 * 1000,
    ...options,
  });
}

// ─── Mutations ────────────────────────────────────────────────────────────────

export function useCreateListingMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (listingData) => RentalListingsAPI.create(listingData),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: rentalQueryKeys.myListings() });
      queryClient.invalidateQueries({ queryKey: ['rent', 'bikes'] });
      queryClient.invalidateQueries({ queryKey: ['rent', 'agency-bikes'] });
      queryClient.invalidateQueries({ queryKey: rentalQueryKeys.ownerDashboard() });
      queryClient.invalidateQueries({ queryKey: rentalQueryKeys.ownerStatus() });
    },
  });
}

export function useUpdateListingMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, ...data }) => RentalListingsAPI.update(id, data),
    onSuccess: (data, variables) => {
      queryClient.invalidateQueries({ queryKey: rentalQueryKeys.myListings() });
      queryClient.invalidateQueries({ queryKey: rentalQueryKeys.bikeDetail(variables.id) });
      queryClient.invalidateQueries({ queryKey: ['rent', 'bikes'] });
      queryClient.invalidateQueries({ queryKey: ['rent', 'agency-bikes'] });
      queryClient.invalidateQueries({ queryKey: rentalQueryKeys.ownerDashboard() });
    },
  });
}

export function useUpdateListingStatusMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, status }) => RentalListingsAPI.updateStatus(id, status),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: rentalQueryKeys.myListings() });
      queryClient.invalidateQueries({ queryKey: ['rent', 'bikes'] });
      queryClient.invalidateQueries({ queryKey: ['rent', 'agency-bikes'] });
      queryClient.invalidateQueries({ queryKey: rentalQueryKeys.ownerDashboard() });
    },
  });
}

export function useDeleteListingMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id) => RentalListingsAPI.delete(id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: rentalQueryKeys.myListings() });
      queryClient.invalidateQueries({ queryKey: ['rent', 'bikes'] });
      queryClient.invalidateQueries({ queryKey: ['rent', 'agency-bikes'] });
      queryClient.invalidateQueries({ queryKey: rentalQueryKeys.ownerDashboard() });
    },
  });
}

export function useCreateBookingMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ bookingData, idempotencyKey, signal }) => RentalBookingsAPI.create(bookingData, idempotencyKey, signal),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: rentalQueryKeys.myBookings() });
      queryClient.invalidateQueries({ queryKey: rentalQueryKeys.ownerDashboard() });
    },
  });
}

export function useUpdateBookingStatusMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ bookingId, status }) =>
      RentalBookingsAPI.updateStatus(bookingId, status),
    onSuccess: (_, { bookingId }) => {
      queryClient.invalidateQueries({ queryKey: rentalQueryKeys.bookingDetail(bookingId) });
      queryClient.invalidateQueries({ queryKey: rentalQueryKeys.myBookings() });
      queryClient.invalidateQueries({ queryKey: ['rent', 'owner', 'bookings'] });
      queryClient.invalidateQueries({ queryKey: rentalQueryKeys.ownerDashboard() });
      queryClient.invalidateQueries({ queryKey: rentalQueryKeys.ownerAnalytics() });
      queryClient.invalidateQueries({ queryKey: rentalQueryKeys.ownerCalendar() });
    },
  });
}

export function useOnboardOwnerMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (data) => RentalOwnerAPI.onboard(data),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: rentalQueryKeys.ownerStatus() });
      queryClient.invalidateQueries({ queryKey: rentalQueryKeys.ownerDashboard() });
    },
  });
}

export function useAddPhotoMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ listingId, mediaUrl, displayOrder }) =>
      RentalListingsAPI.addPhoto(listingId, { mediaUrl, displayOrder }),
    onSuccess: (data, variables) => {
      queryClient.invalidateQueries({ queryKey: rentalQueryKeys.bikePhotos(variables.listingId) });
      queryClient.invalidateQueries({ queryKey: rentalQueryKeys.bikeDetail(variables.listingId) });
      queryClient.invalidateQueries({ queryKey: rentalQueryKeys.myListings() });
    },
  });
}

export function useDeletePhotoMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ listingId, photoId }) =>
      RentalListingsAPI.deletePhoto(listingId, photoId),
    onSuccess: (data, variables) => {
      queryClient.invalidateQueries({ queryKey: rentalQueryKeys.bikePhotos(variables.listingId) });
      queryClient.invalidateQueries({ queryKey: rentalQueryKeys.bikeDetail(variables.listingId) });
      queryClient.invalidateQueries({ queryKey: rentalQueryKeys.myListings() });
    },
  });
}

export function useUpdateAgencyMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (data) => RentalAgenciesAPI.updateMe(data),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: rentalQueryKeys.myAgency() });
      queryClient.invalidateQueries({ queryKey: ['rent', 'agencies'] });
    },
  });
}

export function useRegisterAgencyMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (data) => RentalAgenciesAPI.register(data),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: rentalQueryKeys.myAgency() });
      queryClient.invalidateQueries({ queryKey: ['rent', 'agencies'] });
      queryClient.invalidateQueries({ queryKey: rentalQueryKeys.ownerStatus() });
    },
  });
}

export function useDeleteAgencyMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => RentalAgenciesAPI.deleteMe(),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: rentalQueryKeys.myAgency() });
      queryClient.invalidateQueries({ queryKey: ['rent'] });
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
