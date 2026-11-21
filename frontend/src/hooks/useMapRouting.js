import { hasStopCoordinates } from '../lib/navigation';
import { straightLineOnly } from '../lib/routeGuidance';
import { mapViewportPadding } from '../lib/mapViewport';
import { useState, useRef, useEffect, useCallback } from 'react';
import { apiFetch } from '../api';
import * as maplibregl from 'maplibre-gl';

export default function useMapRouting(vehicleProfile = 'motorcycle') {
  const activeRequest = useRef(null);
  useEffect(() => () => activeRequest.current?.abort(), []);
  const [calculating, setCalculating] = useState(false);
  const [routeResult, setRouteResult] = useState(null);
  const [error, setError] = useState(null);

  const renderRouteOnMap = useCallback((routeData, map, isNavigating) => {
    if (!map || !routeData || !routeData.geometry || !Array.isArray(routeData.geometry.coordinates)) {
      console.warn("Invalid routeData or missing coordinates array:", routeData);
      return;
    }

    const applyLayers = () => {
      if (!map) return;
      try {
        const geojsonFeature = {
          type: 'Feature',
          geometry: routeData.geometry,
          properties: {}
        };

        if (map.getSource('route')) {
          map.getSource('route').setData(geojsonFeature);
        } else {
          map.addSource('route', { type: 'geojson', data: geojsonFeature });

          map.addLayer({
            id: 'route-line-bg',
            type: 'line',
            source: 'route',
            layout: { 'line-join': 'round', 'line-cap': 'round' },
            paint: { 'line-color': '#0284c7', 'line-width': 10, 'line-opacity': 0.35 }
          });

          map.addLayer({
            id: 'route-line',
            type: 'line',
            source: 'route',
            layout: { 'line-join': 'round', 'line-cap': 'round' },
            paint: { 'line-color': '#0a5c53', 'line-width': 5 }
          });
        }

        if (!isNavigating) {
          const bounds = new maplibregl.LngLatBounds();
          routeData.geometry.coordinates.forEach((coord) => bounds.extend(coord));
          map.fitBounds(bounds, { padding: mapViewportPadding(map, 100), maxZoom: 14 });
        }
      } catch (e) {
        console.warn("Route rendering skipped because map is not ready:", e);
      }
    };

    if (map.isStyleLoaded() && map.loaded()) {
      applyLayers();
    } else {
      map.once('idle', applyLayers);
    }
  }, []);

  const handleCalculateRoute = useCallback(async (targetMap, waypoints, isNavigating) => {
    if (!waypoints || waypoints.length < 2 || waypoints.some(w => !hasStopCoordinates(w))) {
      activeRequest.current?.abort();
      activeRequest.current = null;
      setCalculating(false);
      setRouteResult(null);
      if (targetMap && targetMap.getSource('route')) {
        targetMap.getSource('route').setData({
          type: 'FeatureCollection',
          features: []
        });
      }
      return;
    }
    activeRequest.current?.abort();
    const controller = new AbortController();
    activeRequest.current = controller;
    setCalculating(true);
    setError(null);
    if (!isNavigating) {
      setRouteResult(null);
      targetMap?.getSource('route')?.setData({ type: 'FeatureCollection', features: [] });
    }
    try {
      const payload = {
        waypoints: waypoints.map((w) => ({ latitude: w.lat, longitude: w.lon })),
        vehicle_profile: vehicleProfile,
      };
      const res = await apiFetch('/routing/calculate-route', {
        method: 'POST',
        body: JSON.stringify(payload),
        signal: controller.signal,
      });

      if (controller.signal.aborted || activeRequest.current !== controller) return;
      if (isNavigating && straightLineOnly(res)) throw new Error('Road routing is unavailable. A straight-line estimate cannot be used for navigation.');
      if (!res?.geometry || !Array.isArray(res.geometry.coordinates) || res.geometry.coordinates.length < 2) throw new Error('No road route was returned. Please retry.');
      setRouteResult(res);
      renderRouteOnMap(res, targetMap, isNavigating);
      return res;
    } catch (err) {
      if (!controller.signal.aborted && activeRequest.current === controller) setError(err.message);
    } finally {
      if (activeRequest.current === controller) setCalculating(false);
    }
  }, [renderRouteOnMap, vehicleProfile]);

  return {
    calculating,
    routeResult,
    error,
    handleCalculateRoute,
    renderRouteOnMap
  };
}
