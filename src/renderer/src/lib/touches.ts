import type { AtlasBridge } from '@shared/bridge';
import { genreFamily, genreId } from '@shared/genreTree';
import type { Years } from '@shared/searchIntent';
import { normalize } from '@shared/text';
import type { AiPick, Popularity, Track } from '@shared/types';
import { findAffinities } from './affinity';
import type { Interpretation } from './interpret';
import type { LeftOut } from './leftOut';

/**
 * Lo que se inspira en un estilo o lo toca de lado: fusiones, homenajes, estilos hermanos. Se busca cuando se
 * pide así («rock con toques de cueca») y también cuando el estilo exacto no alcanza a llenar la lista. Cada
 * canción dice qué la une a él, y nunca se hace pasar por el estilo mismo.
 */

const WAYS = [
  /inspirad[oa]s?\s+(?:en|por)/, /(?:influenciad|influid|marcad|tocad)[oa]s?\s+(?:por|de)/,
  /con\s+algo\s+de(?:l\b)?/, /con\s+(?:(?:algun(?:os|as)?|algo|unos|un|mucha|muchos|ciertos?|ciertas?)\s+(?:de\s+)?)?(?:toques?|aires?|influencias?|sabor|elementos|tintes?|guiños|raíces|raices|ritmos?|base)\s+(?:de|a)l?/,
  /(?:fusi[oó]n(?:es)?|mezclas?|cruces?)\s+(?:de|con|entre)/, /que\s+(?:mezclen?|fusionen?|citen?|evoquen?|recuerden?\s+a)/, /(?:inspired|influenced)\s+by/, /with\s+(?:a\s+)?(?:touch(?:es)?|hints?)\s+of/,
].map((r) => r.source).join('|');
const TOUCH = new RegExp(`^(.*?)(?:^|\\s)(?:${WAYS})\\s+(?:(?:el|la|los|las|lo|the)\\s+)?(\\S.*)$`, 'i');

/** «Jazz con toques de cueca que no sea de Chile» → jazz y cueca. Sin esa manera de decirlo, nada. */
export function touchIn(text: string): { host: string; of: string } | null {
  const found = TOUCH.exec(text.trim());
  if (!found) return null;
  return { host: found[1].trim().replace(/^(?:m[uú]sica|canciones|temas|songs|music)$/i, ''), of: found[2].trim() };
}

/** El nombre corriente del estilo pedido: «cueca», «cumbia psicodélica». */
export function styleOf(interp: Interpretation | null): string {
  if (!interp?.genres?.length) return '';
  const chips = interp.chips.slice(0, interp.mixed ? 2 : 1).map((c) => c.split(' / ')[0].toLowerCase());
  return chips.join(' ') || interp.genres[0];
}

/** Palabras que están en miles de títulos sin decir nada del estilo. */
const COMMON = new Set(['blues', 'soul', 'funk', 'disco', 'country', 'ambient', 'indie', 'dance', 'swing', 'son']);
/** Con «rock» o «jazz» en el título no se sabe nada; con «cueca», sí. */
export const isBroad = (style: string): boolean => {
  const id = genreId(style);
  return COMMON.has(normalize(style)) || Boolean(id && genreFamily(id, 41).length > 40);
};

const CROSSED = /\b(?:fusi[oó]n|jazz|rock|pop|punk|metal|electr[oó]nic[oa]|electro|remix|house|techno|dub|rap|trap|funk|blues|ska|inspirad[oa]|influencia|homenaje|tribute|aires?|toques?|estilo|tipo|version|mix|caf[eé]|lounge|chill)\b/i;
/** «Cueca de los patios» es cueca, lo diga o no un catálogo; «Cueca jazz suite» la toca de lado. */
export const isPlainly = (t: Pick<Track, 'title'>, style: string): boolean =>
  !isBroad(style) && ` ${normalize(t.title).replace(/[^\p{L}\p{N}]+/gu, ' ')} `.includes(` ${normalize(style)} `) && !CROSSED.test(t.title);

/** Estilos hermanos: vienen de él, él viene de ellos, o crecieron juntos. */
const KIN: Record<string, string[]> = {
  cueca: ['marinera', 'zamacueca', 'zamba argentina', 'chilena de la costa chica'],
  tango: ['milonga', 'tango electrónico', 'candombe'],
  cumbia: ['chicha', 'cumbia digital', 'cumbia villera'],
  huayno: ['chicha', 'carnavalito', 'sanjuanito'],
  flamenco: ['nuevo flamenco', 'rumba catalana'],
  samba: ['samba rock', 'bossa nova', 'pagode'],
  'bossa nova': ['samba jazz', 'bossa electrónica'],
  bolero: ['filin', 'bolero son'],
  reggae: ['rocksteady', 'dub'],
  highlife: ['juju', 'afrobeat'],
  afrobeat: ['highlife', 'afrofunk'],
  fado: ['morna'],
  morna: ['fado', 'coladeira'],
  zamba: ['cueca', 'chacarera'],
  chacarera: ['zamba argentina'],
  marinera: ['cueca', 'tondero'],
};
/** El nombre con que un título lo diría: «zamba argentina» se busca así, pero el título dice «zamba». */
const inTitle = (kin: string) => (kin === 'chilena de la costa chica' ? 'costa chica' : normalize(kin).replace(/ argentina$/, ''));

/** La misma palabra con otro sentido: en Brasil, un «mela cueca» es una balada para bailar pegado. */
const FALSE_FRIENDS: Record<string, string[]> = { cueca: ['mela cueca', 'melacueca'] };

export interface TouchOptions {
  bridge: AtlasBridge;
  /** El estilo que asoma. */
  style: string;
  /** El estilo que lo recibe: «jazz» en «jazz con toques de cueca». */
  host?: string;
  interp: Interpretation;
  artistsFrom?: string[];
  /** El estilo se busca lejos de su cuna. */
  abroad?: boolean;
  years?: Years;
  count: number;
  popularity: Popularity;
  picks?: (onPick: (pick: AiPick) => void) => Promise<void>;
  exclude?: (t: Track) => boolean;
  variant?: number;
  signal?: AbortSignal;
  onProgress?: (message: string) => void;
  onUpdate?: (tracks: Track[]) => void;
}

const near = (style: string) => (t: Track): Track => ({
  ...t,
  match: { ...t.match!, near: style, why: t.match!.why.map((w) => (w === 'Lo dice su título' ? `Su título nombra «${style}»` : w)) },
});

export async function findTouches({ style, host, interp, abroad, ...options }: TouchOptions): Promise<{ tracks: Track[]; leftOut: LeftOut[]; method: string; silent: boolean }> {
  const broad = isBroad(style);
  const kin = host ? [] : KIN[normalize(style)] ?? [];
  const mark = near(style);
  // «Rock con toques de cueca»: primero lo que cruza los dos. Una cueca a secas no es lo que se pidió, salvo que falte.
  const crosses = (t: Track) => t.origin === 'ai' || [t.title, ...t.match!.why].some((w) => CROSSED.test(w) || (host && normalize(w).includes(normalize(host))));
  const arrange = (tracks: Track[]): Track[] => {
    const marked = tracks.map(mark);
    if (!host) return marked;
    const both = marked.filter(crosses);
    return both.length >= Math.min(8, options.count) ? both : [...both, ...marked.filter((t) => !crosses(t))];
  };
  const { onUpdate } = options;
  const words = normalize(style).split(/\s+/).filter((w) => w.length > 2);
  const found = await findAffinities({
    ...options,
    premise: { text: style, terms: words.length ? words : [normalize(style)], typed: {}, places: [], artistPlaces: [], genres: [], years: options.years, topical: false, ofArtist: false, onlyArtist: false, name: '', headed: false },
    interp: { ...interp, themes: undefined, likeTo: undefined, genres: [], chips: [], queries: [], avoid: [...(interp.avoid ?? []), ...(FALSE_FRIENDS[normalize(style)] ?? [])] },
    plans: {
      lists: host ? [`${host} ${style}`, `${style} fusión`] : [`${style} fusión`, `inspirado en ${style}`, `nueva ${style}`],
      songs: broad ? [] : host ? [`${host} ${style}`, `${style} ${host}`] : [`${style} fusión`, `aires de ${style}`, `${style} jazz`, `${style} rock`, `${style} electrónica`],
    },
    kin: kin.map((name) => ({ query: name, word: inTitle(name), says: `Dice «${inTitle(name)}», un estilo emparentado` })),
    placed: abroad ? 'always' : options.artistsFrom?.length ? 'titles' : undefined,
    patience: 14_000,
    onUpdate: onUpdate && ((tracks) => onUpdate(arrange(tracks))),
  });
  return { ...found, tracks: arrange(found.tracks), leftOut: found.leftOut.filter((r) => r.why !== 'unproven') };
}
