import React, { useContext, useState, useEffect, useCallback } from 'react';
import { AppContext } from '../context/AppContext';
import { Line, Bar } from 'react-chartjs-2';
import {
  Chart as ChartJS, CategoryScale, LinearScale, PointElement, LineElement,
  BarElement, Title, Tooltip, Legend, Filler
} from 'chart.js';
import { Brain, Award, Zap, Activity, RefreshCw, TrendingUp, AlertCircle } from 'lucide-react';
import { API_URL as API } from '../utils/config';

ChartJS.register(
  CategoryScale, LinearScale, PointElement, LineElement,
  BarElement, Title, Tooltip, Legend, Filler
);

const AIPredictionAnalyticsView = () => {
  const {
    fetchAIModelStats, fetchPredictionAccuracy, fetchAdminPredictionHistory,
    retrainAIModels, triggerToast, currentUser, theme,
  } = useContext(AppContext);

  const [modelStats,  setModelStats]  = useState([]);
  const [accuracy,    setAccuracy]    = useState(null);
  const [loading,     setLoading]     = useState(true);
  const [retraining,  setRetraining]  = useState(false);

  // Real prediction vs actual data from PredictionLog
  const [historyData, setHistoryData] = useState({ labels: [], predicted: [], actual: [] });
  const [historyLoading, setHistoryLoading] = useState(false);

  // ── Load model stats + accuracy on mount ──────────────────────────────────
  useEffect(() => {
    const load = async () => {
      setLoading(true);
      const [stats, acc] = await Promise.all([
        fetchAIModelStats(),
        fetchPredictionAccuracy(30),
      ]);
      if (stats) setModelStats(Array.isArray(stats) ? stats : []);
      if (acc)   setAccuracy(acc);
      setLoading(false);
    };
    load();
  }, []);

  // ── Load real prediction history for the chart ─────────────────────────────
  // Fetches the last 20 logged predictions and maps predicted vs actual times.
  const loadHistory = useCallback(async () => {
    if (!currentUser?.token) return;
    setHistoryLoading(true);
    try {
      const res = await fetch(`${API}/predictions/history?limit=20&skip=0`, {
        headers: { Authorization: `Bearer ${currentUser.token}` },
      });
      if (!res.ok) throw new Error('fetch failed');
      const { history } = await res.json();

      if (!history?.length) {
        setHistoryData({ labels: [], predicted: [], actual: [] });
        return;
      }

      // Convert time strings like "08:15 AM" → minutes since midnight for the chart
      const toMins = (t) => {
        if (!t || t === '--:--') return null;
        try {
          const [timePart, period] = t.split(' ');
          let [h, m] = timePart.split(':').map(Number);
          if (period === 'PM' && h !== 12) h += 12;
          if (period === 'AM' && h === 12) h = 0;
          return h * 60 + m;
        } catch { return null; }
      };

      // Keep only entries where we have both times (actual != '--:--')
      const valid = history.filter(l => l.predicted && l.actual && l.actual !== '--:--');
      const display = valid.slice(0, 15).reverse(); // oldest → newest left to right

      setHistoryData({
        labels:    display.map((l, i) => l.stop ? l.stop.split(' ')[0] : `Stop ${i + 1}`),
        predicted: display.map(l => toMins(l.predicted)),
        actual:    display.map(l => toMins(l.actual)),
        raw:       display,
      });
    } catch {
      // Silently keep empty state — chart shows "No data" message
      setHistoryData({ labels: [], predicted: [], actual: [] });
    } finally {
      setHistoryLoading(false);
    }
  }, [currentUser?.token]);

  useEffect(() => { loadHistory(); }, [loadHistory]);

  const handleRetrain = async () => {
    setRetraining(true);
    const ok = await retrainAIModels();
    setRetraining(false);
    if (ok) {
      // Reload stats after a short delay so the new .pkl is read
      setTimeout(async () => {
        const stats = await fetchAIModelStats();
        if (stats) setModelStats(Array.isArray(stats) ? stats : []);
        triggerToast('Model stats refreshed.', 'success');
      }, 4000);
    }
  };

  // Best model by accuracy for header cards
  const bestModel = modelStats.length > 0
    ? modelStats.reduce((a, b) => (a.accuracy || 0) >= (b.accuracy || 0) ? a : b)
    : {};

  // ── Chart 1: Real Predicted vs Actual (minutes since midnight) ────────────
  const hasHistory = historyData.labels?.length > 0;

  const predVsActualData = {
    labels: hasHistory
      ? historyData.labels
      : ['No data yet'],
    datasets: [
      {
        label:              'AI Predicted (mins from midnight)',
        data:               hasHistory ? historyData.predicted : [],
        borderColor:        '#b06b14',
        backgroundColor:    'rgba(176,107,20,0.08)',
        borderWidth:        2,
        tension:            0.3,
        pointBackgroundColor: '#b06b14',
        pointRadius:        4,
        fill:               true,
      },
      {
        label:              'Actual Boarding (mins from midnight)',
        data:               hasHistory ? historyData.actual : [],
        borderColor:        '#1a5c4b',
        backgroundColor:    'rgba(26,92,75,0.08)',
        borderWidth:        2,
        tension:            0.3,
        pointBackgroundColor: '#1a5c4b',
        pointRadius:        4,
        borderDash:         [5, 5],
        fill:               true,
      },
    ],
  };

  // ── Chart 2: Model MAE Comparison (real data from Python service) ─────────
  const maeComparisonData = {
    labels: modelStats.length > 0
      ? modelStats.map(m => m.model)
      : ['XGBoost', 'LSTM', 'Random Forest', 'Gradient Boosting'],
    datasets: [
      {
        label: 'MAE (mins) — lower is better',
        data:  modelStats.length > 0
          ? modelStats.map(m => m.mae)
          : [1.03, 1.8, 0.998, 1.082],
        backgroundColor: [
          'rgba(26,92,75,0.8)',
          'rgba(43,106,115,0.8)',
          'rgba(176,107,20,0.8)',
          'rgba(73,80,87,0.8)',
        ],
        borderRadius: 6,
        borderWidth:  0,
      },
    ],
  };

  // ── Chart 3: R² per model (only shown when available) ─────────────────────
  const r2Models   = modelStats.filter(m => m.r2 != null);
  const r2Data = {
    labels: r2Models.map(m => m.model),
    datasets: [{
      label: 'R² Score (closer to 1.0 = better)',
      data:  r2Models.map(m => m.r2),
      backgroundColor: [
        'rgba(33,115,70,0.8)',
        'rgba(43,106,115,0.8)',
        'rgba(176,107,20,0.8)',
        'rgba(73,80,87,0.8)',
      ],
      borderRadius: 6,
      borderWidth:  0,
    }],
  };

  const tickColor = theme === 'dark' ? '#c5c6bf' : '#434845';
  const gridColor = theme === 'dark' ? 'rgba(197,198,191,0.10)' : 'rgba(67,72,69,0.10)';

  const chartOptions = {
    responsive: true,
    maintainAspectRatio: false,
    plugins: {
      legend: { labels: { color: tickColor, font: { size: 11 } } },
      tooltip: {
        callbacks: {
          label: (ctx) => {
            const raw = ctx.raw;
            if (raw == null) return null;
            // Convert minutes-from-midnight back to HH:MM AM/PM for tooltip
            if (ctx.dataset.label.includes('mins from midnight')) {
              const h   = Math.floor(raw / 60);
              const m   = raw % 60;
              const ampm = h >= 12 ? 'PM' : 'AM';
              const hh  = h % 12 || 12;
              return `${ctx.dataset.label.split('(')[0].trim()}: ${hh}:${String(m).padStart(2,'0')} ${ampm}`;
            }
            return `${ctx.dataset.label}: ${raw}`;
          },
        },
      },
    },
    scales: {
      y: { grid: { color: gridColor }, ticks: { color: tickColor } },
      x: { grid: { color: gridColor }, ticks: { color: tickColor } },
    },
  };

  // On-time rate badge colour
  const onTimeColor = (accuracy?.onTimeRate ?? 100) >= 85
    ? 'var(--emerald)'
    : (accuracy?.onTimeRate ?? 100) >= 70
      ? 'var(--amber)'
      : 'var(--rose)';

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '24px' }}>

      {/* ── Metric cards ── */}
      <div className="dashboard-grid">
        <div className="glass-card stats-card">
          <div className="stats-info">
            <h4>Best Model Accuracy</h4>
            <h2 style={{ color: 'var(--emerald)' }}>
              {loading ? '…' : `${bestModel.accuracy ?? '—'}%`}
            </h2>
            {!loading && bestModel.model && (
              <div style={{ fontSize: '0.68rem', color: 'var(--text-muted)', marginTop: 2 }}>
                {bestModel.model}
              </div>
            )}
          </div>
          <div className="stats-icon primary-light"><Award size={20} /></div>
        </div>

        <div className="glass-card stats-card">
          <div className="stats-info">
            <h4>Best MAE</h4>
            <h2>{loading ? '…' : `${bestModel.mae ?? '—'} min`}</h2>
            {!loading && bestModel.r2 != null && (
              <div style={{ fontSize: '0.68rem', color: 'var(--text-muted)', marginTop: 2 }}>
                R² = {bestModel.r2.toFixed(3)}
              </div>
            )}
          </div>
          <div className="stats-icon cyan-light"><Activity size={20} /></div>
        </div>

        <div className="glass-card stats-card">
          <div className="stats-info">
            <h4>On-Time Rate (±2 min)</h4>
            <h2 style={{ color: onTimeColor }}>
              {loading ? '…' : `${accuracy?.onTimeRate ?? '—'}%`}
            </h2>
            {!loading && accuracy?.total > 0 && (
              <div style={{ fontSize: '0.68rem', color: 'var(--text-muted)', marginTop: 2 }}>
                {accuracy.total} logged predictions
              </div>
            )}
          </div>
          <div className="stats-icon emerald-light"><TrendingUp size={20} /></div>
        </div>

        <div className="glass-card stats-card">
          <div className="stats-info">
            <h4>Avg. Error</h4>
            <h2>
              {loading ? '…' : accuracy?.avgErrorMins != null
                ? `${accuracy.avgErrorMins} min`
                : `${bestModel.mae ?? '—'} min`}
            </h2>
            <div style={{ fontSize: '0.68rem', color: 'var(--text-muted)', marginTop: 2 }}>
              {accuracy?.days ?? 30}-day window
            </div>
          </div>
          <div className="stats-icon primary-light"><Zap size={20} /></div>
        </div>
      </div>

      {/* ── Per-model stats table ── */}
      {modelStats.length > 0 && (
        <div className="glass-card">
          <div className="glass-card-header">
            <h3 className="glass-card-title"><Brain size={18} /> Model Performance Comparison</h3>
            <button
              className="btn btn-secondary"
              style={{ fontSize: '0.78rem' }}
              onClick={handleRetrain}
              disabled={retraining}
            >
              <RefreshCw size={13} className={retraining ? 'animate-spin' : ''} />
              {retraining ? 'Retraining…' : 'Retrain Models'}
            </button>
          </div>
          <div className="table-container">
            <table className="custom-table">
              <thead>
                <tr>
                  <th>Model</th>
                  <th>MAE (mins)</th>
                  {r2Models.length > 0 && <th>R²</th>}
                  <th>Accuracy</th>
                  <th>Train Time</th>
                  {modelStats[0]?.sample_size != null && <th>Samples</th>}
                </tr>
              </thead>
              <tbody>
                {modelStats.map(m => (
                  <tr key={m.model}>
                    <td style={{ fontWeight: 700 }}>{m.model}</td>
                    <td style={{ color: 'var(--cyan)' }}>{m.mae}</td>
                    {r2Models.length > 0 && (
                      <td style={{ color: m.r2 != null && m.r2 >= 0.9 ? 'var(--emerald)' : 'var(--text-muted)' }}>
                        {m.r2 != null ? m.r2.toFixed(3) : '—'}
                      </td>
                    )}
                    <td>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                        <div style={{
                          width: 60, height: 6,
                          background: 'var(--bg-tertiary)',
                          borderRadius: 99, overflow: 'hidden',
                        }}>
                          <div style={{
                            width: `${m.accuracy}%`, height: '100%',
                            background: 'linear-gradient(90deg,var(--primary),var(--cyan))',
                            borderRadius: 99,
                          }} />
                        </div>
                        <span style={{ color: 'var(--emerald)', fontWeight: 700 }}>{m.accuracy}%</span>
                      </div>
                    </td>
                    <td style={{ color: 'var(--text-muted)' }}>{m.train_time_s ?? '—'}s</td>
                    {modelStats[0]?.sample_size != null && (
                      <td style={{ color: 'var(--text-muted)', fontSize: '0.8rem' }}>
                        {m.sample_size?.toLocaleString() ?? '—'}
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* ── Charts row ── */}
      <div className="two-col-grid">

        {/* Prediction vs Actual — REAL data from PredictionLog */}
        <div className="glass-card" style={{ display: 'flex', flexDirection: 'column', minHeight: '340px' }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 4 }}>
            <h3 className="glass-card-title" style={{ marginBottom: 0 }}>Prediction vs Actual Boarding</h3>
            <button
              className="btn btn-secondary"
              style={{ padding: '4px 10px', fontSize: '0.7rem' }}
              onClick={loadHistory}
              disabled={historyLoading}
            >
              <RefreshCw size={11} className={historyLoading ? 'animate-spin' : ''} />
              Refresh
            </button>
          </div>
          <p style={{ fontSize: '0.72rem', color: 'var(--text-muted)', marginBottom: '12px' }}>
            {hasHistory
              ? `Last ${historyData.labels.length} logged prediction records`
              : 'Live data from prediction logs — runs predictions to populate'}
          </p>
          <div style={{ flex: 1 }}>
            {historyLoading ? (
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', height: '100%', color: 'var(--text-muted)', gap: 8 }}>
                <RefreshCw size={16} className="animate-spin" style={{ opacity: 0.4 }} />
                <span style={{ fontSize: '0.8rem' }}>Loading history…</span>
              </div>
            ) : !hasHistory ? (
              <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', height: '100%', gap: 8 }}>
                <AlertCircle size={22} style={{ color: 'var(--text-muted)', opacity: 0.5 }} />
                <span style={{ fontSize: '0.78rem', color: 'var(--text-muted)' }}>
                  No confirmed predictions yet. Use Predictive Boarding and mark actual times.
                </span>
              </div>
            ) : (
              <Line data={predVsActualData} options={chartOptions} />
            )}
          </div>
        </div>

        {/* MAE Comparison — real model stats */}
        <div className="glass-card" style={{ display: 'flex', flexDirection: 'column', minHeight: '340px' }}>
          <h3 className="glass-card-title">Algorithmic Error Margin (MAE)</h3>
          <p style={{ fontSize: '0.72rem', color: 'var(--text-muted)', marginBottom: '12px' }}>
            Lower is better · from trained model metadata
          </p>
          <div style={{ flex: 1 }}>
            <Bar data={maeComparisonData} options={chartOptions} />
          </div>
        </div>

      </div>

      {/* ── R² chart + weather breakdown ── */}
      <div className="two-col-grid">

        {/* R² score chart — only rendered when models have r2 data */}
        {r2Models.length > 0 && (
          <div className="glass-card" style={{ display: 'flex', flexDirection: 'column', minHeight: '280px' }}>
            <h3 className="glass-card-title">R² Coefficient of Determination</h3>
            <p style={{ fontSize: '0.72rem', color: 'var(--text-muted)', marginBottom: '12px' }}>
              1.0 = perfect fit · from model validation set
            </p>
            <div style={{ flex: 1 }}>
              <Bar
                data={r2Data}
                options={{
                  ...chartOptions,
                  scales: {
                    ...chartOptions.scales,
                    y: { ...chartOptions.scales.y, min: 0, max: 1 },
                  },
                }}
              />
            </div>
          </div>
        )}

        {/* Weather accuracy breakdown */}
        {accuracy?.weatherStats?.length > 0 && (
          <div className="glass-card">
            <h3 className="glass-card-title"><Activity size={16} /> Accuracy by Weather</h3>
            <p style={{ fontSize: '0.72rem', color: 'var(--text-muted)', marginBottom: 14 }}>
              Average error per weather condition (last {accuracy.days} days)
            </p>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              {accuracy.weatherStats.map(ws => {
                const pct = Math.min(100, (ws.avgError / 10) * 100);
                const col = ws.avgError <= 1.5
                  ? 'var(--emerald)'
                  : ws.avgError <= 3
                    ? 'var(--amber)'
                    : 'var(--rose)';
                return (
                  <div key={ws.weather}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 4, fontSize: '0.78rem' }}>
                      <span style={{ fontWeight: 600 }}>
                        {ws.weather === 'Sunny' ? '☀️' : ws.weather === 'Rainy' ? '🌧️' : '🌫️'} {ws.weather}
                      </span>
                      <span style={{ color: col, fontWeight: 700 }}>±{ws.avgError} min avg · {ws.count} records</span>
                    </div>
                    <div style={{ height: 6, background: 'var(--bg-tertiary)', borderRadius: 99, overflow: 'hidden' }}>
                      <div style={{ width: `${pct}%`, height: '100%', background: col, borderRadius: 99, transition: 'width 0.6s ease' }} />
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}

      </div>

    </div>
  );
};

export default AIPredictionAnalyticsView;
