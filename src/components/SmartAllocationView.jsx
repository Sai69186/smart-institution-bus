/**
 * SmartAllocationView.jsx
 *
 * Demand-Aware Geo-Clustered Bus Allocation — UI
 * ═══════════════════════════════════════════════
 * Novel feature: weighted K-Means on boarding stop GPS coordinates,
 * demand-heat visualisation, per-cluster route isolation, silhouette
 * quality score, and auto route-sequence write-back to buses.
 *
 * Layout:
 *   Tab 1 — Cluster Allocation (NEW)
 *     • Controls: cluster count slider / auto mode
 *     • Algorithm explainer card
 *     • Cluster quality badge (silhouette score)
 *     • Geo-cluster canvas map (SVG, no external deps)
 *     • Per-cluster accordion (stops, demand bar, bus assignment, route)
 *     • Fleet load grid
 *     • Overflow / unallocated list
 *   Tab 2 — Classic Allocation (legacy, unchanged)
 */

import React, { useState, useContext, useCallback, useRef, useEffect } from 'react';
import {
  RefreshCw, CheckCircle, Cpu, Eye, AlertTriangle,
  Map, BarChart2, GitMerge, Layers, ChevronDown,
  ChevronUp, Bus, Users, Route, Zap, Info, Play,
  Settings, Award, TrendingUp,
} from 'lucide-react';
import { AppContext } from '../context/AppContext';

// ─────────────────────────────────────────────────────────────────────────────
// CONSTANTS
// ─────────────────────────────────────────────────────────────────────────────

// Distinct cluster colours (up to 10 clusters)
const CLUSTER_COLORS = [
  '#6366f1', // indigo
  '#10b981', // emerald
  '#f59e0b', // amber
  '#ef4444', // rose
  '#3b82f6', // blue
  '#ec4899', // pink
  '#8b5cf6', // violet
  '#14b8a6', // teal
  '#f97316', // orange
  '#84cc16', // lime
];

const CLUSTER_BG = [
  'rgba(99,102,241,0.12)',
  'rgba(16,185,129,0.12)',
  'rgba(245,158,11,0.12)',
  'rgba(239,68,68,0.12)',
  'rgba(59,130,246,0.12)',
  'rgba(236,72,153,0.12)',
  'rgba(139,92,246,0.12)',
  'rgba(20,184,166,0.12)',
  'rgba(249,115,22,0.12)',
  'rgba(132,204,22,0.12)',
];

const methodBadge = (method) => {
  const map = {
    'cluster-match':    { label: 'Cluster',  color: 'var(--primary)'  },
    'overflow-nearest': { label: 'Overflow', color: 'var(--amber)'    },
    'route-match':      { label: 'Route',    color: 'var(--emerald)'  },
    'nearest-bus':      { label: 'Nearest',  color: 'var(--cyan)'     },
  };
  return map[method] || { label: method, color: 'var(--text-muted)' };
};

// ─────────────────────────────────────────────────────────────────────────────
// SUB-COMPONENTS
// ─────────────────────────────────────────────────────────────────────────────

/** Animated silhouette quality badge */
const SilhouetteBadge = ({ score }) => {
  if (score == null) return null;
  const pct   = Math.round(((score + 1) / 2) * 100); // map [-1,1] → [0,100]
  const color = score >= 0.5 ? 'var(--emerald)' : score >= 0.2 ? 'var(--amber)' : 'var(--rose)';
  const label = score >= 0.5 ? 'Strong separation'
              : score >= 0.2 ? 'Moderate separation'
              : 'Weak separation';
  return (
    <div style={{
      display: 'flex', alignItems: 'center', gap: 10,
      padding: '10px 14px', borderRadius: 10,
      background: `rgba(${score >= 0.5 ? '16,185,129' : score >= 0.2 ? '245,158,11' : '239,68,68'},0.08)`,
      border: `1px solid ${color}33`,
    }}>
      <Award size={15} style={{ color, flexShrink: 0 }} />
      <div style={{ flex: 1 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 4 }}>
          <span style={{ fontSize: '0.72rem', fontWeight: 700, color }}>Cluster Quality</span>
          <span style={{ fontSize: '0.72rem', fontWeight: 800, color }}>{score} / 1.0</span>
        </div>
        <div style={{ height: 4, background: 'var(--bg-tertiary)', borderRadius: 99, overflow: 'hidden' }}>
          <div style={{
            width: `${pct}%`, height: '100%', borderRadius: 99,
            background: color, transition: 'width 0.6s ease',
          }} />
        </div>
        <span style={{ fontSize: '0.68rem', color: 'var(--text-muted)', marginTop: 2, display: 'block' }}>
          {label} (Silhouette Score)
        </span>
      </div>
    </div>
  );
};

/** Demand bar for a stop */
const DemandBar = ({ count, max, color }) => {
  const pct = max > 0 ? Math.round((count / max) * 100) : 0;
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 6, flex: 1 }}>
      <div style={{ flex: 1, height: 5, background: 'var(--bg-tertiary)', borderRadius: 99, overflow: 'hidden' }}>
        <div style={{
          width: `${pct}%`, height: '100%', borderRadius: 99,
          background: color, transition: 'width 0.4s ease',
        }} />
      </div>
      <span style={{ fontSize: '0.68rem', color: 'var(--text-muted)', minWidth: 22, textAlign: 'right' }}>
        {count}
      </span>
    </div>
  );
};

/**
 * SVG cluster map.
 * Plots stops as circles (radius ∝ demand), coloured by cluster,
 * draws connecting route lines within each cluster,
 * and marks the campus as a star.
 */
const ClusterMap = ({ plan }) => {
  if (!plan?.perCluster?.length) return null;

  // Collect all stop coords from plan
  const allStopDetails = plan.perCluster.flatMap(cl =>
    (cl.stopDetails || []).map(s => ({ ...s, clusterIdx: cl.clusterIdx }))
  );
  if (allStopDetails.length === 0) return null;

  const lats = allStopDetails.filter(s => s.lat != null).map(s => s.lat);
  const lngs = allStopDetails.filter(s => s.lng != null).map(s => s.lng);
  if (lats.length === 0) return null;

  const minLat = Math.min(...lats), maxLat = Math.max(...lats);
  const minLng = Math.min(...lngs), maxLng = Math.max(...lngs);
  const pad    = 20;
  const W = 560, H = 320;

  const project = (lat, lng) => {
    const rangeLat = maxLat - minLat || 0.01;
    const rangeLng = maxLng - minLng || 0.01;
    const x = pad + ((lng - minLng) / rangeLng) * (W - pad * 2);
    // Flip y so north is up
    const y = pad + ((maxLat - lat) / rangeLat) * (H - pad * 2);
    return { x, y };
  };

  // Max demand for radius scaling
  const maxDemand = Math.max(1, ...allStopDetails.map(s => s.studentCount || 0));

  return (
    <div style={{
      width: '100%', overflowX: 'auto',
      background: 'var(--bg-tertiary)', borderRadius: 12,
      padding: '12px 8px',
    }}>
      <svg viewBox={`0 0 ${W} ${H}`} style={{ width: '100%', maxWidth: W, display: 'block', margin: '0 auto' }}>
        {/* Grid lines */}
        {[0.25, 0.5, 0.75].map(f => (
          <g key={f}>
            <line x1={pad} y1={pad + f * (H - pad * 2)} x2={W - pad} y2={pad + f * (H - pad * 2)}
              stroke="var(--card-border)" strokeWidth={0.5} strokeDasharray="3,3" />
            <line x1={pad + f * (W - pad * 2)} y1={pad} x2={pad + f * (W - pad * 2)} y2={H - pad}
              stroke="var(--card-border)" strokeWidth={0.5} strokeDasharray="3,3" />
          </g>
        ))}

        {/* Route lines per cluster */}
        {plan.perCluster.map((cl) => {
          const details = cl.stopDetails || [];
          if (details.length < 2) return null;
          const pts = details.filter(s => s.lat != null).map(s => project(s.lat, s.lng));
          if (pts.length < 2) return null;
          const d = pts.map((p, i) => `${i === 0 ? 'M' : 'L'}${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ');
          return (
            <path key={`line-${cl.clusterIdx}`} d={d}
              stroke={CLUSTER_COLORS[cl.clusterIdx % CLUSTER_COLORS.length]}
              strokeWidth={1.5} fill="none" strokeDasharray="5,3" opacity={0.55} />
          );
        })}

        {/* Cluster centroid markers */}
        {plan.perCluster.map((cl) => {
          if (!cl.centroid?.lat) return null;
          const { x, y } = project(cl.centroid.lat, cl.centroid.lng);
          const color = CLUSTER_COLORS[cl.clusterIdx % CLUSTER_COLORS.length];
          return (
            <g key={`centroid-${cl.clusterIdx}`}>
              <circle cx={x} cy={y} r={10}
                fill={color} fillOpacity={0.12}
                stroke={color} strokeWidth={1} strokeDasharray="4,2" />
              <text x={x} y={y + 1} textAnchor="middle" dominantBaseline="middle"
                fontSize={7} fontWeight="800" fill={color}>
                C{cl.clusterIdx + 1}
              </text>
            </g>
          );
        })}

        {/* Stop circles */}
        {allStopDetails
          .filter(s => s.lat != null && s.lng != null)
          .map((s, i) => {
            const { x, y } = project(s.lat, s.lng);
            const color  = CLUSTER_COLORS[s.clusterIdx % CLUSTER_COLORS.length];
            const r      = 3.5 + (s.studentCount / maxDemand) * 7;
            return (
              <g key={`stop-${i}`}>
                <circle cx={x} cy={y} r={r}
                  fill={color} fillOpacity={0.85}
                  stroke="#fff" strokeWidth={0.8} />
                {/* Label only for high-demand stops to avoid clutter */}
                {s.studentCount >= Math.max(5, maxDemand * 0.3) && (
                  <text x={x} y={y - r - 2} textAnchor="middle"
                    fontSize={5.5} fill="var(--text-secondary)" fontWeight="600">
                    {s.name.split(' ')[0]}
                  </text>
                )}
              </g>
            );
          })
        }
      </svg>

      {/* Legend */}
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px 14px', paddingTop: 8, paddingLeft: 8 }}>
        {plan.perCluster.map(cl => (
          <div key={cl.clusterIdx} style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
            <div style={{
              width: 9, height: 9, borderRadius: '50%',
              background: CLUSTER_COLORS[cl.clusterIdx % CLUSTER_COLORS.length],
            }} />
            <span style={{ fontSize: '0.67rem', color: 'var(--text-secondary)' }}>
              Cluster {cl.clusterIdx + 1}
              {cl.assignedBus ? ` · ${cl.assignedBus.busNumber}` : ''}
            </span>
          </div>
        ))}
        <div style={{ display: 'flex', alignItems: 'center', gap: 5, marginLeft: 6 }}>
          <span style={{ fontSize: '0.65rem', color: 'var(--text-muted)', fontStyle: 'italic' }}>
            Circle size ∝ student demand
          </span>
        </div>
      </div>
    </div>
  );
};

/** Per-cluster accordion card */
const ClusterCard = ({ cl, isOpen, onToggle }) => {
  const color  = CLUSTER_COLORS[cl.clusterIdx % CLUSTER_COLORS.length];
  const bg     = CLUSTER_BG[cl.clusterIdx % CLUSTER_BG.length];
  const maxDem = Math.max(1, ...(cl.stopDetails || []).map(s => s.studentCount || 0));
  const loadPct = cl.assignedBus
    ? Math.min(100, Math.round((cl.seatUsed / (cl.assignedBus.capacity || 40)) * 100))
    : 0;

  return (
    <div style={{
      borderRadius: 12, border: `1.5px solid ${color}44`,
      background: bg, overflow: 'hidden',
      transition: 'box-shadow 0.2s',
    }}>
      {/* Header — always visible */}
      <button
        onClick={onToggle}
        style={{
          width: '100%', display: 'flex', alignItems: 'center', gap: 12,
          padding: '12px 16px', background: 'transparent', border: 'none',
          cursor: 'pointer', textAlign: 'left',
        }}
      >
        {/* Cluster number badge */}
        <div style={{
          width: 30, height: 30, borderRadius: '50%', flexShrink: 0,
          background: color, display: 'flex', alignItems: 'center', justifyContent: 'center',
          fontSize: '0.75rem', fontWeight: 800, color: '#fff',
        }}>
          {cl.clusterIdx + 1}
        </div>

        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <span style={{ fontSize: '0.82rem', fontWeight: 700, color: 'var(--text-primary)' }}>
              Cluster {cl.clusterIdx + 1}
            </span>
            {cl.assignedBus && (
              <span style={{
                fontSize: '0.68rem', fontWeight: 700, padding: '2px 7px',
                borderRadius: 6, background: color + '22', color,
              }}>
                {cl.assignedBus.busNumber}
              </span>
            )}
            <span style={{ fontSize: '0.7rem', color: 'var(--text-muted)' }}>
              {cl.stops?.length || 0} stops · {cl.totalStudents} students
            </span>
            {cl.routeKm > 0 && (
              <span style={{ fontSize: '0.68rem', color: 'var(--text-muted)' }}>
                {cl.routeKm} km
              </span>
            )}
          </div>

          {/* Mini load bar */}
          {cl.assignedBus && (
            <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginTop: 5 }}>
              <div style={{ flex: 1, height: 4, background: 'var(--bg-secondary)', borderRadius: 99, overflow: 'hidden' }}>
                <div style={{
                  width: `${loadPct}%`, height: '100%', borderRadius: 99,
                  background: loadPct > 90 ? 'var(--rose)' : loadPct > 70 ? 'var(--amber)' : color,
                  transition: 'width 0.5s ease',
                }} />
              </div>
              <span style={{ fontSize: '0.65rem', color: 'var(--text-muted)', minWidth: 42 }}>
                {cl.seatUsed}/{cl.assignedBus.capacity} ({loadPct}%)
              </span>
            </div>
          )}
        </div>

        {isOpen ? <ChevronUp size={15} style={{ color: 'var(--text-muted)', flexShrink: 0 }} />
                : <ChevronDown size={15} style={{ color: 'var(--text-muted)', flexShrink: 0 }} />}
      </button>

      {/* Expanded content */}
      {isOpen && (
        <div style={{ padding: '0 16px 16px', borderTop: `1px solid ${color}22` }}>

          {/* Stop-by-stop demand list */}
          <div style={{ marginTop: 12 }}>
            <div style={{ fontSize: '0.72rem', fontWeight: 700, color: 'var(--text-secondary)', marginBottom: 8, textTransform: 'uppercase', letterSpacing: '0.05em' }}>
              Stop Sequence (Optimised)
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
              {(cl.stopDetails || []).map((s, idx) => (
                <div key={idx} style={{
                  display: 'flex', alignItems: 'center', gap: 8,
                  padding: '5px 8px', borderRadius: 7,
                  background: 'var(--bg-secondary)',
                }}>
                  {/* Stop number pill */}
                  <div style={{
                    width: 18, height: 18, borderRadius: '50%', flexShrink: 0,
                    background: idx === (cl.stopDetails.length - 1) ? color : 'var(--bg-tertiary)',
                    border: `1.5px solid ${color}55`,
                    display: 'flex', alignItems: 'center', justifyContent: 'center',
                    fontSize: '0.58rem', fontWeight: 800,
                    color: idx === (cl.stopDetails.length - 1) ? '#fff' : color,
                  }}>
                    {idx === (cl.stopDetails.length - 1) ? '🏛' : idx + 1}
                  </div>
                  <span style={{
                    fontSize: '0.73rem', flex: 1, minWidth: 0,
                    color: 'var(--text-primary)', whiteSpace: 'nowrap',
                    overflow: 'hidden', textOverflow: 'ellipsis',
                    fontWeight: idx === (cl.stopDetails.length - 1) ? 700 : 400,
                  }}>
                    {s.name}
                  </span>
                  {s.studentCount > 0 && (
                    <DemandBar count={s.studentCount} max={maxDem} color={color} />
                  )}
                  {s.studentCount === 0 && (
                    <span style={{ fontSize: '0.65rem', color: 'var(--text-muted)' }}>campus</span>
                  )}
                </div>
              ))}
            </div>
          </div>

          {/* Assigned bus info */}
          {cl.assignedBus && (
            <div style={{
              marginTop: 12, padding: '10px 12px', borderRadius: 8,
              background: 'var(--bg-secondary)', display: 'flex', gap: 10, alignItems: 'center',
            }}>
              <Bus size={14} style={{ color, flexShrink: 0 }} />
              <div>
                <div style={{ fontSize: '0.73rem', fontWeight: 700, color: 'var(--text-primary)' }}>
                  {cl.assignedBus.busNumber}
                  <span style={{ fontWeight: 400, color: 'var(--text-muted)', marginLeft: 6 }}>
                    (cap. {cl.assignedBus.capacity})
                  </span>
                </div>
                <div style={{ fontSize: '0.68rem', color: 'var(--text-muted)' }}>
                  Isolated to this cluster — no other bus covers these stops
                </div>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
};

/** Fleet load grid */
const FleetGrid = ({ perBus }) => (
  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(160px, 1fr))', gap: 10 }}>
    {(perBus || []).map((b, i) => {
      const pct   = b.capacity > 0 ? Math.round((b.assigned / b.capacity) * 100) : 0;
      const color = pct > 90 ? 'var(--rose)' : pct > 70 ? 'var(--amber)' : 'var(--emerald)';
      const clColor = b.clusterIdx != null ? CLUSTER_COLORS[b.clusterIdx % CLUSTER_COLORS.length] : 'var(--text-muted)';
      return (
        <div key={i} style={{
          padding: '12px 14px', borderRadius: 10,
          background: 'var(--bg-tertiary)',
          border: `1.5px solid ${b.clusterIdx != null ? clColor + '44' : 'var(--card-border)'}`,
        }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 6 }}>
            {b.clusterIdx != null && (
              <div style={{ width: 8, height: 8, borderRadius: '50%', background: clColor, flexShrink: 0 }} />
            )}
            <span style={{ fontSize: '0.78rem', fontWeight: 800, color: 'var(--text-primary)' }}>
              {b.busNumber}
            </span>
          </div>
          <div style={{ fontSize: '0.68rem', color: 'var(--text-muted)', marginBottom: 8, lineHeight: 1.3 }}>
            {b.clusterIdx != null ? `Cluster ${b.clusterIdx + 1}` : 'Unassigned'}
          </div>
          <div style={{ height: 5, background: 'var(--bg-secondary)', borderRadius: 99, overflow: 'hidden', marginBottom: 4 }}>
            <div style={{ width: `${pct}%`, height: '100%', borderRadius: 99, background: color, transition: 'width 0.5s' }} />
          </div>
          <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.68rem' }}>
            <span style={{ color: 'var(--text-muted)' }}>{b.assigned}/{b.capacity}</span>
            <span style={{ color, fontWeight: 700 }}>{pct}%</span>
          </div>
        </div>
      );
    })}
  </div>
);

// ─────────────────────────────────────────────────────────────────────────────
// MAIN VIEW
// ─────────────────────────────────────────────────────────────────────────────

const SmartAllocationView = () => {
  const {
    fetchAllocationClusters,
    runClusterAllocation,
    previewAllocation,
    runAllocation,
    triggerToast,
  } = useContext(AppContext);

  // ── Tabs ──────────────────────────────────────────────────────────────────
  const [activeTab, setActiveTab] = useState('cluster'); // 'cluster' | 'classic'

  // ── Cluster tab state ─────────────────────────────────────────────────────
  const [clusterPlan,    setClusterPlan]    = useState(null);
  const [clusterSaved,   setClusterSaved]   = useState(false);
  const [isAnalysing,    setIsAnalysing]    = useState(false);
  const [isRunning,      setIsRunning]      = useState(false);
  const [kMode,          setKMode]          = useState('auto'); // 'auto' | 'manual'
  const [manualK,        setManualK]        = useState(3);
  const [openClusters,   setOpenClusters]   = useState(new Set([0]));
  const [activeSection,  setActiveSection]  = useState('map'); // 'map' | 'clusters' | 'fleet'

  // ── Classic tab state ─────────────────────────────────────────────────────
  const [classicPlan,    setClassicPlan]    = useState(null);
  const [classicSaved,   setClassicSaved]   = useState(false);
  const [isPreviewing,   setIsPreviewing]   = useState(false);
  const [isClassicRun,   setIsClassicRun]   = useState(false);

  const effectiveK = kMode === 'auto' ? undefined : manualK;

  // ── Cluster: analyse (dry-run) ────────────────────────────────────────────
  const handleAnalyse = useCallback(async () => {
    setIsAnalysing(true);
    setClusterSaved(false);
    const result = await fetchAllocationClusters(effectiveK);
    setIsAnalysing(false);
    if (!result) return;
    setClusterPlan(result);
    setOpenClusters(new Set([0]));
    triggerToast(
      `Analysis: ${result.summary.clustersFormed} clusters · ${result.summary.allocatedCount} students allocatable · silhouette ${result.summary.silhouetteScore ?? 'N/A'}`,
      'info'
    );
  }, [fetchAllocationClusters, effectiveK, triggerToast]);

  // ── Cluster: run + save ───────────────────────────────────────────────────
  const handleRunCluster = useCallback(async () => {
    setIsRunning(true);
    const result = await runClusterAllocation(effectiveK);
    setIsRunning(false);
    if (!result) return;
    setClusterPlan(result);
    setClusterSaved(true);
    setOpenClusters(new Set([0]));
  }, [runClusterAllocation, effectiveK]);

  // ── Classic: preview ──────────────────────────────────────────────────────
  const handleClassicPreview = async () => {
    setIsPreviewing(true);
    setClassicSaved(false);
    const result = await previewAllocation();
    setIsPreviewing(false);
    if (!result) { triggerToast('Could not reach server.', 'danger'); return; }
    setClassicPlan(result);
    triggerToast(`Preview: ${result.summary.allocatedCount} students across ${result.summary.busesUsed} buses.`, 'info');
  };

  // ── Classic: run + save ───────────────────────────────────────────────────
  const handleClassicRun = async () => {
    setIsClassicRun(true);
    const result = await runAllocation();
    setIsClassicRun(false);
    if (!result) return;
    setClassicPlan(result);
    setClassicSaved(true);
  };

  const toggleCluster = (idx) => {
    setOpenClusters(prev => {
      const next = new Set(prev);
      if (next.has(idx)) next.delete(idx); else next.add(idx);
      return next;
    });
  };

  // ─────────────────────────────────────────────────────────────────────────
  // RENDER
  // ─────────────────────────────────────────────────────────────────────────
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 20 }}>

      {/* ── Page header ── */}
      <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', flexWrap: 'wrap', gap: 10 }}>
        <div>
          <h2 style={{ margin: 0, fontSize: '1.15rem', fontWeight: 800, color: 'var(--text-primary)', display: 'flex', alignItems: 'center', gap: 8 }}>
            <GitMerge size={18} style={{ color: 'var(--primary)' }} />
            Smart Bus Allocation
          </h2>
          <p style={{ margin: '4px 0 0', fontSize: '0.75rem', color: 'var(--text-muted)' }}>
            Demand-aware geo-clustering with route isolation &amp; optimal stop sequencing
          </p>
        </div>

        {/* Tabs */}
        <div style={{ display: 'flex', gap: 4, background: 'var(--bg-tertiary)', borderRadius: 10, padding: 4 }}>
          {[
            { id: 'cluster', label: 'Cluster Allocation', icon: <Layers size={13} /> },
            { id: 'classic', label: 'Classic Allocation', icon: <Route size={13} /> },
          ].map(t => (
            <button
              key={t.id}
              onClick={() => setActiveTab(t.id)}
              style={{
                display: 'flex', alignItems: 'center', gap: 5,
                padding: '7px 14px', borderRadius: 7, border: 'none', cursor: 'pointer',
                fontSize: '0.75rem', fontWeight: 600,
                background: activeTab === t.id ? 'var(--primary)' : 'transparent',
                color:      activeTab === t.id ? '#fff' : 'var(--text-muted)',
                transition: 'all 0.2s',
              }}
            >
              {t.icon}
              {t.label}
              {t.id === 'cluster' && (
                <span style={{
                  fontSize: '0.58rem', fontWeight: 800, padding: '1px 5px',
                  borderRadius: 5,
                  background: activeTab === 'cluster' ? 'rgba(255,255,255,0.25)' : 'var(--primary)',
                  color: '#fff',
                }}>NEW</span>
              )}
            </button>
          ))}
        </div>
      </div>

      {/* ════════════════════════════════════════════════════════════════════
          TAB 1 — CLUSTER ALLOCATION
          ════════════════════════════════════════════════════════════════════ */}
      {activeTab === 'cluster' && (
        <>
          {/* ── Algorithm explainer + controls ── */}
          <div className="two-col-grid">

            {/* Explainer */}
            <div className="glass-card">
              <h3 className="glass-card-title">
                <Cpu size={16} /> Demand-Aware Geo-Clustering
              </h3>
              <p style={{ fontSize: '0.73rem', color: 'var(--text-muted)', margin: '4px 0 12px', lineHeight: 1.55 }}>
                Boarding stops are clustered in GPS space using <strong>Weighted K-Means</strong> where
                each stop's weight equals its passenger demand. The algorithm guarantees
                <strong> route isolation</strong> — no two buses serve the same geographic zone.
              </p>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginBottom: 14 }}>
                {[
                  { icon: <TrendingUp size={11} />, text: 'K-Means++ seeding: high-demand stops become initial centroids' },
                  { icon: <Map size={11} />,        text: 'Cluster isolation: each cluster → exactly one bus route' },
                  { icon: <Route size={11} />,      text: 'NN + 2-opt orders stops within each cluster optimally' },
                  { icon: <Zap size={11} />,        text: 'Elbow method auto-selects K (or set manually below)' },
                  { icon: <Award size={11} />,      text: 'Silhouette score validates cluster quality' },
                ].map((item, i) => (
                  <div key={i} style={{ display: 'flex', gap: 8, alignItems: 'flex-start', fontSize: '0.72rem' }}>
                    <span style={{ color: 'var(--primary)', marginTop: 1, flexShrink: 0 }}>{item.icon}</span>
                    <span style={{ color: 'var(--text-secondary)', lineHeight: 1.4 }}>{item.text}</span>
                  </div>
                ))}
              </div>

              {/* K selector */}
              <div style={{ background: 'var(--bg-tertiary)', borderRadius: 10, padding: '12px 14px' }}>
                <div style={{ fontSize: '0.72rem', fontWeight: 700, color: 'var(--text-secondary)', marginBottom: 10 }}>
                  <Settings size={11} style={{ marginRight: 4, verticalAlign: 'middle' }} />
                  Cluster Count (K)
                </div>
                <div style={{ display: 'flex', gap: 6, marginBottom: kMode === 'manual' ? 10 : 0 }}>
                  {['auto', 'manual'].map(m => (
                    <button key={m}
                      onClick={() => setKMode(m)}
                      style={{
                        flex: 1, padding: '6px 0', borderRadius: 7, border: 'none', cursor: 'pointer',
                        fontSize: '0.72rem', fontWeight: 600,
                        background: kMode === m ? 'var(--primary)' : 'var(--bg-secondary)',
                        color:      kMode === m ? '#fff' : 'var(--text-secondary)',
                        transition: 'all 0.2s',
                      }}
                    >
                      {m === 'auto' ? '🤖 Auto (Elbow)' : '🎛 Manual'}
                    </button>
                  ))}
                </div>
                {kMode === 'manual' && (
                  <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                    <input
                      type="range" min={1} max={10} value={manualK}
                      onChange={e => setManualK(Number(e.target.value))}
                      style={{ flex: 1, accentColor: 'var(--primary)' }}
                    />
                    <div style={{
                      width: 32, height: 32, borderRadius: '50%', flexShrink: 0,
                      background: 'var(--primary)', display: 'flex', alignItems: 'center',
                      justifyContent: 'center', color: '#fff', fontWeight: 800, fontSize: '0.85rem',
                    }}>
                      {manualK}
                    </div>
                  </div>
                )}
              </div>

              {/* Action buttons */}
              <div style={{ display: 'flex', gap: 8, marginTop: 14 }}>
                <button
                  className="btn btn-secondary"
                  style={{ flex: 1 }}
                  onClick={handleAnalyse}
                  disabled={isAnalysing || isRunning}
                >
                  <Eye size={13} className={isAnalysing ? 'animate-spin' : ''} />
                  {isAnalysing ? 'Analysing…' : 'Analyse Clusters'}
                </button>
                <button
                  className="btn btn-primary"
                  style={{ flex: 1 }}
                  onClick={handleRunCluster}
                  disabled={isRunning || isAnalysing}
                >
                  <Play size={13} className={isRunning ? 'animate-spin' : ''} />
                  {isRunning ? 'Allocating…' : 'Run & Save'}
                </button>
              </div>
            </div>

            {/* Summary metrics */}
            <div className="glass-card" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              <h3 className="glass-card-title">
                <BarChart2 size={16} /> Allocation Metrics
              </h3>

              {!clusterPlan ? (
                <div style={{
                  flex: 1, display: 'flex', flexDirection: 'column',
                  alignItems: 'center', justifyContent: 'center',
                  gap: 10, color: 'var(--text-muted)', fontSize: '0.78rem', textAlign: 'center',
                  padding: 20,
                }}>
                  <Layers size={32} style={{ opacity: 0.3 }} />
                  <span>Click <strong>Analyse Clusters</strong> to see the cluster quality metrics and preview the allocation plan before saving.</span>
                </div>
              ) : (
                <>
                  {/* Key numbers */}
                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
                    {[
                      { label: 'Total Students',   value: clusterPlan.summary.totalStudents,    color: 'var(--text-primary)' },
                      { label: 'Allocated',         value: clusterPlan.summary.allocatedCount,   color: 'var(--emerald)' },
                      { label: 'Clusters Formed',   value: clusterPlan.summary.clustersFormed,   color: 'var(--primary)' },
                      { label: 'Buses Used',        value: clusterPlan.summary.busesUsed,        color: 'var(--cyan)' },
                      { label: 'Unallocated',       value: clusterPlan.summary.unallocatedCount, color: clusterPlan.summary.unallocatedCount > 0 ? 'var(--rose)' : 'var(--text-muted)' },
                      { label: 'K-Means Iters',     value: clusterPlan.iterations || '—',        color: 'var(--text-muted)' },
                    ].map(s => (
                      <div key={s.label} style={{
                        padding: '10px 12px', borderRadius: 8,
                        background: 'var(--bg-tertiary)',
                        display: 'flex', flexDirection: 'column', gap: 3,
                      }}>
                        <span style={{ fontSize: '0.65rem', color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: '0.05em' }}>{s.label}</span>
                        <span style={{ fontSize: '1.1rem', fontWeight: 800, color: s.color }}>{s.value}</span>
                      </div>
                    ))}
                  </div>

                  {/* Silhouette score */}
                  <SilhouetteBadge score={clusterPlan.summary.silhouetteScore} />

                  {/* No-coord stops warning */}
                  {clusterPlan.noCoordStops?.length > 0 && (
                    <div style={{
                      padding: '8px 12px', borderRadius: 8,
                      background: 'rgba(245,158,11,0.08)', border: '1px solid rgba(245,158,11,0.3)',
                      fontSize: '0.7rem', color: 'var(--amber)',
                    }}>
                      <Info size={11} style={{ marginRight: 5, verticalAlign: 'middle' }} />
                      {clusterPlan.noCoordStops.length} stop(s) have no GPS coords — assigned by name fallback.
                    </div>
                  )}

                  {/* Saved badge */}
                  {clusterSaved && (
                    <div style={{
                      display: 'flex', gap: 8, alignItems: 'center', padding: '10px 12px',
                      borderRadius: 10, background: 'rgba(16,185,129,0.08)',
                      border: '1px solid rgba(16,185,129,0.3)',
                    }}>
                      <CheckCircle size={14} style={{ color: 'var(--emerald)', flexShrink: 0 }} />
                      <span style={{ fontSize: '0.75rem', color: 'var(--emerald)', fontWeight: 700 }}>
                        Saved — students &amp; bus routes updated in DB.
                      </span>
                    </div>
                  )}
                  {!clusterSaved && clusterPlan && (
                    <div style={{
                      padding: '8px 12px', borderRadius: 8,
                      background: 'var(--bg-tertiary)', fontSize: '0.7rem',
                      color: 'var(--text-muted)', textAlign: 'center',
                    }}>
                      Preview only — click "Run &amp; Save" to commit.
                    </div>
                  )}
                </>
              )}
            </div>
          </div>

          {/* ── Results section (only when plan exists) ── */}
          {clusterPlan && (
            <>
              {/* Section nav */}
              <div style={{ display: 'flex', gap: 4, borderBottom: '1px solid var(--card-border)', paddingBottom: 0 }}>
                {[
                  { id: 'map',      label: 'Cluster Map',     icon: <Map size={13} /> },
                  { id: 'clusters', label: 'Per-Cluster',     icon: <Layers size={13} /> },
                  { id: 'fleet',    label: 'Fleet Load',      icon: <Bus size={13} /> },
                ].map(s => (
                  <button key={s.id}
                    onClick={() => setActiveSection(s.id)}
                    style={{
                      display: 'flex', alignItems: 'center', gap: 5,
                      padding: '8px 14px', border: 'none', background: 'transparent',
                      cursor: 'pointer', fontSize: '0.74rem', fontWeight: 600,
                      color: activeSection === s.id ? 'var(--primary)' : 'var(--text-muted)',
                      borderBottom: activeSection === s.id ? '2px solid var(--primary)' : '2px solid transparent',
                      transition: 'color 0.2s',
                    }}
                  >
                    {s.icon} {s.label}
                  </button>
                ))}
              </div>

              {/* Map section */}
              {activeSection === 'map' && (
                <div className="glass-card">
                  <div className="glass-card-header" style={{ marginBottom: 14 }}>
                    <h3 className="glass-card-title"><Map size={15} /> Geo-Cluster Visualisation</h3>
                    <span style={{ fontSize: '0.7rem', color: 'var(--text-muted)' }}>
                      Circle size ∝ student demand · Dashed lines = optimised route
                    </span>
                  </div>
                  <ClusterMap plan={clusterPlan} />
                </div>
              )}

              {/* Per-cluster section */}
              {activeSection === 'clusters' && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <h3 style={{ margin: 0, fontSize: '0.88rem', fontWeight: 700, color: 'var(--text-primary)', display: 'flex', alignItems: 'center', gap: 6 }}>
                      <Layers size={15} style={{ color: 'var(--primary)' }} />
                      Cluster Breakdown
                    </h3>
                    <button
                      onClick={() => setOpenClusters(
                        openClusters.size === clusterPlan.perCluster.length
                          ? new Set()
                          : new Set(clusterPlan.perCluster.map(c => c.clusterIdx))
                      )}
                      style={{ fontSize: '0.7rem', color: 'var(--primary)', background: 'none', border: 'none', cursor: 'pointer', fontWeight: 600 }}
                    >
                      {openClusters.size === clusterPlan.perCluster.length ? 'Collapse all' : 'Expand all'}
                    </button>
                  </div>
                  {clusterPlan.perCluster.map(cl => (
                    <ClusterCard
                      key={cl.clusterIdx}
                      cl={cl}
                      isOpen={openClusters.has(cl.clusterIdx)}
                      onToggle={() => toggleCluster(cl.clusterIdx)}
                    />
                  ))}
                </div>
              )}

              {/* Fleet load section */}
              {activeSection === 'fleet' && (
                <div className="glass-card">
                  <div className="glass-card-header" style={{ marginBottom: 14 }}>
                    <h3 className="glass-card-title"><Bus size={15} /> Fleet Load Distribution</h3>
                    <span className={`badge ${clusterSaved ? 'badge-active' : 'badge-warning'}`}>
                      {clusterSaved ? 'Saved ✓' : 'Preview'}
                    </span>
                  </div>
                  <FleetGrid perBus={clusterPlan.perBus} />
                </div>
              )}

              {/* Unallocated students */}
              {clusterPlan.unallocated?.length > 0 && (
                <div className="glass-card" style={{ borderLeft: '4px solid var(--rose)', background: 'rgba(239,68,68,0.04)' }}>
                  <div style={{ display: 'flex', gap: 10, alignItems: 'center', marginBottom: 12 }}>
                    <AlertTriangle size={16} style={{ color: 'var(--rose)' }} />
                    <span style={{ fontSize: '0.84rem', fontWeight: 700, color: 'var(--rose)' }}>
                      {clusterPlan.unallocated.length} Student{clusterPlan.unallocated.length !== 1 ? 's' : ''} Could Not Be Allocated
                    </span>
                  </div>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
                    {clusterPlan.unallocated.map((u, i) => (
                      <div key={i} style={{
                        fontSize: '0.74rem', display: 'flex', gap: 10, alignItems: 'center',
                        padding: '6px 10px', borderRadius: 7, background: 'var(--bg-tertiary)',
                      }}>
                        <span style={{ fontWeight: 700, color: 'var(--text-primary)', minWidth: 80 }}>{u.studentId}</span>
                        <span style={{ color: 'var(--text-secondary)', flex: 1 }}>{u.name}</span>
                        <span style={{ fontSize: '0.68rem', color: 'var(--rose)' }}>{u.reason}</span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </>
          )}
        </>
      )}

      {/* ════════════════════════════════════════════════════════════════════
          TAB 2 — CLASSIC ALLOCATION (legacy, unchanged behaviour)
          ════════════════════════════════════════════════════════════════════ */}
      {activeTab === 'classic' && (
        <>
          <div className="two-col-grid">
            <div className="glass-card">
              <h3 className="glass-card-title"><Cpu size={16} /> Classic Allocation Engine</h3>
              <p style={{ fontSize: '0.74rem', color: 'var(--text-muted)', marginBottom: 14, lineHeight: 1.55 }}>
                Two-pass algorithm: match students to buses that already cover their stop,
                then assign remaining students to the nearest available bus by Haversine distance.
              </p>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 7, fontSize: '0.74rem', marginBottom: 16 }}>
                {[
                  { label: 'Pass 1 — Route Match', desc: 'Students whose stop is in a bus\'s existing stopSequence.' },
                  { label: 'Pass 2 — Nearest Bus',  desc: 'Remaining students → closest bus with remaining capacity.' },
                  { label: 'Overflow',               desc: 'Students unassignable (all buses full) are flagged.' },
                ].map((p, i) => (
                  <div key={i} style={{ padding: '8px 12px', borderRadius: 8, background: 'var(--bg-tertiary)' }}>
                    <strong style={{ color: 'var(--text-primary)' }}>{p.label}:</strong>{' '}
                    <span style={{ color: 'var(--text-secondary)' }}>{p.desc}</span>
                  </div>
                ))}
              </div>
              <div style={{ display: 'flex', gap: 10 }}>
                <button className="btn btn-secondary" style={{ flex: 1 }} onClick={handleClassicPreview} disabled={isPreviewing || isClassicRun}>
                  <Eye size={13} /> {isPreviewing ? 'Previewing…' : 'Preview Plan'}
                </button>
                <button className="btn btn-primary" style={{ flex: 1 }} onClick={handleClassicRun} disabled={isClassicRun || isPreviewing}>
                  <RefreshCw size={13} className={isClassicRun ? 'animate-spin' : ''} />
                  {isClassicRun ? 'Allocating…' : 'Run & Save'}
                </button>
              </div>
            </div>

            <div className="glass-card" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              <h3 className="glass-card-title">Allocation Summary</h3>
              {!classicPlan ? (
                <div style={{ flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--text-muted)', fontSize: '0.78rem', textAlign: 'center', padding: 20 }}>
                  Run preview or allocation to see results.
                </div>
              ) : (
                <>
                  {[
                    { label: 'Total Students',  value: classicPlan.summary.totalStudents,    color: 'var(--text-primary)' },
                    { label: 'Allocated',        value: classicPlan.summary.allocatedCount,   color: 'var(--emerald)' },
                    { label: 'Unallocated',      value: classicPlan.summary.unallocatedCount, color: classicPlan.summary.unallocatedCount > 0 ? 'var(--rose)' : 'var(--text-muted)' },
                    { label: 'Buses Used',       value: classicPlan.summary.busesUsed,        color: 'var(--cyan)' },
                  ].map(s => (
                    <div key={s.label} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '8px 0', borderBottom: '1px solid var(--card-border)' }}>
                      <span style={{ fontSize: '0.8rem', color: 'var(--text-secondary)' }}>{s.label}</span>
                      <span style={{ fontWeight: 800, fontSize: '1.05rem', color: s.color }}>{s.value}</span>
                    </div>
                  ))}
                  {classicSaved
                    ? <div style={{ display: 'flex', gap: 8, alignItems: 'center', padding: '8px 12px', borderRadius: 8, background: 'rgba(16,185,129,0.08)', border: '1px solid rgba(16,185,129,0.3)', marginTop: 4 }}>
                        <CheckCircle size={14} style={{ color: 'var(--emerald)' }} />
                        <span style={{ fontSize: '0.75rem', color: 'var(--emerald)', fontWeight: 700 }}>Saved — student records updated.</span>
                      </div>
                    : <div style={{ padding: '8px 12px', borderRadius: 8, background: 'var(--bg-tertiary)', fontSize: '0.72rem', color: 'var(--text-muted)', textAlign: 'center' }}>
                        Preview only — click "Run &amp; Save" to commit.
                      </div>
                  }
                </>
              )}
            </div>
          </div>

          {/* Classic per-bus table */}
          {classicPlan && (
            <div className="glass-card">
              <div className="glass-card-header">
                <h3 className="glass-card-title">Fleet Allocation Plan</h3>
                <span className={`badge ${classicSaved ? 'badge-active' : 'badge-warning'}`}>
                  {classicSaved ? 'Saved ✓' : 'Preview'}
                </span>
              </div>
              <div className="table-container" style={{ marginTop: 14 }}>
                <table className="custom-table">
                  <thead>
                    <tr>
                      <th>Bus</th>
                      <th>Route</th>
                      <th>Assigned Students</th>
                      <th>Load</th>
                    </tr>
                  </thead>
                  <tbody>
                    {classicPlan.perBus.map((b, i) => {
                      const count    = b.students.length;
                      const capacity = b.capacity || 50;
                      const pct      = Math.round((count / capacity) * 100);
                      return (
                        <tr key={i}>
                          <td style={{ fontWeight: 700, color: 'var(--primary)' }}>{b.busNumber}</td>
                          <td style={{ fontSize: '0.76rem' }}>{b.route || '—'}</td>
                          <td>
                            {count === 0
                              ? <span style={{ color: 'var(--text-muted)', fontSize: '0.76rem' }}>None</span>
                              : <div style={{ fontSize: '0.73rem' }}>
                                  {b.students.slice(0, 3).map(s => s.name).join(', ')}
                                  {count > 3 && <span style={{ color: 'var(--text-muted)' }}> +{count - 3} more</span>}
                                </div>
                            }
                          </td>
                          <td>
                            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                              <div style={{ width: 56, height: 5, background: 'var(--bg-tertiary)', borderRadius: 99, overflow: 'hidden' }}>
                                <div style={{
                                  width: `${pct}%`, height: '100%', borderRadius: 99,
                                  background: pct > 90 ? 'var(--rose)' : pct > 70 ? 'var(--amber)' : 'linear-gradient(90deg,var(--primary),var(--cyan))',
                                }} />
                              </div>
                              <span style={{ fontSize: '0.72rem', color: 'var(--text-secondary)' }}>
                                {count}/{capacity} ({pct}%)
                              </span>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {classicPlan?.unallocated?.length > 0 && (
            <div className="glass-card" style={{ borderLeft: '4px solid var(--rose)', background: 'rgba(239,68,68,0.04)' }}>
              <div style={{ display: 'flex', gap: 10, alignItems: 'center', marginBottom: 10 }}>
                <AlertTriangle size={16} style={{ color: 'var(--rose)' }} />
                <span style={{ fontSize: '0.84rem', fontWeight: 700, color: 'var(--rose)' }}>
                  {classicPlan.unallocated.length} Student{classicPlan.unallocated.length > 1 ? 's' : ''} Could Not Be Allocated
                </span>
              </div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
                {classicPlan.unallocated.map((u, i) => (
                  <div key={i} style={{ fontSize: '0.74rem', display: 'flex', gap: 12 }}>
                    <span style={{ fontWeight: 700, color: 'var(--text-primary)', minWidth: 80 }}>{u.studentId}</span>
                    <span style={{ color: 'var(--text-secondary)' }}>{u.name}</span>
                    <span style={{ color: 'var(--rose)', marginLeft: 'auto' }}>{u.reason}</span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </>
      )}

    </div>
  );
};

export default SmartAllocationView;
