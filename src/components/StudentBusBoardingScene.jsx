import React, { useState, useEffect } from 'react';

/**
 * StudentBusBoardingScene
 * A custom, animated SVG + CSS illustration scene showing a school student
 * walking and boarding a smart institution bus with RFID tap animation,
 * glowing pneumatic doors, and dynamic road motion.
 */
const StudentBusBoardingScene = ({ isLoggingIn = false, activeRole = 'student' }) => {
  const [stage, setStage] = useState('walking'); // 'walking' | 'scanning' | 'boarded' | 'driving'
  const [rfidScanned, setRfidScanned] = useState(false);
  const [busMoving, setBusMoving] = useState(false);

  // When logging in starts, trigger the sequence: walk -> tap RFID -> enter bus -> drive
  useEffect(() => {
    let t1, t2, t3;
    if (isLoggingIn) {
      setStage('scanning');
      setRfidScanned(true);
      t1 = setTimeout(() => {
        setStage('boarded');
      }, 700);
      t2 = setTimeout(() => {
        setBusMoving(true);
        setStage('driving');
      }, 1400);
    } else {
      setStage('walking');
      setRfidScanned(false);
      setBusMoving(false);
    }
    return () => {
      clearTimeout(t1);
      clearTimeout(t2);
      clearTimeout(t3);
    };
  }, [isLoggingIn]);

  // Continuous subtle loop when not actively logging in
  useEffect(() => {
    if (isLoggingIn) return;
    const interval = setInterval(() => {
      setRfidScanned(true);
      setTimeout(() => setRfidScanned(false), 1200);
    }, 4000);
    return () => clearInterval(interval);
  }, [isLoggingIn]);

  return (
    <div style={{
      width: '100%',
      position: 'relative',
      borderRadius: '20px',
      overflow: 'hidden',
      background: 'linear-gradient(180deg, rgba(15, 23, 42, 0.95) 0%, rgba(30, 27, 75, 0.92) 60%, rgba(15, 23, 42, 0.98) 100%)',
      border: '1px solid rgba(99, 102, 241, 0.3)',
      boxShadow: '0 12px 36px rgba(0, 0, 0, 0.35), 0 0 24px rgba(99, 102, 241, 0.2)',
      padding: '16px 14px 10px',
      userSelect: 'none',
    }}>
      {/* ── Top Ambient HUD Strip ── */}
      <div style={{
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        marginBottom: 8,
        padding: '0 4px',
        fontSize: '0.68rem',
        fontFamily: 'var(--font-heading, "Outfit", sans-serif)',
        color: '#94a3b8',
      }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          <span style={{
            width: 7, height: 7, borderRadius: '50%',
            background: rfidScanned ? '#10b981' : '#06b6d4',
            boxShadow: rfidScanned ? '0 0 10px #10b981' : '0 0 8px #06b6d4',
            display: 'inline-block',
            transition: 'all 0.3s ease'
          }} />
          <span style={{ fontWeight: 800, color: '#f8fafc', letterSpacing: '0.6px' }}>
            {isLoggingIn ? '⚡ AUTHENTICATING & BOARDING...' : 'LIVE CAMPUS TRANSIT GATE'}
          </span>
        </div>
        <div style={{
          background: 'rgba(99, 102, 241, 0.2)',
          border: '1px solid rgba(99, 102, 241, 0.4)',
          borderRadius: 99,
          padding: '2px 8px',
          color: '#a5b4fc',
          fontSize: '0.62rem',
          fontWeight: 700,
        }}>
          STOP #04 · MAIN CAMPUS
        </div>
      </div>

      {/* ── Main Interactive Animated Canvas (SVG) ── */}
      <div style={{ position: 'relative', width: '100%', height: '175px', overflow: 'hidden' }}>
        <svg
          viewBox="0 0 460 175"
          style={{ width: '100%', height: '100%', display: 'block' }}
        >
          <defs>
            {/* Gradients */}
            <linearGradient id="busBodyGrad" x1="0%" y1="0%" x2="100%" y2="100%">
              <stop offset="0%" stopColor="#4f46e5" />
              <stop offset="60%" stopColor="#4338ca" />
              <stop offset="100%" stopColor="#312e81" />
            </linearGradient>
            <linearGradient id="busRoofGrad" x1="0%" y1="0%" x2="0%" y2="100%">
              <stop offset="0%" stopColor="#818cf8" />
              <stop offset="100%" stopColor="#4f46e5" />
            </linearGradient>
            <linearGradient id="windowGrad" x1="0%" y1="0%" x2="0%" y2="100%">
              <stop offset="0%" stopColor="#38bdf8" stopOpacity="0.85" />
              <stop offset="100%" stopColor="#0284c7" stopOpacity="0.6" />
            </linearGradient>
            <linearGradient id="headlightBeam" x1="0%" y1="0%" x2="100%" y2="0%">
              <stop offset="0%" stopColor="#fef08a" stopOpacity="0.75" />
              <stop offset="70%" stopColor="#fde047" stopOpacity="0.25" />
              <stop offset="100%" stopColor="#eab308" stopOpacity="0" />
            </linearGradient>
            <linearGradient id="roadGrad" x1="0%" y1="0%" x2="0%" y2="100%">
              <stop offset="0%" stopColor="#1e293b" />
              <stop offset="100%" stopColor="#0f172a" />
            </linearGradient>
            <linearGradient id="shelterRoofGrad" x1="0%" y1="0%" x2="100%" y2="0%">
              <stop offset="0%" stopColor="#06b6d4" />
              <stop offset="100%" stopColor="#3b82f6" />
            </linearGradient>

            {/* Glowing filter */}
            <filter id="glowEffect" x="-20%" y="-20%" width="140%" height="140%">
              <feGaussianBlur stdDeviation="3" result="blur" />
              <feComposite in="SourceGraphic" in2="blur" operator="over" />
            </filter>
            <filter id="rfidGlow" x="-50%" y="-50%" width="200%" height="200%">
              <feGaussianBlur stdDeviation="4" result="blur" />
              <feComposite in="SourceGraphic" in2="blur" operator="over" />
            </filter>
          </defs>

          {/* ── Background Sky & Distant Campus Silhouettes ── */}
          <rect x="0" y="0" width="460" height="135" fill="none" />
          
          {/* Distant Trees and Lamp */}
          <circle cx="35" cy="88" r="24" fill="#047857" opacity="0.35" />
          <circle cx="55" cy="82" r="28" fill="#065f46" opacity="0.4" />
          <circle cx="85" cy="86" r="22" fill="#047857" opacity="0.3" />
          
          {/* Smart Streetlamp */}
          <line x1="110" y1="50" x2="110" y2="135" stroke="#64748b" strokeWidth="2.5" />
          <path d="M 105 50 Q 110 38 122 42" fill="none" stroke="#64748b" strokeWidth="2.5" />
          <circle cx="122" cy="44" r="4" fill="#fef08a" filter="url(#glowEffect)" />
          {/* Lamp Light Cone */}
          <polygon points="122,44 95,135 155,135" fill="rgba(254, 240, 138, 0.08)" />

          {/* ── Smart Bus Shelter (Left Side) ── */}
          <g>
            {/* Shelter roof */}
            <path d="M 8 52 L 98 52 L 104 57 L 4 57 Z" fill="url(#shelterRoofGrad)" />
            {/* Shelter Glass back */}
            <rect x="12" y="57" width="84" height="78" rx="2" fill="rgba(56, 189, 248, 0.08)" stroke="rgba(56, 189, 248, 0.3)" strokeWidth="1" />
            {/* Shelter pillars */}
            <line x1="14" y1="57" x2="14" y2="135" stroke="#94a3b8" strokeWidth="2" />
            <line x1="94" y1="57" x2="94" y2="135" stroke="#94a3b8" strokeWidth="2" />
            {/* Bench */}
            <rect x="22" y="108" width="40" height="5" rx="2" fill="#475569" />
            <line x1="28" y1="113" x2="28" y2="135" stroke="#334155" strokeWidth="2" />
            <line x1="56" y1="113" x2="56" y2="135" stroke="#334155" strokeWidth="2" />
            {/* Digital Departure Signboard */}
            <rect x="22" y="65" width="64" height="18" rx="3" fill="#020617" stroke="#38bdf8" strokeWidth="0.8" />
            <text x="54" y="74" fill="#38bdf8" fontSize="5.5" fontWeight="900" fontFamily="monospace" textAnchor="middle">
              BUS 04 · ON TIME
            </text>
            <text x="54" y="80" fill="#4ade80" fontSize="4.5" fontWeight="700" fontFamily="monospace" textAnchor="middle">
              ETA: 07:45 AM
            </text>
          </g>

          {/* ── Road & Sidewalk ── */}
          <rect x="0" y="132" width="460" height="43" fill="url(#roadGrad)" />
          {/* Sidewalk curb line with glowing trim */}
          <line x1="0" y1="132" x2="460" y2="132" stroke="#6366f1" strokeWidth="1.5" opacity="0.6" />
          <line x1="0" y1="134" x2="460" y2="134" stroke="#334155" strokeWidth="2" />

          {/* Animated Road Dashes */}
          <g className={busMoving ? "road-dashes-moving" : ""}>
            <line x1="20" y1="155" x2="60" y2="155" stroke="#e2e8f0" strokeWidth="3" strokeDasharray="25, 20" strokeLinecap="round" opacity="0.65" />
            <line x1="90" y1="155" x2="150" y2="155" stroke="#e2e8f0" strokeWidth="3" strokeDasharray="25, 20" strokeLinecap="round" opacity="0.65" />
            <line x1="180" y1="155" x2="240" y2="155" stroke="#e2e8f0" strokeWidth="3" strokeDasharray="25, 20" strokeLinecap="round" opacity="0.65" />
            <line x1="270" y1="155" x2="330" y2="155" stroke="#e2e8f0" strokeWidth="3" strokeDasharray="25, 20" strokeLinecap="round" opacity="0.65" />
            <line x1="360" y1="155" x2="440" y2="155" stroke="#e2e8f0" strokeWidth="3" strokeDasharray="25, 20" strokeLinecap="round" opacity="0.65" />
          </g>

          {/* ── SMART CAMPUS BUS (Right side / Center) ── */}
          <g transform={busMoving ? "translate(30, 0)" : "translate(0, 0)"} style={{ transition: 'transform 1.2s cubic-bezier(0.4, 0, 0.2, 1)' }}>
            
            {/* Headlight Beam spreading right */}
            <polygon points="418,102 460,86 460,132 418,114" fill="url(#headlightBeam)" />

            {/* Bus Shadow */}
            <ellipse cx="285" cy="138" rx="145" ry="7" fill="rgba(0,0,0,0.5)" filter="url(#glowEffect)" />

            {/* Main Bus Body */}
            <rect x="150" y="42" width="270" height="88" rx="12" fill="url(#busBodyGrad)" stroke="#6366f1" strokeWidth="1.5" />
            
            {/* Bus Aerodynamic Roof Fairing */}
            <path d="M 160 42 Q 220 34 395 34 Q 418 34 420 44 L 150 44 Z" fill="url(#busRoofGrad)" />
            {/* AC Unit & GPS Antenna on roof */}
            <rect x="230" y="28" width="60" height="7" rx="3" fill="#cbd5e1" />
            <line x1="240" y1="28" x2="280" y2="28" stroke="#64748b" strokeWidth="1.5" />
            <circle cx="340" cy="30" r="3" fill="#06b6d4" filter="url(#glowEffect)" />
            <line x1="340" y1="30" x2="340" y2="34" stroke="#94a3b8" strokeWidth="1.5" />

            {/* Top LED Route Signboard */}
            <rect x="300" y="46" width="95" height="12" rx="3" fill="#090d16" stroke="#f59e0b" strokeWidth="0.8" />
            <text x="347" y="55" fill="#fbbf24" fontSize="6.5" fontWeight="900" fontFamily="monospace" textAnchor="middle">
              CAMPUS EXPRESS · 04
            </text>

            {/* Bus Windows */}
            {/* Windshield front */}
            <path d="M 398 62 L 418 64 L 418 95 L 398 95 Z" fill="url(#windowGrad)" stroke="#38bdf8" strokeWidth="0.8" />
            {/* Passenger Window 1 */}
            <rect x="338" y="62" width="52" height="33" rx="4" fill="url(#windowGrad)" stroke="#38bdf8" strokeWidth="0.8" />
            {/* Passenger Window 2 */}
            <rect x="278" y="62" width="52" height="33" rx="4" fill="url(#windowGrad)" stroke="#38bdf8" strokeWidth="0.8" />
            {/* Passenger Window 3 (Rear) */}
            <rect x="218" y="62" width="52" height="33" rx="4" fill="url(#windowGrad)" stroke="#38bdf8" strokeWidth="0.8" />

            {/* Passenger Silhouettes inside windows */}
            <circle cx="295" cy="74" r="5" fill="#312e81" />
            <path d="M 287 88 Q 295 80 303 88" fill="#312e81" />
            <circle cx="355" cy="74" r="5" fill="#312e81" />
            <path d="M 347 88 Q 355 80 363 88" fill="#312e81" />
            {/* Driver Silhouette */}
            <circle cx="410" cy="74" r="5.5" fill="#1e1b4b" />
            <path d="M 402 88 Q 410 80 418 88" fill="#1e1b4b" />

            {/* Side Accent Cyber Decal Stripe */}
            <path d="M 152 102 L 418 102 L 418 106 L 152 106 Z" fill="linear-gradient(90deg, #06b6d4, #10b981)" />
            <text x="290" y="116" fill="#e0e7ff" fontSize="6" fontWeight="800" fontFamily="sans-serif" letterSpacing="1">
              AI SMART FLEET · CONNECTED GPS
            </text>

            {/* Pneumatic Bus Entrance Doors (Left side of bus) */}
            <g transform="translate(162, 58)">
              {/* Door Frame */}
              <rect x="0" y="0" width="46" height="68" rx="3" fill="#1e1b4b" stroke="#818cf8" strokeWidth="1" />
              
              {/* Left Door Leaf (Animates slide/open) */}
              <rect
                x={stage === 'boarded' || stage === 'driving' ? 0 : 2}
                y="2"
                width={stage === 'boarded' || stage === 'driving' ? "21" : "10"}
                height="64"
                rx="2"
                fill="url(#windowGrad)"
                stroke="#6366f1"
                strokeWidth="1"
                style={{ transition: 'all 0.5s cubic-bezier(0.4, 0, 0.2, 1)' }}
              />
              {/* Right Door Leaf (Animates slide/open) */}
              <rect
                x={stage === 'boarded' || stage === 'driving' ? 23 : 32}
                y="2"
                width={stage === 'boarded' || stage === 'driving' ? "21" : "10"}
                height="64"
                rx="2"
                fill="url(#windowGrad)"
                stroke="#6366f1"
                strokeWidth="1"
                style={{ transition: 'all 0.5s cubic-bezier(0.4, 0, 0.2, 1)' }}
              />

              {/* RFID Card Scanner Pole next to Door */}
              <rect x="42" y="24" width="4" height="28" rx="1" fill="#0f172a" />
              <rect x="40" y="22" width="8" height="10" rx="2" fill={rfidScanned ? "#10b981" : "#06b6d4"} filter="url(#glowEffect)" />
              {/* Tap Beams */}
              {rfidScanned && (
                <circle cx="44" cy="27" r="10" fill="none" stroke="#10b981" strokeWidth="1.5" opacity="0.8" className="animate-ping" />
              )}
            </g>

            {/* Front Headlight & Indicators */}
            <circle cx="418" cy="108" r="5" fill="#fef08a" filter="url(#glowEffect)" />
            <circle cx="418" cy="118" r="3" fill="#f59e0b" />
            {/* Rear Taillight */}
            <rect x="150" y="104" width="3" height="10" rx="1" fill="#ef4444" filter="url(#glowEffect)" />

            {/* Wheels */}
            {/* Front Wheel */}
            <g transform="translate(375, 130)" className={busMoving ? "wheel-spin" : ""}>
              <circle cx="0" cy="0" r="15" fill="#0f172a" stroke="#475569" strokeWidth="3" />
              <circle cx="0" cy="0" r="8" fill="#64748b" />
              <circle cx="0" cy="0" r="4" fill="#06b6d4" />
              <line x1="-7" y1="0" x2="7" y2="0" stroke="#cbd5e1" strokeWidth="1.5" />
              <line x1="0" y1="-7" x2="0" y2="7" stroke="#cbd5e1" strokeWidth="1.5" />
            </g>
            {/* Rear Wheel */}
            <g transform="translate(195, 130)" className={busMoving ? "wheel-spin" : ""}>
              <circle cx="0" cy="0" r="15" fill="#0f172a" stroke="#475569" strokeWidth="3" />
              <circle cx="0" cy="0" r="8" fill="#64748b" />
              <circle cx="0" cy="0" r="4" fill="#06b6d4" />
              <line x1="-7" y1="0" x2="7" y2="0" stroke="#cbd5e1" strokeWidth="1.5" />
              <line x1="0" y1="-7" x2="0" y2="7" stroke="#cbd5e1" strokeWidth="1.5" />
            </g>
          </g>

          {/* ── SCHOOL STUDENT / BOY BOARDING CHARACTER ── */}
          {stage !== 'boarded' && stage !== 'driving' ? (
            <g
              transform={
                stage === 'scanning'
                  ? "translate(195, 88)"
                  : "translate(135, 88)"
              }
              style={{
                transition: 'transform 0.6s cubic-bezier(0.16, 1, 0.3, 1)',
              }}
              className="student-walk-bob"
            >
              {/* Student Shadow */}
              <ellipse cx="0" cy="46" rx="9" ry="3" fill="rgba(0,0,0,0.4)" />

              {/* Backpack on boy's back */}
              <rect x="-12" y="14" width="7" height="15" rx="3" fill="#f59e0b" stroke="#b45309" strokeWidth="1" />
              {/* Backpack Keychain/Badge */}
              <circle cx="-13" cy="24" r="1.8" fill="#38bdf8" />

              {/* Legs (Animated Walk) */}
              <g className={stage === 'walking' ? "student-legs-walk" : ""}>
                {/* Left Leg */}
                <line x1="-2" y1="30" x2="-4" y2="44" stroke="#1e293b" strokeWidth="3" strokeLinecap="round" />
                {/* Left Shoe */}
                <ellipse cx="-4" cy="44" rx="3.5" ry="2" fill="#ef4444" />

                {/* Right Leg */}
                <line x1="3" y1="30" x2="5" y2="44" stroke="#334155" strokeWidth="3" strokeLinecap="round" />
                {/* Right Shoe */}
                <ellipse cx="5" cy="44" rx="3.5" ry="2" fill="#ef4444" />
              </g>

              {/* Student Body / Hoodie */}
              <rect x="-6" y="10" width="13" height="20" rx="4" fill="#06b6d4" stroke="#0891b2" strokeWidth="1" />
              {/* School Crest / Logo on chest */}
              <circle cx="0" cy="17" r="2.5" fill="#fef08a" />

              {/* Boy's Head & Hair */}
              <circle cx="0" cy="2" r="7" fill="#fed7aa" />
              {/* Modern Trendy Hair */}
              <path d="M -7 1 Q 0 -8 7 0 Q 3 -4 -1 -4 Q -5 -4 -7 1 Z" fill="#451a03" />
              {/* Happy Eyes and Smile */}
              <circle cx="2.5" cy="2" r="0.8" fill="#1e293b" />
              <path d="M 1 4 Q 3 6 4.5 4" fill="none" stroke="#ea580c" strokeWidth="0.8" strokeLinecap="round" />

              {/* Left Arm (holding backpack strap) */}
              <line x1="-4" y1="12" x2="-7" y2="22" stroke="#0891b2" strokeWidth="2.5" strokeLinecap="round" />

              {/* Right Arm (Reaching forward & holding Smart RFID Card) */}
              <line
                x1="4" y1="13"
                x2={stage === 'scanning' ? "14" : "9"}
                y2={stage === 'scanning' ? "18" : "22"}
                stroke="#0891b2"
                strokeWidth="2.5"
                strokeLinecap="round"
                style={{ transition: 'all 0.3s ease' }}
              />
              
              {/* Smart Student ID Card in Hand */}
              <g transform={stage === 'scanning' ? "translate(14, 15) rotate(-15)" : "translate(9, 20)"}>
                <rect x="0" y="0" width="6" height="4" rx="0.6" fill="#10b981" stroke="#ffffff" strokeWidth="0.5" filter="url(#glowEffect)" />
                <line x1="1" y1="2" x2="5" y2="2" stroke="#ffffff" strokeWidth="0.5" />
              </g>

              {/* RFID Tap Floating Success Toast */}
              {rfidScanned && (
                <g transform="translate(10, -12)" className="animate-bounce">
                  <rect x="-18" y="-6" width="46" height="12" rx="3" fill="#065f46" stroke="#34d399" strokeWidth="0.8" />
                  <text x="5" y="2.5" fill="#6ee7b7" fontSize="4.8" fontWeight="900" fontFamily="sans-serif" textAnchor="middle">
                    ✓ PASS VERIFIED
                  </text>
                </g>
              )}
            </g>
          ) : (
            /* Student inside the bus, waving happily through the front door window */
            <g transform="translate(182, 75)" className="animate-bounce" style={{ animationDuration: '2s' }}>
              <circle cx="0" cy="0" r="4.5" fill="#fed7aa" />
              <path d="M -4.5 0 Q 0 -6 4.5 0" fill="#451a03" />
              <circle cx="1.5" cy="0" r="0.6" fill="#1e293b" />
              {/* Waving Hand */}
              <path d="M 4 2 Q 8 -4 9 0" fill="none" stroke="#fed7aa" strokeWidth="1.8" strokeLinecap="round" />
            </g>
          )}

          {/* Exhaust Smoke Puffs when bus starts driving */}
          {busMoving && (
            <g transform="translate(145, 126)">
              <circle cx="-5" cy="0" r="4" fill="#94a3b8" opacity="0.6" className="smoke-puff-1" />
              <circle cx="-14" cy="-3" r="6" fill="#94a3b8" opacity="0.4" className="smoke-puff-2" />
              <circle cx="-25" cy="-8" r="8" fill="#94a3b8" opacity="0.2" className="smoke-puff-3" />
            </g>
          )}
        </svg>
      </div>

      {/* ── Bottom Interactive Control & Live Status Banner ── */}
      <div style={{
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        marginTop: 6,
        padding: '6px 10px',
        borderRadius: 12,
        background: 'rgba(255, 255, 255, 0.05)',
        border: '1px solid rgba(255, 255, 255, 0.08)',
        fontSize: '0.72rem',
        color: '#e2e8f0',
      }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          <span style={{ fontSize: '0.85rem' }}>🎓</span>
          <span style={{ fontWeight: 600 }}>
            {isLoggingIn 
              ? 'Student Boarding in Progress...' 
              : 'Smart RFID Boarding Gate · Ready to Tap'}
          </span>
        </div>
        <div style={{
          fontSize: '0.66rem',
          color: rfidScanned ? '#34d399' : '#38bdf8',
          fontWeight: 700,
          fontFamily: 'monospace',
          letterSpacing: '0.3px',
        }}>
          {rfidScanned ? 'RFID #STU-8821 OK' : 'TAP CARD / SIGN IN'}
        </div>
      </div>
    </div>
  );
};

export default StudentBusBoardingScene;
