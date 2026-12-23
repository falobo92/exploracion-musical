import { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, OctagonAlert, RefreshCw } from 'lucide-react';
import type { AiLimitWindow, AiProviderId } from '@shared/types';
import { modelLabel } from '@shared/aiModels';
import { FAILURE_LABELS } from '@shared/aiUsage';
import { cx } from '@/lib/cx';
import { refreshLimits } from '@/lib/ai';
import { formatAgo, formatTokens, plural } from '@/lib/format';
import { useAccounts } from '@/stores/accounts';
import { TASK_LABELS, dailySeries, failuresByKind, startOfDay, totals, useAiUsage, type UsageEntry } from '@/stores/aiUsage';
import { IconButton, Spinner } from './ui';

const PROVIDER_NAMES: Record<AiProviderId, string> = {
  claude: 'Claude',
  chatgpt: 'ChatGPT',
  gemini: 'Gemini',
  ollama: 'Ollama',
  geminiKey: 'Gemini (clave)',
  gateway: 'IA de Vercel',
  groq: 'Groq',
  openrouter: 'OpenRouter',
  mistral: 'Mistral',
  deepseek: 'DeepSeek',
};

/** «en 2 h 10 min», «en 3 días». */
function untilText(at: number | undefined, now = Date.now()): string {
  if (!at) return '';
  const mins = Math.max(0, Math.round((at - now) / 60_000));
  if (mins < 60) return `se reinicia en ${mins} min`;
  const h = Math.floor(mins / 60);
  if (h < 24) return `se reinicia en ${h} h${mins % 60 ? ` ${mins % 60} min` : ''}`;
  const d = Math.round(h / 24);
  return `se reinicia en ${d} ${d === 1 ? 'día' : 'días'}`;
}

type Severity = 'normal' | 'warning' | 'critical';
const severityOf = (pct: number): Severity => (pct >= 90 ? 'critical' : pct >= 70 ? 'warning' : 'normal');
/** El relleno lleva el estado; la cifra y el icono lo repiten para no depender del color. */
const METER: Record<Severity, { fill: string; track: string }> = {
  normal: { fill: 'bg-ink', track: 'bg-sunken' },
  warning: { fill: 'bg-warn', track: 'bg-sunken' },
  critical: { fill: 'bg-danger', track: 'bg-sunken' },
};

/** Una fila de la lista de medidores: nombre, barra y cifra. */
function MeterRow({ name, pct, detail }: { name: string; pct: number; detail?: string }) {
  const value = Math.max(0, Math.min(100, pct));
  const severity = severityOf(value);
  const Icon = severity === 'critical' ? OctagonAlert : severity === 'warning' ? AlertTriangle : null;
  return (
    <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-1 py-2 sm:grid-cols-[minmax(150px,220px)_minmax(0,1fr)_64px]">
      <div className="min-w-0">
        <div className="truncate text-[14px] text-ink">{name}</div>
        {detail && <div className="truncate text-[13px] text-ink-3">{detail}</div>}
      </div>
      <div
        role="meter"
        aria-label={name}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(value)}
        className={cx('col-span-2 h-2 overflow-hidden rounded-full sm:col-span-1', METER[severity].track)}
      >
        <div className={cx('h-full rounded-full', METER[severity].fill)} style={{ width: `${Math.max(value, value > 0 ? 2 : 0)}%` }} />
      </div>
      <div className="num row-start-1 flex items-center justify-end gap-1 text-[14px] font-semibold text-ink sm:col-start-3">
        {Icon && <Icon size={13} className={severity === 'critical' ? 'text-danger' : 'text-warn'} aria-hidden />}
        {Math.round(value)} %
        {severity !== 'normal' && <span className="sr-only">{severity === 'critical' ? ' casi agotado' : ' alto'}</span>}
      </div>
    </div>
  );
}

function Tile({ label, value, detail }: { label: string; value: string; detail?: string }) {
  return (
    <div className="min-w-0 border-t border-line pt-2.5">
      <div className="text-[13px] text-ink-2">{label}</div>
      <div className="num mt-1 text-[24px] font-semibold leading-none text-ink">{value}</div>
      {detail && <div className="mt-1.5 text-[13px] leading-snug text-ink-3">{detail}</div>}
    </div>
  );
}

const DAY_NAMES = ['dom', 'lun', 'mar', 'mié', 'jue', 'vie', 'sáb'];

/** Tokens por día (7 días): una serie, barras finas, valor al pasar el cursor; con tabla equivalente. */
function DailyChart({ entries }: { entries: UsageEntry[] }) {
  const series = useMemo(() => dailySeries(entries, 7), [entries]);
  const [hover, setHover] = useState<number | null>(null);
  const [table, setTable] = useState(false);
  const max = Math.max(1, ...series.map((d) => d.tokens));
  const label = (day: number, i: number) => (i === series.length - 1 ? 'hoy' : DAY_NAMES[new Date(day).getDay()]);
  return (
    <figure className="mt-1">
      <figcaption className="flex items-baseline justify-between gap-3">
        <span className="kicker">Tokens por día, últimos 7 días</span>
        <button type="button" onClick={() => setTable((t) => !t)} className="link min-h-8 max-md:min-h-11 text-[13px] text-ink-2 hover:text-ink">
          {table ? 'Ver gráfico' : 'Ver tabla'}
        </button>
      </figcaption>
      {table ? (
        <table className="mt-2 w-full text-[13px]">
          <thead>
            <tr className="text-left text-ink-3">
              <th className="py-1 font-normal">Día</th>
              <th className="py-1 text-right font-normal">Tokens</th>
              <th className="py-1 text-right font-normal">Consultas</th>
            </tr>
          </thead>
          <tbody className="num">
            {series.map((d, i) => (
              <tr key={d.day} className="border-t border-line text-ink-2">
                <td className="py-1">{label(d.day, i)} {new Date(d.day).getDate()}</td>
                <td className="py-1 text-right">{d.tokens.toLocaleString('es')}</td>
                <td className="py-1 text-right">{d.calls}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <div className="relative mt-2">
          <div className="flex h-[96px] items-end gap-[6px] border-b border-line-2" onMouseLeave={() => setHover(null)}>
            {series.map((d, i) => (
              <div
                key={d.day}
                className="relative flex h-full flex-1 items-end justify-center"
                onMouseEnter={() => setHover(i)}
                onFocus={() => setHover(i)}
                onBlur={() => setHover(null)}
                tabIndex={0}
                aria-label={`${label(d.day, i)}: ${d.tokens.toLocaleString('es')} tokens en ${plural(d.calls, 'consulta', 'consultas')}`}
              >
                <div
                  className={cx('w-full max-w-[22px] rounded-t-[4px] transition-opacity', i === series.length - 1 ? 'bg-ink' : 'bg-ink-3', hover !== null && hover !== i && 'opacity-50')}
                  style={{ height: d.tokens ? `${Math.max(3, (d.tokens / max) * 100)}%` : 0 }}
                />
                {hover === i && (
                  <div className="num pointer-events-none absolute bottom-full z-10 mb-1 whitespace-nowrap rounded-lg border border-line bg-surface px-2 py-1 text-[13px] text-ink shadow-card">
                    <b className="font-semibold">{formatTokens(d.tokens)} tokens</b>, {plural(d.calls, 'consulta', 'consultas')}
                  </div>
                )}
              </div>
            ))}
          </div>
          <div className="mt-1 flex gap-[6px] text-[12px] text-ink-3">
            {series.map((d, i) => (
              <span key={d.day} className="flex-1 text-center">
                {label(d.day, i)}
              </span>
            ))}
          </div>
        </div>
      )}
    </figure>
  );
}

/**
 * Monitor de uso de la IA: tokens de hoy y de la semana, los límites de tu plan que informa la
 * herramienta (Claude Code y Codex: sesión de 5 horas y semana), y las últimas consultas.
 */
export function AiUsageMonitor() {
  const entries = useAiUsage((s) => s.entries);
  const limits = useAiUsage((s) => s.limits);
  const budget = useAiUsage((s) => s.dailyBudget);
  const ai = useAccounts((s) => s.ai);
  const [refreshing, setRefreshing] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(timer);
  }, []);
  useEffect(() => {
    if (ai.providers.length) void refreshLimits();
  }, [ai.providers.length]);

  const today = startOfDay(now);
  const day = totals(entries.filter((e) => e.at >= today));
  const week = totals(entries.filter((e) => e.at >= today - 6 * 86_400_000));
  const byTask = (Object.keys(TASK_LABELS) as Array<keyof typeof TASK_LABELS>).map((task) => ({ task, ...totals(entries.filter((e) => e.task === task && e.at >= today - 6 * 86_400_000)) }));
  const windows: Array<{ provider: AiProviderId; window: AiLimitWindow; at: number }> = Object.values(limits).flatMap((l) =>
    l ? l.windows.map((w) => ({ provider: l.provider, window: w, at: l.at })) : [],
  );
  const recent = entries.slice(-6).reverse();
  const failures = Object.entries(failuresByKind(entries.filter((e) => e.at >= today - 6 * 86_400_000))) as Array<[keyof typeof FAILURE_LABELS, number]>;

  return (
    <div className="space-y-5">
      <div className="grid grid-cols-2 gap-x-5 gap-y-4 md:grid-cols-4">
        <Tile label="Tokens hoy" value={formatTokens(day.tokens)} detail={`${plural(day.calls, 'consulta', 'consultas')}${day.failed ? `, ${plural(day.failed, 'fallida', 'fallidas')}` : ''}`} />
        <Tile label="Tokens en 7 días" value={formatTokens(week.tokens)} detail={plural(week.calls, 'consulta', 'consultas')} />
        <Tile label="Respuesta media" value={day.calls || week.calls ? `${((week.ms / Math.max(1, week.calls)) / 1000).toFixed(1).replace('.', ',')} s` : '—'} detail="últimos 7 días" />
        {week.costUsd > 0 ? (
          <Tile label="Costo informado (7 días)" value={`US$ ${week.costUsd.toFixed(2)}`} detail="con suscripción no se cobra aparte" />
        ) : week.cached > 0 ? (
          <Tile label="Leídos de caché (7 días)" value={formatTokens(week.cached)} detail="tokens de entrada reutilizados" />
        ) : (
          <Tile label="Fallidas (7 días)" value={String(week.failed)} detail={week.calls ? `de ${plural(week.calls, 'consulta', 'consultas')}` : 'sin consultas aún'} />
        )}
      </div>

      <div>
        <div className="flex items-center justify-between gap-3">
          <div className="kicker">Límites de tu plan</div>
          <IconButton
            size="sm"
            label="Actualizar límites"
            onClick={() => {
              setRefreshing(true);
              void refreshLimits().finally(() => setRefreshing(false));
            }}
          >
            {refreshing ? <Spinner size={12} /> : <RefreshCw size={13} />}
          </IconButton>
        </div>
        {windows.length ? (
          <div className="mt-1 divide-y divide-line">
            {windows.map(({ provider, window, at }) => (
              <MeterRow
                key={`${provider}-${window.id}`}
                name={`${PROVIDER_NAMES[provider]}: ${window.label}`}
                pct={window.usedPct}
                detail={[untilText(window.resetsAt, now), `leído ${formatAgo(at, now)}`].filter(Boolean).join(', ')}
              />
            ))}
          </div>
        ) : (
          <p className="mt-1 text-[13px] leading-relaxed text-ink-3">
            Claude Code y Codex informan qué porcentaje llevas de tu sesión de 5 horas y de tu semana; aparece aquí después de la primera consulta.
            Gemini y Ollama no lo informan: para ellos sirve el presupuesto de abajo.
          </p>
        )}
        {budget > 0 && (
          <div className="mt-1 divide-y divide-line border-t border-line">
            <MeterRow name="Tu presupuesto de hoy" pct={(day.tokens / budget) * 100} detail={`${formatTokens(day.tokens)} de ${formatTokens(budget)} tokens`} />
            <MeterRow name="Tu presupuesto semanal" pct={(week.tokens / (budget * 7)) * 100} detail={`${formatTokens(week.tokens)} de ${formatTokens(budget * 7)} tokens`} />
          </div>
        )}
        <label className="mt-3 flex flex-wrap items-center gap-2 text-[13px] text-ink-2">
          Presupuesto propio de tokens al día
          <input
            type="number"
            min={0}
            step={10000}
            value={budget || ''}
            placeholder="sin límite"
            onChange={(e) => useAiUsage.getState().setBudget(Number(e.target.value))}
            className="num h-8 max-md:h-11 w-32 rounded-lg border border-line-2 bg-surface px-3 text-[14px] text-ink outline-none focus:border-ink"
          />
        </label>
      </div>

      <DailyChart entries={entries} />

      <div className="grid gap-5 md:grid-cols-2">
        <div>
          <div className="kicker">En qué se usó (7 días)</div>
          <table className="mt-1.5 w-full text-[13px]">
            <tbody className="num">
              {byTask.map((t) => (
                <tr key={t.task} className="border-t border-line text-ink-2">
                  <td className="py-1.5">{TASK_LABELS[t.task]}</td>
                  <td className="py-1.5 text-right">{t.calls}</td>
                  <td className="py-1.5 text-right">{formatTokens(t.tokens)} tokens</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div>
          <div className="flex items-center justify-between">
            <div className="kicker">Últimas consultas</div>
            {entries.length > 0 && (
              <button type="button" className="link min-h-8 max-md:min-h-11 text-[13px] text-ink-2 hover:text-ink" onClick={() => useAiUsage.getState().clear()}>
                Borrar historial
              </button>
            )}
          </div>
          {recent.length ? (
            <ul className="mt-1.5">
              {recent.map((e) => (
                <li key={`${e.at}-${e.task}`} className="border-t border-line py-1.5 text-[13px]">
                  <div className="truncate text-ink-2">
                    {TASK_LABELS[e.task]}, {modelLabel(e.model) ?? PROVIDER_NAMES[e.provider]}
                    {!e.ok && <span className="text-danger">, falló{e.failure ? `: ${FAILURE_LABELS[e.failure]}` : ''}</span>}
                  </div>
                  <div className="num flex flex-wrap gap-x-3 text-ink-3">
                    <span>{formatTokens(e.input + e.output)} tokens</span>
                    {e.firstMs !== undefined && <span>1.º texto {(e.firstMs / 1000).toFixed(1).replace('.', ',')} s</span>}
                    <span>total {(e.ms / 1000).toFixed(1).replace('.', ',')} s</span>
                    <span>{formatAgo(e.at, now)}</span>
                  </div>
                </li>
              ))}
            </ul>
          ) : (
            <p className="mt-1.5 text-[13px] text-ink-3">Todavía no hay consultas registradas.</p>
          )}
          {failures.length > 0 && (
            <p className="mt-2 text-[13px] leading-relaxed text-ink-3">
              Fallos (7 días): {failures.map(([kind, n]) => `${n} ${FAILURE_LABELS[kind]}`).join(', ')}
            </p>
          )}
        </div>
      </div>
    </div>
  );
}

/** Línea corta para la portada: «Hoy 12,4 mil tokens, sesión de 5 h al 34 %». */
export function useUsageSummary(provider?: AiProviderId): string {
  const entries = useAiUsage((s) => s.entries);
  const limits = useAiUsage((s) => (provider ? s.limits[provider] : undefined));
  const today = startOfDay();
  const day = totals(entries.filter((e) => e.at >= today));
  const parts: string[] = [];
  if (day.calls) parts.push(`hoy ${formatTokens(day.tokens)} tokens`);
  const worst = limits?.windows.slice().sort((a, b) => b.usedPct - a.usedPct)[0];
  if (worst) parts.push(`${worst.label.toLowerCase()} al ${Math.round(worst.usedPct)} %`);
  const line = parts.join(', ');
  return line.charAt(0).toUpperCase() + line.slice(1);
}
