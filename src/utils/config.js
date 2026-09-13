/**
 * config.js — Single source of truth for runtime environment values.
 *
 * In development:  points to localhost:5000 (Vite dev server proxies nothing)
 * In production:   VITE_API_URL=/api and VITE_SOCKET_URL='' → same origin
 *                  so everything runs on one URL.
 */

export const API_URL = import.meta.env.VITE_API_URL || 'http://localhost:5000/api';

// When VITE_SOCKET_URL is empty string, use current browser origin (same-origin deploy)
export const SOCKET_URL = import.meta.env.VITE_SOCKET_URL
  || (typeof window !== 'undefined' ? window.location.origin : 'http://localhost:5000');
