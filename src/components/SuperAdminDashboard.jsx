import React, { useState, useEffect, useContext } from 'react';
import {
  Building2, Plus,
  RefreshCw, Trash2, Edit3,
  PauseCircle, PlayCircle, MinusCircle,
  Sparkles, Bot,
} from 'lucide-react';
import { AppContext } from '../context/AppContext';
import { API_URL as API } from '../utils/config';
import SuperAdminAIBot from './SuperAdminAIBot';

// ── Shared form fields (used in both Create and Edit modals) ──────────────────
const InstitutionFields = ({ values, onChange }) => (
  <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12, marginBottom: 16 }}>
    <div style={{ gridColumn: '1/-1' }}>
      <label className="form-label">Institution Name *</label>
      <input className="form-input" required value={values.name}
        onChange={e => onChange('name', e.target.value)} />
    </div>
    <div style={{ gridColumn: '1/-1' }}>
      <label className="form-label">Address</label>
      <input className="form-input" value={values.address}
        onChange={e => onChange('address', e.target.value)} />
    </div>
    <div>
      <label className="form-label">City</label>
      <input className="form-input" value={values.city}
        onChange={e => onChange('city', e.target.value)} />
    </div>
    <div>
      <label className="form-label">State</label>
      <input className="form-input" value={values.state}
        onChange={e => onChange('state', e.target.value)} />
    </div>
    <div>
      <label className="form-label">Contact Email</label>
      <input className="form-input" type="email" value={values.contactEmail}
        onChange={e => onChange('contactEmail', e.target.value)} />
    </div>
    <div>
      <label className="form-label">Contact Phone</label>
      <input className="form-input" value={values.contactPhone}
        onChange={e => onChange('contactPhone', e.target.value)} />
    </div>
    <div>
      <label className="form-label">Campus Lat</label>
      <input className="form-input" type="number" step="any" value={values.campusLat}
        onChange={e => onChange('campusLat', e.target.value)} />
    </div>
    <div>
      <label className="form-label">Campus Lng</label>
      <input className="form-input" type="number" step="any" value={values.campusLng}
        onChange={e => onChange('campusLng', e.target.value)} />
    </div>
    <div style={{ gridColumn: '1/-1' }}>
      <label className="form-label">Campus Name</label>
      <input className="form-input" value={values.campusName}
        onChange={e => onChange('campusName', e.target.value)} />
    </div>
  </div>
);

const EMPTY_CREATE = {
  name: '', address: '', city: '', state: '',
  contactEmail: '', contactPhone: '',
  campusLat: '', campusLng: '', campusName: 'Main Campus',
  adminName: '', adminEmail: '', adminPassword: '',
};

// ── Main component ────────────────────────────────────────────────────────────
const SuperAdminDashboard = ({ setCurrentView }) => {
  const { currentUser, triggerToast } = useContext(AppContext);
  const token = currentUser?.token;
  const authHdr = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };

  const [institutions, setInstitutions] = useState([]);
  const [loading,      setLoading]      = useState(false);
  const [showAIBot,    setShowAIBot]    = useState(true);

  // ── Create modal ──────────────────────────────────────────────────────────
  const [showCreate, setShowCreate] = useState(false);
  const [createForm, setCreateForm] = useState(EMPTY_CREATE);

  // ── Edit modal ────────────────────────────────────────────────────────────
  const [showEdit,   setShowEdit]   = useState(false);
  const [editTarget, setEditTarget] = useState(null);
  const [editForm,   setEditForm]   = useState({
    name: '', address: '', city: '', state: '',
    contactEmail: '', contactPhone: '',
    campusLat: '', campusLng: '', campusName: '',
  });
  const [editSaving, setEditSaving] = useState(false);

  // ── Fetch ─────────────────────────────────────────────────────────────────
  const fetchInstitutions = async () => {
    setLoading(true);
    try {
      const res  = await fetch(`${API}/institutions`, { headers: authHdr });
      const data = await res.json();
      if (res.ok) setInstitutions(data);
      else triggerToast(data.message || 'Could not load institutions.', 'danger');
    } catch (err) { triggerToast(`Network error: ${err.message}`, 'danger'); }
    finally { setLoading(false); }
  };

  useEffect(() => { fetchInstitutions(); }, []);

  // ── Create ────────────────────────────────────────────────────────────────
  const handleCreate = async (e) => {
    e.preventDefault();
    try {
      const body = {
        ...createForm,
        campusLat: createForm.campusLat ? parseFloat(createForm.campusLat) : null,
        campusLng: createForm.campusLng ? parseFloat(createForm.campusLng) : null,
      };
      const res  = await fetch(`${API}/institutions`, {
        method: 'POST', headers: authHdr, body: JSON.stringify(body),
      });
      const data = await res.json();
      if (!res.ok) { triggerToast(data.message || 'Could not create.', 'danger'); return; }
      triggerToast(`"${data.institution.name}" created! Admin: ${data.admin.email}`, 'success');
      setShowCreate(false);
      setCreateForm(EMPTY_CREATE);
      fetchInstitutions();
    } catch (err) { triggerToast(`Network error: ${err.message}`, 'danger'); }
  };

  // ── Open edit ─────────────────────────────────────────────────────────────
  const openEdit = (inst) => {
    setEditTarget(inst);
    setEditForm({
      name:         inst.name         || '',
      address:      inst.address      || '',
      city:         inst.city         || '',
      state:        inst.state        || '',
      contactEmail: inst.contactEmail || '',
      contactPhone: inst.contactPhone || '',
      campusLat:    inst.campusLat    ?? '',
      campusLng:    inst.campusLng    ?? '',
      campusName:   inst.campusName   || 'Main Campus',
    });
    setShowEdit(true);
  };

  // ── Save edit ─────────────────────────────────────────────────────────────
  const handleEditSave = async (e) => {
    e.preventDefault();
    if (!editTarget) return;
    setEditSaving(true);
    try {
      const body = {
        ...editForm,
        campusLat: editForm.campusLat !== '' ? parseFloat(editForm.campusLat) : null,
        campusLng: editForm.campusLng !== '' ? parseFloat(editForm.campusLng) : null,
      };
      const res  = await fetch(`${API}/institutions/${editTarget._id}`, {
        method: 'PUT', headers: authHdr, body: JSON.stringify(body),
      });
      const data = await res.json();
      if (!res.ok) { triggerToast(data.message || 'Could not update.', 'danger'); return; }
      triggerToast(`"${data.name}" updated.`, 'success');
      setShowEdit(false);
      setEditTarget(null);
      fetchInstitutions();
    } catch (err) { triggerToast(`Network error: ${err.message}`, 'danger'); }
    finally { setEditSaving(false); }
  };

  // ── 3-state status cycle: active → inactive → suspended → active ──────────
  const cycleStatus = async (inst) => {
    const next   = inst.status === 'active' ? 'inactive' : inst.status === 'inactive' ? 'suspended' : 'active';
    const labels = { active: '✅ Active', inactive: '⏸ Inactive', suspended: '🚫 Suspended' };
    if (!window.confirm(`Change "${inst.name}" to: ${labels[next]}?`)) return;
    try {
      const res  = await fetch(`${API}/institutions/${inst._id}/status`, {
        method: 'PUT', headers: authHdr, body: JSON.stringify({ status: next }),
      });
      const data = await res.json();
      if (!res.ok) { triggerToast(data.message || 'Could not update status.', 'danger'); return; }
      triggerToast(`"${inst.name}" is now ${next}.`, 'success');
      fetchInstitutions();
    } catch (err) { triggerToast(`Network error: ${err.message}`, 'danger'); }
  };

  // ── Delete ────────────────────────────────────────────────────────────────
  const deleteInst = async (inst) => {
    if (!window.confirm(`Permanently delete "${inst.name}"? This cannot be undone.`)) return;
    try {
      const res  = await fetch(`${API}/institutions/${inst._id}`, {
        method: 'DELETE', headers: authHdr,
      });
      const data = await res.json();
      if (!res.ok) { triggerToast(data.message || 'Could not delete.', 'danger'); return; }
      triggerToast(data.message, 'success');
      fetchInstitutions();
    } catch (err) { triggerToast(`Network error: ${err.message}`, 'danger'); }
  };

  // ── Helpers ───────────────────────────────────────────────────────────────
  const statusBadge = (status) => {
    const cfg = {
      active:    { color: 'var(--emerald)', label: 'Active'    },
      inactive:  { color: 'var(--amber)',   label: 'Inactive'  },
      suspended: { color: 'var(--rose)',    label: 'Suspended' },
    };
    const { color, label } = cfg[status] || { color: 'var(--text-muted)', label: status };
    return (
      <span style={{
        background: `${color}22`, color,
        padding: '2px 10px', borderRadius: 99, fontSize: '0.72rem',
        fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.4px',
      }}>
        {label}
      </span>
    );
  };

  const cycleBtn = (inst) => {
    const cfg = {
      active:    { icon: <PauseCircle size={15} />,  color: 'var(--amber)',   title: 'Set Inactive'  },
      inactive:  { icon: <MinusCircle size={15} />,  color: 'var(--rose)',    title: 'Set Suspended' },
      suspended: { icon: <PlayCircle  size={15} />,  color: 'var(--emerald)', title: 'Re-activate'   },
    };
    const { icon, color, title } = cfg[inst.status] || cfg.active;
    return (
      <button title={title} onClick={() => cycleStatus(inst)}
        style={{ background: 'none', border: 'none', cursor: 'pointer', color, padding: 4 }}>
        {icon}
      </button>
    );
  };

  // ── Render ────────────────────────────────────────────────────────────────
  return (
    <div className="view-container">

      {/* Header */}
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 24, flexWrap: 'wrap', gap: 12 }}>
        <div>
          <h2 style={{ margin: 0, fontSize: '1.4rem', fontWeight: 800, display: 'flex', alignItems: 'center', gap: 8 }}>
            <Building2 size={22} style={{ color: 'var(--violet)' }} />
            Super Admin — Institutions
          </h2>
          <p style={{ margin: '4px 0 0', color: 'var(--text-muted)', fontSize: '0.85rem' }}>
            Manage all registered institutions on the platform
          </p>
        </div>
        <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
          <button
            className={`btn ${showAIBot ? 'btn-primary' : 'btn-secondary'}`}
            onClick={() => setShowAIBot(!showAIBot)}
            style={{
              background: showAIBot
                ? 'linear-gradient(135deg, var(--violet), var(--cyan))'
                : undefined,
              border: showAIBot ? 'none' : undefined,
              display: 'flex',
              alignItems: 'center',
              gap: 6,
            }}
          >
            <Bot size={16} />
            <span>{showAIBot ? 'Hide AI Bot' : 'AI Automation Bot'}</span>
            <Sparkles size={13} style={{ color: 'var(--amber)' }} />
          </button>
          <button className="btn btn-secondary" onClick={fetchInstitutions} disabled={loading}>
            <RefreshCw size={15} className={loading ? 'animate-spin' : ''} /> Refresh
          </button>
          <button className="btn btn-primary" onClick={() => { setCreateForm(EMPTY_CREATE); setShowCreate(true); }}>
            <Plus size={15} /> Add Manual
          </button>
        </div>
      </div>

      {/* ── Autonomous SuperAdmin AI Bot ── */}
      {showAIBot && (
        <SuperAdminAIBot
          token={token}
          onInstitutionCreated={fetchInstitutions}
          onClose={() => setShowAIBot(false)}
        />
      )}

      {/* Stats */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(150px,1fr))', gap: 14, marginBottom: 24 }}>
        {[
          { label: 'Total',       value: institutions.length,                                       color: 'var(--violet)'  },
          { label: 'Active',      value: institutions.filter(i => i.status === 'active').length,    color: 'var(--emerald)' },
          { label: 'Inactive',    value: institutions.filter(i => i.status === 'inactive').length,  color: 'var(--amber)'   },
          { label: 'Suspended',   value: institutions.filter(i => i.status === 'suspended').length, color: 'var(--rose)'    },
          { label: 'Total Buses', value: institutions.reduce((s, i) => s + (i.busCount || 0), 0),   color: 'var(--cyan)'    },
        ].map(card => (
          <div key={card.label} className="glass-card"
            style={{ borderTop: `3px solid ${card.color}`, padding: '16px 20px' }}>
            <div style={{ fontSize: '1.6rem', fontWeight: 800, color: card.color }}>{card.value}</div>
            <div style={{ fontSize: '0.78rem', color: 'var(--text-muted)', marginTop: 2 }}>{card.label}</div>
          </div>
        ))}
      </div>

      {/* Table */}
      <div className="glass-card">
        {loading ? (
          <div style={{ textAlign: 'center', padding: 40, color: 'var(--text-muted)' }}>
            <RefreshCw size={20} className="animate-spin"
              style={{ display: 'block', margin: '0 auto 8px', opacity: 0.4 }} />
            Loading…
          </div>
        ) : institutions.length === 0 ? (
          <div style={{ textAlign: 'center', padding: 40, color: 'var(--text-muted)' }}>
            No institutions yet. Click "Add Institution" to create one.
          </div>
        ) : (
          <div style={{ overflowX: 'auto' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.85rem' }}>
              <thead>
                <tr style={{ borderBottom: '2px solid var(--border)' }}>
                  {['Institution', 'City', 'Buses', 'Students', 'Admins', 'Status', 'Actions'].map(h => (
                    <th key={h} style={{ textAlign: 'left', padding: '8px 12px', fontWeight: 700, color: 'var(--text-muted)', fontSize: '0.75rem', textTransform: 'uppercase' }}>
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {institutions.map(inst => (
                  <tr key={inst._id} style={{ borderBottom: '1px solid var(--border)' }}>
                    <td style={{ padding: '10px 12px' }}>
                      <div style={{ fontWeight: 700 }}>{inst.name}</div>
                      <div style={{ fontSize: '0.72rem', color: 'var(--text-muted)' }}>{inst.contactEmail || '—'}</div>
                    </td>
                    <td style={{ padding: '10px 12px', color: 'var(--text-muted)' }}>{inst.city || '—'}</td>
                    <td style={{ padding: '10px 12px' }}>
                      <span style={{ fontWeight: 700, color: 'var(--cyan)' }}>{inst.busCount ?? 0}</span>
                    </td>
                    <td style={{ padding: '10px 12px' }}>
                      <span style={{ fontWeight: 700, color: 'var(--violet)' }}>{inst.studentCount ?? 0}</span>
                    </td>
                    <td style={{ padding: '10px 12px', color: 'var(--text-muted)' }}>{inst.adminCount ?? 0}</td>
                    <td style={{ padding: '10px 12px' }}>{statusBadge(inst.status)}</td>
                    <td style={{ padding: '10px 12px' }}>
                      <div style={{ display: 'flex', gap: 4 }}>
                        <button title="Edit" onClick={() => openEdit(inst)}
                          style={{ background: 'none', border: 'none', cursor: 'pointer', color: 'var(--primary)', padding: 4 }}>
                          <Edit3 size={15} />
                        </button>
                        {cycleBtn(inst)}
                        <button title="Delete" onClick={() => deleteInst(inst)}
                          style={{ background: 'none', border: 'none', cursor: 'pointer', color: 'var(--rose)', padding: 4 }}>
                          <Trash2 size={15} />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* ══ Create Modal ══ */}
      {showCreate && (
        <div style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.55)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 1000 }}>
          <div className="glass-card" style={{ width: '100%', maxWidth: 580, maxHeight: '90vh', overflowY: 'auto' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 20 }}>
              <h3 style={{ margin: 0, fontWeight: 800 }}>Add New Institution</h3>
              <button onClick={() => setShowCreate(false)}
                style={{ background: 'none', border: 'none', cursor: 'pointer', color: 'var(--text-muted)', fontSize: 22 }}>×</button>
            </div>
            <form onSubmit={handleCreate}>
              <InstitutionFields values={createForm} onChange={(k, v) => setCreateForm(f => ({ ...f, [k]: v }))} />

              <div style={{ borderTop: '1px solid var(--border)', paddingTop: 16, marginBottom: 16 }}>
                <p style={{ margin: '0 0 12px', fontWeight: 700, fontSize: '0.85rem' }}>Institution Admin Account</p>
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
                  <div style={{ gridColumn: '1/-1' }}>
                    <label className="form-label">Admin Name *</label>
                    <input className="form-input" required value={createForm.adminName}
                      onChange={e => setCreateForm(f => ({ ...f, adminName: e.target.value }))} />
                  </div>
                  <div>
                    <label className="form-label">Admin Email *</label>
                    <input className="form-input" type="email" required value={createForm.adminEmail}
                      onChange={e => setCreateForm(f => ({ ...f, adminEmail: e.target.value }))} />
                  </div>
                  <div>
                    <label className="form-label">Temp Password *</label>
                    <input className="form-input" required value={createForm.adminPassword}
                      onChange={e => setCreateForm(f => ({ ...f, adminPassword: e.target.value }))} />
                  </div>
                </div>
              </div>

              <div style={{ display: 'flex', gap: 10, justifyContent: 'flex-end' }}>
                <button type="button" className="btn btn-secondary" onClick={() => setShowCreate(false)}>Cancel</button>
                <button type="submit" className="btn btn-primary">Create Institution</button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ══ Edit Modal ══ */}
      {showEdit && editTarget && (
        <div style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.55)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 1000 }}>
          <div className="glass-card" style={{ width: '100%', maxWidth: 580, maxHeight: '90vh', overflowY: 'auto' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 20 }}>
              <div>
                <h3 style={{ margin: 0, fontWeight: 800 }}>Edit Institution</h3>
                <p style={{ margin: '4px 0 0', fontSize: '0.78rem', color: 'var(--text-muted)' }}>{editTarget.name}</p>
              </div>
              <button onClick={() => setShowEdit(false)}
                style={{ background: 'none', border: 'none', cursor: 'pointer', color: 'var(--text-muted)', fontSize: 22 }}>×</button>
            </div>
            <form onSubmit={handleEditSave}>
              <InstitutionFields values={editForm} onChange={(k, v) => setEditForm(f => ({ ...f, [k]: v }))} />
              <div style={{ display: 'flex', gap: 10, justifyContent: 'flex-end' }}>
                <button type="button" className="btn btn-secondary" onClick={() => setShowEdit(false)}>Cancel</button>
                <button type="submit" className="btn btn-primary" disabled={editSaving}>
                  {editSaving
                    ? <><RefreshCw size={13} className="animate-spin" /> Saving…</>
                    : 'Save Changes'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

    </div>
  );
};

export default SuperAdminDashboard;
