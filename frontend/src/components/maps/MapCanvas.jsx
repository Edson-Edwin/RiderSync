import { v4 as uuidv4 } from 'uuid';
import { escapeHtml } from '../../lib/safeHtml';
import React, { useEffect, useRef } from 'react';
import * as maplibregl from 'maplibre-gl';
import '../../gmaps-torch.css';
import 'maplibre-gl/dist/maplibre-gl.css';
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url';
import { apiFetch } from '../../api';
import { prefersReducedMotion } from '../../lib/motion';

// Bundle the worker and its shared modules instead of relying on a node_modules-relative URL.
maplibregl.setWorkerUrl(workerUrl);

const MapCanvas = React.memo(({
  mapStyle,
  is3D,
  waypoints,
  setWaypoints,
  updateWaypointMarkers,
  handleCalculateRoute,
  onMapInit,
  readOnly = false,
  participantLocations = []
}) => {
  const interaction = useRef(null);
  interaction.current = { readOnly, setWaypoints, updateWaypointMarkers, handleCalculateRoute };
  const mapContainerRef = useRef(null);
  const mapRef = useRef(null);
  const clickPopupRef = useRef(null);
  const participantMarkersRef = useRef({});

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

      {
        map.on('click', async (e) => {
          if (interaction.current.readOnly) return;
          const { setWaypoints, updateWaypointMarkers, handleCalculateRoute } = interaction.current;
          const { lng, lat } = e.lngLat;
          let placeName = `Point (${lat.toFixed(4)}, ${lng.toFixed(4)})`;

          try {
            const rev = await apiFetch(`/geocoding/reverse?lat=${lat}&lon=${lng}`);
            if (rev && rev.name) placeName = rev.name;
          } catch (_) { }

          if (interaction.current.readOnly) return;
          if (clickPopupRef.current) clickPopupRef.current.remove();

          const popupNode = document.createElement('div');
          popupNode.style.padding = '8px';
          popupNode.style.textAlign = 'center';
          popupNode.style.fontFamily = 'sans-serif';
          popupNode.innerHTML = `
            <div style="font-size:12px; font-weight:700; color:#0f172a; margin-bottom:8px;">${escapeHtml(placeName)}</div>
            <div style="display:flex; gap:4px; justify-content:center; flex-wrap:wrap;">
              <button id="btn-set-start" style="background:#0a5c53; color:#fff; border:none; padding:4px 8px; border-radius:6px; font-size:11px; cursor:pointer; font-weight:bold;">🟢 Start</button>
              <button id="btn-add-stop" style="background:#0284c7; color:#fff; border:none; padding:4px 8px; border-radius:6px; font-size:11px; cursor:pointer; font-weight:bold;">🔵 + Stop</button>
              <button id="btn-set-dest" style="background:#d97706; color:#fff; border:none; padding:4px 8px; border-radius:6px; font-size:11px; cursor:pointer; font-weight:bold;">🟠 Destination</button>
            </div>
          `;

          // Auto-anchoring can place the popup beside the selected point. Keep
          // enough horizontal room on narrow phones for that placement too.
          const popup = new maplibregl.Popup({ closeOnClick: true, maxWidth: 'min(240px, 60vw)' })
            .setLngLat([lng, lat])
            .setDOMContent(popupNode)
            .addTo(map);

          clickPopupRef.current = popup;

          setTimeout(() => {
            document.getElementById('btn-set-start')?.addEventListener('click', () => {
              if (interaction.current.readOnly) return;
              setWaypoints((prev) => {
                const updated = [...prev];
                if (updated.length === 0) {
                  updated.push({ id: '1', name: placeName, lat, lon: lng });
                } else {
                  updated[0] = { ...updated[0], name: placeName, lat, lon: lng };
                }
                updateWaypointMarkers(map, updated);
                handleCalculateRoute(map, updated);
                return updated;
              });
              popup.remove();
            });

            document.getElementById('btn-add-stop')?.addEventListener('click', () => {
              if (interaction.current.readOnly) return;
              setWaypoints((prev) => {
                let updated;
                if (prev.length <= 1) {
                  updated = [...prev, { id: uuidv4(), name: placeName, lat, lon: lng }];
                } else {
                  updated = [
                    ...prev.slice(0, prev.length - 1),
                    { id: uuidv4(), name: placeName, lat, lon: lng },
                    prev[prev.length - 1]
                  ];
                }
                updateWaypointMarkers(map, updated);
                handleCalculateRoute(map, updated);
                return updated;
              });
              popup.remove();
            });

            document.getElementById('btn-set-dest')?.addEventListener('click', () => {
              if (interaction.current.readOnly) return;
              setWaypoints((prev) => {
                const updated = [...prev];
                if (updated.length === 0) {
                  updated.push({ id: '1', name: 'Start Location', lat, lon: lng });
                  updated.push({ id: '2', name: placeName, lat, lon: lng });
                } else if (updated.length === 1) {
                  updated.push({ id: '2', name: placeName, lat, lon: lng });
                } else {
                  updated[updated.length - 1] = { ...updated[updated.length - 1], name: placeName, lat, lon: lng };
                }
                updateWaypointMarkers(map, updated);
                handleCalculateRoute(map, updated);
                return updated;
              });
              popup.remove();
            });
          }, 80);
        });
      }
    });

    return () => {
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
