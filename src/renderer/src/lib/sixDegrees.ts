import { countryByCode } from '@/data/countries';
import { SCENES, type Scene } from '@/data/scenes';
import { FAMILIES, type Family } from '@/data/sceneTraits';
import { neighborsOf } from './worldGeometry';

/**
 * «Seis Grados Musicales»: grafo determinista sobre `SCENES`, `FAMILIES` y vecindad geográfica
 * verificable (`neighborsOf`) que construye cadenas de 3 a 6 paradas entre dos países.
 */

export interface BridgeStop {
  code: string;
  name: string;
  scene: Scene;
  /** Por qué este país conecta con el anterior. Ausente en la primera parada. */
  reason?: string;
  /** La escena del país anterior desde la que se llega, cuando no es la que suena allí. */
  via?: string;
  linkKind?: 'tag' | 'family' | 'neighbor';
}

export interface MusicalBridge {
  stops: BridgeStop[];
  /** Cantidad de saltos (`stops.length - 1`). */
  steps: number;
}

interface Edge {
  to: string;
  weight: number;
  kind: 'tag' | 'family' | 'neighbor';
  reason: string;
  fromScene: Scene;
  toScene: Scene;
}

const familyByScene = new Map<string, Array<{ id: Family; label: string }>>();
for (const family of FAMILIES) {
  for (const sceneLabel of family.scenes) {
    const existing = familyByScene.get(sceneLabel) ?? [];
    existing.push({ id: family.id, label: family.label });
    familyByScene.set(sceneLabel, existing);
  }
}

/** Países con escenas curadas disponibles para explorar en «Seis Grados». */
export const BRIDGE_COUNTRIES = Object.keys(SCENES)
  .filter((code) => SCENES[code].length > 0 && Boolean(countryByCode(code)))
  .map((code) => countryByCode(code)!)
  .sort((a, b) => a.name.localeCompare(b.name, 'es'));

const AVAILABLE = new Set(BRIDGE_COUNTRIES.map((c) => c.code));

// Familias muy amplias pesan más para priorizar vínculos específicos o vecindad real.
const FAMILY_WEIGHT: Partial<Record<Family, number>> = {
  folk: 4.5,
  pop: 4.2,
  rock: 3.8,
  song: 3.6,
  electro: 3.2,
  urban: 3.2,
  jazz: 2.8,
  funk: 2.5,
  punk: 2.5,
  cumbia: 2.2,
  reggae: 2.2,
  highlife: 2.2,
  voices: 2.6,
};

let cachedGraph: Map<string, Edge[]> | null = null;

const PLAIN = new Set(['folk', 'rock', 'electronic', 'pop']);
function closest(from: Scene[], to: Scene[]): [Scene, Scene] {
  let best: [Scene, Scene] = [from[0], to[0]];
  let most = 0;
  for (const a of from) {
    for (const b of to) {
      const families = new Set((familyByScene.get(a.label) ?? []).map((f) => f.id));
      const near = a.tags.filter((t) => b.tags.includes(t)).reduce((n, t) => n + (PLAIN.has(t) ? 1 : 3), 0) + (familyByScene.get(b.label) ?? []).filter((f) => families.has(f.id)).length * 2;
      if (near > most) [best, most] = [[a, b], near];
    }
  }
  return best;
}

function bestConnection(fromCode: string, toCode: string, landNeighbors: Set<string>): Edge | null {
  const fromScenes = SCENES[fromCode] ?? [];
  const toScenes = SCENES[toCode] ?? [];
  if (!fromScenes.length || !toScenes.length) return null;

  // 1. Vecindad terrestre verificable: prioriza un enlace claro y cercano.
  if (landNeighbors.has(toCode)) {
    // De las dos listas, las escenas que más se parecen: la primera de cada una podía no tener nada que ver.
    const [fromScene, toScene] = closest(fromScenes, toScenes);
    return {
      to: toCode,
      weight: 2.0,
      kind: 'neighbor',
      reason: 'Son países vecinos',
      fromScene,
      toScene,
    };
  }

  // 2. Etiqueta exacta compartida (p. ej. «cumbia», «post-punk», «reggae»).
  let bestTag: Edge | null = null;
  for (const a of fromScenes) {
    for (const b of toScenes) {
      const shared = a.tags.find((t) => b.tags.includes(t) && t !== 'folk' && t !== 'rock' && t !== 'electronic');
      if (shared) {
        bestTag = {
          to: toCode,
          weight: 2.1,
          kind: 'tag',
          reason: `Los une una etiqueta: ${shared}`,
          fromScene: a,
          toScene: b,
        };
        break;
      }
    }
    if (bestTag) break;
  }
  if (bestTag) return bestTag;

  // 3. Familia musical compartida, prefiriendo la menos genérica.
  let bestFamily: Edge | null = null;
  for (const a of fromScenes) {
    const famsA = familyByScene.get(a.label) ?? [];
    for (const b of toScenes) {
      const famsB = familyByScene.get(b.label) ?? [];
      for (const fam of famsA) {
        if (!famsB.some((x) => x.id === fam.id)) continue;
        const w = FAMILY_WEIGHT[fam.id] ?? 3.0;
        if (!bestFamily || w < bestFamily.weight || (w === bestFamily.weight && `Los une la familia ${fam.label.toLowerCase()}`.localeCompare(bestFamily.reason, 'es') < 0)) {
          bestFamily = {
            to: toCode,
            weight: w,
            kind: 'family',
            reason: `Los une la familia ${fam.label.toLowerCase()}`,
            fromScene: a,
            toScene: b,
          };
        }
      }
    }
  }
  return bestFamily;
}

function getGraph(): Map<string, Edge[]> {
  if (cachedGraph) return cachedGraph;
  const graph = new Map<string, Edge[]>();
  const codes = [...AVAILABLE].sort();

  for (const from of codes) {
    const info = neighborsOf(from);
    const landSet = new Set(info.land ? info.codes : []);
    const edges: Edge[] = [];
    for (const to of codes) {
      if (to === from) continue;
      const edge = bestConnection(from, to, landSet);
      if (edge) edges.push(edge);
    }
    // Orden determinista para que desempates siempre den exactamente el mismo camino.
    edges.sort((a, b) => a.weight - b.weight || a.to.localeCompare(b.to));
    graph.set(from, edges);
  }
  cachedGraph = graph;
  return graph;
}

/**
 * Encuentra una cadena determinista entre dos países con `SCENES`.
 * Cuando el enlace directo daría solo 2 paradas y `maxSteps >= 3`, busca un puente intermedio
 * para ofrecer un recorrido de 3 a `maxSteps` paradas.
 */
export function findMusicalBridge(fromCode: string, toCode: string, maxSteps = 6): MusicalBridge | null {
  const start = fromCode.toUpperCase();
  const goal = toCode.toUpperCase();
  const limit = Math.max(1, Math.min(6, Math.floor(maxSteps)));
  if (!AVAILABLE.has(start) || !AVAILABLE.has(goal)) return null;

  if (start === goal) {
    const country = countryByCode(start)!;
    return {
      stops: [{ code: start, name: country.name, scene: SCENES[start][0] }],
      steps: 0,
    };
  }

  const graph = getGraph();

  // Dijkstra acotado por número máximo de pasos (cada arista añade 1 parada).
  type State = { code: string; cost: number; path: Array<{ code: string; edge?: Edge }> };
  const queue: State[] = [{ code: start, cost: 0, path: [{ code: start }] }];

  const buildResult = (path: Array<{ code: string; edge?: Edge }>): MusicalBridge => ({
    stops: path.map((step, i) => {
      const country = countryByCode(step.code)!;
      const nextEdge = path[i + 1]?.edge;
      const scene = step.edge?.toScene ?? nextEdge?.fromScene ?? SCENES[step.code][0];
      return {
        code: step.code,
        name: country.name,
        scene,
        reason: step.edge?.reason,
        // Una parada puede unirse a la anterior por una escena y a la siguiente por otra: se dice desde cuál se sale.
        via: step.edge && path[i - 1].edge && step.edge.fromScene.label !== path[i - 1].edge!.toScene.label && step.edge.kind !== 'neighbor' ? step.edge.fromScene.label : undefined,
        linkKind: step.edge?.kind,
      };
    }),
    steps: path.length - 1,
  });

  // Si `limit >= 3`, preferimos evitar un salto directo de solo 2 paradas para armar una cadena real.
  const search = (allowDirect: boolean): MusicalBridge | null => {
    const q: State[] = [...queue];
    const seen = new Map<string, number>();
    while (q.length) {
      q.sort((a, b) => a.cost - b.cost || a.path.length - b.path.length || a.code.localeCompare(b.code));
      const curr = q.shift()!;
      const hops = curr.path.length - 1;
      if (curr.code === goal) {
        if (allowDirect || hops >= 2) return buildResult(curr.path);
        continue;
      }
      if (hops >= limit) continue;

      const stateKey = `${curr.code}:${hops}`;
      const prevBest = seen.get(stateKey);
      if (prevBest !== undefined && prevBest <= curr.cost) continue;
      seen.set(stateKey, curr.cost);

      for (const edge of graph.get(curr.code) ?? []) {
        if (curr.path.some((p) => p.code === edge.to)) continue;
        if (!allowDirect && hops === 0 && edge.to === goal) continue;
        const nextCost = curr.cost + edge.weight;
        const nextKey = `${edge.to}:${hops + 1}`;
        if ((seen.get(nextKey) ?? Infinity) <= nextCost) continue;
        // Pequeña guarda extra para mantener la cola compacta.
        if (hops + 1 === limit && edge.to !== goal) continue;
        q.push({ code: edge.to, cost: nextCost, path: [...curr.path, { code: edge.to, edge }] });
      }
    }
    return null;
  };

  if (limit >= 2) {
    const bridged = search(false);
    if (bridged) return bridged;
  }
  return search(true);
}
