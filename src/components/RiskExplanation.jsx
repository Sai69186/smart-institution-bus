import React, { useState, useEffect, useContext } from 'react';
import {
  ShieldAlert, ShieldCheck, AlertTriangle, RefreshCw, Sparkles,
  CloudRain, Eye, Gauge, Compass, Activity, CheckCircle2
} from 'lucide-react';
import { AppContext } from '../context/AppContext';

export default function RiskExplanation({ busNumber = null, driverId = null }) {
  const { apiFetch, triggerToast } = useContext(AppContext);
  const showToast = (type, message) => {
    if (typeof triggerToast === 'function') triggerToast(message, type);
    else console.warn(`[Toast ${type}]:`, message);
  };
  const [loading, setLoading] = useState(false);
  const [riskData, setRiskData] = useState(null);
  const [context, setContext] = useState(null);
  const [meta, setMeta] = useState(null);

  const [weatherInput, setWeatherInput] = useState('Clear');
  const [visibilityInput, setVisibilityInput] = useState('Good');
  const [roadInput, setRoadInput] = useState('Dry / Normal');

  const analyzeRisk = async () => {
    setLoading(true);
    try {
      const res = await apiFetch('/api/ai/analyze-risk', {
        method: 'POST',
        body: JSON.stringify({
          busNumber,
          driverId,
          weather: weatherInput,
          visibility: visibilityInput,
          roadCondition: roadInput,
        }),
      });

      if (res && res.success) {
        setRiskData(res.data);
        setContext(res.context);
        setMeta(res.meta);
      } else {
        showToast('warning', res?.error || 'Unable to compute risk analysis.');
      }
    } catch (err) {
      showToast('danger', 'Network error during safety risk analysis.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    analyzeRisk();
  }, [busNumber, driverId]);

  const isHigh = riskData?.riskLevel === 'HIGH' || riskData?.riskLevel === 'CRITICAL';
  const isMed  = riskData?.riskLevel === 'MEDIUM';

  const levelColor = isHigh ? 'var(--rose)' : isMed ? 'var(--amber)' : 'var(--emerald)';
  const levelBg = isHigh ? 'rgba(239, 68, 68, 0.1)' : isMed ? 'rgba(245, 158, 11, 0.1)' : 'rgba(16, 185, 129, 0.1)';
  const levelBorder = isHigh ? 'rgba(239, 68, 68, 0.3)' : isMed ? 'rgba(245, 158, 11, 0.3)' : 'rgba(16, 185, 129, 0.3)';

  return (
    <div
      className="card"
      style={{
        borderRadius: '16px',
        border: '1px solid var(--border-color)',
        padding: '20px',
        background: 'var(--card-bg)',
      }}
    >
      {/* Header */}
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '16px' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
          <div
            style={{
              width: '36px',
              height: '36px',
              borderRadius: '10px',
              background: 'linear-gradient(135deg, #f59e0b 0%, #ef4444 100%)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              color: '#fff',
            }}
          >
            <ShieldAlert size={18} />
          </div>
          <div>
            <h3 style={{ margin: 0, fontSize: '0.96rem', fontWeight: 700 }}>
              AI Safety & Risk Narration
            </h3>
            <span style={{ fontSize: '0.74rem', color: 'var(--text-muted)' }}>
              Telemetry + Environment + Behavior Analysis
            </span>
          </div>
        </div>

        <button
          className="btn btn-secondary btn-sm"
          onClick={analyzeRisk}
          disabled={loading}
          style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: '0.75rem' }}
        >
          <RefreshCw size={13} className={loading ? 'spin' : ''} />
          {loading ? 'Analyzing...' : 'Re-Evaluate'}
        </button>
      </div>

      {/* Environmental Scenario Adjusters (Interactive) */}
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(140px, 1fr))',
          gap: '8px',
          marginBottom: '16px',
          background: 'rgba(0,0,0,0.02)',
          padding: '10px',
          borderRadius: '10px',
          border: '1px solid var(--border-color)',
        }}
      >
        <div>
          <label style={{ fontSize: '0.68rem', color: 'var(--text-muted)', display: 'block', marginBottom: '4px' }}>
            Weather Condition
          </label>
          <select
            value={weatherInput}
            onChange={(e) => setWeatherInput(e.target.value)}
            style={{ width: '100%', fontSize: '0.76rem', padding: '4px 8px', borderRadius: '6px', border: '1px solid var(--border-color)', background: 'var(--card-bg)', color: 'var(--text-primary)' }}
          >
            <option value="Clear">Clear / Sunny</option>
            <option value="Moderate Rain">Moderate Rain</option>
            <option value="Heavy Rain">Heavy Rain</option>
            <option value="Thunderstorm">Thunderstorm</option>
          </select>
        </div>

        <div>
          <label style={{ fontSize: '0.68rem', color: 'var(--text-muted)', display: 'block', marginBottom: '4px' }}>
            Road Visibility
          </label>
          <select
            value={visibilityInput}
            onChange={(e) => setVisibilityInput(e.target.value)}
            style={{ width: '100%', fontSize: '0.76rem', padding: '4px 8px', borderRadius: '6px', border: '1px solid var(--border-color)', background: 'var(--card-bg)', color: 'var(--text-primary)' }}
          >
            <option value="Good">Good Visibility</option>
            <option value="Moderate Fog">Moderate Fog</option>
            <option value="Low Fog / Night">Low Visibility</option>
          </select>
        </div>

        <div>
          <label style={{ fontSize: '0.68rem', color: 'var(--text-muted)', display: 'block', marginBottom: '4px' }}>
            Road Surface
          </label>
          <select
            value={roadInput}
            onChange={(e) => setRoadInput(e.target.value)}
            style={{ width: '100%', fontSize: '0.76rem', padding: '4px 8px', borderRadius: '6px', border: '1px solid var(--border-color)', background: 'var(--card-bg)', color: 'var(--text-primary)' }}
          >
            <option value="Dry / Normal">Dry / Normal</option>
            <option value="Wet / Slippery">Wet / Slippery</option>
            <option value="Under Construction">Under Construction</option>
          </select>
        </div>
      </div>

      {loading ? (
        <div style={{ textAlign: 'center', padding: '30px 0', color: 'var(--text-muted)' }}>
          <div className="spin" style={{ width: '26px', height: '26px', border: '3px solid var(--primary)', borderTopColor: 'transparent', borderRadius: '50%', margin: '0 auto 8px' }} />
          <span style={{ fontSize: '0.82rem' }}>Evaluating real-time safety risk factors...</span>
        </div>
      ) : riskData ? (
        <div>
          {/* Main Risk Level Badge & Score */}
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              padding: '12px 16px',
              borderRadius: '12px',
              background: levelBg,
              border: `1px solid ${levelBorder}`,
              marginBottom: '14px',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
              <div style={{ color: levelColor }}>
                {isHigh ? <AlertTriangle size={22} /> : <ShieldCheck size={22} />}
              </div>
              <div>
                <div style={{ fontSize: '0.72rem', textTransform: 'uppercase', fontWeight: 800, color: levelColor }}>
                  Risk Classification
                </div>
                <div style={{ fontSize: '1.05rem', fontWeight: 800, color: 'var(--text-primary)' }}>
                  {riskData.riskLevel} RISK
                </div>
              </div>
            </div>

            <div style={{ textAlign: 'right' }}>
              <div style={{ fontSize: '0.7rem', color: 'var(--text-muted)' }}>Calculated Safety Score</div>
              <div style={{ fontSize: '1.25rem', fontWeight: 800, color: levelColor }}>
                {riskData.safetyScore ?? 85}<span style={{ fontSize: '0.75rem' }}>/100</span>
              </div>
            </div>
          </div>

          {/* Natural Language Explanation */}
          <div style={{ marginBottom: '12px' }}>
            <div style={{ fontSize: '0.78rem', fontWeight: 700, color: 'var(--text-muted)', textTransform: 'uppercase', marginBottom: '4px' }}>
              AI Assessment
            </div>
            <p style={{ fontSize: '0.86rem', color: 'var(--text-secondary)', lineHeight: 1.5, margin: 0 }}>
              {riskData.explanation}
            </p>
          </div>

          {/* Key Contributing Factors */}
          {riskData.keyFactors && riskData.keyFactors.length > 0 && (
            <div style={{ marginBottom: '14px' }}>
              <div style={{ fontSize: '0.78rem', fontWeight: 700, color: 'var(--text-muted)', textTransform: 'uppercase', marginBottom: '6px' }}>
                Primary Risk Factors
              </div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
                {riskData.keyFactors.map((kf, i) => (
                  <div
                    key={i}
                    style={{
                      fontSize: '0.8rem',
                      display: 'flex',
                      alignItems: 'center',
                      gap: '6px',
                      color: 'var(--text-primary)',
                      background: 'var(--bg-elevated, rgba(255,255,255,0.02))',
                      padding: '6px 10px',
                      borderRadius: '6px',
                      border: '1px solid var(--border-color)',
                    }}
                  >
                    <span style={{ width: '6px', height: '6px', borderRadius: '50%', background: levelColor }} />
                    {kf}
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Safety Recommendation */}
          <div
            style={{
              padding: '10px 14px',
              borderRadius: '10px',
              background: 'rgba(99, 102, 241, 0.08)',
              border: '1px solid rgba(99, 102, 241, 0.2)',
            }}
          >
            <div style={{ fontSize: '0.74rem', fontWeight: 700, color: 'var(--primary)', marginBottom: '2px', display: 'flex', alignItems: 'center', gap: '6px' }}>
              <Sparkles size={13} /> Driver & Operations Advisory
            </div>
            <div style={{ fontSize: '0.82rem', color: 'var(--text-primary)', lineHeight: 1.45 }}>
              {riskData.recommendation}
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
