export const GpuSvg: React.FC<{ active: boolean }> = ({ active }) => (
  <svg width="200" viewBox="0 0 140 80" xmlns="http://www.w3.org/2000/svg">
    <style>{`
      @keyframes spinFan {
        from { transform: rotate(0deg); }
        to   { transform: rotate(360deg); }
      }
      .fan-left  { transform-origin: 34px 15px; animation: spinFan ${active ? '0.1s' : '0.5s'} linear infinite; }
      .fan-right { transform-origin: 106px 15px; animation: spinFan ${active ? '0.1s' : '0.7s'} linear infinite; }
    `}</style>

    {/* Heatsink / Fan cover */}
    <rect x="4" y="4" width="132" height="22" rx="3"
      fill={active ? 'rgba(34,197,94,0.06)' : 'rgba(128,128,128,0.06)'}
      stroke="currentColor" strokeWidth="0.5" strokeOpacity="0.2"/>

    {/* Fan left - วงกลมนอกอยู่นิ่ง, ใบพัดหมุน */}
    <circle cx="34" cy="15" r="9" fill="none" stroke="currentColor" strokeWidth="0.5" strokeOpacity="0.25"/>
    <g className="fan-left">
      <circle cx="34" cy="15" r="4" fill="currentColor" fillOpacity="0.1"/>
      {[0,45,90,135,180,225,270,315].map((deg) => (
        <line key={deg}
          x1={34 + Math.cos((deg*Math.PI)/180)*4}
          y1={15 + Math.sin((deg*Math.PI)/180)*4}
          x2={34 + Math.cos((deg*Math.PI)/180)*8}
          y2={15 + Math.sin((deg*Math.PI)/180)*8}
          stroke="currentColor" strokeWidth="1" strokeOpacity="0.3" strokeLinecap="round"/>
      ))}
    </g>

    {/* Fan right */}
    <circle cx="106" cy="15" r="9" fill="none" stroke="currentColor" strokeWidth="0.5" strokeOpacity="0.25"/>
    <g className="fan-right">
      <circle cx="106" cy="15" r="4" fill="currentColor" fillOpacity="0.1"/>
      {[0,45,90,135,180,225,270,315].map((deg) => (
        <line key={deg}
          x1={106 + Math.cos((deg*Math.PI)/180)*4}
          y1={15 + Math.sin((deg*Math.PI)/180)*4}
          x2={106 + Math.cos((deg*Math.PI)/180)*8}
          y2={15 + Math.sin((deg*Math.PI)/180)*8}
          stroke="currentColor" strokeWidth="1" strokeOpacity="0.3" strokeLinecap="round"/>
      ))}
    </g>

    {/* ที่เหลือเหมือนเดิม */}
    {[52,58,64,70,76,82,88].map((x) => (
      <line key={x} x1={x} y1="6" x2={x} y2="22"
        stroke="currentColor" strokeWidth="0.8" strokeOpacity="0.2"/>
    ))}
    <rect x="4" y="28" width="132" height="44" rx="5"
      fill={active ? 'rgba(34,197,94,0.04)' : 'rgba(128,128,128,0.04)'}
      stroke="currentColor" strokeWidth="0.8" strokeOpacity="0.2"/>
    <rect x="42" y="34" width="36" height="32" rx="3"
      fill={active ? 'rgba(34,197,94,0.12)' : 'rgba(128,128,128,0.1)'}
      stroke={active ? 'rgba(34,197,94,0.5)' : 'currentColor'}
      strokeWidth="0.8" strokeOpacity={active ? 1 : 0.3}/>
    <rect x="46" y="38" width="28" height="24" rx="2"
      fill={active ? 'rgba(34,197,94,0.08)' : 'rgba(128,128,128,0.08)'}/>
    <text x="60" y="53" textAnchor="middle" fontSize="5"
      fontFamily="sans-serif"
      fill={active ? '#16a34a' : 'currentColor'}
      fillOpacity={active ? 0.8 : 0.35}
      fontWeight="600">GPU</text>
    <circle cx="57" cy="44" r="2"
      fill={active ? '#22c55e' : 'currentColor'}
      fillOpacity={active ? 1 : 0.2}/>
    {[36, 48, 60].map((y) => (
      <rect key={y} x="84" y={y} width="12" height="8" rx="1.5"
        fill="none" stroke="currentColor" strokeWidth="0.5" strokeOpacity="0.25"/>
    ))}
    {[44, 60].map((x) => (
      <rect key={x} x={x} y="68" width="12" height="6" rx="1.5"
        fill="none" stroke="currentColor" strokeWidth="0.5" strokeOpacity="0.25"/>
    ))}
    <rect x="8" y="60" width="30" height="8" rx="1"
      fill="currentColor" fillOpacity="0.1"
      stroke="currentColor" strokeWidth="0.5" strokeOpacity="0.2"/>
    {[10,14,18,22,26,30].map((x) => (
      <rect key={x} x={x} y="62" width="2" height="4" rx="0.5"
        fill="currentColor" fillOpacity="0.3"/>
    ))}
    {[100,113].map((x) => (
      <rect key={x} x={x} y="30" width="10" height="8" rx="1"
        fill="currentColor" fillOpacity="0.1"
        stroke="currentColor" strokeWidth="0.5" strokeOpacity="0.2"/>
    ))}
    <rect x="126" y="30" width="6" height="6" rx="1"
      fill="currentColor" fillOpacity="0.1"
      stroke="currentColor" strokeWidth="0.5" strokeOpacity="0.2"/>
    <rect x="8" y="30" width="18" height="12" rx="1.5"
      fill="currentColor" fillOpacity="0.1"
      stroke="currentColor" strokeWidth="0.5" strokeOpacity="0.2"/>
    {[10,15,20].map((x) => (
      <rect key={x} x={x} y="33" width="3" height="6" rx="0.5"
        fill="currentColor" fillOpacity="0.3"/>
    ))}
    {active && (
      <rect x="42" y="34" width="36" height="32" rx="3"
        fill="rgba(34,197,94,0.08)"
        style={{ animation: 'gpuPulse 2s ease-in-out infinite' }}/>
    )}
  </svg>
);