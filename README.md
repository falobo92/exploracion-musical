# Atlas Sónico

Explorador personal de música poco conocida del mundo, como **app de escritorio** (Windows, macOS y Linux).
Escribe lo que quieres escuchar con tus palabras («rock con zampoñas», «rock sin guitarras», «música para
escuchar mientras hago aseo»), explora desde el **mapa** o **al azar**, y elige **qué tan conocida** quieres
que sea la música. Cada exploración trae una **nota** sobre el estilo y el lugar, escrita por tu IA o, si no
tienes, sacada de Wikipedia.

**No necesita claves de API ni variables de entorno.** No hay servidor: todo corre en tu equipo y con tus cuentas.

## Cómo funciona sin claves

| Qué | De dónde sale |
| --- | --- |
| Búsqueda, radio, tus listas, «Me gusta», crear listas | **YouTube Music** con tu sesión (la misma API interna que usa music.youtube.com) |
| Reproducción | El reproductor oficial de YouTube Music, con tu sesión, dentro de la app (sin anuncios si tienes Premium) |
| Buscar en Spotify, tus listas, crear listas, abrir en la app | **Spotify** con tu sesión (el token del reproductor web oficial) |
| Artistas reales por país, género y época; de dónde es cada artista | **MusicBrainz**, base de datos musical abierta y gratuita |
| Entender frases, elegir canciones y escribir la nota | **Tu IA con tu cuenta**: Claude, ChatGPT o Gemini (ver abajo), u Ollama en tu equipo |
| Nota cuando no hay IA | **Wikipedia** en español |

Para iniciar sesión en YouTube Music y Spotify, la app abre las **páginas oficiales**. Las cookies quedan
guardadas solo en este equipo, en un espacio aparte (`persist:atlas-services`). «Desconectar» las borra.
Sin iniciar sesión también funciona: YouTube Music se usa de forma anónima.

## IA con tu cuenta (Claude, ChatGPT o Gemini)

Atlas Sónico no pide claves: usa la **herramienta oficial de línea de comandos** de cada servicio, instalada
en tu equipo y con tu sesión. La app la ejecuta en segundo plano, en una carpeta temporal vacía y sin permiso
para modificar nada, y le pide un plan en JSON (qué entendió, una nota de 2–3 párrafos, búsquedas y canciones concretas). Cada
canción propuesta se comprueba en YouTube Music antes de mostrarse. La app nunca ve tu contraseña ni tus tokens.

| Servicio | Herramienta | Instalar | Iniciar sesión |
| --- | --- | --- | --- |
| Claude (Pro/Max) | Claude Code | `npm install -g @anthropic-ai/claude-code` | En Ajustes → «Iniciar sesión» (abre `claude auth login`) |
| ChatGPT (Plus/Pro/Team) | Codex CLI | `npm install -g @openai/codex` | En Ajustes → «Iniciar sesión» (abre la página de OpenAI) |
| Gemini (cuenta de Google) | Gemini CLI | `npm install -g @google/gemini-cli` | En Ajustes → «Iniciar sesión» (abre `gemini` para elegir «Login with Google») |
| Ollama (local, sin cuenta) | Ollama | [ollama.com](https://ollama.com/download) | No hace falta |

- Cada exploración cuenta para los límites de tu plan.
- **Solo para uso personal.** Las condiciones de Anthropic no permiten que aplicaciones de terceros ofrezcan el
  inicio de sesión de Claude.ai a otras personas. Si algún día distribuyes la app, desactiva esta opción o
  cámbiala por la API con su propia cuenta de consola.
- En Ajustes puedes elegir cuál usar o «Sin IA».

## Qué tan conocida

| Opción | Criterio (reproducciones en YouTube) |
| --- | --- |
| Desconocida | Menos de 50 mil, y el vídeo más visto del artista no pasa de 800 mil |
| De culto | Entre 50 mil y 1 millón; el artista no pasa de 25 millones |
| Cualquiera | Sin filtro |
| Conocida | Más de 1 millón |

Las canciones del catálogo de YouTube Music no informan reproducciones, así que para los artistas sin datos
la app mira su vídeo más visto (una búsqueda por artista, guardada mientras la app está abierta).

## Funciones

- **Explorar** con una frase, con filtros opcionales de lugar, escena y época, o **Al azar** (un país y una
  escena del atlas). Los resultados llegan en vivo y se pueden detener. La nota explica cómo se eligieron las canciones.
- **Mapa** vectorial (sin teselas externas): toca un país para leer sobre su música, ver sus escenas y explorarlas.
  «País al azar» elige uno por ti. Los países que has escuchado se marcan en azul.
- **Reproductor** con panel «Reproduciendo» (vídeo y cola, arrastrar para ordenar), radio al terminar,
  teclas multimedia e historial (cuenta a los 30 s).
- **Biblioteca**: favoritas, exploraciones guardadas, historial, tus listas de YouTube Music y Spotify.
- **Guardar** en la app, como lista privada de YouTube Music o como lista de Spotify. **Exportar** a texto, CSV, JSON o M3U.
- **Atajos**: `Ctrl/⌘ K` buscar, `Espacio` reproducir, `Q` panel, `L` favorita, `1–4` secciones (lista completa en Ajustes).
- Tema claro y oscuro según el sistema.

## Uso

Requisitos: Node.js 22 o superior.

```bash
npm install
```

```bash
npm run dev
```

Para crear el instalador de tu sistema (queda en `release/`):

```bash
npm run dist
```

O para uno en concreto: `npm run dist:win`, `npm run dist:mac`, `npm run dist:linux`.

| Script | Qué hace |
| --- | --- |
| `npm run typecheck` | Revisa los tipos del proceso principal y de la interfaz |
| `npm test` | Pruebas unitarias (Vitest) |
| `npm run dev:web` | Modo navegador (demo reducida, ver abajo) |
| `npm run data:countries` | Regenera la tabla de países desde `world-countries` |

## Diseño

Minimalista, tipo cuaderno de campo: papel cálido, tinta casi negra, líneas finas y **un solo color de acento**.
Tipografías: Instrument Serif (títulos), Newsreader (la nota) y Schibsted Grotesk (interfaz).
El azul vive en una sola variable, al inicio de `src/renderer/src/index.css`:

```css
:root {
  --accent: #0057b8;        /* cámbialo por el tono exacto */
  --accent-strong: #00479a; /* el mismo, algo más oscuro (al pasar el cursor) */
}
```

(Y su versión para el tema oscuro, un poco más abajo en el mismo archivo.)

## Arquitectura

```
src/
  main/        Proceso principal de Electron: sesiones, YouTube Music (youtubei.js), Spotify,
               MusicBrainz, IA con tu cuenta (ai.ts) y el reproductor (una vista de YouTube Music)
  preload/     Puente seguro (contextBridge) y el script del reproductor
  shared/      Tipos, contrato del puente (AtlasBridge), plan de IA, Wikipedia y utilidades
  renderer/    Interfaz React 19 + Tailwind 4 + Zustand + Leaflet
    src/lib/       interpret.ts (frases sin IA), discovery.ts (motor de búsqueda y popularidad)
    src/platform/  bridge.ts (escritorio) y webBridge.ts (navegador)
```

Toda la interfaz habla con la plataforma a través de **`AtlasBridge`** (`src/shared/bridge.ts`).

### Camino a móvil

La interfaz ya es adaptable (navegación inferior, reproductor compacto y paneles a pantalla completa en
pantallas chicas). Para una app móvil bastaría con implementar `AtlasBridge` en Capacitor o React Native:
la lógica de descubrimiento, los datos y las vistas se reutilizan. En móvil no hay herramientas de línea de
comandos, así que la IA tendría que ir por otra vía (por ejemplo, la API con su propia cuenta).

### Modo navegador

`npm run dev:web` abre la interfaz en el navegador. Ahí solo funcionan MusicBrainz, Wikipedia, Ollama y el
reproductor incrustado de YouTube. Sirve para probar la interfaz; para el uso real, la app de escritorio.

## Limitaciones conocidas

- La popularidad se mide con las reproducciones de YouTube: una subida concreta no siempre refleja la fama de la canción.
- «Sin guitarras» y similares los resuelve sobre todo la IA; sin IA solo se filtran títulos que nombran lo que no quieres.
- Spotify no permite reproducir fuera de su app sin una clave de desarrollador: todo suena por YouTube Music.
- Sin YouTube Premium, YouTube Music muestra anuncios; la app lo indica en el reproductor.
- La API interna de YouTube Music y el reproductor web de Spotify pueden cambiar sin aviso. Si algo deja de
  funcionar, suele bastar con actualizar `youtubei.js` (`npm update youtubei.js`).
- MusicBrainz admite una consulta por segundo: la ubicación de artistas en el mapa se completa en segundo plano.
