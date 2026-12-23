/** The sample plan behind a quote that has no design of its own. The sheet's caption says it is a sample. */
const W = '#ffffff', P = '#cfe0f7', F = 'rgba(255,255,255,0.08)';

export function SampleKitchen() {
  return (
    <svg viewBox="100 40 600 430" role="img" aria-label="Sample kitchen plan">
      {/* dimension lines */}
      <g stroke={P} strokeWidth="1.5">
        <line x1="170" y1="66" x2="670" y2="66" /><path d="M170 66 l10-4 v8 z M670 66 l-10-4 v8 z" fill={P} />
        <line x1="170" y1="56" x2="170" y2="86" /><line x1="670" y1="56" x2="670" y2="86" />
        <line x1="132" y1="96" x2="132" y2="456" /><path d="M132 96 l-4 10 h8 z M132 456 l-4-10 h8 z" fill={P} />
        <line x1="122" y1="96" x2="160" y2="96" /><line x1="122" y1="456" x2="160" y2="456" />
      </g>
      {/* room shell: double wall */}
      <g fill="none" stroke={W}>
        <rect x="170" y="96" width="500" height="360" strokeWidth="4" />
        <rect x="182" y="108" width="476" height="336" strokeWidth="1.5" />
        {/* window, bottom wall */}
        <g strokeWidth="2"><line x1="330" y1="448" x2="560" y2="448" /><line x1="330" y1="456" x2="560" y2="456" /><line x1="445" y1="444" x2="445" y2="460" /></g>
        {/* door + swing, bottom left */}
        <line x1="262" y1="456" x2="262" y2="372" strokeWidth="3" />
        <path d="M262 372 A84 84 0 0 1 346 456" strokeWidth="1.5" strokeDasharray="4 4" />
      </g>
      {/* top counter run */}
      <g fill={F} stroke={W} strokeWidth="2">
        <rect x="182" y="108" width="476" height="58" />
        <line x1="262" y1="108" x2="262" y2="166" /><line x1="452" y1="108" x2="452" y2="166" /><line x1="562" y1="108" x2="562" y2="166" />
        {/* sink: double bowl + tap */}
        <rect x="300" y="118" width="118" height="38" rx="6" fill="none" />
        <line x1="359" y1="118" x2="359" y2="156" />
        <circle cx="330" cy="137" r="5" fill="none" /><circle cx="389" cy="137" r="5" fill="none" />
        <path d="M359 118 v-8 a10 10 0 0 1 20 0" fill="none" />
        {/* hob: four burners */}
        <rect x="578" y="116" width="66" height="42" rx="4" fill="none" />
        <circle cx="595" cy="129" r="8" fill="none" /><circle cx="627" cy="129" r="6" fill="none" />
        <circle cx="595" cy="147" r="6" fill="none" /><circle cx="627" cy="147" r="9" fill="none" />
      </g>
      {/* left counter run + fridge */}
      <g fill={F} stroke={W} strokeWidth="2">
        <rect x="182" y="166" width="58" height="196" />
        <line x1="182" y1="232" x2="240" y2="232" /><line x1="182" y1="298" x2="240" y2="298" />
        <rect x="182" y="362" width="72" height="82" />
        <line x1="182" y1="386" x2="254" y2="386" />
      </g>
      <text x="218" y="424" fill={W} fontSize="17" textAnchor="middle" fontFamily="ui-monospace,monospace">F</text>
      {/* ceiling lights */}
      <g fill="none" stroke={P} strokeWidth="1.8" strokeDasharray="5 5">
        <circle cx="420" cy="240" r="17" /><circle cx="512" cy="240" r="17" />
        <path d="M408 228 l24 24 M432 228 l-24 24" strokeWidth="1.2" />
        <path d="M500 228 l24 24 M524 228 l-24 24" strokeWidth="1.2" />
      </g>
      {/* island + stools */}
      <g fill={F} stroke={W} strokeWidth="2.5">
        <rect x="340" y="296" width="252" height="84" />
        <rect x="352" y="308" width="228" height="60" fill="none" strokeWidth="1.2" />
      </g>
      <g fill="none" stroke={W} strokeWidth="2">
        {[382, 446, 510].map(cx => (
          <g key={cx}><path d={`M${cx - 22} 398 a22 14 0 0 0 44 0`} /><line x1={cx - 16} y1="404" x2={cx - 16} y2="416" /><line x1={cx + 16} y1="404" x2={cx + 16} y2="416" /></g>
        ))}
      </g>
      {/* floor tile grid hint */}
      <g stroke="rgba(255,255,255,0.18)" strokeWidth="1">
        {[300, 360, 420].map(y => <line key={y} x1="262" y1={y + 60} x2="650" y2={y + 60} />)}
        {[330, 420, 510, 600].map(x => <line key={x} x1={x} y1="386" x2={x} y2="444" />)}
      </g>
    </svg>
  );
}
