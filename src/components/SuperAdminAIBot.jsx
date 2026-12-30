import React, { useState } from 'react';
import {
  Bot, Sparkles, Send, Copy, Check, CheckCircle2,
  Building2, Bus, ShieldAlert, Cpu, Database,
  ArrowRight, RefreshCw, X, Layers, MessageSquare, AlertTriangle,
  Compass, Globe, ExternalLink,
} from 'lucide-react';
import { API_URL as API } from '../utils/config';

const QUICK_PROMPTS = [
  "Vignan's Foundation for Science, Technology & Research, Vadlamudi",
  "Indian Institute of Technology Madras, Chennai",
  "Stanford University, California",
  "Andhra University, Visakhapatnam",
  "BITS Pilani, Hyderabad Campus",
];

const BATCH_SAMPLE = `Vignan University, Guntur, Andhra Pradesh, contact: info@vignan.ac.in
SRM University, Chennai, Tamil Nadu, contact: admin@srm.edu.in
BITS Pilani Hyderabad, Hyderabad, Telangana, contact: info@hyderabad.bits-pilani.ac.in`;

const SuperAdminAIBot = ({ token, onInstitutionCreated, onClose }) => {
  const [activeTab, setActiveTab] = useState('single'); // 'single' | 'batch' | 'copilot'
  
  // Single Onboard state
  const [prompt, setPrompt] = useState('');
  const [parsing, setParsing] = useState(false);
  const [provisioning, setProvisioning] = useState(false);
  const [parsedData, setParsedData] = useState(null);
  const [provisionResult, setProvisionResult] = useState(null);
  const [includeStarterFleet, setIncludeStarterFleet] = useState(true);
  const [fleetCount, setFleetCount] = useState(3);
  const [copied, setCopied] = useState(false);

  // Batch state
  const [batchText, setBatchText] = useState(BATCH_SAMPLE);
  const [batchParsing, setBatchParsing] = useState(false);
  const [batchList, setBatchList] = useState([]);
  const [batchProgress, setBatchProgress] = useState(null);

  // Copilot chat state
  const [copilotInput, setCopilotInput] = useState('');
  const [copilotLoading, setCopilotLoading] = useState(false);
  const [chatMessages, setChatMessages] = useState([
    {
      role: 'assistant',
      content: "Hello Super Admin! I am your Autonomous Transit Platform Copilot. Ask me to audit registered colleges, generate starter fleets, or provide platform capacity analysis.",
    },
  ]);

  const authHdr = {
    Authorization: `Bearer ${token}`,
    'Content-Type': 'application/json',
  };

  // ── 1. Single Prompt AI Parse ─────────────────────────────────────────────
  const handleParsePrompt = async (textToParse) => {
    const query = textToParse || prompt;
    if (!query.trim()) return;
    setParsing(true);
    setParsedData(null);
    setProvisionResult(null);

    try {
      const res = await fetch(`${API}/institutions/ai/parse`, {
        method: 'POST',
        headers: authHdr,
        body: JSON.stringify({ prompt: query }),
      });
      const data = await res.json();
      if (res.ok && data.success) {
        setParsedData(data.data);
        if (data.data.starterFleetCount) {
          setFleetCount(data.data.starterFleetCount);
        }
      } else {
        alert(data.message || 'AI Parsing failed. Please try again.');
      }
    } catch (err) {
      alert(`Network Error: ${err.message}`);
    } finally {
      setParsing(false);
    }
  };

  // ── 2. Execute Auto-Provisioning ──────────────────────────────────────────
  const handleAutoProvision = async () => {
    if (!parsedData) return;
    setProvisioning(true);

    try {
      const payload = {
        ...parsedData,
        provisionStarterFleet: includeStarterFleet,
        starterFleetCount: fleetCount,
      };

      const res = await fetch(`${API}/institutions/ai/auto-provision`, {
        method: 'POST',
        headers: authHdr,
        body: JSON.stringify(payload),
      });
      const data = await res.json();

      if (res.ok && data.success) {
        setProvisionResult(data);
        if (onInstitutionCreated) onInstitutionCreated();
      } else {
        alert(data.message || 'Auto-provisioning failed.');
      }
    } catch (err) {
      alert(`Provisioning Error: ${err.message}`);
    } finally {
      setProvisioning(false);
    }
  };

  // ── 3. Batch AI Parse & Provision ─────────────────────────────────────────
  const handleBatchParse = async () => {
    if (!batchText.trim()) return;
    setBatchParsing(true);
    setBatchList([]);
    try {
      const res = await fetch(`${API}/institutions/ai/batch-parse`, {
        method: 'POST',
        headers: authHdr,
        body: JSON.stringify({ rawText: batchText }),
      });
      const data = await res.json();
      if (res.ok && data.success) {
        setBatchList(data.institutions || []);
      } else {
        alert(data.message || 'Batch parsing failed.');
      }
    } catch (err) {
      alert(`Batch Error: ${err.message}`);
    } finally {
      setBatchParsing(false);
    }
  };

  const handleBatchProvisionAll = async () => {
    if (batchList.length === 0) return;
    setBatchProgress({ current: 0, total: batchList.length, success: 0, errors: [] });

    for (let i = 0; i < batchList.length; i++) {
      const inst = batchList[i];
      setBatchProgress(prev => ({ ...prev, current: i + 1 }));
      try {
        const res = await fetch(`${API}/institutions/ai/auto-provision`, {
          method: 'POST',
          headers: authHdr,
          body: JSON.stringify({
            ...inst,
            provisionStarterFleet: true,
            starterFleetCount: 2,
          }),
        });
        if (res.ok) {
          setBatchProgress(prev => ({ ...prev, success: prev.success + 1 }));
        } else {
          const errData = await res.json();
          setBatchProgress(prev => ({
            ...prev,
            errors: [...prev.errors, `${inst.name}: ${errData.message}`],
          }));
        }
      } catch (err) {
        setBatchProgress(prev => ({
          ...prev,
          errors: [...prev.errors, `${inst.name}: ${err.message}`],
        }));
      }
    }

    if (onInstitutionCreated) onInstitutionCreated();
  };

  // ── 4. Copilot Chat ───────────────────────────────────────────────────────
  const handleCopilotSend = async (e) => {
    if (e) e.preventDefault();
    if (!copilotInput.trim()) return;

    const userText = copilotInput.trim();
    setCopilotInput('');
    const updatedHistory = [...chatMessages, { role: 'user', content: userText }];
    setChatMessages(updatedHistory);
    setCopilotLoading(true);

    try {
      const res = await fetch(`${API}/institutions/ai/copilot`, {
        method: 'POST',
        headers: authHdr,
        body: JSON.stringify({
          message: userText,
          history: updatedHistory,
        }),
      });
      const data = await res.json();
      if (res.ok && data.success) {
        setChatMessages(prev => [...prev, { role: 'assistant', content: data.reply }]);
      } else {
        setChatMessages(prev => [
          ...prev,
          { role: 'assistant', content: "Failed to communicate with platform copilot." },
        ]);
      }
    } catch (err) {
      setChatMessages(prev => [
        ...prev,
        { role: 'assistant', content: `Error: ${err.message}` },
      ]);
    } finally {
      setCopilotLoading(false);
    }
  };

  // Copy credentials to clipboard
  const copyCredentials = () => {
    if (!provisionResult) return;
    const { institution, admin, starterFleet } = provisionResult;
    const text = `=== SMART INSTITUTION BUS — COLLEGE CREDENTIALS ===
Institution: ${institution.name}
Portal URL: ${window.location.origin}
Admin Email: ${admin.email}
Temporary Password: ${admin.temporaryPassword}
Starter Fleet: ${starterFleet?.totalBuses || 0} buses provisioned
Status: Active (Password change required upon first login)`;

    navigator.clipboard.writeText(text);
    setCopied(true);
    setTimeout(() => setCopied(false), 3000);
  };

  return (
    <div className="glass-card" style={{
      border: '1px solid rgba(139, 92, 246, 0.4)',
      boxShadow: '0 8px 32px rgba(139, 92, 246, 0.15)',
      borderRadius: 16,
      overflow: 'hidden',
      marginBottom: 28,
      position: 'relative',
    }}>
      {/* ── Top Glow Banner & Header ── */}
      <div style={{
        background: 'linear-gradient(135deg, rgba(139,92,246,0.15) 0%, rgba(6,182,212,0.12) 100%)',
        padding: '16px 20px',
        borderBottom: '1px solid rgba(255,255,255,0.08)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        flexWrap: 'wrap',
        gap: 12,
      }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
          <div style={{
            width: 38,
            height: 38,
            borderRadius: 10,
            background: 'linear-gradient(135deg, var(--violet), var(--cyan))',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            boxShadow: '0 4px 12px rgba(139,92,246,0.4)',
          }}>
            <Bot size={22} color="#fff" />
          </div>
          <div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <h3 style={{ margin: 0, fontSize: '1.1rem', fontWeight: 800 }}>
                SuperAdmin AI Automation Bot
              </h3>
              <span style={{
                background: 'rgba(139,92,246,0.2)',
                color: 'var(--violet)',
                fontSize: '0.7rem',
                fontWeight: 800,
                padding: '2px 8px',
                borderRadius: 99,
                border: '1px solid rgba(139,92,246,0.4)',
              }}>
                AUTONOMOUS COPILOT
              </span>
            </div>
            <p style={{ margin: 0, fontSize: '0.78rem', color: 'var(--text-muted)' }}>
              Zero-effort college onboarding, GPS geocoding & starter fleet synthesizer
            </p>
          </div>
        </div>

        {/* Tabs */}
        <div style={{ display: 'flex', gap: 6, background: 'rgba(0,0,0,0.25)', padding: 4, borderRadius: 10 }}>
          <button
            onClick={() => setActiveTab('single')}
            style={{
              background: activeTab === 'single' ? 'var(--violet)' : 'transparent',
              color: activeTab === 'single' ? '#fff' : 'var(--text-muted)',
              border: 'none',
              padding: '6px 12px',
              borderRadius: 7,
              cursor: 'pointer',
              fontSize: '0.8rem',
              fontWeight: 700,
              display: 'flex',
              alignItems: 'center',
              gap: 6,
            }}
          >
            <Sparkles size={14} /> Fast AI Onboard
          </button>
          <button
            onClick={() => setActiveTab('batch')}
            style={{
              background: activeTab === 'batch' ? 'var(--violet)' : 'transparent',
              color: activeTab === 'batch' ? '#fff' : 'var(--text-muted)',
              border: 'none',
              padding: '6px 12px',
              borderRadius: 7,
              cursor: 'pointer',
              fontSize: '0.8rem',
              fontWeight: 700,
              display: 'flex',
              alignItems: 'center',
              gap: 6,
            }}
          >
            <Layers size={14} /> Batch Import
          </button>
          <button
            onClick={() => setActiveTab('copilot')}
            style={{
              background: activeTab === 'copilot' ? 'var(--violet)' : 'transparent',
              color: activeTab === 'copilot' ? '#fff' : 'var(--text-muted)',
              border: 'none',
              padding: '6px 12px',
              borderRadius: 7,
              cursor: 'pointer',
              fontSize: '0.8rem',
              fontWeight: 700,
              display: 'flex',
              alignItems: 'center',
              gap: 6,
            }}
          >
            <MessageSquare size={14} /> Platform Copilot
          </button>
          {onClose && (
            <button
              onClick={onClose}
              style={{
                background: 'transparent',
                border: 'none',
                color: 'var(--text-muted)',
                cursor: 'pointer',
                padding: '4px 8px',
              }}
            >
              <X size={16} />
            </button>
          )}
        </div>
      </div>

      {/* ── Tab 1: Single AI Prompt Onboarding ── */}
      {activeTab === 'single' && (
        <div style={{ padding: '20px 24px' }}>
          {/* Quick Prompt Presets */}
          <div style={{ marginBottom: 14 }}>
            <span style={{ fontSize: '0.75rem', fontWeight: 700, color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: '0.5px' }}>
              💡 Instant Sample Templates (Click to fill & parse):
            </span>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 8 }}>
              {QUICK_PROMPTS.map((qp, idx) => (
                <button
                  key={idx}
                  onClick={() => {
                    setPrompt(qp);
                    handleParsePrompt(qp);
                  }}
                  style={{
                    background: 'rgba(255,255,255,0.04)',
                    border: '1px solid rgba(255,255,255,0.1)',
                    color: 'var(--text-primary)',
                    padding: '5px 12px',
                    borderRadius: 8,
                    fontSize: '0.75rem',
                    cursor: 'pointer',
                    textAlign: 'left',
                    transition: 'all 0.2s ease',
                  }}
                  onMouseOver={(e) => (e.currentTarget.style.borderColor = 'var(--violet)')}
                  onMouseOut={(e) => (e.currentTarget.style.borderColor = 'rgba(255,255,255,0.1)')}
                >
                  {qp.split('.')[0]}…
                </button>
              ))}
            </div>
          </div>

          {/* Natural Language Input Box */}
          <div style={{ display: 'flex', gap: 10, marginBottom: 16 }}>
            <textarea
              className="form-input"
              rows={3}
              placeholder="E.g. Onboard IIT Hyderabad in Kandi, Sangareddy. Admin Dr. Murthy (admin@iith.ac.in). Auto-provision 4 buses for Secunderabad and Patancheru routes..."
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
              style={{ flex: 1, resize: 'vertical', fontSize: '0.88rem' }}
            />
            <button
              className="btn btn-primary"
              onClick={() => handleParsePrompt()}
              disabled={parsing || !prompt.trim()}
              style={{ minWidth: 160, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 4 }}
            >
              {parsing ? (
                <>
                  <RefreshCw size={18} className="animate-spin" />
                  <span>AI Parsing...</span>
                </>
              ) : (
                <>
                  <Sparkles size={18} />
                  <span>AI Generate & Preview</span>
                </>
              )}
            </button>
          </div>

          {/* Parsed Live Review Card */}
          {parsedData && !provisionResult && (
            <div style={{
              background: 'rgba(0,0,0,0.3)',
              border: '1px solid rgba(6, 182, 212, 0.3)',
              borderRadius: 12,
              padding: 18,
              marginTop: 16,
            }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 14, flexWrap: 'wrap', gap: 8 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <Building2 size={20} style={{ color: 'var(--cyan)' }} />
                  <span style={{ fontWeight: 800, fontSize: '1rem', color: '#fff' }}>
                    AI-Extracted Institution Blueprint
                  </span>
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                  {parsedData.liveWebData?.foundOnline && (
                    <span style={{
                      fontSize: '0.72rem',
                      background: 'rgba(16, 185, 129, 0.15)',
                      color: 'var(--emerald)',
                      padding: '3px 10px',
                      borderRadius: 99,
                      fontWeight: 800,
                      display: 'flex',
                      alignItems: 'center',
                      gap: 4,
                      border: '1px solid rgba(16, 185, 129, 0.3)',
                    }}>
                      <Globe size={12} /> Live Web Grounded
                    </span>
                  )}
                  <span style={{ fontSize: '0.72rem', background: 'rgba(6,182,212,0.15)', color: 'var(--cyan)', padding: '3px 10px', borderRadius: 99, fontWeight: 700 }}>
                    GPS Geocoded & Validated
                  </span>
                </div>
              </div>

              {/* Live Web Intelligence banner if available */}
              {parsedData.liveWebData?.foundOnline && (
                <div style={{
                  background: 'rgba(6,182,212,0.08)',
                  border: '1px solid rgba(6,182,212,0.25)',
                  borderRadius: 8,
                  padding: '8px 12px',
                  marginBottom: 14,
                  fontSize: '0.78rem',
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  flexWrap: 'wrap',
                  gap: 8,
                }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6, color: 'var(--text-secondary)' }}>
                    <Globe size={14} color="var(--cyan)" />
                    <span>
                      Verified via <strong>{parsedData.liveWebData.sources?.join(', ') || 'Live Web Data'}</strong>
                    </span>
                  </div>
                  {parsedData.liveWebData.website && (
                    <a
                      href={parsedData.liveWebData.website}
                      target="_blank"
                      rel="noreferrer"
                      style={{
                        color: 'var(--cyan)',
                        textDecoration: 'none',
                        fontWeight: 700,
                        display: 'flex',
                        alignItems: 'center',
                        gap: 4,
                        fontSize: '0.75rem',
                      }}
                    >
                      <span>{parsedData.liveWebData.domain || 'Official Website'}</span>
                      <ExternalLink size={12} />
                    </a>
                  )}
                </div>
              )}

              {/* Grid of Fields */}
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 12, fontSize: '0.82rem' }}>
                <div>
                  <span style={{ color: 'var(--text-muted)' }}>Institution Name:</span>
                  <div style={{ fontWeight: 700, color: '#fff' }}>{parsedData.name}</div>
                </div>
                <div>
                  <span style={{ color: 'var(--text-muted)' }}>Location:</span>
                  <div style={{ fontWeight: 600 }}>{parsedData.city || '—'}, {parsedData.state || '—'}</div>
                </div>
                <div>
                  <span style={{ color: 'var(--text-muted)' }}>Campus GPS Coordinates:</span>
                  <div style={{ fontWeight: 600, color: 'var(--emerald)' }}>
                    📍 {parsedData.campusLat?.toFixed(4)}, {parsedData.campusLng?.toFixed(4)}
                  </div>
                </div>
                <div>
                  <span style={{ color: 'var(--text-muted)' }}>First Admin Account:</span>
                  <div style={{ fontWeight: 700, color: 'var(--violet)' }}>
                    {parsedData.adminName} ({parsedData.adminEmail})
                  </div>
                </div>
                <div>
                  <span style={{ color: 'var(--text-muted)' }}>Generated Temp Password:</span>
                  <div style={{ fontFamily: 'monospace', fontWeight: 700, color: 'var(--amber)' }}>
                    {parsedData.adminPassword}
                  </div>
                </div>
                <div>
                  <span style={{ color: 'var(--text-muted)' }}>Official Contact:</span>
                  <div>{parsedData.contactEmail || '—'} | {parsedData.contactPhone || '—'}</div>
                </div>
                {parsedData.address && (
                  <div style={{ gridColumn: '1 / -1' }}>
                    <span style={{ color: 'var(--text-muted)' }}>Real Street Address:</span>
                    <div style={{ color: 'var(--text-primary)', fontSize: '0.78rem' }}>{parsedData.address}</div>
                  </div>
                )}
              </div>

              {/* Starter Fleet Options */}
              <div style={{ marginTop: 16, paddingTop: 14, borderTop: '1px solid rgba(255,255,255,0.08)', display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 12 }}>
                <label style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer', fontSize: '0.85rem' }}>
                  <input
                    type="checkbox"
                    checked={includeStarterFleet}
                    onChange={(e) => setIncludeStarterFleet(e.target.checked)}
                    style={{ accentColor: 'var(--violet)', width: 16, height: 16 }}
                  />
                  <span>
                    <strong>Auto-Provision Starter Fleet & Drivers</strong> (generates starter buses, accounts & route stops)
                  </span>
                </label>

                {includeStarterFleet && (
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <span style={{ fontSize: '0.8rem', color: 'var(--text-muted)' }}>Fleet Size:</span>
                    <select
                      value={fleetCount}
                      onChange={(e) => setFleetCount(parseInt(e.target.value, 10))}
                      className="form-input"
                      style={{ padding: '4px 8px', fontSize: '0.8rem', width: 90 }}
                    >
                      {[1, 2, 3, 4, 5, 6, 8, 10].map(n => (
                        <option key={n} value={n}>{n} Buses</option>
                      ))}
                    </select>
                  </div>
                )}
              </div>

              {/* Action Buttons */}
              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10, marginTop: 16 }}>
                <button
                  className="btn btn-secondary"
                  onClick={() => setParsedData(null)}
                >
                  Discard
                </button>
                <button
                  className="btn btn-primary"
                  onClick={handleAutoProvision}
                  disabled={provisioning}
                  style={{ minWidth: 200, background: 'linear-gradient(135deg, var(--violet), var(--cyan))' }}
                >
                  {provisioning ? (
                    <>
                      <RefreshCw size={16} className="animate-spin" /> Provisioning...
                    </>
                  ) : (
                    <>
                      <CheckCircle2 size={16} /> 1-Click Confirm & Provision
                    </>
                  )}
                </button>
              </div>
            </div>
          )}

          {/* Provisioning Success Credentials Card */}
          {provisionResult && (
            <div style={{
              background: 'rgba(16, 185, 129, 0.12)',
              border: '1px solid rgba(16, 185, 129, 0.4)',
              borderRadius: 12,
              padding: 20,
              marginTop: 16,
            }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 12 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <CheckCircle2 size={22} style={{ color: 'var(--emerald)' }} />
                  <h4 style={{ margin: 0, fontWeight: 800, color: 'var(--emerald)' }}>
                    Institution Successfully Auto-Provisioned!
                  </h4>
                </div>
                <button
                  className="btn btn-secondary"
                  onClick={copyCredentials}
                  style={{ fontSize: '0.8rem', padding: '6px 12px', display: 'flex', alignItems: 'center', gap: 6 }}
                >
                  {copied ? <Check size={14} color="var(--emerald)" /> : <Copy size={14} />}
                  {copied ? 'Copied Credentials!' : 'Copy Admin Credentials'}
                </button>
              </div>

              <div style={{ background: 'rgba(0,0,0,0.3)', padding: 14, borderRadius: 8, fontSize: '0.83rem', lineHeight: 1.6 }}>
                <div><strong>Institution:</strong> {provisionResult.institution.name}</div>
                <div><strong>Admin Email:</strong> <span style={{ color: 'var(--cyan)' }}>{provisionResult.admin.email}</span></div>
                <div><strong>Temporary Password:</strong> <code style={{ color: 'var(--amber)', background: 'rgba(0,0,0,0.4)', padding: '2px 6px', borderRadius: 4 }}>{provisionResult.admin.temporaryPassword}</code></div>
                <div><strong>Starter Fleet:</strong> {provisionResult.starterFleet?.totalBuses || 0} buses created with assigned drivers & route waypoints.</div>
              </div>

              <div style={{ marginTop: 14, display: 'flex', justifyContent: 'flex-end' }}>
                <button
                  className="btn btn-secondary"
                  onClick={() => {
                    setPrompt('');
                    setParsedData(null);
                    setProvisionResult(null);
                  }}
                >
                  + Onboard Another College
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* ── Tab 2: Batch AI Import ── */}
      {activeTab === 'batch' && (
        <div style={{ padding: '20px 24px' }}>
          <p style={{ margin: '0 0 10px', fontSize: '0.83rem', color: 'var(--text-muted)' }}>
            Paste a list of colleges, unstructured catalog entries, or CSV text. The AI will parse them all into structured records.
          </p>

          <textarea
            className="form-input"
            rows={5}
            value={batchText}
            onChange={(e) => setBatchText(e.target.value)}
            style={{ width: '100%', resize: 'vertical', fontSize: '0.85rem', marginBottom: 12 }}
          />

          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10 }}>
            <button
              className="btn btn-secondary"
              onClick={handleBatchParse}
              disabled={batchParsing || !batchText.trim()}
            >
              {batchParsing ? <RefreshCw size={14} className="animate-spin" /> : <Sparkles size={14} />}
              {batchParsing ? 'AI Extracting Batch...' : 'Parse Batch with AI'}
            </button>

            {batchList.length > 0 && (
              <button
                className="btn btn-primary"
                onClick={handleBatchProvisionAll}
                style={{ background: 'linear-gradient(135deg, var(--violet), var(--cyan))' }}
              >
                Provision All {batchList.length} Colleges
              </button>
            )}
          </div>

          {/* Batch Progress Bar */}
          {batchProgress && (
            <div style={{ marginTop: 16, background: 'rgba(0,0,0,0.3)', padding: 12, borderRadius: 8 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.8rem', marginBottom: 6 }}>
                <span>Provisioning Progress:</span>
                <span>{batchProgress.current} / {batchProgress.total}</span>
              </div>
              <div style={{ background: 'rgba(255,255,255,0.1)', height: 6, borderRadius: 3, overflow: 'hidden' }}>
                <div style={{
                  width: `${(batchProgress.current / batchProgress.total) * 100}%`,
                  height: '100%',
                  background: 'var(--emerald)',
                  transition: 'width 0.3s ease',
                }} />
              </div>
              {batchProgress.errors.length > 0 && (
                <div style={{ marginTop: 8, color: 'var(--rose)', fontSize: '0.75rem' }}>
                  {batchProgress.errors.map((err, i) => <div key={i}>⚠️ {err}</div>)}
                </div>
              )}
            </div>
          )}

          {/* Batch Extracted Preview Table */}
          {batchList.length > 0 && (
            <div style={{ marginTop: 16, overflowX: 'auto' }}>
              <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.8rem' }}>
                <thead>
                  <tr style={{ borderBottom: '2px solid var(--border)' }}>
                    <th style={{ textAlign: 'left', padding: '6px 10px', color: 'var(--text-muted)' }}>College Name</th>
                    <th style={{ textAlign: 'left', padding: '6px 10px', color: 'var(--text-muted)' }}>City / State</th>
                    <th style={{ textAlign: 'left', padding: '6px 10px', color: 'var(--text-muted)' }}>Admin Email</th>
                    <th style={{ textAlign: 'left', padding: '6px 10px', color: 'var(--text-muted)' }}>Temp Password</th>
                  </tr>
                </thead>
                <tbody>
                  {batchList.map((inst, i) => (
                    <tr key={i} style={{ borderBottom: '1px solid var(--border)' }}>
                      <td style={{ padding: '8px 10px', fontWeight: 700 }}>{inst.name}</td>
                      <td style={{ padding: '8px 10px' }}>{inst.city}, {inst.state}</td>
                      <td style={{ padding: '8px 10px', color: 'var(--cyan)' }}>{inst.adminEmail}</td>
                      <td style={{ padding: '8px 10px', fontFamily: 'monospace', color: 'var(--amber)' }}>{inst.adminPassword}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* ── Tab 3: Autonomous Platform Copilot ── */}
      {activeTab === 'copilot' && (
        <div style={{ padding: '20px 24px' }}>
          <div style={{
            height: 220,
            overflowY: 'auto',
            background: 'rgba(0,0,0,0.3)',
            borderRadius: 10,
            padding: 14,
            marginBottom: 12,
            display: 'flex',
            flexDirection: 'column',
            gap: 10,
          }}>
            {chatMessages.map((msg, i) => (
              <div
                key={i}
                style={{
                  alignSelf: msg.role === 'user' ? 'flex-end' : 'flex-start',
                  maxWidth: '85%',
                  background: msg.role === 'user' ? 'var(--violet)' : 'rgba(255,255,255,0.06)',
                  color: msg.role === 'user' ? '#fff' : 'var(--text-primary)',
                  padding: '8px 14px',
                  borderRadius: 12,
                  fontSize: '0.82rem',
                  lineHeight: 1.5,
                }}
              >
                {msg.content}
              </div>
            ))}
            {copilotLoading && (
              <div style={{ alignSelf: 'flex-start', color: 'var(--text-muted)', fontSize: '0.8rem', display: 'flex', alignItems: 'center', gap: 6 }}>
                <RefreshCw size={13} className="animate-spin" /> Copilot analyzing platform telemetry...
              </div>
            )}
          </div>

          <form onSubmit={handleCopilotSend} style={{ display: 'flex', gap: 8 }}>
            <input
              type="text"
              className="form-input"
              placeholder="E.g. 'Audit all registered colleges and list those with 0 buses' or 'Platform capacity summary'"
              value={copilotInput}
              onChange={(e) => setCopilotInput(e.target.value)}
              style={{ flex: 1, fontSize: '0.85rem' }}
            />
            <button
              type="submit"
              className="btn btn-primary"
              disabled={copilotLoading || !copilotInput.trim()}
              style={{ padding: '0 16px' }}
            >
              <Send size={15} />
            </button>
          </form>
        </div>
      )}
    </div>
  );
};

export default SuperAdminAIBot;
