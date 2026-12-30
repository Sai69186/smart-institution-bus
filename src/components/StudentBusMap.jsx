import React, { useMemo, useEffect, useContext, useState } from 'react';
import { STOP_COORDS, AppContext } from '../context/AppContext';
import L from 'leaflet';
import { MapContainer, TileLayer, Marker, Popup, Polyline, useMap } from 'react-leaflet';
import { minsToTime } from '../utils/studentHelpers';
import { FREE_TILE_LAYERS, DEFAULT_LIGHT_TILE, DEFAULT_DARK_TILE, googleMapsDirectionsUrl } from '../utils/mapTiles';
import MapStyleToggle from './MapStyleToggle';
import 'leaflet/dist/leaflet.css';

// Fix Leaflet default icons in Vite
delete L.Icon.Default.prototype._getIconUrl;
L.Icon.Default.mergeOptions({
  iconRetinaUrl: 'https://unpkg.com/leaflet@1.9.4/dist/images/marker-icon-2x.png',
  iconUrl:       'https://unpkg.com/leaflet@1.9.4/dist/images/marker-icon.png',
  shadowUrl:     'https://unpkg.com/leaflet@1.9.4/dist/images/marker-shadow.png',
});

const busIcon = (color = '#06b6d4') => L.divIcon({
  className: '',
  html: `<div style="width:40px;height:40px;border-radius:50%;background:${color};
    border:3px solid #fff;display:flex;align-items:center;justify-content:center;
    box-shadow:0 4px 12px rgba(0,0,0,0.35);font-size:18px;">🚌</div>`,
  iconSize: [40, 40], iconAnchor: [20, 20]
});

const stopIcon = (isMyStop) => L.divIcon({
  className: '',
  html: `<div style="width:${isMyStop ? 18 : 12}px;height:${isMyStop ? 18 : 12}px;border-radius:50%;
    background:${isMyStop ? '#6366f1' : '#10b981'};border:2.5px solid #fff;
    box-shadow:0 2px 6px rgba(0,0,0,0.3);"></div>`,
  iconSize:   [isMyStop ? 18 : 12, isMyStop ? 18 : 12],
  iconAnchor: [isMyStop ? 9 : 6,   isMyStop ? 9 : 6]
});

const AutoPan = ({ center }) => {
  const map = useMap();
  useEffect(() => { map.panTo(center, { animate: true, duration: 0.8 }); }, [center[0], center[1]]);
  return null;
};

const StudentBusMap = ({ myBus, myStudent, stopETAs }) => {
  const { dbStopCoords = {}, campusLocation, theme } = useContext(AppContext);
  const [mapStyle, setMapStyle] = useState(() => (theme === 'dark' ? DEFAULT_DARK_TILE : DEFAULT_LIGHT_TILE));

  useEffect(() => {
    setMapStyle(prev => (prev === 'satellite' || prev === 'osm') ? prev : (theme === 'dark' ? DEFAULT_DARK_TILE : DEFAULT_LIGHT_TILE));
  }, [theme]);

  const activeTile = FREE_TILE_LAYERS[mapStyle] || FREE_TILE_LAYERS.street;

  // DB coords take priority over static fallback
  const resolveCoord = (name) => dbStopCoords[name] || STOP_COORDS[name] || null;

  // Use real GPS if available, otherwise center on first stop, then active institution campus
  const fallbackCenter = campusLocation?.lat && campusLocation?.lng
    ? [campusLocation.lat, campusLocation.lng]
    : [16.2328, 80.5501];

  const busLatLng = useMemo(() => {
    if (myBus?.gpsLat && myBus?.gpsLng) return [myBus.gpsLat, myBus.gpsLng];
    const first = myBus?.stopSequence?.[0];
    if (first) {
      const coord = dbStopCoords[first] || STOP_COORDS[first];
      if (coord) return [coord.lat, coord.lng];
    }
    return fallbackCenter;
  }, [myBus?.gpsLat, myBus?.gpsLng, myBus?.stopSequence, dbStopCoords, fallbackCenter[0], fallbackCenter[1]]);

  // Route path from real GPS stop coordinates
  const routePath = useMemo(() =>
    (myBus?.stopSequence || [])
      .map(name => resolveCoord(name))
      .filter(Boolean)
      .map(c => [c.lat, c.lng])
  , [myBus?.stopSequence, dbStopCoords]);

  const busColor = myBus?.status === 'Delayed' ? '#b06b14'
    : myBus?.status === 'Emergency' ? '#b42318' : '#1a5c4b';

  return (
    <div style={{ width: '100%', height: '100%', position: 'relative', borderRadius: 14, overflow: 'hidden', border: '1px solid var(--card-border)' }}>
      <MapStyleToggle styleId={mapStyle} onChange={setMapStyle} />

      <MapContainer
        center={busLatLng}
        zoom={14}
        style={{ width: '100%', height: '100%', borderRadius: 14, zIndex: 0 }}
        scrollWheelZoom
      >
        <TileLayer
          key={activeTile.id}
          attribution={activeTile.attribution}
          url={activeTile.url}
          className={activeTile.className || ''}
        />
        <AutoPan center={busLatLng} />

      {/* Route polyline */}
      {routePath.length > 1 && (
        <Polyline positions={routePath}
          pathOptions={{ color: '#1a5c4b', weight: 5, opacity: 0.85 }} />
      )}

      {/* Stop markers */}
      {(myBus?.stopSequence || []).map((stopName, i) => {
        const coord    = resolveCoord(stopName);
        if (!coord) return null;
        const isMyStop = stopName === myStudent?.boardingStop;
        const isLast   = i === myBus.stopSequence.length - 1;
        const etaMins  = stopETAs?.[stopName];
        return (
          <Marker key={i} position={[coord.lat, coord.lng]} icon={stopIcon(isMyStop || isLast)}>
            <Popup>
              <div style={{ fontFamily: 'Inter, sans-serif', minWidth: 160 }}>
                <div style={{ fontWeight: 700, fontSize: '0.9rem', marginBottom: 4 }}>
                  {isLast ? '🏁' : isMyStop ? '⭐' : '📍'} {stopName}
                </div>
                {isMyStop && <div style={{ color: '#6366f1', fontWeight: 700, fontSize: '0.75rem', marginBottom: 4 }}>Your Boarding Stop</div>}
                {isLast  && <div style={{ color: '#10b981', fontWeight: 700, fontSize: '0.75rem', marginBottom: 4 }}>Final — Vignan LARA</div>}
                {etaMins !== undefined
                  ? <><div style={{ fontSize: '0.78rem' }}>🕐 Bus in <strong>{etaMins} min</strong></div>
                       <div style={{ fontSize: '0.78rem', color: '#6366f1' }}>~{minsToTime(etaMins)}</div></>
                  : <div style={{ fontSize: '0.75rem', color: '#94a3b8' }}>✓ Already passed</div>
                }
              </div>
            </Popup>
          </Marker>
        );
      })}

      {/* Live bus marker */}
      <Marker position={busLatLng} icon={busIcon(busColor)}>
        <Popup>
          <div style={{ fontFamily: 'Inter, sans-serif' }}>
            <div style={{ fontWeight: 700, fontSize: '0.9rem', marginBottom: 4 }}>🚌 {myBus?.number}</div>
            <div style={{ fontSize: '0.78rem' }}>Status: <strong>{myBus?.status}</strong></div>
            <div style={{ fontSize: '0.78rem' }}>Speed: <strong>{myBus?.speed} km/h</strong></div>
            <div style={{ fontSize: '0.78rem' }}>Next: <strong>{myBus?.nextStop}</strong></div>
            <div style={{ fontSize: '0.78rem' }}>Driver: <strong>{myBus?.driver}</strong></div>
            {myBus?.gpsLat && <div style={{ fontSize: '0.72rem', color: '#06b6d4', marginTop: 4 }}>📡 Live GPS</div>}
            <a
              href={googleMapsDirectionsUrl(busLatLng[0], busLatLng[1], `Bus ${myBus?.number}`)}
              target="_blank"
              rel="noopener noreferrer"
              style={{ display: 'inline-block', marginTop: 5, fontSize: '0.72rem', fontWeight: 700, color: '#4f46e5' }}
            >
              Open in Google Maps ↗
            </a>
          </div>
        </Popup>
      </Marker>
      </MapContainer>
    </div>
  );
};

export default StudentBusMap;
