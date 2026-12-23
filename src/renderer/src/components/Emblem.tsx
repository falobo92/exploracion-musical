import { memo } from 'react';

/**
 * Las carátulas de lo que no tiene una: el símbolo irradia líneas paralelas que son a la vez surcos de un disco
 * y curvas de nivel de un mapa.
 */
interface Print {
  /** El contorno del que salen las líneas. */
  from: string;
  /** Lo que se dibuja encima, a trazo. Sin esto, el contorno va relleno. */
  mark?: string;
}

// funcional: tinta impresa, propia de cada carátula. No es interfaz y por eso no cambia con el tema.
const INKS = { heart: ['#5a1626', '#ffb59e'], bookmark: ['#123b3a', '#f2dca0'], clock: ['#1d2a52', '#ffcf8f'], search: ['#3a2350', '#a8e0d0'], disc: ['#4a2c12', '#ffd9a0'] } as const;

const PRINTS = {
  heart: { from: 'M50 71C36 60 29 53 29 43.5C29 36.5 34.3 32 40 32C44.4 32 48 34.4 50 38C52 34.4 55.6 32 60 32C65.7 32 71 36.5 71 43.5C71 53 64 60 50 71Z' },
  bookmark: { from: 'M37 28H63V72L50 61L37 72Z' },
  clock: { from: 'M50 28A22 22 0 1 1 50 72A22 22 0 1 1 50 28Z', mark: 'M50 36V51L60 57' },
  search: { from: 'M58 45A13 13 0 1 1 32 45A13 13 0 1 1 58 45Z', mark: 'M58 45A13 13 0 1 1 32 45A13 13 0 1 1 58 45ZM55 55L71 71' },
  disc: { from: 'M50 50h.01', mark: 'M50 50h.01' },
} satisfies Record<keyof typeof INKS, Print>;

export type EmblemName = keyof typeof PRINTS;

const LINES = 12;
const GAP = 5.2;

/**
 * Cada línea es el borde de un trazo grueso con otro del color del fondo encima: el navegador calcula la paralela
 * exacta de cualquier forma. Hacia afuera se afinan y se apagan, así el símbolo queda delante sin sombras.
 */
export const Emblem = memo(function Emblem({ name }: { name: EmblemName }) {
  const [ground, ink] = INKS[name];
  const { from, mark }: Print = PRINTS[name];
  const open = mark === from;
  // El mango de la lupa cruza las líneas: se le abre paso en vez de rodearlo, que las quebraba.
  const cut = name === 'search';
  return (
    <svg viewBox="0 0 100 100" fill="none" strokeLinejoin="round" strokeLinecap="round" className="block size-full" aria-hidden>
      <rect width="100" height="100" fill={ground} />
      {Array.from({ length: LINES }, (_, i) => LINES - i).map((k) => {
        const reach = 2 * (k * GAP + (open ? 3.2 : 0));
        const line = 1.2 - 0.05 * k;
        return (
          <g key={k}>
            <path d={from} stroke={ground} strokeWidth={reach + line} />
            <path d={from} stroke={ink} strokeOpacity={Math.max(0.16, 0.9 - 0.075 * k)} strokeWidth={reach + line} />
            <path d={from} stroke={ground} strokeWidth={reach - line} />
          </g>
        );
      })}
      {mark
        ? <><path d={from} fill={ground} stroke={open || cut ? undefined : ink} strokeWidth="2" />{cut && <path d={mark} stroke={ground} strokeWidth="15" />}<path d={mark} stroke={ink} strokeWidth="6.4" /></>
        : <path d={from} fill={ink} stroke={ink} strokeWidth="1.5" />}
    </svg>
  );
});
