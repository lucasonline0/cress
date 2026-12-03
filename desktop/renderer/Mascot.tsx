import React, { useId } from 'react';

const eyes = [[156, 278], [264, 256]] as const;

/** The waving mascot. Colors follow the theme mode: graphite on light themes, white with a catchlight on dark ones. */
export function Mascot() {
  const id = useId();
  const paint = `url(#${id})`;
  return <svg className="mascot" viewBox="-26 -52 438 652" aria-hidden="true">
    <defs><linearGradient id={id} gradientUnits="userSpaceOnUse" x1="260" y1="60" x2="140" y2="600">
      <stop className="mascot-top" offset="0"/><stop className="mascot-bottom" offset="1"/>
    </linearGradient></defs>
    <g transform="translate(160 118) rotate(-8) scale(0.6)">
      <path d="M-2 40C-16-60 2-150 76-184C136-212 192-170 178-110C166-60 106-60 98-108" fill="none" stroke={paint} strokeWidth="58" strokeLinecap="round"/>
      <path d="M-4-44C-36-168-150-206-262-160C-236-44-112 8-4-44Z" fill={paint}/>
      <path className="mascot-vein" d="M-34-60C-86-104-140-126-200-134" fill="none" strokeWidth="15" strokeLinecap="round"/>
    </g>
    <path d="M142 396C132 450 134 505 138 545C141 590 209 590 212 546L214 532L232 532L234 546C238 590 303 590 307 546C314 500 316 440 292 388Z" fill={paint}/>
    <path d="M165 428C132 440 112 462 110 492" fill="none" stroke={paint} strokeWidth="60" strokeLinecap="round"/>
    <path className="mascot-arm" d="M290 424C322 424 352 408 370 386" fill="none" stroke={paint} strokeWidth="52" strokeLinecap="round"/>
    <ellipse cx="199" cy="264" rx="189" ry="154" fill={paint} transform="rotate(-6 199 264)"/>
    {eyes.map(([x, y]) => <g key={x} transform={`rotate(-8 ${x} ${y})`}>
      <ellipse className="mascot-eye" cx={x} cy={y} rx="22" ry="38"/>
      <circle className="mascot-glint" cx={x + 6} cy={y - 16} r="8"/>
    </g>)}
  </svg>;
}
