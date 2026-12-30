import React from 'react';
import { Layers } from 'lucide-react';

/**
 * Compact floating map layer switcher — 100% keyless free providers only.
 * Street (Esri) · Detailed (OSM) · Satellite (Esri) · Dark (OSM Dark-filtered)
 */
const MapStyleToggle = ({ styleId, onChange, style = {} }) => {
  const options = [
    { id: 'street',    label: 'Street' },
    { id: 'osm',       label: 'Detailed' },
    { id: 'satellite', label: 'Satellite' },
    { id: 'dark',      label: 'Dark' },
  ];

  return (
    <div
      role="group"
      aria-label="Map layer selector"
      style={{
        position: 'absolute',
        top: 12,
        right: 12,
        zIndex: 800,
        display: 'flex',
        alignItems: 'center',
        gap: 2,
        padding: 4,
        borderRadius: 10,
        background: 'rgba(15, 23, 42, 0.88)',
        backdropFilter: 'blur(8px)',
        border: '1px solid rgba(255,255,255,0.16)',
        boxShadow: '0 4px 16px rgba(15,23,42,0.28)',
        ...style,
      }}
    >
      <Layers size={13} style={{ color: '#94a3b8', marginLeft: 5, marginRight: 3 }} aria-hidden="true" />
      {options.map(opt => {
        const active = styleId === opt.id;
        return (
          <button
            key={opt.id}
            type="button"
            onClick={() => onChange(opt.id)}
            aria-pressed={active}
            style={{
              border: 'none',
              borderRadius: 7,
              padding: '5px 10px',
              fontSize: '0.7rem',
              fontWeight: 600,
              cursor: 'pointer',
              background: active ? '#1a5c4b' : 'transparent',
              color: active ? '#ffffff' : '#e7e5de',
              transition: 'background 0.15s ease, color 0.15s ease',
            }}
          >
            {opt.label}
          </button>
        );
      })}
    </div>
  );
};

export default MapStyleToggle;
