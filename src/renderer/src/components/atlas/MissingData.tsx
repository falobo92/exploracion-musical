import { useEffect, useRef, useState } from 'react';
import { SearchCheck } from '@/components/icons';
import type { Track } from '@shared/types';
import { plural } from '@/lib/format';
import { findMissing, lacksCountry, type MissingResult } from '@/lib/missing';
import { originKey, originPatch, rememberOrigins, type Origin } from '@/lib/origins';
import { bridge, errorMessage } from '@/platform/bridge';
import { activeAi } from '@/lib/ai';
import { useAccounts } from '@/stores/accounts';
import { useExplore } from '@/stores/explore';
import { countryOfTrack, useLibrary } from '@/stores/library';
import { useUi } from '@/stores/ui';
import { Button } from '@/components/ui';

function publish(found: ReadonlyMap<string, Origin>): void {
  const patches = new Map<string, Partial<Track>>();
  for (const t of useExplore.getState().results) {
    const origin = lacksCountry(t) ? found.get(originKey(t)) : undefined;
    if (origin) patches.set(t.id, originPatch(origin));
  }
  if (patches.size) useExplore.getState().patchTracks(patches);
}

/** Canciones sin país: un botón para averiguarlo cruzando fuentes y, si hace falta, con la IA. */
export function MissingData({ tracks }: { tracks: Track[] }) {
  const cache = useLibrary((s) => s.artistCountry);
  useAccounts((s) => s.ai);
  const ai = activeAi();
  const missing = tracks.filter((t) => lacksCountry(t) && !countryOfTrack(t, cache));
  const [progress, setProgress] = useState<string | null>(null);
  const [outcome, setOutcome] = useState<{ songs: number; result: MissingResult } | null>(null);
  const work = useRef<AbortController | null>(null);
  useEffect(() => () => work.current?.abort(), []);

  const search = async () => {
    const local = new AbortController();
    work.current = local;
    setOutcome(null);
    setProgress('Empezando…');
    try {
      const result = await findMissing(missing, {
        bridge,
        signal: local.signal,
        onProgress: (text) => !local.signal.aborted && setProgress(text),
        onFound: (found) => {
          rememberOrigins(found);
          if (!local.signal.aborted) publish(found);
        },
      });
      if (local.signal.aborted) return;
      setOutcome({ songs: missing.filter((t) => result.found.has(originKey(t))).length, result });
    } catch (error) {
      if (!local.signal.aborted) useUi.getState().toast(errorMessage(error), 'error');
    } finally {
      if (work.current === local) {
        work.current = null;
        setProgress(null);
      }
    }
  };

  if (!missing.length && !outcome && !progress) return null;
  if (progress) {
    return (
      <div className="mt-4 flex items-center gap-3 text-label text-ink-2" aria-live="polite">
        <div className="loading-line h-1 w-14 shrink-0 rounded-full bg-line-2" />
        <span className="num min-w-0 flex-1 truncate">{progress}</span>
        <Button size="sm" onClick={() => { work.current?.abort(); work.current = null; setProgress(null); }}>Detener</Button>
      </div>
    );
  }
  const unknown = outcome?.result.unknown ?? [];
  return (
    <div className="mt-4 text-label text-ink-2">
      {outcome && (
        <p className="mb-2" role="status">
          {outcome.songs ? `Encontré el país de ${plural(outcome.songs, 'canción', 'canciones')}` : 'No encontré ningún país nuevo'}
          {outcome.result.byAi > 0 && ` (${plural(outcome.result.byAi, 'artista', 'artistas')} según tu IA, con «?» hasta que un catálogo lo confirme)`}.
          {unknown.length > 0 && ` Nadie aclara de dónde ${unknown.length === 1 ? 'es' : 'son'} ${unknown.slice(0, 4).join(', ')}${unknown.length > 4 ? ` y ${unknown.length - 4} más` : ''}.`}
          {outcome.result.incomplete && (unknown.length > 0 || outcome.result.byAi > 0) && ' Algún catálogo no contestó: prueba de nuevo en un rato.'}
          {outcome.result.aiProblem && ` ${outcome.result.aiProblem}`}
          {!ai && unknown.length > 0 && ' Con una IA conectada en Ajustes podría encontrar más.'}
        </p>
      )}
      {missing.length > 0 && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <span className="num text-ink-3">{plural(missing.length, 'canción', 'canciones')} sin país</span>
          <Button size="sm" icon={<SearchCheck size={14} />} title={ai ? `Cruza los catálogos y pregunta a ${ai.label} por lo que no aclaren` : 'Cruza Wikidata, MusicBrainz, Discogs y YouTube Music'} onClick={() => void search()}>
            {outcome ? 'Intentar de nuevo' : 'Buscar los datos que faltan'}
          </Button>
        </div>
      )}
    </div>
  );
}
