import React, { useState, useEffect, useContext } from 'react';
import {
  Sparkles, CheckCircle2, AlertOctagon, ArrowRight, RefreshCw,
  ShieldCheck, AlertTriangle, MapPin, Users, Clock, Navigation,
  HelpCircle, ChevronRight
} from 'lucide-react';
import { AppContext } from '../context/AppContext';

export default function SmartBoardingRecommendation({ studentId = null, compact = false }) {
  const { apiFetch, triggerToast, currentUser } = useContext(AppContext);
  const showToast = (type, message) => {
    if (typeof triggerToast === 'function') triggerToast(message, type);
    else console.warn(`[Toast ${type}]:`, message);
  };
  const [loading, setLoading] = useState(false);
  const [recommendation, setRecommendation] = useState(null);
  const [context, setContext] = useState(null);
  const [meta, setMeta] = useState(null);

  const fetchRecommendation = async () => {
    setLoading(true);
    try {
      const res = await apiFetch('/api/ai/recommend-boarding', {
        method: 'POST',
        body: JSON.stringify({ studentId }),
      });
      if (res && res.success) {
        setRecommendation(res.data);
        setContext(res.context);
        setMeta(res.meta);
      } else {
        showToast('warning', res?.error || 'Unable to fetch smart boarding advice.');
      }
    } catch (err) {
      showToast('danger', 'Network error fetching AI boarding recommendation.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchRecommendation();
  }, [studentId]);

  if (!recommendation && !loading) {
    return (
      <div className="card" style={{ padding: '16px', textAlign: 'center' }}>
        <button
          className="btn btn-primary"
          onClick={fetchRecommendation}
          style={{ display: 'inline-flex', alignItems: 'center', gap: '8px' }}
        >
          <Sparkles size={16} /> Get AI Boarding Recommendation
        </button>
      </div>
    );
  }

  const isAlternative = recommendation?.decision === 'USE_ALTERNATIVE_STOP';
  const isKeep = recommendation?.decision === 'KEEP_ASSIGNED_STOP';

  const badgeColor = isAlternative ? 'var(--amber)' : 'var(--emerald)';
  const badgeBg = isAlternative ? 'rgba(245, 158, 11, 0.12)' : 'rgba(16, 185, 129, 0.12)';
  const badgeBorder = isAlternative ? 'rgba(245, 158, 11, 0.3)' : 'rgba(16, 185, 129, 0.3)';

  return (
    <div
      className="card"
      style={{
        background: 'linear-gradient(145deg, var(--card-bg) 0%, rgba(99, 102, 241, 0.04) 100%)',
        border: '1px solid var(--border-color)',
        borderRadius: '16px',
        padding: compact ? '16px' : '22px',
        position: 'relative',
        overflow: 'hidden',
      }}
    >
      {/* Decorative Top Gradient Line */}
      <div
        style={{
          position: 'absolute',
          top: 0,
          left: 0,
          right: 0,
          height: '3px',
          background: isAlternative
            ? 'linear-gradient(90deg, #f59e0b, #ef4444)'
            : 'linear-gradient(90deg, #10b981, #6366f1)',
        }}
      />

      {/* Header */}
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '14px' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
          <div
            style={{
              width: '36px',
              height: '36px',
              borderRadius: '10px',
              background: 'linear-gradient(135deg, var(--primary) 0%, #a855f7 100%)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              color: '#fff',
              boxShadow: '0 4px 12px rgba(99, 102, 241, 0.3)',
            }}
          >
            <Sparkles size={18} />
          </div>
          <div>
            <h3 style={{ margin: 0, fontSize: '1rem', fontWeight: 700, display: 'flex', alignItems: 'center', gap: '8px' }}>
              Smart Boarding Advisory
              {recommendation?.isFallback && (
                <span style={{ fontSize: '0.65rem', padding: '2px 6px', borderRadius: '4px', background: 'rgba(100,116,139,0.2)', color: 'var(--text-muted)' }}>
                  Fallback Mode
                </span>
              )}
            </h3>
            <span style={{ fontSize: '0.75rem', color: 'var(--text-muted)' }}>
              LLM Real-Time Context Engine
            </span>
          </div>
        </div>

        <button
          className="btn btn-secondary btn-sm"
          onClick={fetchRecommendation}
          disabled={loading}
          style={{ display: 'flex', alignItems: 'center', gap: '6px', padding: '6px 12px', fontSize: '0.75rem' }}
          title="Recalculate AI Recommendation"
        >
          <RefreshCw size={13} className={loading ? 'spin' : ''} />
          {loading ? 'Evaluating...' : 'Refresh'}
        </button>
      </div>

      {loading ? (
        <div style={{ padding: '30px 0', textAlign: 'center', color: 'var(--text-muted)' }}>
          <div className="spin" style={{ width: '28px', height: '28px', border: '3px solid var(--primary)', borderTopColor: 'transparent', borderRadius: '50%', margin: '0 auto 10px' }} />
          <p style={{ fontSize: '0.85rem', margin: 0 }}>Evaluating bus telemetry, route sequence & stop capacity...</p>
        </div>
      ) : recommendation ? (
        <>
          {/* Main Decision Banner */}
          <div
            style={{
              background: badgeBg,
              border: `1px solid ${badgeBorder}`,
              borderRadius: '12px',
              padding: '14px 16px',
              marginBottom: '14px',
              display: 'flex',
              alignItems: 'flex-start',
              gap: '12px',
            }}
          >
            <div style={{ color: badgeColor, marginTop: '2px' }}>
              {isAlternative ? <AlertTriangle size={20} /> : <CheckCircle2 size={20} />}
            </div>
            <div style={{ flex: 1 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                <span
                  style={{
                    fontSize: '0.75rem',
                    fontWeight: 800,
                    textTransform: 'uppercase',
                    letterSpacing: '0.6px',
                    color: badgeColor,
                  }}
                >
                  {isAlternative ? 'Alternative Stop Recommended' : 'Stay at Assigned Stop'}
                </span>
                <span
                  style={{
                    fontSize: '0.68rem',
                    padding: '2px 7px',
                    borderRadius: '100px',
                    background: 'var(--card-bg)',
                    color: 'var(--text-primary)',
                    fontWeight: 600,
                    border: '1px solid var(--border-color)',
                  }}
                >
                  Confidence: {recommendation.confidence || 'HIGH'}
                </span>
              </div>

              <div style={{ fontSize: '0.95rem', fontWeight: 700, marginTop: '4px', color: 'var(--text-primary)' }}>
                Target: {recommendation.recommendedStop || 'Assigned Stop'}
              </div>

              <p style={{ fontSize: '0.82rem', margin: '6px 0 0 0', color: 'var(--text-secondary)', lineHeight: 1.45 }}>
                {recommendation.reason}
              </p>
            </div>
          </div>

          {/* Quick Real-Time Telemetry Stats */}
          {context && (
            <div
              style={{
                display: 'grid',
                gridTemplateColumns: 'repeat(auto-fit, minmax(130px, 1fr))',
                gap: '8px',
                marginBottom: '14px',
              }}
            >
              <div style={{ background: 'var(--bg-elevated, rgba(255,255,255,0.03))', padding: '10px', borderRadius: '10px', border: '1px solid var(--border-color)' }}>
                <div style={{ fontSize: '0.7rem', color: 'var(--text-muted)', display: 'flex', alignItems: 'center', gap: '4px' }}>
                  <Users size={12} /> Available Seats
                </div>
                <div style={{ fontSize: '1rem', fontWeight: 700, marginTop: '4px', color: context.bus?.availableSeats > 5 ? 'var(--emerald)' : 'var(--rose)' }}>
                  {context.bus?.availableSeats ?? '--'} / {context.bus?.capacity ?? 50}
                </div>
              </div>

              <div style={{ background: 'var(--bg-elevated, rgba(255,255,255,0.03))', padding: '10px', borderRadius: '10px', border: '1px solid var(--border-color)' }}>
                <div style={{ fontSize: '0.7rem', color: 'var(--text-muted)', display: 'flex', alignItems: 'center', gap: '4px' }}>
                  <Clock size={12} /> Bus Status / Speed
                </div>
                <div style={{ fontSize: '0.9rem', fontWeight: 700, marginTop: '4px', color: 'var(--text-primary)' }}>
                  {context.bus?.speedKmh ?? 0} km/h • {context.bus?.status || 'Active'}
                </div>
              </div>

              <div style={{ background: 'var(--bg-elevated, rgba(255,255,255,0.03))', padding: '10px', borderRadius: '10px', border: '1px solid var(--border-color)' }}>
                <div style={{ fontSize: '0.7rem', color: 'var(--text-muted)', display: 'flex', alignItems: 'center', gap: '4px' }}>
                  <ShieldCheck size={12} /> Safety Level
                </div>
                <div style={{ fontSize: '0.9rem', fontWeight: 700, marginTop: '4px', color: recommendation.riskLevel === 'HIGH' ? 'var(--rose)' : 'var(--emerald)' }}>
                  {recommendation.riskLevel || 'LOW'} Risk
                </div>
              </div>
            </div>
          )}

          {/* Warnings (if any) */}
          {recommendation.warnings && recommendation.warnings.length > 0 && (
            <div style={{ marginTop: '8px' }}>
              {recommendation.warnings.map((w, i) => (
                <div key={i} style={{ fontSize: '0.74rem', color: 'var(--amber)', display: 'flex', alignItems: 'center', gap: '6px', marginTop: '3px' }}>
                  <AlertTriangle size={12} /> {w}
                </div>
              ))}
            </div>
          )}

          {/* Footer Metadata */}
          {meta && (
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: '12px', paddingTop: '10px', borderTop: '1px solid var(--border-color)', fontSize: '0.68rem', color: 'var(--text-muted)' }}>
              <span>Provider: <strong>{meta.provider}</strong></span>
              <span>Latency: <strong>{meta.latencyMs}ms</strong></span>
            </div>
          )}
        </>
      ) : null}
    </div>
  );
}
