import type { AtlasBridge } from '@shared/bridge';
import { isCheckable, isSound, type Conditions, type Range, type SoundAsk, type SoundId } from '@shared/conditions';
import { genreId, genreLabel } from '@shared/genreTree';
import { formatDuration } from '@shared/text';
import { songKey } from '@shared/trackMatch';
import type { SoundProof, Track } from '@shared/types';
import { identityKey, knownIdentities } from './identity';
import { albumKey, albumsOf, lineupKey, lineupsOf, playsSound, proofFrom, speaksOf, type Lineup } from './lineup';

/**
 * ¿Cumple esta canción cómo se pidió que sonara? Cada dato vale lo que vale: los créditos de la grabación,
 * los del disco y la formación del grupo comprueban o contradicen; lo que dice tu IA o sugiere el estilo
 * solo la deja «por confirmar». Sin nada a favor queda fuera: de una canción de rock cualquiera, lo
 * probable es que lleve guitarra, y ofrecerla sin avisar es justo el fallo que esto corrige.
 */
export interface SoundFacts {
  lineups: Map<string, Lineup | null>;
  albums: Map<string, Lineup | null>;
  /** Tempo según Deezer, por canción. */
  tempos: Map<string, number>;
  /** Dirección de la ficha en Deezer para enlazar la prueba del tempo. */
  tempoUrls?: Map<string, string>;
  /** Se pidió a alguien por su nombre: lo que toca su grupo no dice nada de cada canción. */
  named?: boolean;
}
export const noFacts = (): SoundFacts => ({ lineups: new Map(), albums: new Map(), tempos: new Map(), tempoUrls: new Map() });
export const tempoKey = (t: Pick<Track, 'artist' | 'title'>): string => `${lineupKey(t.artist)}|${songKey(t.title)}`;

/** Estilos en los que ese sonido casi nunca aparece. Orientan; no prueban nada. */
const USUALLY_WITHOUT: Partial<Record<SoundId, RegExp>> = {
  guitar: /\b(?:synth ?-?pop|electropop|electro|techno|house|ambient|minimal (?:wave|synth)|coldwave|drum and bass|trance|chiptune|hip hop|rap|trap|dub ?step|a cappella|klezmer|big band|stride|ragtime|electr[oó]nica?|electronic|idm|ebm|dark ambient|digital hardcore)\b/i,
  voice: /\b(?:post ?-?rock|ambient|techno|minimal|instrumental|surf|library music|idm|drone|lo-?fi beats)\b/i,
  drums: /\b(?:ambient|drone|a cappella|classical|cl[aá]sica|solo piano|singer ?-?songwriter|cantautor|canto a lo (?:poeta|divino|humano)|gregorian)\b/i,
  bass: /\b(?:ambient|a cappella|solo piano|drone)\b/i,
  synth: /\b(?:folk|bluegrass|acoustic|ac[uú]stic[oa]|bebop|swing|cool jazz|hard bop|canto nuevo|nueva canci[oó]n|cueca|huayno|flamenco|blues)\b/i,
  accordion: /\b(?:digital cumbia|cumbia digital|electrocumbia|chicha|cumbia (?:amaz[oó]nica|peruana|psicod[eé]lica|villera|sonidera))\b/i,
  keyboard: /\b(?:punk|hardcore|grindcore|thrash metal|death metal|crust|bluegrass)\b/i,
};
/** Un título o un disco que dice cómo está tocada: «Solo Piano», «a cappella», «8-bit». */
const TITLE_SAYS: Partial<Record<SoundId, RegExp>> = {
  guitar: /\b(?:solo piano|piano (?:version|solo)|versi[oó]n piano|a ?cap+ella|8[ -]?bit|chiptune|string quartet|synth version)\b/i,
  voice: /\binstrumental(?:es)?\b/i,
  drums: /\b(?:drumless|solo piano|piano solo|a ?cap+ella|unplugged|ac[uú]stic[ao]|acoustic|string quartet)\b/i,
  bass: /\b(?:a ?cap+ella|solo piano|piano solo)\b/i,
  synth: /\b(?:unplugged|ac[uú]stic[ao]|acoustic|a ?cap+ella)\b/i,
};
/** «(Live at Wembley)», «Tema - Live», «Live in Paris», «En Vivo». «Live Wire» o «Where I Live» no hablan de un concierto. */
const LIVE = /(?<![\p{L}])(?:en (?:vivo|directo|concierto)|ao vivo|unplugged|in concert|live (?:version|session|recording|performance)s?|live (?:at|from)(?= )|recorded live)(?![\p{L}])|[([](?:[^)\]]*\s)?live(?:\s+(?:at|in|from|on|en|\d)[^)\]]*)?[)\]]|\s[-–—]\s*live(?![\p{L}])|^live(?:!|$| (?:in|on)(?= ))/iu;

const ONE: Record<SoundId, string> = { guitar: 'guitarra', bass: 'bajo', drums: 'batería', keyboard: 'teclados', synth: 'sintetizadores', sax: 'saxofón', brass: 'vientos', strings: 'cuerdas', accordion: 'acordeón', flute: 'flauta', voice: 'voz' };
const named = (s: SoundAsk) => (s.electric ? 'guitarra eléctrica' : ONE[s.id]);
const RANK: Record<SoundProof['state'], number> = { against: 0, missing: 1, said: 2, ok: 3 };

/** Los créditos de una grabación nombran algo que se pidió no oír. */
export function creditsDeny(instruments: string[], c: Conditions | undefined): SoundProof | null {
  const hit = c?.without.find((s) => instruments.some((i) => isSound(i, s)));
  return hit ? { state: 'against', says: `MusicBrainz acredita ${named(hit)} en esta grabación`, source: 'musicbrainz', quote: instruments.join(', ') } : null;
}

function withoutSound(t: Track, ask: SoundAsk, facts: SoundFacts): SoundProof {
  const what = named(ask);
  const plays = (list: string[]) => list.some((i) => isSound(i, ask));
  const denied = t.instrumentsSource === 'verified' && t.instruments ? creditsDeny(t.instruments, { without: [ask], with: [], notMood: [] }) : null;
  if (denied) return denied;
  const aiSays = t.instrumentsSource === 'ai' && Boolean(t.instruments?.length);
  const aiPlays = aiSays && plays(t.instruments!);

  const album = t.album ? facts.albums.get(albumKey(t.artist, t.album)) : undefined;
  const onAlbum = album ? playsSound(album, ask) : undefined;
  if (album && onAlbum?.how === 'main') return proofFrom(album, 'against', `Los créditos del disco «${album.title}» incluyen ${what}`, onAlbum.line);
  if (album && onAlbum?.how === 'none' && !album.lacks[ask.id]) return proofFrom(album, aiPlays ? 'missing' : 'ok', `Los créditos del disco «${album.title}» no incluyen ${what}`, onAlbum.line);

  // Lo que se cuenta de este disco pesa más que lo que el grupo suele tocar.
  if (album && onAlbum?.how === 'none' && !aiPlays) return proofFrom(album, 'said', `Del disco «${album.title}» se cuenta que no lleva ${what}`, onAlbum.line);

  const lineup = facts.named ? undefined : facts.lineups.get(lineupKey(t.artist));
  const inBand = lineup ? playsSound(lineup, ask) : undefined;
  // Lo que toca una persona no dice qué suena en cada grabación suya: si tu IA detalla otros instrumentos, queda por confirmar.
  if (lineup && inBand?.how === 'main' && ask.id !== 'voice' && !(lineup.solo && aiSays && !aiPlays)) return proofFrom(lineup, 'against', lineup.solo ? `Toca ${what}, según Wikipedia` : `En el grupo hay ${what}, según Wikipedia`, inBand.line);
  if (aiPlays) return { state: 'missing', says: `Tu IA cree que lleva ${what}` };
  if (lineup?.solo && inBand?.how === 'none') return proofFrom(lineup, 'said', `Wikipedia cuenta que ha tocado sin ${what}, no que esta grabación lo haga`, inBand.line);
  if (lineup && inBand?.how === 'none') return !speaksOf(lineup, t) ? proofFrom(lineup, 'said', `Hay un artista con ese nombre que toca sin ${what}, y no consta que sea este`, inBand.line) : proofFrom(lineup, 'ok', lineup.lacks[ask.id] ? `Wikipedia dice que tocan sin ${what}` : `La formación que da Wikipedia no incluye ${what}`, inBand.line);

  const tail = lineup && (inBand?.how === 'some' || inBand?.how === 'main') ? `; alguna vez usaron ${what}` : '';
  const hint = (says: string): SoundProof => (lineup ? proofFrom(lineup, 'said', says + tail, inBand?.line) : { state: 'said', says });
  if (TITLE_SAYS[ask.id]?.test(`${t.title} ${t.album ?? ''}`)) return hint(`El título sugiere que va sin ${what}`);
  if (aiSays) return hint(`Según tu IA suena con ${t.instruments!.slice(0, 4).join(', ')}, sin ${what}`);
  if (ask.id === 'voice' && /instrumental/i.test(t.note ?? '')) return hint('Salió de buscar música instrumental; nada confirma que no cante nadie');
  if (t.origin === 'ai') return hint(`Solo tu IA dice que no lleva ${what}`);
  if (lineup?.long && !lineup.mentions.includes(ask.id) && !(ask.wide && (lineup.mentions.includes('sax') || lineup.mentions.includes('flute'))) && ask.id !== 'voice') return proofFrom(lineup, 'said', `Su artículo de Wikipedia nunca nombra ${what}`);
  const tags = [t.style ?? '', t.about ?? '', ...(knownIdentities([t.artist]).get(identityKey(t.artist)) ?? []).slice(0, 1).flatMap((i) => i.tags ?? [])].filter(Boolean);
  const style = tags.map((tag) => USUALLY_WITHOUT[ask.id]?.exec(tag)?.[0]).find(Boolean);
  if (style) return hint(`El ${genreLabel(genreId(style.toLowerCase()) ?? '')?.toLowerCase() ?? style.toLowerCase()} casi nunca lleva ${what}`);
  return { state: 'missing', says: `No consta si lleva ${what}${tail}` };
}

const inside = (n: number, r: Range) => (r.min === undefined || n >= r.min) && (r.max === undefined || n <= r.max);

function rightLength(t: Track, r: Range): SoundProof {
  if (!t.durationSec) return { state: 'missing', says: 'No consta cuánto dura' };
  return { state: inside(t.durationSec, r) ? 'ok' : 'against', says: `Dura ${formatDuration(t.durationSec)}` };
}

function rightTempo(t: Track, r: Range, facts: SoundFacts): SoundProof {
  const real = facts.tempos.get(tempoKey(t)) || (t.bpmSource === 'verified' ? t.bpm : undefined);
  if (real) {
    const url = facts.tempoUrls?.get(tempoKey(t));
    const cite = url ? { url } : {};
    const says = `${Math.round(real)} BPM, según Deezer`;
    if (inside(real, r)) return { state: 'ok', says, source: 'deezer', ...cite };
    // Medir el tempo confunde a menudo el doble y la mitad: 75 y 150 pueden ser la misma canción.
    if (inside(real * 2, r) || inside(real / 2, r)) return { state: 'said', says: `${says}, que contado al ${inside(real * 2, r) ? 'doble' : 'medio'} calza`, source: 'deezer', ...cite };
    return { state: 'against', says, source: 'deezer', ...cite };
  }
  // Una estimación de la IA nunca prueba ni descarta: queda en 'said' igual que cuando falta el dato.
  if (t.bpm) return { state: 'said', says: inside(t.bpm, r) ? `${t.bpm} BPM, según tu IA` : `Tu IA le calcula ${t.bpm} BPM (sin confirmar)` };
  // Sin tempo conocido no se descarta: la mitad de la música no lo tiene medido en ninguna parte.
  return { state: 'said', says: t.origin === 'ai' ? 'Solo tu IA dice que va a ese tempo' : 'No consta su tempo' };
}

function rightPlace(t: Track, live: boolean): SoundProof {
  const says = LIVE.test(t.title) || LIVE.test(t.album ?? '');
  if (live) return says ? { state: 'ok', says: 'El título o el disco dicen que es en vivo' } : { state: 'missing', says: 'Nada indica que sea en vivo' };
  return says ? { state: 'against', says: 'Es una grabación en vivo' } : { state: 'said', says: 'Nada indica que sea en vivo, aunque ninguna fuente lo asegura' };
}

/** El peor de sus datos manda: basta uno en contra. `null` si no se pidió nada comprobable. */
export function soundOf(t: Track, c: Conditions | undefined, facts: SoundFacts): SoundProof | null {
  if (!isCheckable(c)) return null;
  const all = [
    ...c.without.map((s) => withoutSound(t, s, facts)),
    ...(c.length ? [rightLength(t, c.length)] : []),
    ...(c.bpm ? [rightTempo(t, c.bpm, facts)] : []),
    ...(c.live === undefined ? [] : [rightPlace(t, c.live)]),
  ];
  const state = all.map((p) => p.state).sort((a, b) => RANK[a] - RANK[b])[0];
  const worst = all.filter((p) => p.state === state);
  const cited = worst.find((p) => p.url) ?? worst[0];
  return { ...cited, state, says: worst.map((p) => p.says).join('. ').slice(0, 400), ...(cited.quote ? { quote: cited.quote.slice(0, 400) } : {}) };
}

/** ¿Puede ir en la lista? Con prueba, o al menos con alguien que lo diga. */
export const fitsSound = (t: Track): boolean => t.sound?.state === 'ok' || t.sound?.state === 'said';

const BATCH = 60;
const MAX_ASKED = 120;

/** Reúne lo que falta saber de estas canciones. Se puede llamar por tandas: lo sabido no se repite. */
export async function gatherFacts(bridge: AtlasBridge, tracks: Track[], c: Conditions, facts: SoundFacts, signal?: AbortSignal): Promise<void> {
  const jobs: Array<Promise<unknown>> = [];
  if (c.without.length) {
    const artists = [...new Set(tracks.map((t) => t.artist))].filter((a) => !facts.lineups.has(lineupKey(a)));
    const albums = tracks.filter((t) => t.album && !facts.albums.has(albumKey(t.artist, t.album)));
    jobs.push(lineupsOf(bridge, artists, signal).then((m) => m.forEach((v, k) => facts.lineups.set(k, v))));
    jobs.push(albumsOf(bridge, albums, signal).then((m) => m.forEach((v, k) => facts.albums.set(k, v))));
  }
  if (c.bpm && bridge.knowledge?.tempos) {
    const songs = [...new Map(tracks.filter((t) => !facts.tempos.has(tempoKey(t))).map((t) => [tempoKey(t), { artist: lineupKeyName(t.artist), title: t.title }])).entries()];
    const ask = bridge.knowledge.tempos;
    // Por tandas, y anotando con un 0 lo que Deezer no conoce: si no, se volvería a preguntar siempre por las mismas.
    jobs.push((async () => {
      for (let i = 0; i < Math.min(songs.length, MAX_ASKED) && !signal?.aborted; i += BATCH) {
        const batch = songs.slice(i, i + BATCH);
        const rows = await ask(batch.map(([, s]) => s));
        batch.forEach(([key], n) => {
          const row = rows[n] as { bpm?: number; url?: string; failed?: true } | null | undefined;
          if (!row?.failed) {
            facts.tempos.set(key, row?.bpm ?? 0);
            if (row?.bpm && row.url) (facts.tempoUrls ??= new Map()).set(key, row.url);
          }
        });
      }
    })());
  }
  // Sin una de las fuentes se juzga con las demás.
  await Promise.all(jobs.map((j) => j.catch((error: unknown) => console.warn('[sonido] Una fuente no contestó', error))));
}
const lineupKeyName = (artist: string) => artist.split(',')[0].trim();

/** Añade a la canción lo que consta de su sonido. Los BPM de Deezer se quedan como dato suyo. */
export function withSound(t: Track, c: Conditions, facts: SoundFacts): Track {
  const sound = soundOf(t, c, facts);
  const bpm = facts.tempos.get(tempoKey(t));
  return { ...t, ...(sound ? { sound } : {}), ...(bpm ? { bpm: Math.round(bpm), bpmSource: 'verified' as const } : {}) };
}
