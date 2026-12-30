import type { ReactNode } from 'react';

/** Small line and solid icons, drawn in the text's colour and size. */
const Svg = ({ children, box = 20, className = '' }: { children: ReactNode; box?: number; className?: string }) => (
  <svg className={`ico ${className}`} viewBox={`0 0 ${box} ${box}`} fill="none" stroke="currentColor" strokeWidth="1.7"
    strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{children}</svg>
);

/** Settings: a gear (eight teeth are the dashes of the outer circle). */
export const SettingsIcon = () => (
  <Svg className="gear-ico"><circle cx="10" cy="10" r="5.6" /><circle cx="10" cy="10" r="2.1" strokeWidth="1.5" />
    <circle cx="10" cy="10" r="7.4" strokeWidth="2.2" strokeLinecap="butt" strokeDasharray="2.5 3.312" transform="rotate(-9.7 10 10)" /></Svg>
);
export const CloseIcon = () => <Svg><path d="M5.5 5.5l9 9M14.5 5.5l-9 9" /></Svg>;
export const TvIcon = () => <Svg><rect x="2.5" y="4" width="15" height="10" rx="2" /><path d="M7 17h6" /></Svg>;
export const BoltIcon = () => <Svg className="solid"><path d="M11 2.5L4.5 11.2h4.7L8.6 17.5l6.9-9h-4.8z" /></Svg>;

export const PlayIcon = () => <Svg className="solid"><path d="M6 4.2v11.6l9.5-5.8z" /></Svg>;
export const PauseIcon = () => <Svg className="solid"><path d="M6.5 4.5h1v11h-1zM12.5 4.5h1v11h-1z" /></Svg>;
export const ImageIcon = () => <Svg><rect x="2.5" y="4" width="15" height="12" rx="2" /><path d="M3 14l4-4 3 3 2.5-2.5L17 15" /></Svg>;
export const LoopIcon = () => <Svg><path d="M4 9a6 6 0 0 1 10.5-3.2L16 7.3M16 3.8v3.5h-3.5M16 11a6 6 0 0 1-10.5 3.2L4 12.7M4 16.2v-3.5h3.5" /></Svg>;

/** Confirmed, waiting or declined: a different shape for each, not only a different colour. */
export const StatusIcon = ({ status, title }: { status: 'C' | 'U' | 'D'; title: string }) => (
  <span className={`member-status s${status}`} role="img" aria-label={title} title={title}>
    <Svg box={20}>
      <circle cx="10" cy="10" r="8" className="disc" />
      {status === 'C' ? <path d="M6.6 10.3l2.3 2.3 4.5-5" /> : status === 'D' ? <path d="M7.2 7.2l5.6 5.6M12.8 7.2l-5.6 5.6" /> : <path d="M10 6v4.3l2.6 1.6" />}
    </Svg>
  </span>
);

/** Battery with `level` of 5 filled; red at 1 or less. */
export const Battery = ({ level }: { level: number | null }) => (
  <span className={`battery${level !== null && level <= 1 ? ' low' : ''}`} role="img"
    aria-label={level === null ? 'Battery unknown' : `Battery ${level} of 5`} title={level === null ? 'Battery unknown' : `Battery ${level}/5`}>
    <svg viewBox="0 0 28 14" aria-hidden="true">
      <rect x=".75" y=".75" width="23" height="12.5" rx="3.75" className="shell" />
      <path d="M25.6 4.8v4.4c.9-.3 1.6-1.2 1.6-2.2s-.7-1.9-1.6-2.2z" className="tip" />
      {level !== null && level > 0 && <rect x="2.6" y="2.6" width={(Math.min(5, level) / 5) * 19.3} height="8.8" rx="2.1" className="charge" />}
    </svg>
    <b>{level ?? '?'}</b>
  </span>
);

/** Radio signal, 0-5 bars. */
export const Signal = ({ bars }: { bars: number | null }) => (
  <span className="signal" role="img" aria-label={bars === null ? 'Signal unknown' : `RF signal ${bars} of 5`} title={bars === null ? 'Signal unknown' : `RF signal ${bars}/5`}>
    {[1, 2, 3, 4, 5].map((n) => <i key={n} className={bars !== null && n <= bars ? 'on' : ''} />)}
  </span>
);
