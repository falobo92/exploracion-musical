import type { Track } from '@shared/types';
import { Artwork } from '@/components/ui';
import { Vinyl } from '@/components/Record';
import './discovery.css';

export type Mix = 'random' | 'world' | 'personal';

/** Tres portadas de la colección. Se dibujan localmente, incluso sin conexión. */
function Print({ mix }: { mix: Mix }) {
  return (
    <svg viewBox="0 0 160 160" className="absolute inset-0 size-full" aria-hidden>
      {mix === 'random' ? (
        <>
          <rect width="160" height="160" fill="#fc642d" />
          <circle cx="90" cy="69" r="50" fill="#ffdc86" />
          {Array.from({ length: 13 }, (_, i) => (
            <path key={i} d="M0 0H160" transform={`translate(0 ${46 + i * 5})`} stroke="#fc642d" strokeWidth={0.45 + i * 0.31} />
          ))}
          <path d="M0 55 25 76 35 70 59 85 88 78 109 95 142 68 160 79V160H0Z" fill="#c93725" />
          <path d="M0 90 30 80 63 94 94 88 134 101 160 83V160H0Z" fill="#872432" />
          <path d="M0 115 38 91 57 95 79 106 117 85 127 88 160 62V160H0Z" fill="#21192b" />
          {Array.from({ length: 17 }, (_, i) => (
            <path key={i} d="M-8 121Q25 89 56 110T121 105T175 77" transform={`translate(0 ${i * 4})`} fill="none" stroke="#ff743a" strokeWidth={0.7 + i * 0.04} />
          ))}
        </>
      ) : mix === 'world' ? (
        <>
          <rect width="160" height="160" fill="#0e343d" />
          <g transform="rotate(24 80 80)">
            <circle cx="80" cy="80" r="61" fill="#66d2bd" />
            <g fill="none" stroke="#103940" strokeWidth="1.8">
              {[15, 30, 43, 54, 60].map((r) => <ellipse key={r} cx="80" cy="80" rx={r} ry="61" />)}
              {[-50, -37, -24, -10, 5, 20, 34, 47].map((v) => {
                const half = Math.sqrt(61 ** 2 - v ** 2);
                return <path key={v} d={`M${80 - half} ${80 + v} q${half} ${half * 0.39} ${half * 2} 0`} />;
              })}
              <path d="M80 19V141" />
            </g>
          </g>
          <path d="M23 88C-45 161 177 75 147 52L138 50" fill="none" stroke="#faf0b8" strokeWidth="3.5" />
          <circle cx="122" cy="88" r="8" fill="#fdf1b0" />
          <path d="M22 10Q23 22 34 23Q23 24 22 36Q21 24 10 23Q21 22 22 10M142 112Q143 119 150 120Q143 121 142 128Q141 121 134 120Q141 119 142 112" fill="#faf0b8" />
        </>
      ) : (
        <>
          <rect width="160" height="160" fill="#241833" />
          <g transform="translate(80 80) rotate(-12)">
            {Array.from({ length: 14 }, (_, i) => (
              <path key={i} d="M0 54C-5 48-58 16-58-17C-58-53-18-60 0-34C18-60 58-53 58-17C58 16 5 48 0 54" transform={`scale(${2.38 - i * 0.16})`} fill={['#bb91fa', '#452068', '#e8afff', '#632c8f'][i % 4]} />
            ))}
          </g>
          <path d="M125 10Q126 34 147 35Q126 36 125 60Q124 36 103 35Q124 34 125 10M34 90Q35 104 47 105Q35 106 34 120Q33 106 20 105Q33 104 34 90" fill="#fff2db" />
        </>
      )}
    </svg>
  );
}

export function DiscoveryArt({ mix, favorite }: { mix: Mix; favorite?: Track }) {
  return (
    <div aria-hidden className="mix-art">
      <Vinyl />
      <span className="sleeve block">
        <Print mix={mix} />
        {favorite && <Artwork src={favorite.thumbnail} videoId={favorite.videoId} className="absolute inset-0 size-full object-cover" />}
      </span>
    </div>
  );
}
