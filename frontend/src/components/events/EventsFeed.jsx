import React, { useState, useEffect } from 'react';
import { eventsApi } from '../../api';

export default function EventsFeed({ userLocation }) {
  const [events, setEvents] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [filter, setFilter] = useState({ radius_km: 50, category: '' });
  const [cursor, setCursor] = useState(null);
  const [hasMore, setHasMore] = useState(false);

  useEffect(() => {
    if (userLocation) {
      loadEvents(true);
    }
  }, [userLocation, filter.radius_km, filter.category]);

  const loadEvents = async (reset = false) => {
    try {
      if (reset) setLoading(true);
      const params = {
        lat: userLocation.latitude,
        lon: userLocation.longitude,
        radius_km: filter.radius_km,
        category: filter.category,
        cursor: reset ? null : cursor,
      };
      
      const res = await eventsApi.discover(params);
      
      if (reset) {
        setEvents(res.data || []);
      } else {
        setEvents(prev => [...prev, ...(res.data || [])]);
      }
      
      setCursor(res.next_cursor);
      setHasMore(res.has_more);
      setError(null);
    } catch (err) {
      console.error("Failed to load events:", err);
      setError("Failed to discover nearby events.");
    } finally {
      setLoading(false);
    }
  };

  if (!userLocation) {
    return (
      <div className="flex flex-col items-center justify-center p-8 text-gray-500">
        <svg className="w-12 h-12 mb-4 animate-pulse" fill="none" viewBox="0 0 24 24" stroke="currentColor">
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M17.657 16.657L13.414 20.9a1.998 1.998 0 01-2.827 0l-4.244-4.243a8 8 0 1111.314 0z" />
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 11a3 3 0 11-6 0 3 3 0 016 0z" />
        </svg>
        <p>Awaiting GPS coordinates to find nearby events...</p>
      </div>
    );
  }

  return (
    <div className="max-w-3xl mx-auto p-4 space-y-6">
      {/* Header & Filters */}
      <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-4 bg-white p-4 rounded-2xl shadow-sm border border-gray-100">
        <h1 className="text-2xl font-bold text-gray-900 tracking-tight">Discover Events</h1>
        <div className="flex gap-2 w-full md:w-auto">
          <select 
            value={filter.radius_km} 
            onChange={(e) => setFilter({...filter, radius_km: e.target.value})}
            className="flex-1 bg-gray-50 border border-gray-200 text-gray-900 text-sm rounded-lg focus:ring-blue-500 focus:border-blue-500 block p-2.5 outline-none font-medium"
          >
            <option value="10">Within 10 km</option>
            <option value="50">Within 50 km</option>
            <option value="100">Within 100 km</option>
            <option value="500">Within 500 km</option>
          </select>
          <select 
            value={filter.category} 
            onChange={(e) => setFilter({...filter, category: e.target.value})}
            className="flex-1 bg-gray-50 border border-gray-200 text-gray-900 text-sm rounded-lg focus:ring-blue-500 focus:border-blue-500 block p-2.5 outline-none font-medium"
          >
            <option value="">All Types</option>
            <option value="MEETUP">Meetups</option>
            <option value="GROUP_RIDE">Group Rides</option>
            <option value="FESTIVAL">Festivals</option>
          </select>
        </div>
      </div>

      {/* Error State */}
      {error && (
        <div className="bg-red-50 text-red-600 p-4 rounded-xl text-sm font-medium">
          {error}
        </div>
      )}

      {/* Event Feed */}
      <div className="space-y-5">
        {loading && events.length === 0 ? (
          // Skeleton Loaders
          [1, 2, 3].map(i => (
            <div key={i} className="animate-pulse flex flex-col bg-white rounded-2xl border border-gray-100 overflow-hidden shadow-sm h-64">
              <div className="bg-gray-200 h-32 w-full"></div>
              <div className="p-4 space-y-3">
                <div className="h-4 bg-gray-200 rounded w-1/4"></div>
                <div className="h-6 bg-gray-200 rounded w-3/4"></div>
                <div className="h-4 bg-gray-200 rounded w-1/2"></div>
              </div>
            </div>
          ))
        ) : events.length === 0 ? (
          // Empty State
          <div className="text-center py-20 bg-gray-50 rounded-2xl border border-dashed border-gray-300">
            <h3 className="text-lg font-semibold text-gray-900 mb-1">No events found</h3>
            <p className="text-gray-500">Try expanding your search radius.</p>
          </div>
        ) : (
          // Event Cards
          events.map(event => (
            <div key={event.id} className="group bg-white rounded-2xl border border-gray-100 overflow-hidden shadow-sm hover:shadow-md transition-shadow cursor-pointer">
              {/* Fallback pattern if no image */}
              <div className="h-40 bg-gradient-to-r from-blue-600 to-indigo-700 relative">
                {event.cover_image_id && (
                  <img src={`/api/v1/media/${event.cover_image_id}`} alt="Event Cover" className="absolute inset-0 w-full h-full object-cover mix-blend-overlay opacity-80" />
                )}
                <div className="absolute top-4 left-4 bg-white/90 backdrop-blur text-gray-900 text-xs font-bold px-3 py-1 rounded-full uppercase tracking-wide">
                  {event.event_type.replace('_', ' ')}
                </div>
              </div>
              <div className="p-5">
                <div className="flex justify-between items-start mb-2">
                  <h3 className="text-xl font-bold text-gray-900 group-hover:text-blue-600 transition-colors">
                    {event.title}
                  </h3>
                  <div className="flex flex-col items-end text-sm">
                    <span className="font-semibold text-blue-600">
                      {new Date(event.start_at).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}
                    </span>
                    <span className="text-gray-500">
                      {new Date(event.start_at).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })}
                    </span>
                  </div>
                </div>
                <p className="text-gray-600 text-sm mb-4 line-clamp-2">{event.description}</p>
                
                <div className="flex items-center justify-between text-sm text-gray-500 font-medium pt-4 border-t border-gray-50">
                  <div className="flex items-center gap-1.5">
                    <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M17.657 16.657L13.414 20.9a1.998 1.998 0 01-2.827 0l-4.244-4.243a8 8 0 1111.314 0z" />
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 11a3 3 0 11-6 0 3 3 0 016 0z" />
                    </svg>
                    <span>{event.location_name || 'View Map'}</span>
                    <span className="mx-1">&middot;</span>
                    <span className="text-blue-600 bg-blue-50 px-2 py-0.5 rounded-full text-xs">{(event.distance_meters / 1000).toFixed(1)} km away</span>
                  </div>
                </div>
              </div>
            </div>
          ))
        )}
      </div>

      {/* Infinite Scroll / Load More */}
      {hasMore && (
        <button 
          onClick={() => loadEvents(false)}
          disabled={loading}
          className="w-full py-3 bg-gray-50 hover:bg-gray-100 text-gray-700 font-semibold rounded-xl border border-gray-200 transition-colors disabled:opacity-50"
        >
          {loading ? 'Loading...' : 'Load More Events'}
        </button>
      )}
    </div>
  );
}
