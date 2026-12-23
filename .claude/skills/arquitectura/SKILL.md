---
name: arquitectura
description: Mapa de Atlas Sónico. Dónde vive cada cosa, por dónde pasan los datos y qué contratos no se pueden romper. Úsala antes de buscar a ciegas, al ubicar una función nueva o al decidir un cambio estructural.
---

# Mapa del código

## Las piezas

| Zona | Qué hace | Entrada |
| --- | --- | --- |
| `src/main` | Proceso principal: sesiones, reproductor, Spotify, IA por línea de comandos, enlace con el teléfono | `index.ts` (ventanas e IPC), `player.ts`, `ai.ts`, `link.ts`, `relay.ts` |
| `src/preload` | Puente `contextBridge` | `index.ts`, `player.ts` |
| `src/shared` | Contratos y clientes sin interfaz, comunes a todo | `bridge.ts`, `types.ts`, `aiTasks.ts`, `ytCore.ts`, `musicbrainz.ts` |
| `src/renderer/src` | Interfaz | `App.tsx` → `Shell.tsx` → `views/` y `components/` |
| `src/phone` | Agente del reproductor del iPhone | `agent.ts` |
| `server` | Una función de Vercel, `/api/*` | `node.ts` → `handler.ts` |
| `tests` | Vitest en Node, sin DOM | `*.test.ts` |

## Contratos

- **`AtlasBridge`** (`src/shared/bridge.ts`): lo único que la interfaz conoce de la plataforma. Un método nuevo se implementa en el escritorio (`src/main`, `src/preload`), en la web (`platform/webBridge.ts` y `server/handler.ts`) y en el enlace (`platform/linkedBridge.ts`), o declara que ahí no existe.
- **`LINK_CHANNELS`** (`src/shared/link.ts`): la lista cerrada de lo que el teléfono puede pedirle al computador. Nunca una orden suelta. Sus argumentos se comprueban uno por uno en `src/shared/linkArgs.ts`: un canal nuevo lleva ahí su regla.
- **Tareas de IA** (`aiTasks.ts`): prompt, lectura y validación de cada tarea para todos los proveedores.
- **Datos guardados**: los `stores/` de Zustand persisten con clave y versión (`atlas.settings.v3`…). Cambiar su forma exige migración.

## Una búsqueda, de principio a fin

`Search.tsx` → `lib/askFirst.ts` (confirma filtros) → `stores/explore.ts` → `lib/exploreRun.ts` → `lib/interpret.ts` (frase a intención, sin IA) → `lib/scenePipeline.ts` y `lib/discovery.ts` (candidatas) → `lib/identity.ts`, `lib/evidence.ts` y `lib/crateProof.ts` (pruebas) → `lib/trust.ts` (qué está comprobado) → `lib/ranking.ts` → `components/atlas/Results.tsx`. Lo descartado sigue en `lib/leftOut.ts`, con su motivo.

Si la frase pide cómo debe sonar o cuánto durar (`src/shared/conditions.ts`), `exploreRun.ts` envuelve esa búsqueda en `exploreSound`: reúne de más, junta datos con `lib/lineup.ts` (Wikipedia) y `knowledge.tempos` (Deezer), juzga con `lib/soundProof.ts` y suma lo que encuentra `lib/soundSearch.ts`. Las llamadas a la IA pasan por `lib/ai.ts` (caché, vuelos compartidos) y `lib/aiQuota.ts` (descansos por cupo).

Qué suena y qué sigue: `stores/player.ts` y `lib/playback.ts`, en ningún otro sitio. Los fragmentos de 30 s del teléfono: `lib/pocket.ts` y `stores/pocket.ts`, con su propio `<audio>`. Los de 10 s del mapa limpio: `lib/taste.ts` (qué suena), `lib/fader.ts` (un solo `<audio>`) y `stores/taste.ts`; el recorrido, `lib/roam.ts` y `lib/mix.ts`. El globo: `components/globe/` (WebGL2 propio; `scene.ts` con relieve, `earth.ts` y su hilo `earth.worker.ts` preparan los mapas, `flatScene.ts` plano, `labels.ts` nombres, `fx.ts` y `Jet.tsx` el vuelo). Los discos clavados en él: `hooks/useShowcase.ts` elige, `phone/covers.tsx` los dibuja en las dos plataformas y `globe/Gatefold.tsx` es el disco abierto del escritorio. El mapa limpio: `lib/roam.ts` elige el próximo lugar, `stores/ui.ts` (`roam`) recuerda a dónde volver y `atlas/Roam.tsx` lo muestra en las dos plataformas. Los valores visuales: `tokens.css`.

## Deuda conocida

- Archivos muy grandes: `discovery.ts` (1,9 mil líneas), `interpret.ts`, `aiTasks.ts`, `main/ai.ts`, `Globe.tsx`. Léelos por tramos.
- No hay linter ni pruebas de componentes: la interfaz se comprueba con `ver.mjs`.
- El flujo de GitHub corre tipos y pruebas solo en Linux.

## Mantenerlo al día

Si un cambio mueve una pieza, un contrato o este recorrido, corrige aquí la línea afectada en el mismo cambio. Las decisiones con alternativas reales se anotan en `docs/decisiones.md`: fecha, decisión, motivo y qué se descartó. Lo que se lee en el código no se copia aquí.
