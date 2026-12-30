import React, { useState, useContext } from 'react';
import { AppContext } from '../context/AppContext';
import {
  LayoutDashboard, Lock, User, Users, Map, Brain, Compass,
  MapPin, Bus, UserCheck, Bell, FileText,
  Sliders, MessageSquare, History,
  TrendingUp, RefreshCw, BarChart2, ShieldAlert, Fuel, Zap,
  ChevronDown, ChevronUp, LogOut, Navigation, Activity,
  ClipboardList, QrCode, Settings, Building2, ShieldCheck, Radio,
  Sparkles
} from 'lucide-react';

// ─── NAV DEFINITIONS PER ROLE ───────────────────────────────────────────────

const SUPER_ADMIN_NAV = [
  {
    title: 'Platform',
    items: [
      { id: 'super-admin-dashboard', label: 'Institutions',   icon: Building2 },
    ]
  },
  {
    title: 'Account',
    items: [
      { id: 'settings', label: 'My Settings', icon: Settings },
    ]
  }
];

const INSTITUTION_ADMIN_NAV = [
  {
    title: 'Management',
    items: [
      { id: 'institution-admin-dashboard', label: 'Fleet & Students', icon: Building2 },
      { id: 'dashboard',                   label: 'Overview Dashboard', icon: LayoutDashboard },
      { id: 'ai-assistant',                label: 'AI Transit Assistant', icon: Sparkles },
    ]
  },
  {
    title: 'Route & Fleet',
    items: [
      { id: 'route-optimization',  label: 'Route Optimization',  icon: Compass },
      { id: 'boarding-point-mgmt', label: 'Boarding Points',      icon: MapPin },
      { id: 'smart-allocation',    label: 'Smart Allocation',     icon: RefreshCw },
      { id: 'bus-mgmt',            label: 'Bus Management',       icon: Bus },
    ]
  },
  {
    title: 'Operations',
    items: [
      { id: 'live-tracking',        label: 'Live Tracking',         icon: Map },
      { id: 'student-management',   label: 'Students',              icon: Users },
      { id: 'notifications-alerts', label: 'Notifications',         icon: Bell },
      { id: 'emergency-mgmt',       label: 'Emergency SOS',         icon: ShieldAlert },
      { id: 'safety-risk',          label: 'Safety Risk Monitor',   icon: ShieldCheck },
      { id: 'boarding-pulse',       label: 'Boarding Pulse',        icon: Radio },
      { id: 'reports',              label: 'Reports',               icon: FileText },
      { id: 'feedback-review',      label: 'Feedback',              icon: MessageSquare },
      { id: 'admin-panel',          label: 'Admin Panel',           icon: Sliders },
    ]
  },
  {
    title: 'Account',
    items: [
      { id: 'settings', label: 'My Settings', icon: Settings },
    ]
  }
];

const ADMIN_NAV = [
  {
    title: 'Dashboards',
    items: [
      { id: 'dashboard',              label: 'Overview Dashboard',       icon: LayoutDashboard },
    ]
  },
  {
    title: 'Students & Tracking',
    items: [
      { id: 'student-management',     label: 'Student Management',       icon: Users },
      { id: 'live-tracking',          label: 'Live Fleet Tracking',      icon: Map },
    ]
  },
  {
    title: 'AI Intelligence & LLM',
    items: [
      { id: 'ai-assistant',           label: 'AI Transit Assistant',     icon: Sparkles },
      { id: 'predictive-boarding',    label: 'Boarding Estimation',      icon: Brain },
      { id: 'ai-analytics',           label: 'AI Analytics',             icon: BarChart2 },
      { id: 'prediction-history',     label: 'Prediction History',       icon: History },
      { id: 'traffic-prediction',     label: 'Traffic Prediction',       icon: Zap },
    ]
  },
  {
    title: 'Route & Fleet',
    items: [
      { id: 'route-optimization',     label: 'Route Optimization',       icon: Compass },
      { id: 'boarding-point-mgmt',    label: 'Boarding Point Mgmt',      icon: MapPin },
      { id: 'bus-mgmt',               label: 'Bus Management',           icon: Bus },
      { id: 'smart-allocation',       label: 'Smart Allocation',         icon: RefreshCw },
      { id: 'fuel-efficiency',        label: 'Fuel Efficiency',          icon: Fuel },
    ]
  },
  {
    title: 'Administration',
    items: [
      { id: 'realtime-analytics',     label: 'Real-Time Analytics',      icon: Activity },
      { id: 'notifications-alerts',   label: 'Notifications & Alerts',   icon: Bell },
      { id: 'feedback-review',        label: 'Feedback & Complaints',    icon: MessageSquare },
      { id: 'reports',                label: 'Reports Portal',            icon: FileText },
      { id: 'admin-panel',            label: 'Admin Control Panel',      icon: Sliders },
      { id: 'emergency-mgmt',         label: 'Emergency SOS Mgmt',       icon: ShieldAlert },
      { id: 'safety-risk',            label: 'Safety Risk Monitor',      icon: ShieldCheck },
      { id: 'boarding-pulse',         label: 'Boarding Pulse',           icon: Radio },
    ]
  },
  {
    title: 'Account',
    items: [
      { id: 'settings',               label: 'My Settings',              icon: Settings },
    ]
  }
];

const STUDENT_NAV = [
  {
    title: 'My Dashboard',
    items: [
      { id: 'student-dashboard',          label: 'My Home',                  icon: LayoutDashboard },
      { id: 'ai-assistant',               label: 'AI Transit Assistant',     icon: Sparkles },
    ]
  },
  {
    title: 'My Bus',
    items: [
      { id: 'student-live-tracking',      label: 'Live Bus Tracker',         icon: Navigation },
    ]
  },
  {
    title: 'My Profile',
    items: [
      { id: 'student-profile-view',       label: 'My Profile & Info',        icon: User },
      { id: 'student-boarding-prediction',label: 'My Boarding Prediction',   icon: Brain },
      { id: 'student-history',            label: 'My Boarding History',      icon: History },
    ]
  },
  {
    title: 'Communication',
    items: [
      { id: 'student-notifications',      label: 'Notifications',            icon: Bell },
      { id: 'student-feedback',           label: 'Feedback & Complaints',    icon: MessageSquare },
      { id: 'student-boarding-pulse',     label: 'Boarding Pulse',           icon: Radio },
    ]
  },
  {
    title: 'Account',
    items: [
      { id: 'settings',                   label: 'My Settings',              icon: Settings },
    ]
  }
];

const DRIVER_NAV = [
  {
    title: 'My Dashboard',
    items: [
      { id: 'driver-dashboard',       label: 'Driver Home',              icon: LayoutDashboard },
      { id: 'ai-assistant',           label: 'AI Transit Assistant',     icon: Sparkles },
    ]
  },
  {
    title: 'Operations',
    items: [
      { id: 'driver-interface',       label: 'Stop Checklist',           icon: ClipboardList },
      { id: 'driver-boarding',        label: 'Board Students (Scan)',    icon: QrCode },
      { id: 'driver-tracking',        label: 'My Route Map',             icon: Navigation },
    ]
  },
  {
    title: 'Safety',
    items: [
      { id: 'driver-emergency',       label: 'Emergency SOS',            icon: ShieldAlert },
    ]
  },
  {
    title: 'Communication',
    items: [
      { id: 'driver-notifications',   label: 'Notifications',            icon: Bell },
      { id: 'driver-feedback',        label: 'Submit Feedback',          icon: MessageSquare },
      { id: 'driver-boarding-pulse',  label: 'Boarding Forecast',        icon: Radio },
    ]
  },
  {
    title: 'Account',
    items: [
      { id: 'settings',               label: 'My Settings',              icon: Settings },
    ]
  }
];

// ─── SIDEBAR COMPONENT ───────────────────────────────────────────────────────

const Sidebar = ({ currentView, setCurrentView }) => {
  const { currentUser, setCurrentUser, sosActive } = useContext(AppContext);

  const role = currentUser?.role || 'guest';
  const navConfig =
    role === 'super_admin'        ? SUPER_ADMIN_NAV :
    role === 'admin'              ? ADMIN_NAV :
    role === 'institution_admin'  ? INSTITUTION_ADMIN_NAV :
    role === 'student'            ? STUDENT_NAV :
    role === 'driver'             ? DRIVER_NAV :
    [];

  const [collapsed, setCollapsed] = useState({});
  const toggle = (title) => setCollapsed(prev => ({ ...prev, [title]: !prev[title] }));

  const handleLogout = () => {
    setCurrentUser(null);
    setCurrentView('login');
  };

  const roleMeta = {
    super_admin:       { label: 'Super Admin',        color: 'var(--rose)',    bg: 'var(--rose-soft, #fee2e2)'    },
    admin:             { label: 'Super Admin',         color: 'var(--rose)',    bg: 'var(--rose-soft, #fee2e2)'    },
    institution_admin: { label: 'Institution Admin',  color: 'var(--violet)',  bg: 'var(--violet-soft, #ede9fe)'  },
    student:           { label: 'Student',            color: 'var(--cyan)',    bg: 'var(--cyan-soft)'             },
    driver:            { label: 'Driver',             color: 'var(--emerald)', bg: 'var(--emerald-soft)'          },
    guest:             { label: 'Guest',              color: 'var(--text-muted)', bg: 'transparent'              },
  };
  const meta = roleMeta[role] || roleMeta.guest;

  return (
    <aside className="sidebar">
      {/* Logo */}
      <div className="sidebar-logo">
        <div style={{
          width: 32, height: 32, borderRadius: 6, flexShrink: 0,
          background: 'var(--primary)',
          display: 'flex', alignItems: 'center', justifyContent: 'center',
        }}>
          <Bus size={17} color="#fff" />
        </div>
        <div style={{ flex: 1, minWidth: 0 }}>
          <div className="sidebar-logo-text">Campus Transit</div>
          {currentUser && (
            <div style={{
              fontSize: '0.66rem', fontWeight: 500,
              color: 'var(--text-muted)', marginTop: 1,
            }}>
              {meta.label}
            </div>
          )}
        </div>
        {sosActive && (
          <span className="pulse-red" style={{ width: 10, height: 10, flexShrink: 0 }} />
        )}
      </div>

      {/* Login link if not logged in */}
      {!currentUser && (
        <nav className="sidebar-nav">
          <div className="nav-category">
            <div className="nav-category-items">
              <div
                className={`nav-item ${currentView === 'login' ? 'active' : ''}`}
                onClick={() => setCurrentView('login')}
              >
                <Lock size={16} />
                <span>Login & Authentication</span>
              </div>
            </div>
          </div>
        </nav>
      )}

      {/* Role-specific nav */}
      {currentUser && (
        <nav className="sidebar-nav">
          {navConfig.map(section => (
            <div key={section.title} className="nav-category">
              <div
                className="nav-category-header"
                onClick={() => toggle(section.title)}
              >
                <span>{section.title}</span>
                {collapsed[section.title] ? <ChevronDown size={13} /> : <ChevronUp size={13} />}
              </div>

              {!collapsed[section.title] && (
                <div className="nav-category-items">
                  {section.items.map(item => {
                    const Icon = item.icon;
                    return (
                      <div
                        key={item.id}
                        className={`nav-item ${currentView === item.id ? 'active' : ''}`}
                        onClick={() => setCurrentView(item.id)}
                      >
                        <Icon size={15} />
                        <span>{item.label}</span>
                        {/* SOS badge on emergency items */}
                        {sosActive && (item.id === 'emergency-mgmt' || item.id === 'driver-emergency') && (
                          <span style={{ marginLeft: 'auto', width: 8, height: 8, borderRadius: '50%', background: 'var(--rose)', flexShrink: 0 }} className="pulse-red" />
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          ))}
        </nav>
      )}

      {/* User info + Logout */}
      {currentUser && (
        <div className="sidebar-footer">
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 10 }}>
            <div style={{ width: 30, height: 30, borderRadius: '50%', flexShrink: 0, background: 'var(--primary)', display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#fff', fontWeight: 600, fontSize: '0.8rem' }}>
              {currentUser.name.charAt(0)}
            </div>
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ fontSize: '0.82rem', fontWeight: 600, color: 'var(--text-primary)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{currentUser.name}</div>
              <div style={{ fontSize: '0.68rem', color: 'var(--text-muted)' }}>{meta.label}</div>
            </div>
          </div>
          <div style={{ display: 'flex', gap: 8 }}>
            <button
              className="btn btn-secondary"
              style={{ flex: 1, padding: '6px 8px', minHeight: 32, fontSize: '0.76rem' }}
              onClick={() => setCurrentView('settings')}
            >
              <Settings size={13} /> Settings
            </button>
            <button
              className="btn btn-secondary"
              style={{ flex: 1, padding: '6px 8px', minHeight: 32, fontSize: '0.76rem', color: 'var(--rose)' }}
              onClick={handleLogout}
            >
              <LogOut size={13} /> Sign Out
            </button>
          </div>
        </div>
      )}
    </aside>
  );
};

export default Sidebar;
