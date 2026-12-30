import React, { useState, useEffect, useRef } from 'react';

/**
 * StudentBusBoardingScene  —  v3  (polished)
 *
 * A fully self-contained animated SVG illustration of a smart institution bus
 * at a campus stop. No external images, no dependencies beyond React.
 *
 * Props
 * ─────
 * isLoggingIn  {boolean}  triggers boarding sequence (walk → tap → board → drive)
 * activeRole   {string}   'student' | 'driver' | 'admin' — tweaks text labels
 */
const StudentBusBoardingScene = ({ isLoggingIn = false, activeRole = 'student' }) => {
  const [stage,       setStage]       = useState('idle');  // idle | walking | scanning | boarded | driving
  const [rfidFlash,   setRfidFlash]   = useState(false);
  const [busX,        setBusX]        = useState(0);
  const [studentX,    setStudentX]    = useState(0);
  const [tick,        setTick]        = useState(0);       // drives wheel rotation + road dashes
  const rafRef = useRef(null);
  const startRef = useRef(null);

  // ── Idle pulse every 3.5 s ───────────────────────────────────────────────
  useEffect(() => {
    if (isLoggingIn) return;
    setStage('idle');
    setBusX(0);
    setStudentX(0);
    const id = setInterval(() => {
      setRfidFlash(true);
      setTimeout(() => setRfidFlash(false), 900);
    }, 3500);
    return () => clearInterval(id);
  }, [isLoggingIn]);

  // ── Login boarding sequence ──────────────────────────────────────────────
  useEffect(() => {
    if (!isLoggingIn) return;
    setStage('walking');
    setStudentX(0);

    const t1 = setTimeout(() => { setStage('scanning'); setRfidFlash(true); }, 400);
    const t2 = setTimeout(() => { setRfidFlash(false); setStage('boarded'); }, 1100);
    const t3 = setTimeout(() => { setStage('driving'); }, 1800);

    return () => { clearTimeout(t1); clearTimeout(t2); clearTimeout(t3); };
  }, [isLoggingIn]);

  // ── Animate road tick (wheel roll + dashes) ──────────────────────────────
  useEffect(() => {
    if (stage !== 'driving') { setTick(0); return; }
    let prev = performance.now();
    const loop = (now) => {
      setTick(t => t + (now - prev) * 0.12);
      prev = now;
      rafRef.current = requestAnimationFrame(loop);
    };
    rafRef.current = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(rafRef.current);
  }, [stage]);

  // ── Derived values ───────────────────────────────────────────────────────
  const busOffset    = stage === 'driving' ? Math.min(tick * 0.6, 60) : 0;
  const wheelDeg     = stage === 'driving' ? (tick * 2.2) % 360 : 0;
  const doorsOpen    = stage === 'scanning' || stage === 'boarded';
  const studentVisible = stage !== 'boarded' && stage !== 'driving';
  const studentOffset  = stage === 'scanning' ? 56 : stage === 'walking' ? 10 : 0;

  // Road dash animation offset
  const dashOffset = stage === 'driving' ? -(tick * 1.4) % 60 : 0;

  // Status text
  const statusText = isLoggingIn
    ? (stage === 'walking'  ? 'Approaching stop…'
     : stage === 'scanning' ? 'RFID verified — boarding'
     : stage === 'boarded'  ? 'Student boarded!'
     :                        'Bus departing…')
    : activeRole === 'driver' ? 'Driver Login — Start Route'
    : activeRole === 'admin'  ? 'Admin Dashboard — Live Fleet'
    : 'Smart RFID Boarding Gate · Ready to Tap';

  const rfidText = rfidFlash
    ? '✓ PASS VERIFIED'
    : stage === 'driving' ? 'DEPARTING'
    : 'TAP CARD / SIGN IN';

  return (
    <div style={{
      width: '100%',
      position: 'relative',
      borderRadius: 20,
      overflow: 'hidden',
      background: 'linear-gradient(175deg, #0d1424 0%, #1a1250 55%, #0d1424 100%)',
      border: '1px solid rgba(99,102,241,0.35)',
      boxShadow: '0 16px 48px rgba(0,0,0,0.5), inset 0 1px 0 rgba(255,255,255,0.06)',
      userSelect: 'none',
    }}>

      {/* ── HUD top bar ─────────────────────────────────────────────────── */}
      <div style={{
        display: 'flex', alignItems: 'center', justifyContent: 'space-between',
        padding: '10px 14px 0',
        fontFamily: '"Outfit", "Inter", sans-serif',
      }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 7 }}>
          {/* Live dot */}
          <span style={{
            width: 8, height: 8, borderRadius: '50%', display: 'inline-block', flexShrink: 0,
            background: rfidFlash || isLoggingIn ? '#10b981' : '#06b6d4',
            boxShadow: rfidFlash || isLoggingIn ? '0 0 10px #10b981, 0 0 20px #10b98166' : '0 0 8px #06b6d4',
            transition: 'all 0.3s',
          }} />
          <span style={{ fontSize: '0.68rem', fontWeight: 800, color: '#f1f5f9', letterSpacing: '0.7px', textTransform: 'uppercase' }}>
            {isLoggingIn ? '⚡ BOARDING IN PROGRESS' : 'LIVE CAMPUS TRANSIT GATE'}
          </span>
        </div>
        <div style={{
          background: 'rgba(99,102,241,0.18)',
          border: '1px solid rgba(99,102,241,0.45)',
          borderRadius: 99, padding: '3px 10px',
          fontSize: '0.6rem', fontWeight: 800, color: '#a5b4fc', letterSpacing: '0.4px',
        }}>
          STOP #04 · MAIN CAMPUS
        </div>
      </div>

      {/* ── SVG Scene ───────────────────────────────────────────────────── */}
      <svg
        viewBox="0 0 500 190"
        style={{ display: 'block', width: '100%' }}
        xmlns="http://www.w3.org/2000/svg"
      >
        <defs>
          {/* Sky gradient */}
          <linearGradient id="sky" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%"   stopColor="#0d1424" />
            <stop offset="100%" stopColor="#1e1b4b" />
          </linearGradient>
          {/* Bus body */}
          <linearGradient id="busBody" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%"   stopColor="#4f46e5" />
            <stop offset="55%"  stopColor="#3730a3" />
            <stop offset="100%" stopColor="#1e1b4b" />
          </linearGradient>
          {/* Bus roof */}
          <linearGradient id="busRoof" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%"   stopColor="#818cf8" />
            <stop offset="100%" stopColor="#4f46e5" />
          </linearGradient>
          {/* Window */}
          <linearGradient id="win" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%"   stopColor="#38bdf8" stopOpacity="0.75" />
            <stop offset="100%" stopColor="#0369a1" stopOpacity="0.5"  />
          </linearGradient>
          {/* Headlight beam */}
          <linearGradient id="beam" x1="0" y1="0" x2="1" y2="0">
            <stop offset="0%"   stopColor="#fef08a" stopOpacity="0.65" />
            <stop offset="100%" stopColor="#fef08a" stopOpacity="0"    />
          </linearGradient>
          {/* Road */}
          <linearGradient id="road" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%"   stopColor="#1e293b" />
            <stop offset="100%" stopColor="#0f172a" />
          </linearGradient>
          {/* Shelter roof */}
          <linearGradient id="shelterRoof" x1="0" y1="0" x2="1" y2="0">
            <stop offset="0%"   stopColor="#06b6d4" />
            <stop offset="100%" stopColor="#6366f1" />
          </linearGradient>
          {/* Glow filter */}
          <filter id="glow" x="-30%" y="-30%" width="160%" height="160%">
            <feGaussianBlur stdDeviation="2.5" result="b" />
            <feMerge><feMergeNode in="b" /><feMergeNode in="SourceGraphic" /></feMerge>
          </filter>
          {/* Soft shadow */}
          <filter id="shadow" x="-10%" y="-10%" width="120%" height="140%">
            <feDropShadow dx="0" dy="3" stdDeviation="4" floodColor="#000" floodOpacity="0.5" />
          </filter>
          {/* RFID pulse animation */}
          <style>{`
            @keyframes rfidRing {
              0%   { r:6;  opacity:0.9; }
              100% { r:22; opacity:0;   }
            }
            @keyframes smokeDrift {
              0%   { transform: translate(0,0)  scale(1);   opacity:0.55; }
              100% { transform: translate(-28px,-18px) scale(2); opacity:0;   }
            }
            @keyframes bobY {
              0%,100% { transform: translateY(0px);  }
              50%      { transform: translateY(-2px); }
            }
            @keyframes walkLegs {
              0%,100% { transform: rotate(-14deg); }
              50%      { transform: rotate(14deg); }
            }
            @keyframes dashMove {
              from { stroke-dashoffset: 0; }
              to   { stroke-dashoffset: -60; }
            }
          `}</style>
        </defs>

        {/* ── Sky background ── */}
        <rect width="500" height="145" fill="url(#sky)" />

        {/* ── Stars ── */}
        {[[40,18],[90,10],[140,25],[210,8],[290,20],[360,12],[430,22],[470,9]].map(([x,y],i) => (
          <circle key={i} cx={x} cy={y} r="0.9" fill="#e2e8f0" opacity={0.4 + (i%3)*0.15} />
        ))}

        {/* ── Background campus building silhouette ── */}
        <g opacity="0.18">
          <rect x="380" y="68" width="50" height="77" fill="#6366f1" />
          <rect x="386" y="75" width="10" height="10" fill="#38bdf8" opacity="0.7" />
          <rect x="400" y="75" width="10" height="10" fill="#38bdf8" opacity="0.7" />
          <rect x="386" y="90" width="10" height="10" fill="#38bdf8" opacity="0.5" />
          <rect x="400" y="90" width="10" height="10" fill="#38bdf8" opacity="0.5" />
          <rect x="395" y="58" width="4" height="12" fill="#818cf8" />
          <circle cx="397" cy="57" r="2" fill="#f59e0b" filter="url(#glow)" />
          <rect x="430" y="82" width="36" height="63" fill="#4f46e5" />
          <rect x="438" y="90" width="8" height="8"  fill="#38bdf8" opacity="0.6" />
          <rect x="450" y="90" width="8" height="8"  fill="#38bdf8" opacity="0.6" />
        </g>

        {/* ── Trees ── */}
        <ellipse cx="460" cy="108" rx="22" ry="30" fill="#064e3b" opacity="0.6" />
        <ellipse cx="478" cy="116" rx="16" ry="23" fill="#065f46" opacity="0.55" />
        <rect x="457" y="128" width="5" height="17" fill="#422006" opacity="0.6" />

        {/* ── Streetlamp ── */}
        <rect x="122" y="58" width="3" height="87" fill="#475569" />
        <path d="M 121 58 Q 122 44 136 48" fill="none" stroke="#475569" strokeWidth="2.5" strokeLinecap="round" />
        <circle cx="136" cy="49" r="5" fill="#fef08a" filter="url(#glow)" />
        <polygon points="136,49 112,145 162,145" fill="rgba(254,240,138,0.07)" />

        {/* ── Bus shelter ── */}
        <g>
          {/* Roof */}
          <path d="M 4 56 L 108 56 L 114 62 L 0 62 Z" fill="url(#shelterRoof)" />
          {/* Roof highlight */}
          <line x1="4" y1="56" x2="108" y2="56" stroke="rgba(255,255,255,0.3)" strokeWidth="1" />
          {/* Back wall (tinted glass) */}
          <rect x="8" y="62" width="98" height="83" rx="2"
            fill="rgba(56,189,248,0.06)" stroke="rgba(56,189,248,0.25)" strokeWidth="1" />
          {/* Side pillars */}
          <rect x="8"   y="62" width="4" height="83" rx="1" fill="#334155" />
          <rect x="102" y="62" width="4" height="83" rx="1" fill="#334155" />
          {/* Bench */}
          <rect x="18" y="118" width="50" height="6" rx="2" fill="#1e293b" stroke="#475569" strokeWidth="0.8" />
          <rect x="22" y="124" width="4"  height="21" rx="1" fill="#334155" />
          <rect x="58" y="124" width="4"  height="21" rx="1" fill="#334155" />
          {/* LED departure board */}
          <rect x="16" y="70" width="78" height="22" rx="4" fill="#020617" stroke="#06b6d4" strokeWidth="1" />
          <rect x="17" y="71" width="76" height="20" rx="3" fill="rgba(6,182,212,0.07)" />
          <text x="55" y="81" fill="#22d3ee" fontSize="6" fontWeight="900" fontFamily="monospace" textAnchor="middle" letterSpacing="0.3">
            BUS 04 · ON TIME
          </text>
          <text x="55" y="89" fill="#4ade80" fontSize="5.5" fontWeight="700" fontFamily="monospace" textAnchor="middle">
            ETA: 07:45 AM
          </text>
        </g>

        {/* ── Road ── */}
        <rect x="0" y="145" width="500" height="45" fill="url(#road)" />
        {/* Curb line with glow */}
        <line x1="0" y1="145" x2="500" y2="145" stroke="#6366f1" strokeWidth="1.5" opacity="0.5" />
        <line x1="0" y1="147" x2="500" y2="147" stroke="#1e293b" strokeWidth="2" />
        {/* Road surface highlight */}
        <rect x="0" y="145" width="500" height="4" fill="rgba(255,255,255,0.03)" />

        {/* Road centre dashes (animated when driving) */}
        {[0,60,120,180,240,300,360,420,480].map((x,i) => (
          <line
            key={i}
            x1={x + dashOffset} y1="167"
            x2={x + 36 + dashOffset} y2="167"
            stroke="#e2e8f0" strokeWidth="2.5" strokeLinecap="round"
            strokeOpacity="0.5"
            style={stage === 'driving' ? {
              animation: 'none',
              transition: 'none',
            } : {}}
          />
        ))}

        {/* ── BUS GROUP ── */}
        <g transform={`translate(${busOffset}, 0)`} filter="url(#shadow)">

          {/* Headlight beam */}
          <polygon
            points="438,109 500,88 500,142 438,120"
            fill="url(#beam)"
            opacity={stage === 'driving' ? 0.9 : 0.5}
          />

          {/* Bus undercarriage / floor shadow */}
          <ellipse cx="300" cy="145" rx="155" ry="6" fill="rgba(0,0,0,0.6)" />

          {/* ── Bus body ── */}
          <rect x="148" y="48" width="295" height="90" rx="14" fill="url(#busBody)" />

          {/* Body top highlight stripe */}
          <rect x="162" y="48" width="267" height="6" rx="3"
            fill="rgba(255,255,255,0.08)" />

          {/* ── Roof fairing ── */}
          <path d="M 162 48 Q 230 36 408 36 Q 440 36 443 48 L 148 48 Z"
            fill="url(#busRoof)" />
          {/* Roof edge highlight */}
          <line x1="162" y1="36" x2="408" y2="36"
            stroke="rgba(255,255,255,0.15)" strokeWidth="1" />

          {/* AC unit on roof */}
          <rect x="238" y="30" width="68" height="8" rx="3" fill="#94a3b8" />
          <rect x="242" y="27" width="60" height="4" rx="2" fill="#cbd5e1" />
          {/* GPS antenna */}
          <line x1="348" y1="30" x2="348" y2="36" stroke="#94a3b8" strokeWidth="1.5" />
          <circle cx="348" cy="29" r="3.5" fill="#06b6d4" filter="url(#glow)" />
          {/* WiFi dome on roof */}
          <ellipse cx="260" cy="31" rx="8" ry="3" fill="rgba(99,102,241,0.3)" stroke="#6366f1" strokeWidth="0.8" />

          {/* ── Route signboard (top of bus) ── */}
          <rect x="310" y="51" width="104" height="14" rx="3.5" fill="#04040f" stroke="#f59e0b" strokeWidth="1" />
          <rect x="311" y="52" width="102" height="12" rx="3" fill="rgba(245,158,11,0.07)" />
          <text x="362" y="61" fill="#fbbf24" fontSize="7" fontWeight="900"
            fontFamily="monospace" textAnchor="middle" letterSpacing="0.6">
            CAMPUS EXPRESS · 04
          </text>

          {/* ── Windshield ── */}
          <path d="M 420 68 L 440 72 L 440 112 L 420 108 Z"
            fill="url(#win)" stroke="#38bdf8" strokeWidth="0.8" rx="2" />
          {/* Windshield glare */}
          <path d="M 422 70 L 435 73 L 432 76 L 420 73 Z" fill="rgba(255,255,255,0.12)" />

          {/* ── Passenger windows ── */}
          {[348,284,220].map((x, i) => (
            <g key={i}>
              <rect x={x} y="66" width="58" height="36" rx="5"
                fill="url(#win)" stroke="#38bdf8" strokeWidth="0.8" />
              {/* window glare */}
              <rect x={x+2} y="68" width="30" height="6" rx="2"
                fill="rgba(255,255,255,0.1)" />
              {/* Passenger silhouette */}
              <circle cx={x+29} cy={78} r="6" fill="#1e1b4b" />
              <path d={`M ${x+21} 92 Q ${x+29} 85 ${x+37} 92`} fill="#1e1b4b" />
              {/* Seat headrest */}
              <rect x={x+22} y="82" width="14" height="4" rx="2" fill="#312e81" />
            </g>
          ))}

          {/* Driver silhouette in windshield */}
          <circle cx="430" cy="82" r="6.5" fill="#1e1b4b" />
          <path d="M 422 98 Q 430 90 438 98" fill="#1e1b4b" />

          {/* ── Side accent stripe ── */}
          <rect x="150" y="108" width="295" height="4"
            fill="url(#shelterRoof)" opacity="0.7" rx="1" />
          {/* Sub-stripe */}
          <rect x="150" y="113" width="295" height="1.5" fill="rgba(16,185,129,0.4)" />

          {/* AI label text */}
          <text x="300" y="124" fill="rgba(224,231,255,0.65)" fontSize="6.5"
            fontWeight="800" fontFamily="sans-serif" textAnchor="middle" letterSpacing="1.2">
            AI SMART FLEET  ·  CONNECTED GPS
          </text>

          {/* ── Entrance doors ── */}
          <g>
            {/* Door frame */}
            <rect x="160" y="62" width="52" height="76" rx="4"
              fill="#0f172a" stroke="#6366f1" strokeWidth="1.2" />
            {/* Inner door recess */}
            <rect x="162" y="64" width="48" height="72" rx="3" fill="#0a0e1a" />

            {/* Left door leaf */}
            <rect
              x={doorsOpen ? 162 : 163}
              y="65"
              width={doorsOpen ? 22 : 11}
              height="70"
              rx="2"
              fill="url(#win)"
              stroke="#818cf8"
              strokeWidth="0.8"
              style={{ transition: 'all 0.45s cubic-bezier(0.4,0,0.2,1)' }}
            />
            {/* Left door handle */}
            <rect
              x={doorsOpen ? 182 : 171}
              y="97"
              width="2" height="8" rx="1"
              fill="#c7d2fe"
              style={{ transition: 'all 0.45s ease' }}
            />

            {/* Right door leaf */}
            <rect
              x={doorsOpen ? 184 : 198}
              y="65"
              width={doorsOpen ? 24 : 11}
              height="70"
              rx="2"
              fill="url(#win)"
              stroke="#818cf8"
              strokeWidth="0.8"
              style={{ transition: 'all 0.45s cubic-bezier(0.4,0,0.2,1)' }}
            />
            {/* Right door handle */}
            <rect
              x={doorsOpen ? 184 : 200}
              y="97"
              width="2" height="8" rx="1"
              fill="#c7d2fe"
              style={{ transition: 'all 0.45s ease' }}
            />

            {/* Door bottom step */}
            <rect x="160" y="136" width="52" height="5" rx="1" fill="#334155" />
            <rect x="164" y="137" width="44" height="2" rx="1" fill="rgba(255,255,255,0.1)" />
          </g>

          {/* ── RFID scanner pole ── */}
          <rect x="207" y="80" width="4" height="58" rx="1" fill="#1e293b" />
          <rect x="204" y="76" width="10" height="14" rx="3"
            fill={rfidFlash ? '#10b981' : '#06b6d4'}
            filter="url(#glow)"
            style={{ transition: 'fill 0.2s' }}
          />
          {/* Scanner screen */}
          <rect x="205" y="77" width="8" height="6" rx="2" fill="rgba(0,0,0,0.5)" />
          <text x="209" y="82" fill={rfidFlash ? '#6ee7b7' : '#38bdf8'}
            fontSize="3.5" fontFamily="monospace" textAnchor="middle" fontWeight="900">
            {rfidFlash ? 'OK' : 'TAP'}
          </text>

          {/* RFID pulse rings */}
          {rfidFlash && (
            <>
              <circle cx="209" cy="83" r="6" fill="none" stroke="#10b981" strokeWidth="1.5" opacity="0.9"
                style={{ animation: 'rfidRing 0.8s ease-out forwards' }} />
              <circle cx="209" cy="83" r="6" fill="none" stroke="#10b981" strokeWidth="1"   opacity="0.6"
                style={{ animation: 'rfidRing 0.8s ease-out 0.2s forwards' }} />
            </>
          )}

          {/* ── Headlight ── */}
          <circle cx="441" cy="118" r="6" fill="#fef08a" filter="url(#glow)" />
          <circle cx="441" cy="118" r="3.5" fill="#fff" />
          {/* Indicator */}
          <circle cx="441" cy="109" r="3" fill="#f59e0b" opacity="0.9" />

          {/* ── Tail light ── */}
          <rect x="150" y="106" width="4" height="16" rx="1.5" fill="#ef4444" filter="url(#glow)" />
          <rect x="150" y="106" width="4" height="7" rx="1.5" fill="#fca5a5" />

          {/* ── Wheels ── */}
          {[400, 212].map((cx, i) => (
            <g key={i} transform={`translate(${cx},145) rotate(${wheelDeg})`}>
              {/* Tyre */}
              <circle cx="0" cy="0" r="17" fill="#0f172a" stroke="#374151" strokeWidth="3.5" />
              {/* Rim */}
              <circle cx="0" cy="0" r="10" fill="#1e293b" stroke="#6b7280" strokeWidth="1.5" />
              {/* Hub cap */}
              <circle cx="0" cy="0" r="4.5" fill="#06b6d4" filter="url(#glow)" />
              {/* Spokes */}
              {[0,60,120,180,240,300].map(deg => (
                <line key={deg}
                  x1={Math.cos(deg*Math.PI/180)*4.5} y1={Math.sin(deg*Math.PI/180)*4.5}
                  x2={Math.cos(deg*Math.PI/180)*9.5} y2={Math.sin(deg*Math.PI/180)*9.5}
                  stroke="#9ca3af" strokeWidth="1.5" strokeLinecap="round"
                />
              ))}
              {/* Tyre tread marks */}
              <circle cx="0" cy="0" r="16" fill="none" stroke="#374151" strokeWidth="1" strokeDasharray="4 4" />
            </g>
          ))}
        </g>

        {/* ── Exhaust smoke (driving only) ── */}
        {stage === 'driving' && (
          <g transform={`translate(${152 + busOffset}, 128)`}>
            {[0,1,2].map(i => (
              <circle key={i} cx={-i*12} cy={-i*5} r={4+i*4}
                fill="#94a3b8" opacity={0.45 - i*0.12}
                style={{ animation: `smokeDrift ${0.9+i*0.4}s ease-out ${i*0.25}s infinite` }} />
            ))}
          </g>
        )}

        {/* ── STUDENT CHARACTER ── */}
        {studentVisible && (
          <g
            transform={`translate(${130 + studentOffset}, 90)`}
            style={{ transition: 'transform 0.55s cubic-bezier(0.16,1,0.3,1)' }}
          >
            {/* Student shadow */}
            <ellipse cx="2" cy="50" rx="10" ry="3" fill="rgba(0,0,0,0.45)" />

            {/* Backpack */}
            <rect x="-14" y="12" width="8" height="18" rx="3.5"
              fill="#f59e0b" stroke="#b45309" strokeWidth="1" />
            {/* Backpack pocket */}
            <rect x="-13" y="20" width="6" height="6" rx="2" fill="#d97706" />
            {/* Backpack keychain */}
            <circle cx="-15" cy="27" r="2" fill="#38bdf8" filter="url(#glow)" />

            {/* ── Legs (walking anim on idle/walking) ── */}
            {/* Left leg */}
            <line
              x1="-2" y1="34" x2={stage === 'walking' ? "-6" : "-4"} y2="50"
              stroke="#1e3a5f" strokeWidth="4" strokeLinecap="round"
              style={{ transition: 'all 0.3s ease' }}
            />
            {/* Left shoe */}
            <ellipse cx={stage === 'walking' ? -6 : -4} cy="50" rx="5" ry="2.5"
              fill="#dc2626" stroke="#991b1b" strokeWidth="0.5"
              style={{ transition: 'all 0.3s ease' }} />

            {/* Right leg */}
            <line
              x1="4" y1="34" x2={stage === 'walking' ? "8" : "5"} y2="50"
              stroke="#1e3a5f" strokeWidth="4" strokeLinecap="round"
              style={{ transition: 'all 0.3s ease' }}
            />
            {/* Right shoe */}
            <ellipse cx={stage === 'walking' ? 8 : 5} cy="50" rx="5" ry="2.5"
              fill="#dc2626" stroke="#991b1b" strokeWidth="0.5"
              style={{ transition: 'all 0.3s ease' }} />

            {/* ── Body ── */}
            {/* Shirt / hoodie */}
            <rect x="-8" y="12" width="16" height="22" rx="5"
              fill="#0891b2" stroke="#0369a1" strokeWidth="1" />
            {/* Hoodie pocket */}
            <rect x="-4" y="22" width="8" height="6" rx="2" fill="rgba(0,0,0,0.2)" />
            {/* School badge on chest */}
            <circle cx="0" cy="17" r="3" fill="#fef08a" stroke="#b45309" strokeWidth="0.5" />
            <text x="0" y="18.5" fill="#451a03" fontSize="3" textAnchor="middle" fontWeight="900">S</text>

            {/* ── Head ── */}
            <circle cx="0" cy="3" r="8.5" fill="#fddcb5" />
            {/* Hair */}
            <path d="M -8.5 2 Q -6 -8 0 -6 Q 6 -8 8.5 2 Q 7 -3 0 -4 Q -7 -3 -8.5 2 Z" fill="#431407" />
            {/* Ear */}
            <ellipse cx="-9" cy="4" rx="1.5" ry="2" fill="#fca5a5" />
            {/* Eyes */}
            <circle cx="-2.8" cy="3.5" r="1.2" fill="#1c1917" />
            <circle cx="2.8"  cy="3.5" r="1.2" fill="#1c1917" />
            {/* Eye shine */}
            <circle cx="-2.2" cy="3" r="0.4" fill="white" />
            <circle cx="3.4"  cy="3" r="0.4" fill="white" />
            {/* Smile */}
            <path d={rfidFlash || isLoggingIn ? "M -2.5 6.5 Q 0 9.5 2.5 6.5" : "M -2 7 Q 0 8.5 2 7"}
              fill="none" stroke="#c2410c" strokeWidth="1" strokeLinecap="round"
              style={{ transition: 'all 0.3s' }} />

            {/* ── Arms ── */}
            {/* Left arm (holds backpack strap) */}
            <path d="M -6 14 Q -11 20 -10 28" fill="none"
              stroke="#0891b2" strokeWidth="3.5" strokeLinecap="round" />

            {/* Right arm — reaches forward when scanning */}
            <path
              d={stage === 'scanning'
                ? "M 6 14 Q 16 18 20 22"
                : "M 6 14 Q 11 20 10 28"}
              fill="none"
              stroke="#0891b2" strokeWidth="3.5" strokeLinecap="round"
              style={{ transition: 'all 0.4s cubic-bezier(0.4,0,0.2,1)' }}
            />

            {/* ── Smart ID Card in hand ── */}
            <g transform={stage === 'scanning' ? "translate(19,20) rotate(-10)" : "translate(10,27)"}>
              <rect x="0" y="0" width="8" height="5.5" rx="1"
                fill={rfidFlash ? '#10b981' : '#38bdf8'}
                stroke="white" strokeWidth="0.6"
                filter={rfidFlash ? "url(#glow)" : "none"}
                style={{ transition: 'fill 0.2s' }}
              />
              {/* Card chip */}
              <rect x="1.5" y="1.5" width="3" height="2.5" rx="0.5" fill="rgba(255,255,255,0.4)" />
              <line x1="5" y1="1.5" x2="7" y2="1.5" stroke="rgba(255,255,255,0.5)" strokeWidth="0.5" />
              <line x1="5" y1="3"   x2="7" y2="3"   stroke="rgba(255,255,255,0.5)" strokeWidth="0.5" />
            </g>

            {/* ── RFID verified toast ── */}
            {rfidFlash && (
              <g transform="translate(14,-16)">
                <rect x="-20" y="-7" width="52" height="14" rx="4"
                  fill="#052e16" stroke="#34d399" strokeWidth="1" />
                <text x="6" y="2.5" fill="#6ee7b7" fontSize="5.5"
                  fontWeight="900" fontFamily="sans-serif" textAnchor="middle" letterSpacing="0.3">
                  ✓ PASS VERIFIED
                </text>
              </g>
            )}

            {/* ── Student idle walking bob ── */}
            <style>{`
              .student-idle { animation: bobY 1.4s ease-in-out infinite; }
            `}</style>
          </g>
        )}

        {/* ── Boarded student waving through door window ── */}
        {!studentVisible && (
          <g transform={`translate(${186 + busOffset}, 76)`}
            style={{ animation: 'bobY 2s ease-in-out infinite' }}>
            {/* Head */}
            <circle cx="0" cy="0" r="6" fill="#fddcb5" />
            {/* Hair */}
            <path d="M -6 0 Q -4 -7 0 -5 Q 4 -7 6 0 Q 4 -3 0 -4 Q -4 -3 -6 0 Z" fill="#431407" />
            {/* Eyes + smile */}
            <circle cx="-2" cy="0" r="0.9" fill="#1c1917" />
            <circle cx="2"  cy="0" r="0.9" fill="#1c1917" />
            <path d="M -2 2.5 Q 0 4.5 2 2.5" fill="none" stroke="#c2410c" strokeWidth="0.9" strokeLinecap="round" />
            {/* Waving hand */}
            <path d="M 5 2 Q 11 -5 13 2" fill="none" stroke="#fddcb5" strokeWidth="2.5" strokeLinecap="round" />
            <circle cx="13" cy="2" r="2.5" fill="#fddcb5" />
          </g>
        )}

      </svg>

      {/* ── Bottom status bar ───────────────────────────────────────────── */}
      <div style={{
        display: 'flex', alignItems: 'center', justifyContent: 'space-between',
        padding: '7px 14px 10px',
        background: 'rgba(255,255,255,0.03)',
        borderTop: '1px solid rgba(255,255,255,0.06)',
        fontFamily: '"Inter","Outfit",sans-serif',
      }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 7 }}>
          <span style={{ fontSize: '0.88rem' }}>
            {activeRole === 'driver' ? '🚌' : activeRole === 'admin' ? '🏛️' : '🎓'}
          </span>
          <span style={{ fontSize: '0.69rem', fontWeight: 600, color: '#cbd5e1' }}>
            {statusText}
          </span>
        </div>
        <div style={{
          fontSize: '0.65rem', fontWeight: 800, letterSpacing: '0.3px',
          fontFamily: 'monospace',
          color: rfidFlash ? '#34d399' : stage === 'driving' ? '#f59e0b' : '#38bdf8',
          transition: 'color 0.3s',
        }}>
          {rfidText}
        </div>
      </div>

    </div>
  );
};

export default StudentBusBoardingScene;
