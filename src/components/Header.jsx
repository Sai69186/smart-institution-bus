import React, { useContext, useState } from 'react';
import { AppContext } from '../context/AppContext';
import {
  Bell, Sun, CloudRain, Moon, CloudLightning, Calendar,
  User, ChevronDown,
} from 'lucide-react';

const Header = ({ currentView }) => {
  const {
    currentUser, setCurrentUser, theme, setTheme,
    weather, weatherSource, weatherTomorrow,
    academicPeriod, academicPeriodUpdatedBy, updateAcademicPeriod,
    alerts, triggerToast,
    students, getStudentAlerts,
    readAlertIds, markAllAlertsRead,
    socketConnected,
  } = useContext(AppContext);

  const [showNotifications, setShowNotifications] = useState(false);
  const [showUserDropdown,  setShowUserDropdown]  = useState(false);
  const [academicChanging,  setAcademicChanging]  = useState(false);

  const isStudent          = currentUser?.role === 'student';
  const isInstitutionAdmin = currentUser?.role === 'institution_admin';

  const myStudent    = isStudent
    ? students.find(s => s.studentId === currentUser?.studentId || s.email === currentUser?.email)
    : null;
  const headerAlerts = isStudent ? getStudentAlerts(alerts, myStudent) : alerts;
  const unreadCount  = headerAlerts.filter(a => !readAlertIds.has(a.id)).length;

  // ── Page title map ────────────────────────────────────────────────────────
  const getPageTitle = () => {
    const m = {
      'login':                       'Login & Authentication',
      'dashboard':                   'Operational Overview Dashboard',
      'student-management':          'Student Management',
      'live-tracking':               'Real-Time GPS Fleet Tracking',
      'predictive-boarding':         'Predictive Student Boarding Estimation',
      'route-optimization':          'AI Dynamic Route Optimization',
      'boarding-point-mgmt':         'Boarding Point & Stop Allocation',
      'bus-mgmt':                    'Fleet & Bus Management',
      'driver-ops':                  'Driver Operations — Admin View',
      'attendance-verification':     'Verification Gate (RFID / QR)',
      'realtime-analytics':          'Real-Time Utilization Analytics',
      'ai-analytics':                'AI Prediction Model Evaluation',
      'notifications-alerts':        'Notification & Broadcast Logs',
      'reports':                     'Administrative Reports & Exports',
      'admin-panel':                 'System Control & Parameters',
      'feedback-complaint':          'Feedback & Services Complaint Logs',
      'emergency-mgmt':              'SOS Dispatch & Emergency Control',
      'prediction-history':          'Historical Prediction Records',
      'demand-forecasting':          'Capacity Demand Forecasting',
      'smart-allocation':            'Smart Fleet Routing Allocation',
      'traffic-prediction':          'Predictive Traffic Heatmaps',
      'fuel-efficiency':             'Fuel Consumption Analytics',
      'safety-risk':                 'Safety Risk Dashboard',
      'super-admin-dashboard':       'Platform — Institutions Overview',
      'institution-admin-dashboard': 'Institution Management',
      'student-dashboard':           'My Transit Dashboard',
      'student-live-tracking':       'My Bus — Live Tracker',
      'student-profile-view':        'My Profile & Transit Info',
      'student-boarding-prediction': 'My AI Boarding Prediction',
      'student-history':             'My Boarding History',
      'student-notifications':       'My Notifications',
      'student-feedback':            'Submit Feedback',
      'driver-dashboard':            'Driver Home Dashboard',
      'driver-interface':            'Stop Checklist & Operations',
      'driver-boarding':             'Board Students — Scan',
      'driver-tracking':             'My Route Map',
      'driver-emergency':            'Emergency SOS Panel',
      'driver-notifications':        'My Notifications',
      'driver-feedback':             'Submit Feedback',
      'settings':                    'My Account Settings',
    };
    return m[currentView] || 'Campus Transit AI';
  };

  // ── Weather icon helper ───────────────────────────────────────────────────
  const WeatherIcon = ({ cond, size = 14 }) => {
    if (cond === 'Rainy') return <CloudRain    size={size} className="text-cyan"    />;
    if (cond === 'Foggy') return <CloudLightning size={size} className="text-primary" />;
    return                       <Sun          size={size} className="text-amber"  />;
  };

  const sourceLabel = {
    campus:  '📡 Auto (campus)',
    gps:     '📡 Auto (GPS)',
    loading: '⏳ Detecting…',
    manual:  '',
  }[weatherSource] || '';

  // ── Academic period change (institution_admin only) ───────────────────────
  const handleAcademicChange = async (newPeriod) => {
    if (!isInstitutionAdmin) return;
    setAcademicChanging(true);
    await updateAcademicPeriod(newPeriod);
    setAcademicChanging(false);
  };

  // ── Render ────────────────────────────────────────────────────────────────
  return (
    <header className="main-header">
      <div className="header-left">
        <h1 className="header-title" style={{
          background: 'linear-gradient(90deg, var(--text-primary) 0%, var(--primary) 100%)',
          WebkitBackgroundClip: 'text', WebkitTextFillColor: 'transparent', backgroundClip: 'text',
        }}>
          {getPageTitle()}
        </h1>
      </div>

      <div className="header-right">

        {/* ── Weather chip — READ-ONLY for ALL roles (auto from campus/GPS) ── */}
        {currentUser && (
          <div
            className="theme-pill"
            style={{ cursor: 'default', gap: 5 }}
            title={sourceLabel || 'Live weather at campus location'}
          >
            <WeatherIcon cond={weather} />
            <span style={{ fontSize: '0.75rem' }}>{weather}</span>
            {weatherTomorrow && weatherTomorrow !== weather && (
              <span style={{ fontSize: '0.62rem', color: 'var(--text-muted)', display: 'flex', alignItems: 'center', gap: 3, marginLeft: 2 }}>
                → <WeatherIcon cond={weatherTomorrow} size={11} />
              </span>
            )}
            {sourceLabel && (
              <span style={{ fontSize: '0.58rem', color: 'var(--emerald)', fontWeight: 700 }}>
                {weatherSource === 'loading' ? '…' : '📡'}
              </span>
            )}
          </div>
        )}

        {/* ── Academic Period ────────────────────────────────────────────────
            institution_admin → inline dropdown (can change it)
            all others        → read-only chip (can only see it)
        ─────────────────────────────────────────────────────────────────── */}
        {currentUser && (
          isInstitutionAdmin ? (
            // Editable dropdown — only for institution_admin
            <div style={{ display: 'flex', alignItems: 'center', gap: 6, padding: '4px 10px',
              borderRadius: 20, background: 'var(--bg-tertiary)', border: '1px solid var(--card-border)' }}>
              <Calendar size={13} className="text-emerald" />
              <select
                value={academicPeriod}
                onChange={e => handleAcademicChange(e.target.value)}
                disabled={academicChanging}
                style={{
                  background: 'transparent', border: 'none', outline: 'none',
                  fontSize: '0.72rem', color: 'var(--text-primary)', fontWeight: 700,
                  cursor: 'pointer', paddingRight: 4,
                }}
                title="Set academic calendar period — affects AI boarding predictions"
              >
                <option value="Regular Semester">Regular Semester</option>
                <option value="Exam Week">Exam Week</option>
                <option value="Holidays">Holidays</option>
              </select>
              {academicChanging && (
                <span style={{ fontSize: '0.6rem', color: 'var(--text-muted)' }}>…</span>
              )}
            </div>
          ) : (
            // Read-only chip for admin, driver, student, super_admin
            <div className="theme-pill" style={{ cursor: 'default', gap: 5 }}
              title={academicPeriodUpdatedBy
                ? `Set by institution admin${academicPeriodUpdatedBy ? ' · ' + academicPeriodUpdatedBy : ''}`
                : 'Academic calendar — set by institution admin'}>
              <Calendar size={13} className="text-emerald" />
              <span style={{ fontSize: '0.72rem' }}>{academicPeriod}</span>
            </div>
          )
        )}

        {/* ── Real-time connection dot ───────────────────────────────────── */}
        {currentUser && (
          <div
            title={socketConnected ? 'Real-time connected' : 'Disconnected — using fallback polling'}
            style={{
              display: 'flex', alignItems: 'center', gap: 4, padding: '4px 8px',
              borderRadius: 12, background: 'var(--surface-2)', fontSize: '0.68rem',
              color: socketConnected ? 'var(--emerald)' : 'var(--rose)', fontWeight: 600,
              cursor: 'default', userSelect: 'none',
            }}
          >
            <span style={{
              width: 7, height: 7, borderRadius: '50%',
              background: socketConnected ? 'var(--emerald)' : 'var(--rose)',
              display: 'inline-block',
              boxShadow: socketConnected ? '0 0 6px var(--emerald)' : '0 0 6px var(--rose)',
              animation: socketConnected ? 'pulse 2s infinite' : 'none',
            }} />
            {socketConnected ? 'Live' : 'Offline'}
          </div>
        )}

        {/* ── Theme toggle ──────────────────────────────────────────────── */}
        <div className="theme-pill" onClick={() => setTheme(theme === 'dark' ? 'light' : 'dark')}
          title="Toggle Light/Dark Theme">
          {theme === 'dark' ? <Sun size={14} /> : <Moon size={14} />}
        </div>

        {/* ── Notifications ─────────────────────────────────────────────── */}
        {currentUser && (
          <div style={{ position: 'relative' }}>
            <div
              className="theme-pill"
              onClick={() => {
                setShowNotifications(!showNotifications);
                setShowUserDropdown(false);
                if (!showNotifications) markAllAlertsRead();
              }}
              style={{ position: 'relative' }}
            >
              <Bell size={14} />
              {unreadCount > 0 && (
                <span style={{
                  position: 'absolute', top: -4, right: -4,
                  background: 'var(--rose)', color: '#fff',
                  borderRadius: '50%', width: 17, height: 17,
                  fontSize: '0.62rem', display: 'flex', alignItems: 'center',
                  justifyContent: 'center', fontWeight: 'bold',
                }}>
                  {unreadCount}
                </span>
              )}
            </div>

            {showNotifications && (
              <div className="notification-panel" style={{
                position: 'fixed', top: 'var(--header-height)', right: 16, zIndex: 9999,
              }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center',
                  marginBottom: 14, borderBottom: '1px solid var(--card-border)', paddingBottom: 10 }}>
                  <span style={{ fontSize: '0.88rem', fontWeight: 700, fontFamily: 'var(--font-heading)' }}>
                    🔔 Notifications
                  </span>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                    <span style={{ fontSize: '0.7rem', background: 'var(--primary-soft)', color: 'var(--primary)',
                      padding: '2px 8px', borderRadius: 99, fontWeight: 700 }}>
                      {headerAlerts.length}
                    </span>
                    <span
                      style={{ fontSize: '0.75rem', color: 'var(--rose)', cursor: 'pointer', fontWeight: 700,
                        padding: '2px 6px', borderRadius: 6, border: '1px solid var(--rose-glow)' }}
                      onClick={() => setShowNotifications(false)}
                    >
                      ✕
                    </span>
                  </div>
                </div>

                <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                  {headerAlerts.length === 0 ? (
                    <div style={{ fontSize: '0.82rem', color: 'var(--text-muted)', textAlign: 'center', padding: '20px 0' }}>
                      No active notifications.
                    </div>
                  ) : (
                    headerAlerts.slice(0, 6).map(alert => {
                      const colorMap = {
                        danger:  { bg: 'var(--rose-soft)',    border: 'var(--rose)'    },
                        warning: { bg: 'var(--amber-soft)',   border: 'var(--amber)'   },
                        success: { bg: 'var(--emerald-soft)', border: 'var(--emerald)' },
                        info:    { bg: 'var(--cyan-soft)',    border: 'var(--cyan)'    },
                      };
                      const c = colorMap[alert.type] || colorMap.info;
                      const isRead = readAlertIds.has(alert.id);
                      return (
                        <div key={alert.id} style={{
                          fontSize: '0.78rem', padding: '10px 12px', borderRadius: 11,
                          background: isRead ? 'var(--bg-tertiary)' : c.bg,
                          borderLeft: `3px solid ${c.border}`,
                          opacity: isRead ? 0.65 : 1, transition: 'opacity 0.2s ease',
                        }}>
                          <div style={{ fontWeight: isRead ? 400 : 600, color: 'var(--text-primary)', lineHeight: 1.45 }}>
                            {alert.message}
                          </div>
                          <div style={{ color: 'var(--text-muted)', fontSize: '0.64rem', marginTop: 4 }}>
                            {alert.time}
                          </div>
                        </div>
                      );
                    })
                  )}
                </div>
              </div>
            )}
          </div>
        )}

        {/* ── User dropdown ─────────────────────────────────────────────── */}
        {currentUser ? (
          <div style={{ position: 'relative' }}>
            <div
              className="profile-pill"
              onClick={() => { setShowUserDropdown(!showUserDropdown); setShowNotifications(false); }}
            >
              <div className="profile-avatar">{currentUser.name.charAt(0)}</div>
              <span style={{ fontSize: '0.8rem', fontWeight: 600 }}>{currentUser.name}</span>
              <ChevronDown size={12} className="text-secondary" />
            </div>

            {showUserDropdown && (
              <div className="user-dropdown" style={{
                position: 'fixed', top: 'var(--header-height)', right: 16, zIndex: 9999,
              }}>
                <div style={{ fontSize: '0.68rem', color: 'var(--text-muted)', padding: '6px 12px',
                  borderBottom: '1px solid var(--card-border)', textTransform: 'uppercase',
                  fontWeight: 700, letterSpacing: '0.6px' }}>
                  Role: {currentUser.role}
                </div>
                <div
                  className="nav-item"
                  style={{ padding: '10px 12px', fontSize: '0.82rem', marginTop: 4, borderRadius: 10 }}
                  onClick={() => { setCurrentUser(null); setShowUserDropdown(false); }}
                >
                  <User size={14} />
                  <span>Sign Out</span>
                </div>
              </div>
            )}
          </div>
        ) : (
          <span style={{ fontSize: '0.8rem', color: 'var(--text-muted)', fontWeight: 500 }}>System Locked</span>
        )}

      </div>
    </header>
  );
};

export default Header;
