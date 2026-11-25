import React, { useState, useEffect, useContext } from 'react';
import {
  Sparkles, Route, ArrowRight, Clock, Fuel, ShieldAlert,
  RefreshCw, CheckCircle, Navigation, Info
} from 'lucide-react';
import { AppContext } from '../context/AppContext';

export default function RouteExplanation({
  busNumber = 'BUS-01',
  originalStops = [],
  optimizedStops = [],
  distanceKm = null,
  durationMinutes = null,
  algorithmUsed = '2-Opt / Nearest Neighbor',
}) {
  const { apiFetch, triggerToast } = useContext(AppContext);
  const showToast = (type, message) => {
    if (typeof triggerToast === 'function') triggerToast(message, type);
    else console.warn(`[Toast ${type}]:`, message);
  };
  const [loading, setLoading] = useState(false);
  const [explanation, setExplanation] = useState(null);
  const [meta, setMeta] = useState(null);

  const fetchExplanation = async () => {
    if (!optimizedStops || optimizedStops.length === 0) return;
    setLoading(true);
    try {
      const res = await apiFetch('/api/ai/explain-route', {
        method: 'POST',
        body: JSON.stringify({
          busNumber,
          originalStops,
          optimizedStops,
          distanceKm,
          durationMinutes,
          algorithmUsed,
        }),
      });

      if (res && res.success) {
        setExplanation(res.data);
        setMeta(res.meta);
      } else {
        showToast('warning', res?.error || 'Unable to generate route explanation.');
      }
    } catch (err) {
      showToast('danger', 'Network error generating route explanation.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchExplanation();
  }, [JSON.stringify(optimizedStops), distanceKm]);

  return (
    <div
      className="card"
      style={{
        borderRadius: '14px',
        border: '1px solid var(--border-color)',
        padding: '18px',
        background: 'var(--card-bg)',
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '12px' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
          <div
            style={{
              width: '32px',
              height: '32px',
              borderRadius: '8px',
              background: 'linear-gradient(135deg, var(--cyan) 0%, var(--primary) 100%)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              color: '#fff',
            }}
          >
            <Route size={16} />
          </div>
          <div>
            <h4 style={{ margin: 0, fontSize: '0.9rem', fontWeight: 700 }}>
              AI Route Sequence Rationale
            </h4>
            <span style={{ fontSize: '0.7rem', color: 'var(--text-muted)' }}>
              Algorithm: {algorithmUsed}
            </span>
          </div>
        </div>

        <button
          className="btn btn-secondary btn-sm"
          onClick={fetchExplanation}
          disabled={loading || !optimizedStops.length}
          style={{ fontSize: '0.72rem', padding: '4px 10px', display: 'flex', alignItems: 'center', gap: '4px' }}
        >
          <RefreshCw size={11} className={loading ? 'spin' : ''} />
          {loading ? 'Narrating...' : 'Explain'}
        </button>
      </div>

      {loading ? (
        <div style={{ textAlign: 'center', padding: '20px 0', color: 'var(--text-muted)' }}>
          <div className="spin" style={{ width: '22px', height: '22px', border: '2px solid var(--primary)', borderTopColor: 'transparent', borderRadius: '50%', margin: '0 auto 6px' }} />
          <span style={{ fontSize: '0.78rem' }}>Generating natural language route rationale...</span>
        </div>
      ) : explanation ? (
        <div>
          {/* Summary Box */}
          <div
            style={{
              padding: '12px 14px',
              borderRadius: '10px',
              background: 'rgba(99, 102, 241, 0.07)',
              border: '1px solid rgba(99, 102, 241, 0.18)',
              marginBottom: '10px',
            }}
          >
            <div style={{ fontSize: '0.84rem', fontWeight: 600, color: 'var(--text-primary)', lineHeight: 1.45 }}>
              {explanation.summary}
            </div>
            <div style={{ fontSize: '0.78rem', color: 'var(--text-secondary)', marginTop: '6px', lineHeight: 1.4 }}>
              {explanation.reason}
            </div>
          </div>

          {/* Efficiency Metric */}
          {explanation.efficiencyGain && (
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: '8px',
                fontSize: '0.76rem',
                color: 'var(--emerald)',
                background: 'rgba(16, 185, 129, 0.08)',
                padding: '6px 10px',
                borderRadius: '6px',
                border: '1px solid rgba(16, 185, 129, 0.2)',
                marginBottom: '8px',
              }}
            >
              <CheckCircle size={14} />
              <span><strong>Efficiency Gain:</strong> {explanation.efficiencyGain}</span>
            </div>
          )}

          {/* Warnings (if any) */}
          {explanation.warnings && explanation.warnings.length > 0 && (
            <div>
              {explanation.warnings.map((w, i) => (
                <div key={i} style={{ fontSize: '0.72rem', color: 'var(--amber)', display: 'flex', alignItems: 'center', gap: '4px', marginTop: '4px' }}>
                  <Info size={12} /> {w}
                </div>
              ))}
            </div>
          )}
        </div>
      ) : (
        <div style={{ fontSize: '0.78rem', color: 'var(--text-muted)', textAlign: 'center', padding: '10px 0' }}>
          Click "Explain" to get an AI summary of this optimized stop sequence.
        </div>
      )}
    </div>
  );
}
