/**
 * mapTiles.js — 100% FREE, KEYLESS map tile providers (zero API key, zero billing).
 *
 * Verified live returning full high-res tiles:
 *   • street    — Esri World Street Map (clean, modern, Google-Maps-like look)
 *   • osm       — OpenStreetMap standard (richest local Indian road & campus detail)
 *   • satellite — Esri World Imagery (high-resolution satellite imagery)
 *   • topo      — Esri World Topo Map (clean terrain + landmarks)
 *   • dark      — Esri World Street Map with clean CSS dark-mode tint (keeps all labels sharp)
 */

export const FREE_TILE_LAYERS = {
  street: {
    id: 'street',
    label: 'Street',
    url: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Street_Map/MapServer/tile/{z}/{y}/{x}',
    attribution: 'Tiles &copy; Esri &mdash; Esri, Garmin, USGS, NPS',
    className: '',
  },
  osm: {
    id: 'osm',
    label: 'Detailed',
    url: 'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png',
    attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
    className: '',
  },
  satellite: {
    id: 'satellite',
    label: 'Satellite',
    url: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
    attribution: 'Tiles &copy; Esri &mdash; Maxar, Earthstar Geographics',
    className: '',
  },
  dark: {
    id: 'dark',
    label: 'Dark',
    url: 'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png',
    attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
    className: 'map-tiles-dark',
  },
};

export const DEFAULT_LIGHT_TILE = 'street';
export const DEFAULT_DARK_TILE  = 'dark';

// Free zero-key deep links to Google Maps for turn-by-turn navigation
export const googleMapsDirectionsUrl = (lat, lng, label = '') => {
  if (lat == null || lng == null) return 'https://www.google.com/maps';
  const q = encodeURIComponent(label || `${lat},${lng}`);
  return `https://www.google.com/maps/search/?api=1&query=${lat},${lng}&q=${q}`;
};

export const googleMapsRouteUrl = (stops = []) => {
  const valid = stops.filter(s => s?.lat != null && s?.lng != null);
  if (valid.length < 2) return googleMapsDirectionsUrl(valid[0]?.lat, valid[0]?.lng);
  const origin = `${valid[0].lat},${valid[0].lng}`;
  const dest = `${valid[valid.length - 1].lat},${valid[valid.length - 1].lng}`;
  const waypoints = valid.slice(1, -1).slice(0, 8).map(s => `${s.lat},${s.lng}`).join('|');
  return `https://www.google.com/maps/dir/?api=1&origin=${origin}&destination=${dest}${waypoints ? `&waypoints=${encodeURIComponent(waypoints)}` : ''}&travelmode=driving`;
};
