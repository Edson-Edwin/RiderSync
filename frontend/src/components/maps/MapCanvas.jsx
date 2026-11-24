import React, { useEffect, useRef } from 'react';
import * as maplibregl from 'maplibre-gl';
import { rideWaypointName } from '../../lib/navigation';
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url';
import { apiFetch } from '../../api';
import { prefersReducedMotion } from '../../lib/motion';

// Bundle the worker and its shared modules instead of relying on a node_modules-relative URL.
maplibregl.setWorkerUrl(workerUrl);

const MapCanvas = React.memo(({
  mapStyle,
  is3D,
  waypoints,
  onSelectPoint,
  updateWaypointMarkers,
  onMapInit,
  readOnly = false,
  participantLocations = []
}) => {
  const interaction = useRef(null);
  interaction.current = { readOnly, onSelectPoint };
  const mapContainerRef = useRef(null);
  const mapRef = useRef(null);
  const clickPopupRef = useRef(null);
  const participantMarkersRef = useRef({});
  useEffect(() => {
    if (readOnly) clickPopupRef.current?.remove();
  }, [readOnly]);

  const getStyleDefinition = (styleKey) => {
    switch (styleKey) {
      case 'satellite':
        return {
          version: 8,
          sources: {
            'google-sat': {
              type: 'raster',
              tiles: [
                'https://mt0.google.com/vt/lyrs=s&x={x}&y={y}&z={z}',
                'https://mt1.google.com/vt/lyrs=s&x={x}&y={y}&z={z}',
                'https://mt2.google.com/vt/lyrs=s&x={x}&y={y}&z={z}',
                'https://mt3.google.com/vt/lyrs=s&x={x}&y={y}&z={z}'
              ],
              tileSize: 256,
              maxzoom: 20
            }
          },
          layers: [{ id: 'sat-layer', type: 'raster', source: 'google-sat' }]
        };
      case 'hybrid':
        return {
          version: 8,
          sources: {
            'google-hybrid': {
              type: 'raster',
              tiles: [
                'https://mt0.google.com/vt/lyrs=y&x={x}&y={y}&z={z}',
                'https://mt1.google.com/vt/lyrs=y&x={x}&y={y}&z={z}',
                'https://mt2.google.com/vt/lyrs=y&x={x}&y={y}&z={z}',
                'https://mt3.google.com/vt/lyrs=y&x={x}&y={y}&z={z}'
              ],
              tileSize: 256,
              maxzoom: 20
            }
          },
          layers: [{ id: 'hybrid-layer', type: 'raster', source: 'google-hybrid' }]
        };
      case 'cyclosm':
        return {
          version: 8,
          sources: {
            'cyclosm-tiles': {
              type: 'raster',
              tiles: ['https://c.tile-cyclosm.openstreetmap.fr/cyclosm/{z}/{x}/{y}.png'],
              tileSize: 256,
              maxzoom: 18
            }
          },
          layers: [{ id: 'cyclosm-layer', type: 'raster', source: 'cyclosm-tiles' }]
        };
      case 'dark':
        return 'https://basemaps.cartocdn.com/gl/dark-matter-gl-style/style.json';
      case 'terrain':
        return {
          version: 8,
          sources: {
            'opentopo': {
              type: 'raster',
              tiles: ['https://tile.opentopomap.org/{z}/{x}/{y}.png'],
              tileSize: 256,
              maxzoom: 17
            }
          },
          layers: [{ id: 'topo-layer', type: 'raster', source: 'opentopo' }]
        };
      case 'streets':
      default:
        return 'https://basemaps.cartocdn.com/gl/positron-gl-style/style.json';
    }
  };

  useEffect(() => {
    if (!mapContainerRef.current) return;

    const map = new maplibregl.Map({
      container: mapContainerRef.current,
      style: getStyleDefinition(mapStyle),
      center: [76.7000, 9.2000],
      zoom: 9.5,
      pitch: is3D ? 55 : 0,
      bearing: 0,
      trackResize: true,
      maxTileCacheSize: 100,
      fadeDuration: 0
    });

    map.addControl(new maplibregl.NavigationControl({ visualizePitch: true }), 'bottom-right');
    mapRef.current = map;
    onMapInit(map);

    map.on('load', () => {
      updateWaypointMarkers(map, waypoints);

      map.on('click', e => {
        if (interaction.current.readOnly) return;
        const { lng: lon, lat } = Math.abs(e.lngLat.lng) > 180 ? e.lngLat.wrap() : e.lngLat;
        let name = `Point (${lat.toFixed(4)}, ${lon.toFixed(4)})`;
        clickPopupRef.current?.remove();
        const lookup = new AbortController();
        const popupNode = document.createElement('div');
        popupNode.style.padding = '8px';
        popupNode.style.textAlign = 'center';
        popupNode.style.fontFamily = 'sans-serif';
        popupNode.innerHTML = `
          <div data-pin-name style="font-size:12px; font-weight:700; color:#0f172a; margin-bottom:8px;"></div>
          <div style="display:flex; gap:4px; justify-content:center; flex-wrap:wrap;">
            <button type="button" id="btn-set-start" data-pin-role="start" style="background:#0a5c53; color:#fff; border:none; padding:4px 8px; border-radius:6px; font-size:11px; cursor:pointer; font-weight:bold;">🟢 Start</button>
            <button type="button" id="btn-add-stop" data-pin-role="stop" style="background:#0284c7; color:#fff; border:none; padding:4px 8px; border-radius:6px; font-size:11px; cursor:pointer; font-weight:bold;">🔵 + Stop</button>
            <button type="button" id="btn-set-dest" data-pin-role="destination" style="background:#d97706; color:#fff; border:none; padding:4px 8px; border-radius:6px; font-size:11px; cursor:pointer; font-weight:bold;">🟠 Destination</button>
          </div>
        `;
        const label = popupNode.querySelector('[data-pin-name]');
        label.textContent = name;
        const popup = new maplibregl.Popup({ closeOnClick: true, maxWidth: 'min(240px, 60vw)' })
          .setLngLat([e.lngLat.lng, lat])
          .setDOMContent(popupNode)
          .addTo(map);
        clickPopupRef.current = popup;
        popup.on('close', () => {
          lookup.abort();
          if (clickPopupRef.current === popup) clickPopupRef.current = null;
        });
        for (const button of popupNode.querySelectorAll('[data-pin-role]')) {
          button.onclick = () => {
            if (clickPopupRef.current !== popup || interaction.current.readOnly) return;
            if (interaction.current.onSelectPoint?.(button.dataset.pinRole, { name, lat, lon })) popup.remove();
          };
        }

        apiFetch(`/geocoding/reverse?lat=${lat}&lon=${lon}`, { signal: lookup.signal })
          .then(result => {
            const resolvedName = rideWaypointName(result?.name);
            if (!lookup.signal.aborted && clickPopupRef.current === popup && resolvedName) {
              name = resolvedName;
              label.textContent = name;
            }
          })
          .catch(() => { /* The coordinates remain available for selection. */ });
      });
    });

    return () => {
      clickPopupRef.current?.remove();
      map.remove();
    };
  }, []);
  const prevMapStyleRef = useRef(mapStyle);
  useEffect(() => {
    if (!mapRef.current) return;
    if (prevMapStyleRef.current === mapStyle) return;
    prevMapStyleRef.current = mapStyle;
    
    mapRef.current.setStyle(getStyleDefinition(mapStyle));
    mapRef.current.once('style.load', () => {
      // The parent component handles updating markers and calculating route on style load if needed
    });
  }, [mapStyle]);

  useEffect(() => {
    if (mapRef.current) {
      mapRef.current.easeTo({ pitch: is3D ? 60 : 0, duration: prefersReducedMotion() ? 0 : 380 });
    }
  }, [is3D]);

  return <div ref={mapContainerRef} style={{ width: '100%', height: '100%' }} />;
});

export default MapCanvas;
