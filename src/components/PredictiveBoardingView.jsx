import React, { useContext, useState, useMemo, useEffect } from 'react';
import { AppContext, getMyStudent, calcStopETAs } from '../context/AppContext';
import {
  Brain, Layers, Sliders, Clock, MapPin, Cloud, Calendar,
  RefreshCw, TrendingUp, AlertTriangle,
} from 'lucide-react';
import { weatherDelayMins, minsToTime, getPredictedBoardingTime } from '../utils/studentHelpers';

import { API_URL as API } from '../utils/config';

// ── Helpers ───────────────────────────────────────────────────────────────────
// Formats a confidence interval string, e.g. "±1.2 min  [08:14 – 08:18]"
const formatCI = (pred_mins, ci_low, ci_high) => {
  if (ci_low == null || ci_high == null) return null;
  const margin = ((ci_high - ci_low) / 2).toFixed(1);
  return `±${margin} min`;
};

// Derives confidence colour from margin size
const ciColor = (pred_mins, ci_low, ci_high) => {
  if (ci_low == null) return 'var(--text-muted)';
  const margin = (ci_high - ci_low) / 2;
  if (margin <= 1.5) return 'var(--emerald)';
  if (margin <= 3.0) return 'var(--amber)';
  return 'var(--rose)';
};

const PredictiveBoardingView = ({ studentOnly = false }) => {
  const {
    students, weather, weatherSource, weatherTomorrow,
    academicPeriod, updateAcademicPeriod, academicPeriodUpdatedBy,
    triggerToast, currentUser, buses, predictBoarding, predictDemand, fetchAIModelStats,
    fetchPredictionAdjustment,
  } = useContext(AppContext);

  const [activeModel, setActiveModel] = useState('XGBoost');
  const [dayOfWeek,   setDayOfWeek]   = useState(
    new Date().toLocaleDateString('en-US', { weekday: 'long' })
  );
  const [trafficLevel, setTrafficLevel] = useState('Medium');
  const [predictions,  setPredictions]  = useState({});
  const [adjustments,  setAdjustments]  = useState({});
  const [demandForecast, setDemandForecast] = useState(null);
  const [loading,      setLoading]      = useState(false);

  // Admin mode: fetch all students from DB
  const [dbStudents,      setDbStudents]      = useState([]);
  const [studentsLoading, setStudentsLoading] = useState(false);

  useEffect(() => {
    if (studentOnly) return;
    const fetchStudents = async () => {
      if (!currentUser?.token) return;
      setStudentsLoading(true);
      try {
        const res = await fetch(`${API}/students`, {
          headers: { Authorization: `Bearer ${currentUser.token}` },
        });
        if (res.ok) setDbStudents(await res.json());
      } catch { /* keep empty */ }
      finally { setStudentsLoading(false); }
    };
    fetchStudents();
  }, [currentUser?.token, studentOnly]);

  // ── Real model stats from Python service ──────────────────────────────────
  const [modelStats, setModelStats] = useState({
    'XGBoost':           { accuracy: '96.4%', mae: '0.72 mins', trainingTime: '5.7s',  r2: null },
    'LSTM':              { accuracy: '91.0%', mae: '1.8 mins',  trainingTime: '—',      r2: null },
    'Random Forest':     { accuracy: '96.3%', mae: '0.74 mins', trainingTime: '27s',    r2: null },
    'Gradient Boosting': { accuracy: '96.4%', mae: '0.72 mins', trainingTime: '18.9s',  r2: null },
  });

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const stats = await fetchAIModelStats();
      if (cancelled || !stats || !Array.isArray(stats)) return;
      const map = {};
      stats.forEach(s => {
        map[s.model] = {
          accuracy:     `${s.accuracy}%`,
          mae:          `${s.mae} mins`,
          trainingTime: `${s.train_time_s ?? '—'}s`,
          r2:           s.r2 ?? null,
        };
      });
      setModelStats(prev => ({ ...prev, ...map }));
    })();
    return () => { cancelled = true; };
  }, [fetchAIModelStats]);

  const myStudent = studentOnly ? getMyStudent(students, currentUser) : null;

  const visibleStudents = studentOnly && myStudent
    ? [myStudent]
    : studentOnly
      ? students.filter(s => s.id === currentUser?.studentId)
      : dbStudents;

  // GPS-based ETAs for the student's own bus (student view only)
  const myBus = myStudent ? buses.find(b => b.number === myStudent.assignedBus) : null;
  const stopETAs = useMemo(() => {
    if (!myBus) return {};
    if (myBus.gpsLat && myBus.gpsLng && myBus.stopSequence?.length) {
      return calcStopETAs(
        myBus.gpsLat, myBus.gpsLng, myBus.stopSequence,
        myBus.speed > 0 ? myBus.speed : 30,
      );
    }
    return {};
  }, [myBus?.gpsLat, myBus?.gpsLng, myBus?.stopSequence, myBus?.speed]);

  const myStop    = myStudent?.boardingStop || myStudent?.pickupPoint;
  const rawGpsEta = myStop !== undefined && stopETAs[myStop] !== undefined ? stopETAs[myStop] : null;
  const gpsEta    = rawGpsEta !== null
    ? rawGpsEta + weatherDelayMins(weather) + (adjustments[myStop]?.adjustmentMins || 0)
    : null;

  // ── Live clock — ticks every second so ETA countdown stays accurate ──────
  const [nowMs, setNowMs] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);

  // ── Derive the best live ETA for the student's stop ────────────────────────
  // Priority: GPS stop-ETA (haversine from live position) → AI prediction → null
  // Then add: weather delay + historical bias correction
  // If driver has reported a delay (bus.status === 'Delayed' or bus.eta is elevated),
  // that is already reflected in bus.eta from the socket update — no extra work needed.
  const weatherDelay  = weatherDelayMins(weather);
  const histAdj       = adjustments[myStop]?.adjustmentMins || 0;

  // The best raw ETA in minutes from now (before weather/adj)
  const rawLiveEta = rawGpsEta !== null
    ? rawGpsEta                                     // haversine from live GPS
    : null;

  // Final ETA with all corrections applied
  const liveEtaMins = rawLiveEta !== null
    ? Math.max(0, rawLiveEta + weatherDelay + histAdj)
    : null;

  // Wall-clock arrival = now + liveEtaMins (recalculated whenever nowMs ticks)
  const arrivalTime = liveEtaMins !== null
    ? (() => {
        const d = new Date(nowMs + liveEtaMins * 60_000);
        const h = d.getHours(), m = d.getMinutes();
        const ampm = h >= 12 ? 'PM' : 'AM';
        const hh   = h % 12 || 12;
        return `${hh}:${String(m).padStart(2, '0')} ${ampm}`;
      })()
    : null;

  // Is the bus currently marked as delayed?
  const busIsDelayed  = myBus?.status === 'Delayed';
  // Extra delay minutes on top of base ETA (bus.eta vs stopETAs difference)
  // We surface this purely from the bus status for the badge label
  const delayBadge    = busIsDelayed ? '⚠ Delayed' : null;

  // ── Run predictions ────────────────────────────────────────────────────────
  const runPredictions = async () => {
    setLoading(true);
    const newPreds = {};
    const newAdj   = {};
    const now      = new Date();
    const hourOfDay = now.getHours();

    // Gather all unique stops to batch-fetch adjustments in parallel
    const uniqueStops = [...new Set(
      visibleStudents.map(s => s.boardingStop || s.pickupPoint).filter(Boolean)
    )];
    const adjResults = await Promise.allSettled(
      uniqueStops.map(stop => fetchPredictionAdjustment(stop, { days: 14, weather }))
    );
    uniqueStops.forEach((stop, i) => {
      const r = adjResults[i];
      newAdj[stop] = r.status === 'fulfilled' ? (r.value || { adjustmentMins: 0, sampleCount: 0 }) : { adjustmentMins: 0, sampleCount: 0 };
    });

    // Run predictions in parallel (one per student)
    const predResults = await Promise.allSettled(
      visibleStudents.map(student => {
        const stop             = student.boardingStop || student.pickupPoint;
        const busForStudent    = buses.find(b => b.number === student.assignedBus);
        const adj              = newAdj[stop]?.adjustmentMins || 0;

        return predictBoarding({
          model:           activeModel,
          stop,
          busNumber:       student.assignedBus,
          weather,
          academic_period: academicPeriod,
          day_of_week:     dayOfWeek,
          occupancy:       busForStudent?.occupied || 0,
          // New v4 fields
          hour_of_day:     hourOfDay,
          traffic_level:   trafficLevel,
          historical_adj:  adj,
        });
      })
    );

    visibleStudents.forEach((student, i) => {
      const r = predResults[i];
      if (r.status === 'fulfilled' && r.value) {
        newPreds[student.id || student._id] = r.value;
      }
    });

    setPredictions(newPreds);
    setAdjustments(newAdj);

    // Also fetch predicted student counts (demand) per stop for admin
    if (!studentOnly && predictDemand) {
      const demandRes = await predictDemand({
        weather,
        academic_period: academicPeriod,
        day_of_week: dayOfWeek,
      });
      if (demandRes) setDemandForecast(demandRes);
    }

    setLoading(false);
    triggerToast(
      `Predictions computed for ${Object.keys(newPreds).length} students.`,
      'success',
    );
  };

  if (studentOnly && !myStudent) {
    return (
      <div className="glass-card" style={{ padding: 48, textAlign: 'center' }}>
        <p style={{ color: 'var(--text-muted)' }}>
          No student profile found. Please log in as a student.
        </p>
      </div>
    );
  }

  const currentStats = modelStats[activeModel] || modelStats['XGBoost'];

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '24px' }}>

      {/* ── Admin controls ── */}
      {!studentOnly && (
        <div className="grid-responsive">

          {/* Model selection */}
          <div className="glass-card">
            <h3 className="glass-card-title">
              <Layers size={18} /><span>AI Prediction Engine</span>
            </h3>
            <p style={{ fontSize: '0.75rem', color: 'var(--text-muted)', marginBottom: '16px' }}>
              Choose algorithmic model
            </p>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px' }}>
              {['XGBoost', 'LSTM', 'Random Forest', 'Gradient Boosting'].map(model => (
                <button
                  key={model}
                  onClick={() => {
                    setActiveModel(model);
                    triggerToast(`AI predictor switched to ${model}.`, 'success');
                  }}
                  className={`btn ${activeModel === model ? 'btn-primary' : 'btn-secondary'}`}
                  style={{ padding: '8px', fontSize: '0.75rem' }}
                >
                  {model}
                </button>
              ))}
            </div>
            <div style={{ marginTop: '16px', background: 'rgba(255,255,255,0.01)', borderRadius: '8px', padding: '10px' }}>
              <div className="detail-row" style={{ fontSize: '0.75rem' }}>
                <span className="detail-label">Model Accuracy</span>
                <span className="detail-value" style={{ color: 'var(--emerald)' }}>{currentStats.accuracy}</span>
              </div>
              <div className="detail-row" style={{ fontSize: '0.75rem' }}>
                <span className="detail-label">MAE</span>
                <span className="detail-value">{currentStats.mae}</span>
              </div>
              {currentStats.r2 != null && (
                <div className="detail-row" style={{ fontSize: '0.75rem' }}>
                  <span className="detail-label">R²</span>
                  <span className="detail-value" style={{ color: 'var(--cyan)' }}>
                    {currentStats.r2.toFixed(3)}
                  </span>
                </div>
              )}
              <div className="detail-row" style={{ fontSize: '0.75rem' }}>
                <span className="detail-label">Train Cost</span>
                <span className="detail-value">{currentStats.trainingTime}</span>
              </div>
            </div>
          </div>

          {/* Environment parameters */}
          <div className="glass-card">
            <h3 className="glass-card-title">
              <Sliders size={18} /><span>AI Environment Parameters</span>
            </h3>
            <p style={{ fontSize: '0.75rem', color: 'var(--text-muted)', marginBottom: '16px' }}>
              Input vectors for prediction modelling
            </p>
            <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
              <div className="form-group">
                <label className="form-label">Weather Condition</label>
                {/* Weather is always auto-detected — read-only for all roles */}
                <div style={{ padding: '10px 14px', borderRadius: 11, background: 'var(--bg-tertiary)', border: '1px solid var(--card-border)', display: 'flex', alignItems: 'center', gap: 10 }}>
                  <span style={{ fontSize: '1.1rem' }}>
                    {weather === 'Sunny' ? '☀️' : weather === 'Rainy' ? '🌧️' : '🌫️'}
                  </span>
                  <div>
                    <div style={{ fontWeight: 700, fontSize: '0.84rem' }}>{weather}</div>
                    {weatherTomorrow && weatherTomorrow !== weather && (
                      <div style={{ fontSize: '0.62rem', color: 'var(--text-muted)', marginTop: 1 }}>
                        Tomorrow: {weatherTomorrow === 'Sunny' ? '☀️' : weatherTomorrow === 'Rainy' ? '🌧️' : '🌫️'} {weatherTomorrow}
                      </div>
                    )}
                    <div style={{ fontSize: '0.62rem', color: 'var(--emerald)', marginTop: 1 }}>
                      {weatherSource === 'campus' || weatherSource === 'gps'
                        ? '📡 Auto-detected from location'
                        : '⏳ Detecting from campus location…'}
                    </div>
                  </div>
                </div>
              </div>
              <div className="form-group">
                <label className="form-label">Traffic Level</label>
                <select className="form-input" value={trafficLevel} onChange={e => setTrafficLevel(e.target.value)}>
                  <option value="Low">Low (free-flow)</option>
                  <option value="Medium">Medium (normal)</option>
                  <option value="High">High (congested)</option>
                </select>
              </div>
              <div className="form-group">
                <label className="form-label">Academic Calendar</label>
                {currentUser?.role === 'institution_admin' ? (
                  // Only institution_admin can change it
                  <select className="form-input" value={academicPeriod}
                    onChange={e => updateAcademicPeriod(e.target.value)}>
                    <option value="Regular Semester">Regular Semester</option>
                    <option value="Exam Week">Exam Week (peak early)</option>
                    <option value="Holidays">Holidays (low demand)</option>
                  </select>
                ) : (
                  // All other roles see read-only display
                  <div style={{ padding: '10px 14px', borderRadius: 11, background: 'var(--bg-tertiary)', border: '1px solid var(--card-border)', display: 'flex', alignItems: 'center', gap: 10 }}>
                    <span style={{ fontSize: '1.1rem' }}>📅</span>
                    <div>
                      <div style={{ fontWeight: 700, fontSize: '0.84rem' }}>{academicPeriod}</div>
                      <div style={{ fontSize: '0.62rem', color: 'var(--text-muted)', marginTop: 1 }}>
                        Controlled by institution administrator
                        {academicPeriodUpdatedBy ? ` · set by ${academicPeriodUpdatedBy}` : ''}
                      </div>
                    </div>
                  </div>
                )}
              </div>
              <div className="form-group">
                <label className="form-label">Day of Week</label>
                <select className="form-input" value={dayOfWeek} onChange={e => setDayOfWeek(e.target.value)}>
                  {['Monday','Tuesday','Wednesday','Thursday','Friday'].map(d => (
                    <option key={d} value={d}>{d}</option>
                  ))}
                </select>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ── Student-only view ── */}
      {studentOnly && myStudent && (
        <>
          <div className="glass-card" style={{
            padding: '16px 20px',
            background: 'linear-gradient(135deg,rgba(6,182,212,0.08) 0%,rgba(99,102,241,0.05) 100%)',
            borderLeft: '4px solid var(--cyan)',
            display: 'flex', alignItems: 'center', gap: 14,
          }}>
            <div style={{
              width: 40, height: 40, borderRadius: 12, background: 'var(--cyan-soft)',
              display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0,
            }}>
              <Brain size={22} style={{ color: 'var(--cyan)' }} className="animate-pulse" />
            </div>
            <div>
              <div style={{ fontSize: '0.88rem', fontWeight: 800, fontFamily: 'var(--font-heading)' }}>
                Your AI Boarding Prediction
              </div>
              <div style={{ fontSize: '0.78rem', color: 'var(--text-secondary)', marginTop: 2 }}>
                Powered by {activeModel} · Weather: {weather} · {academicPeriod}
              </div>
            </div>
          </div>

          {/* 4 ETA cards */}
          {(() => {
            const aiResult = predictions[myStudent.id || myStudent._id];
            const adj      = adjustments[myStop]?.adjustmentMins || 0;
            const unified  = getPredictedBoardingTime({
              bus:            myBus,
              student:        myStudent,
              weather,
              academicPeriod,
              dayOfWeek,
              aiEtaTime:      aiResult?.eta_time || null,
              adjustmentMins: adj,
              calcStopETAs,
            });
            const ciStr = aiResult ? formatCI(aiResult.predicted_mins, aiResult.ci_low_mins, aiResult.ci_high_mins) : null;
            const ciCol = aiResult ? ciColor(aiResult.predicted_mins, aiResult.ci_low_mins, aiResult.ci_high_mins) : 'var(--text-muted)';

            return (
              <>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 14 }}>
                  {/* Scheduled */}
                  <div className="glass-card" style={{ padding: 16, textAlign: 'center', borderTop: '3px solid var(--text-primary)' }}>
                    <Clock size={18} style={{ color: 'var(--text-primary)', marginBottom: 8 }} />
                    <div style={{ fontSize: '0.62rem', color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: '0.5px' }}>Scheduled</div>
                    <div style={{ fontSize: '1.0rem', fontWeight: 800, color: 'var(--text-primary)', marginTop: 6 }}>{myStudent.predBoardingTime}</div>
                  </div>

                  {/* Live ETA — primary card shown to student */}
                  <div className="glass-card" style={{
                    padding: 16, textAlign: 'center',
                    borderTop: `3px solid ${busIsDelayed ? 'var(--amber)' : liveEtaMins !== null ? 'var(--cyan)' : 'var(--primary)'}`,
                    gridColumn: liveEtaMins !== null ? 'auto' : 'auto',
                  }}>
                    <MapPin size={18} style={{ color: busIsDelayed ? 'var(--amber)' : 'var(--cyan)', marginBottom: 8 }} />
                    <div style={{ fontSize: '0.62rem', color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: '0.5px' }}>
                      {busIsDelayed ? 'Delayed ETA' : 'Live ETA'}
                    </div>

                    {liveEtaMins !== null ? (
                      <>
                        {/* Countdown — big */}
                        <div style={{ fontSize: '1.2rem', fontWeight: 800, color: busIsDelayed ? 'var(--amber)' : liveEtaMins <= 5 ? 'var(--rose)' : 'var(--cyan)', marginTop: 6, lineHeight: 1.1 }}>
                          {liveEtaMins} min
                        </div>
                        {/* Wall-clock arrival — below */}
                        <div style={{ fontSize: '0.88rem', fontWeight: 700, color: busIsDelayed ? 'var(--amber)' : 'var(--primary)', marginTop: 4 }}>
                          {arrivalTime}
                        </div>
                        {/* Delayed badge */}
                        {delayBadge && (
                          <div style={{ marginTop: 5, display: 'inline-block', padding: '2px 8px', borderRadius: 99, background: 'rgba(245,158,11,0.15)', color: 'var(--amber)', fontSize: '0.65rem', fontWeight: 700 }}>
                            {delayBadge}
                          </div>
                        )}
                        {/* Small: weather + adj breakdown */}
                        {(weatherDelay > 0 || histAdj !== 0) && (
                          <div style={{ fontSize: '0.6rem', color: 'var(--text-muted)', marginTop: 4 }}>
                            {weatherDelay > 0 && `+${weatherDelay}m weather`}
                            {weatherDelay > 0 && histAdj !== 0 && ' · '}
                            {histAdj !== 0 && `${histAdj > 0 ? '+' : ''}${histAdj}m hist`}
                          </div>
                        )}
                      </>
                    ) : (
                      <div style={{ fontSize: '0.8rem', color: 'var(--text-muted)', marginTop: 6 }}>No GPS signal</div>
                    )}
                  </div>

                  {/* AI Estimated */}
                  <div className="glass-card" style={{ padding: 16, textAlign: 'center', borderTop: '3px solid var(--primary)' }}>
                    <Brain size={18} style={{ color: 'var(--primary)', marginBottom: 8 }} />
                    <div style={{ fontSize: '0.62rem', color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: '0.5px' }}>AI Estimated</div>
                    {aiResult?.predicted_mins != null ? (
                      <>
                        {/* Countdown */}
                        <div style={{ fontSize: '1.1rem', fontWeight: 800, color: 'var(--primary)', marginTop: 6, lineHeight: 1.1 }}>
                          {aiResult.predicted_mins} min
                        </div>
                        {/* Wall-clock */}
                        <div style={{ fontSize: '0.82rem', fontWeight: 700, color: 'var(--cyan)', marginTop: 4 }}>
                          {aiResult.eta_time}
                        </div>
                        {/* CI */}
                        <div style={{ fontSize: '0.6rem', color: ciStr ? ciCol : 'var(--text-muted)', marginTop: 3 }}>
                          {ciStr ? `${ciStr} confidence` : unified.source}
                        </div>
                      </>
                    ) : (
                      <div style={{ fontSize: '0.8rem', color: 'var(--text-muted)', marginTop: 6 }}>Run prediction</div>
                    )}
                  </div>

                  {/* Actual */}
                  <div className="glass-card" style={{ padding: 16, textAlign: 'center', borderTop: '3px solid var(--text-primary)' }}>
                    <Clock size={18} style={{ color: 'var(--text-primary)', marginBottom: 8 }} />
                    <div style={{ fontSize: '0.62rem', color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: '0.5px' }}>Actual</div>
                    <div style={{ fontSize: '1.0rem', fontWeight: 800, color: 'var(--text-primary)', marginTop: 6 }}>{myStudent.actualBoardingTime}</div>
                  </div>
                </div>
                {/* Confidence / arrival window bar */}
                {(aiResult?.ci_low_mins != null || liveEtaMins !== null) && (
                  <div className="glass-card" style={{ padding: '12px 16px' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 8 }}>
                      <TrendingUp size={14} style={{ color: liveEtaMins !== null ? 'var(--cyan)' : ciCol }} />
                      <span style={{ fontSize: '0.78rem', fontWeight: 700 }}>
                        {liveEtaMins !== null ? 'Live Arrival Window' : 'AI Prediction Window'}
                      </span>
                      {busIsDelayed && (
                        <span style={{ marginLeft: 4, padding: '1px 8px', borderRadius: 99, background: 'rgba(245,158,11,0.15)', color: 'var(--amber)', fontSize: '0.68rem', fontWeight: 700 }}>
                          ⚠ Bus Delayed
                        </span>
                      )}
                      {aiResult?.ci_low_mins != null && !liveEtaMins && (
                        <span style={{ marginLeft: 'auto', fontSize: '0.72rem', color: ciCol, fontWeight: 700 }}>
                          {formatCI(aiResult.predicted_mins, aiResult.ci_low_mins, aiResult.ci_high_mins)}
                        </span>
                      )}
                    </div>
                    <div style={{ fontSize: '0.7rem', color: 'var(--text-muted)' }}>
                      {liveEtaMins !== null ? (
                        <>
                          Bus arrives in&nbsp;
                          <strong style={{ color: busIsDelayed ? 'var(--amber)' : 'var(--cyan)' }}>
                            {liveEtaMins} min
                          </strong>
                          &nbsp;·&nbsp;
                          <strong style={{ color: busIsDelayed ? 'var(--amber)' : 'var(--primary)' }}>
                            {arrivalTime}
                          </strong>
                          {weatherDelay > 0 && (
                            <span style={{ color: 'var(--amber)', marginLeft: 6 }}>
                              · +{weatherDelay}m weather
                            </span>
                          )}
                          {histAdj !== 0 && (
                            <span style={{ color: 'var(--cyan)', marginLeft: 6 }}>
                              · {histAdj > 0 ? '+' : ''}{histAdj}m hist adj
                            </span>
                          )}
                        </>
                      ) : (
                        <>
                          AI window:&nbsp;
                          <strong>{aiResult.ci_low_mins} – {aiResult.ci_high_mins} min from now</strong>
                          &nbsp;·&nbsp;
                          <strong style={{ color: 'var(--cyan)' }}>
                            {minsToTime(aiResult.ci_low_mins)} – {minsToTime(aiResult.ci_high_mins)}
                          </strong>
                          {histAdj !== 0 && (
                            <span style={{ color: 'var(--cyan)', marginLeft: 6 }}>
                              · adj {histAdj > 0 ? '+' : ''}{histAdj}m applied
                            </span>
                          )}
                        </>
                      )}
                    </div>
                  </div>
                )}
              </>
            );
          })()}

          {/* Factors panel */}
          <div className="glass-card">
            <h3 className="glass-card-title" style={{ marginBottom: 12 }}>Factors Affecting Your Prediction</h3>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 12 }}>
              <div style={{ padding: 12, borderRadius: 10, background: 'var(--bg-tertiary)' }}>
                <Cloud size={16} style={{ color: 'var(--amber)', marginBottom: 6 }} />
                <div style={{ fontSize: '0.72rem', color: 'var(--text-muted)' }}>Weather</div>
                <div style={{ fontWeight: 700, fontSize: '0.85rem' }}>{weather}</div>
                <div style={{ fontSize: '0.68rem', color: 'var(--amber)', marginTop: 4 }}>
                  {weatherDelayMins(weather) > 0 ? `+${weatherDelayMins(weather)} min delay` : 'No delay impact'}
                </div>
              </div>
              <div style={{ padding: 12, borderRadius: 10, background: 'var(--bg-tertiary)' }}>
                <Calendar size={16} style={{ color: 'var(--emerald)', marginBottom: 6 }} />
                <div style={{ fontSize: '0.72rem', color: 'var(--text-muted)' }}>Academic Period</div>
                <div style={{ fontWeight: 700, fontSize: '0.85rem' }}>{academicPeriod}</div>
              </div>
              <div style={{ padding: 12, borderRadius: 10, background: 'var(--bg-tertiary)' }}>
                <MapPin size={16} style={{ color: 'var(--primary)', marginBottom: 6 }} />
                <div style={{ fontSize: '0.72rem', color: 'var(--text-muted)' }}>Your Stop</div>
                <div style={{ fontWeight: 700, fontSize: '0.85rem' }}>{myStop || '—'}</div>
                {adjustments[myStop]?.sampleCount > 0 && (
                  <div style={{ fontSize: '0.65rem', color: 'var(--cyan)', marginTop: 2 }}>
                    Historical adj: {adjustments[myStop].adjustmentMins > 0 ? '+' : ''}
                    {adjustments[myStop].adjustmentMins} min
                    &nbsp;({adjustments[myStop].sampleCount} samples)
                  </div>
                )}
              </div>
            </div>
            {/* Live bus status row */}
            {myBus && (
              <div style={{ marginTop: 12, padding: '8px 12px', borderRadius: 8, background: 'var(--bg-tertiary)', display: 'flex', alignItems: 'center', gap: 10, fontSize: '0.75rem' }}>
                <span style={{
                  width: 8, height: 8, borderRadius: '50%', flexShrink: 0,
                  background: busIsDelayed ? 'var(--amber)' : myBus.status === 'On Route' ? 'var(--emerald)' : myBus.status === 'Emergency' ? 'var(--rose)' : 'var(--text-muted)',
                }} />
                <span style={{ fontWeight: 700 }}>{myBus.number}</span>
                <span style={{ color: busIsDelayed ? 'var(--amber)' : 'var(--text-muted)' }}>
                  {myBus.status}
                </span>
                {myBus.nextStop && (
                  <span style={{ color: 'var(--text-muted)' }}>· Next: {myBus.nextStop}</span>
                )}
                {liveEtaMins !== null && (
                  <span style={{ marginLeft: 'auto', fontWeight: 700, color: busIsDelayed ? 'var(--amber)' : 'var(--cyan)' }}>
                    {liveEtaMins} min · {arrivalTime}
                  </span>
                )}
              </div>
            )}
          </div>
        </>
      )}

      {/* ── Prediction table (all roles) ── */}
      <div className="glass-card">
        <div className="glass-card-header">
          <h3 className="glass-card-title">
            <Brain size={18} className="text-cyan animate-pulse" />
            <span>{studentOnly ? 'My Predicted Boarding Time' : 'Predicted Boarding Estimations'}</span>
          </h3>
          <div style={{ display: 'flex', gap: 10, alignItems: 'center' }}>
            <span className="badge badge-info">{activeModel}</span>
            {!studentOnly && (
              <button
                className="btn btn-primary"
                style={{ padding: '6px 14px', fontSize: '0.75rem' }}
                onClick={runPredictions}
                disabled={loading}
              >
                <RefreshCw size={12} className={loading ? 'animate-spin' : ''} />
                {loading ? 'Running…' : 'Run Predictions'}
              </button>
            )}
          </div>
        </div>

        <div className="table-container">
          {studentsLoading ? (
            <div style={{ padding: 32, textAlign: 'center', color: 'var(--text-muted)' }}>
              <RefreshCw size={22} className="animate-spin" style={{ display: 'block', margin: '0 auto 10px', opacity: 0.4 }} />
              Loading students…
            </div>
          ) : visibleStudents.length === 0 ? (
            <div style={{ padding: 32, textAlign: 'center', color: 'var(--text-muted)', fontSize: '0.85rem' }}>
              {studentOnly ? 'No student profile linked.' : 'No students found. Add students in Student Management first.'}
            </div>
          ) : (
            <table className="custom-table">
              <thead>
                <tr>
                  {!studentOnly && <th>Student ID</th>}
                  <th>Student Name</th>
                  <th>Boarding Point</th>
                  <th>Scheduled</th>
                  <th>AI Estimated</th>
                  <th>Confidence</th>
                  <th>Actual</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {visibleStudents.map(s => {
                  const stop      = s.boardingStop || s.pickupPoint;
                  const busForS   = buses.find(b => b.number === s.assignedBus);
                  const aiResult  = predictions[s.id || s._id];
                  const adj       = adjustments[stop]?.adjustmentMins || 0;
                  const unified   = getPredictedBoardingTime({
                    bus:            busForS,
                    student:        s,
                    weather,
                    academicPeriod,
                    dayOfWeek,
                    aiEtaTime:      aiResult?.eta_time || null,
                    adjustmentMins: adj,
                    calcStopETAs,
                  });
                  const ciStr = aiResult ? formatCI(aiResult.predicted_mins, aiResult.ci_low_mins, aiResult.ci_high_mins) : null;
                  const ciCol = aiResult ? ciColor(aiResult.predicted_mins, aiResult.ci_low_mins, aiResult.ci_high_mins) : 'var(--text-muted)';
                  const hasAdj = adjustments[stop]?.sampleCount > 0;

                  return (
                    <tr key={s.id || s._id}>
                      {!studentOnly && (
                        <td style={{ color: 'var(--text-muted)', fontSize: '0.8rem' }}>
                          {s.id || s.studentId}
                        </td>
                      )}
                      <td style={{ fontWeight: 700 }}>{s.name}</td>
                      <td>
                        <div>{stop || '—'}</div>
                        {hasAdj && (
                          <div style={{ fontSize: '0.62rem', color: 'var(--cyan)', marginTop: 1 }}>
                            adj {adj > 0 ? '+' : ''}{adj} min
                          </div>
                        )}
                      </td>
                      <td>{s.predBoardingTime}</td>
                      <td style={{ color: 'var(--cyan)', fontWeight: 700 }}>
                        {/* Minutes countdown — headline */}
                        <div style={{ fontWeight: 800, fontSize: '0.95rem' }}>
                          {aiResult?.predicted_mins != null
                            ? `${aiResult.predicted_mins} min`
                            : unified.time}
                        </div>
                        {/* Wall-clock arrival time — below */}
                        {aiResult?.eta_time && (
                          <div style={{ fontSize: '0.8rem', color: 'var(--primary)', fontWeight: 600, marginTop: 2 }}>
                            {aiResult.eta_time}
                          </div>
                        )}
                        {/* Source badge */}
                        {unified.source === 'gps' && (
                          <span style={{ fontSize: '0.62rem', color: 'var(--emerald)' }}>📡 GPS</span>
                        )}
                        {unified.source === 'ai' && !aiResult?.predicted_mins && (
                          <span style={{ fontSize: '0.62rem', color: 'var(--primary)' }}>🤖</span>
                        )}
                      </td>
                      <td>
                        {ciStr ? (
                          <span style={{ color: ciCol, fontWeight: 700, fontSize: '0.8rem' }}>{ciStr}</span>
                        ) : (
                          <span style={{ color: 'var(--text-muted)', fontSize: '0.75rem' }}>—</span>
                        )}
                      </td>
                      <td>{s.actualBoardingTime}</td>
                      <td>
                        <span className={`badge ${
                          s.attendanceStatus === 'Boarded'  ? 'badge-active'  :
                          s.attendanceStatus === 'Waiting'  ? 'badge-warning' : 'badge-danger'
                        }`}>
                          {s.attendanceStatus}
                        </span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>
      </div>

      {/* ── Predicted Student Count / Demand by Stop (admin only) ── */}
      {!studentOnly && demandForecast?.stops?.length > 0 && (
        <div className="glass-card">
          <div className="glass-card-header">
            <h3 className="glass-card-title">
              <TrendingUp size={18} style={{ color: 'var(--emerald)' }} />
              <span>Predicted Student Count (Demand) by Stop</span>
            </h3>
            <div style={{ display: 'flex', gap: 10, alignItems: 'center', fontSize: '0.75rem' }}>
              <span className="badge badge-info">
                {demandForecast.total_predicted_demand} / {demandForecast.total_assigned} expected
              </span>
              <span className="badge badge-active">{demandForecast.day_of_week} · {demandForecast.weather}</span>
            </div>
          </div>
          <div className="table-container">
            <table className="custom-table">
              <thead>
                <tr>
                  <th>Boarding Stop</th>
                  <th>Registered</th>
                  <th>Absent Today</th>
                  <th>Predicted Boarding</th>
                  <th>Turnout Rate</th>
                  <th>Confidence</th>
                </tr>
              </thead>
              <tbody>
                {[...demandForecast.stops]
                  .sort((a, b) => b.predicted_demand - a.predicted_demand)
                  .map(st => (
                    <tr key={st.stop}>
                      <td style={{ fontWeight: 600 }}>{st.stop}</td>
                      <td>{st.assigned_count}</td>
                      <td style={{ color: st.absent_today > 0 ? 'var(--rose)' : 'var(--text-muted)' }}>
                        {st.absent_today}
                      </td>
                      <td style={{ fontWeight: 800, color: 'var(--emerald)' }}>
                        {st.predicted_demand} students
                      </td>
                      <td>{st.attendance_rate_pct}%</td>
                      <td>
                        <span className={`badge ${
                          st.confidence === 'HIGH' ? 'badge-active' :
                          st.confidence === 'MEDIUM' ? 'badge-warning' : 'badge-info'
                        }`}>{st.confidence}</span>
                      </td>
                    </tr>
                  ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* ── Weather accuracy hint (admin only, shows if there are predictions) ── */}
      {!studentOnly && Object.keys(predictions).length > 0 && (
        <div className="glass-card" style={{
          padding: '12px 18px',
          display: 'flex', alignItems: 'center', gap: 12,
          borderLeft: '3px solid var(--amber)',
          background: 'rgba(245,158,11,0.05)',
        }}>
          <AlertTriangle size={16} style={{ color: 'var(--amber)', flexShrink: 0 }} />
          <p style={{ fontSize: '0.78rem', color: 'var(--text-secondary)', margin: 0 }}>
            Confidence intervals show ±1 MAE range. Historical bias corrections from the last 14 days
            of prediction logs are automatically applied. Higher confidence (green) means the model
            has seen similar conditions frequently.
          </p>
        </div>
      )}

    </div>
  );
};

export default PredictiveBoardingView;
