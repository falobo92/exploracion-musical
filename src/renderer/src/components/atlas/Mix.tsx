import { useEffect, useRef, useState } from 'react';
import { SlidersHorizontal, X } from '@/components/icons';
import { RELIEF_CATEGORIES, type ReliefKind } from '@/data/relief';
import { FAMILIES } from '@/data/sceneTraits';
import { cx } from '@/lib/cx';
import { plural } from '@/lib/format';
import { listenMix } from '@/lib/go';
import { cleanMix, describeMix, EMPTY_MIX, FIRST_YEAR, isActive, LAST_YEAR, reach, type Mix, type Mood } from '@/lib/mix';
import { useSettings } from '@/stores/settings';
import { Choice, Field } from '../Search';
import { Button, Floating, IconButton } from '../ui';

/** Parte siempre de lo último guardado: dos toques muy seguidos no se pisan. */
const change = (patch: (mix: Mix) => Partial<Mix>) => {
  const { mix, set } = useSettings.getState();
  set({ mix: cleanMix({ ...mix, ...patch(mix) }) });
};
const toggle = <T,>(list: T[], item: T): T[] => (list.includes(item) ? list.filter((x) => x !== item) : [...list, item]);

/** De cinco en cinco, y el último paso es hoy. */
const YEARS = [...Array.from({ length: Math.ceil((LAST_YEAR - FIRST_YEAR) / 5) }, (_, i) => FIRST_YEAR + i * 5), LAST_YEAR];
const stepOf = (year: number) => YEARS.reduce((best, y, i) => (Math.abs(y - year) < Math.abs(YEARS[best] - year) ? i : best), 0);

function YearRange({ mix }: { mix: Mix }) {
  const end = YEARS.length - 1;
  const [from, to] = [mix.years ? stepOf(mix.years.from) : 0, mix.years ? stepOf(mix.years.to) : end];
  const put = (a: number, b: number) => change(() => ({ years: a === 0 && b === end ? null : { from: YEARS[a], to: YEARS[b] } }));
  const shared = { type: 'range', min: 0, max: end, step: 1 } as const;
  return (
    <div className="year-range" style={{ ['--a' as string]: from / end, ['--b' as string]: to / end }}>
      {/* Juntos en un extremo, queda encima el que todavía puede moverse. */}
      <input {...shared} value={from} aria-label="Desde" aria-valuetext={String(YEARS[from])} style={{ zIndex: from > end / 2 ? 2 : 1 }} onChange={(e) => put(Math.min(Number(e.target.value), to - 1), to)} />
      <input {...shared} value={to} aria-label="Hasta" aria-valuetext={String(YEARS[to])} style={{ zIndex: 1 }} onChange={(e) => put(from, Math.max(Number(e.target.value), from + 1))} />
    </div>
  );
}

const MOODS: Array<[Mood, string, string]> = [
  ['rare', 'Raro', 'Las escenas menos conocidas'],
  ['psych', 'Psicodélico', 'Fuzz, eco y trance'],
  ['chaos', 'Caótico', 'Saltos lejanos y cruces improbables'],
];

/** Lo que se elige para el recorrido. Cada cambio se ve en el globo, que enciende los países que entran. */
export function MixPanel({ onGo, onClose }: { onGo: () => void; onClose?: () => void }) {
  const mix = useSettings((s) => s.mix);
  const [style, setStyle] = useState('');
  const { styles, countries } = reach(mix);
  const own = mix.styles.length > 0 && !styles;
  const add = () => {
    if (style.trim()) change((m) => ({ styles: [...m.styles, style] }));
    setStyle('');
  };
  return (
    <div className="mix">
      {onClose && <div className="mix-head"><h2 className="text-title font-semibold tracking-[-0.02em]">Tu mezcla</h2><IconButton size="lg" label="Cerrar la mezcla" onClick={onClose}><X size={20} /></IconButton></div>}
      <Field label="Estilos" aside={mix.families.length || mix.styles.length ? undefined : 'Todos'} quiet>
        {FAMILIES.map((f) => <Choice key={f.id} on={mix.families.includes(f.id)} className="h-9 max-md:h-11" onClick={() => change((m) => ({ families: toggle(m.families, f.id) }))}>{f.label}</Choice>)}
        {mix.styles.map((s) => (
          <button key={s} type="button" aria-label={`Quitar ${s}`} className="inline-flex h-9 items-center gap-1.5 rounded-full bg-line-2 px-3.5 text-label font-medium text-ink max-md:h-11" onClick={() => change((m) => ({ styles: m.styles.filter((x) => x !== s) }))}>{s}<X size={14} aria-hidden /></button>
        ))}
        <form className="contents" onSubmit={(e) => { e.preventDefault(); add(); }}>
          <input value={style} maxLength={40} enterKeyHint="done" aria-label="Agregar otro estilo" placeholder="Otro estilo" className="mix-style" onChange={(e) => setStyle(e.target.value)} onBlur={add} />
        </form>
      </Field>
      <Field label="Años" aside={mix.years ? `${mix.years.from} a ${mix.years.to}` : `${FIRST_YEAR} a hoy`} quiet={!mix.years}><YearRange mix={mix} /></Field>
      <Field label="Carácter">
        {MOODS.map(([id, label, about]) => <span key={id} title={about} className="contents"><Choice on={mix.moods.includes(id)} className="h-9 max-md:h-11" onClick={() => change((m) => ({ moods: toggle(m.moods, id) }))}>{label}</Choice></span>)}
        <span title="Solo países donde es de noche ahora mismo (hora solar estimada)" className="contents">
          <Choice on={Boolean(mix.nightOnly)} className="h-9 max-md:h-11" onClick={() => change((m) => ({ nightOnly: m.nightOnly ? undefined : true }))}>De noche ahora</Choice>
        </span>
      </Field>
      <Field label="Relieve" aside={mix.relief ? RELIEF_CATEGORIES[mix.relief].label : 'Todos'} quiet={!mix.relief}>
        {(Object.keys(RELIEF_CATEGORIES) as ReliefKind[]).map((kind) => (
          <span key={kind} title={RELIEF_CATEGORIES[kind].description} className="contents">
            <Choice on={mix.relief === kind} className="h-9 max-md:h-11" onClick={() => change((m) => ({ relief: m.relief === kind ? undefined : kind }))}>
              {RELIEF_CATEGORIES[kind].label}
            </Choice>
          </span>
        ))}
      </Field>
      <div className="mix-foot">
        <p className="num text-label text-ink-2" aria-live="polite">{styles ? `${plural(styles, 'escena', 'escenas')} en ${plural(countries.length, 'país', 'países')}` : own ? 'Ese estilo irá buscándose por el mundo' : 'Sin escenas con esta mezcla'}</p>
        {isActive(mix) && <button type="button" className="mix-reset" onClick={() => change(() => EMPTY_MIX)}>Restablecer</button>}
        <div className="mt-3 flex w-full gap-2">
          <Button variant="primary" size="lg" className="flex-1" disabled={!styles && !own} onClick={onGo}>Recorrer</Button>
          <Button size="lg" className="flex-1" disabled={!styles && !own} onClick={() => void listenMix(mix)}>Escuchar la mezcla</Button>
        </div>
      </div>
    </div>
  );
}

/** La mezcla en una línea; al tocarla se cambia. */
export function MixButton({ open, onClick, ref }: { open: boolean; onClick: () => void; ref?: React.Ref<HTMLButtonElement> }) {
  const mix = useSettings((s) => s.mix);
  const text = describeMix(mix);
  return (
    <button ref={ref} type="button" aria-expanded={open} aria-label={`${text}. Cambiar la mezcla`} title={text} className={cx('mix-button', isActive(mix) && 'text-ink')} onClick={onClick}>
      <SlidersHorizontal size={16} aria-hidden className="shrink-0" /><span className="truncate">{text}</span>
    </button>
  );
}

/** Al cerrar con otra mezcla, el recorrido salta a algo de ella. */
export function useMixChange(open: boolean, onChange: () => void) {
  const was = useRef<Mix | null>(null);
  const act = useRef(onChange);
  act.current = onChange;
  useEffect(() => {
    const now = useSettings.getState().mix;
    if (open) was.current = now;
    else if (was.current && was.current !== now) {
      was.current = null;
      act.current();
    }
  }, [open]);
}

/** En el teléfono, la mezcla vive arriba o abajo y se cambia en una hoja al alcance del pulgar. */
export function PhoneMix({ onChange, open: controlledOpen, onOpenChange }: { onChange: () => void; open?: boolean; onOpenChange?: (open: boolean) => void }) {
  const anchor = useRef<HTMLButtonElement>(null);
  const [innerOpen, setInnerOpen] = useState(false);
  const open = controlledOpen ?? innerOpen;
  const setOpen = (next: boolean) => {
    setInnerOpen(next);
    onOpenChange?.(next);
  };
  useMixChange(open, onChange);
  return (
    <>
      <MixButton ref={anchor} open={open} onClick={() => setOpen(!open)} />
      <Floating sheet anchor={anchor.current} open={open} onClose={() => setOpen(false)} width={420} className="!p-5"><MixPanel onGo={() => setOpen(false)} onClose={() => setOpen(false)} /></Floating>
    </>
  );
}
