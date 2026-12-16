# Atlas Sónico

Explorador personal de música del mundo, ahora como **app de escritorio** (Windows, macOS y Linux).
Busca por país, escena, época, ánimo o una frase libre; escucha con **tu propia cuenta de YouTube Music**,
guarda en tu **Spotify** o en tu **YouTube Music**, y ve cómo se ilumina tu mapa a medida que escuchas.

**No necesita claves de API ni variables de entorno.** No hay servidor: todo corre en tu equipo.

## Cómo funciona sin claves

| Qué | De dónde sale |
| --- | --- |
| Búsqueda, radio, tus listas, «Me gusta», crear listas | **YouTube Music** con tu sesión (la misma API interna que usa music.youtube.com) |
| Reproducción | El reproductor oficial de YouTube Music, con tu sesión, dentro de la app (sin anuncios si tienes Premium) |
| Buscar en Spotify, tus listas, crear listas, abrir en la app | **Spotify** con tu sesión (el token del reproductor web oficial) |
| Artistas reales por país, género y época; de dónde es cada artista | **MusicBrainz**, base de datos musical abierta y gratuita |
| Ideas a partir de frases libres (opcional) | **Ollama**, un modelo de IA que corre en tu equipo |

Para iniciar sesión, la app abre las **páginas oficiales** de Google y Spotify. Las cookies quedan guardadas
solo en este equipo, en un espacio aparte (`persist:atlas-services`). «Cerrar sesión aquí» las borra.

Sin iniciar sesión también funciona: YouTube Music se usa de forma anónima.

## Funciones

- **Explorar**: frase libre + continente, país, escena del país, estilo, década y ánimo. Fuentes: mezcla,
  atlas de artistas (MusicBrainz), YouTube Music, Spotify o IA local. «Sorpréndeme» arma una ruta al azar.
  Los resultados llegan en vivo y se pueden detener. Se descartan mezclas de una hora, karaokes y compilados.
- **Mapa vectorial** (sin teselas externas): resultados como ecos de sonar, ficha de cada país con sus
  escenas, y un **pasaporte** que ilumina los países que has escuchado.
- **Reproductor** con cola (arrastrar para ordenar), aleatorio, repetir, radio de YouTube Music al terminar,
  vídeo cuando lo hay, teclas multimedia del sistema e historial (cuenta a los 30 s).
- **Biblioteca**: favoritas, exploraciones guardadas, tus listas y «Me gusta» de YouTube Music, tus listas de Spotify.
- **Guardar** cualquier selección en la app, como lista privada de YouTube Music o como lista de Spotify.
- **Exportar** a texto, CSV, JSON o M3U.
- **Búsqueda rápida** (`Ctrl/⌘ K`) con sugerencias de YouTube Music, y atajos de teclado para todo
  (la lista completa está en «Cuentas»).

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

Otros scripts:

| Script | Qué hace |
| --- | --- |
| `npm run typecheck` | Revisa los tipos del proceso principal y de la interfaz |
| `npm test` | Pruebas unitarias (Vitest) |
| `npm run dev:web` | Modo navegador (demo reducida, ver abajo) |
| `npm run data:countries` | Regenera la tabla de países desde `world-countries` |

### IA local (opcional)

1. Instala [Ollama](https://ollama.com).
2. Descarga un modelo, por ejemplo: `ollama pull llama3.2`.
3. En «Cuentas», pulsa «Buscar de nuevo». La fuente «IA local» se activa sola.

## Arquitectura

```
src/
  main/        Proceso principal de Electron: sesiones, YouTube Music (youtubei.js),
               Spotify, MusicBrainz, Ollama y el reproductor (una vista oculta de YouTube Music)
  preload/     Puente seguro (contextBridge) y el script del reproductor
  shared/      Tipos, contrato del puente (AtlasBridge) y utilidades sin dependencias de plataforma
  renderer/    Interfaz React 19 + Tailwind 4 + Zustand + Leaflet
    src/platform/  bridge.ts (escritorio) y webBridge.ts (navegador)
```

Toda la interfaz habla con la plataforma a través de **`AtlasBridge`** (`src/shared/bridge.ts`).
La app de escritorio lo implementa con tus sesiones; el modo navegador tiene una versión reducida.

### Camino a móvil

La interfaz ya es adaptable (navegación inferior, reproductor compacto y paneles a pantalla completa en
pantallas chicas). Para una app móvil bastaría con implementar `AtlasBridge` en Capacitor o React Native:
la lógica de descubrimiento (`lib/discovery.ts`), los datos y las vistas se reutilizan tal cual.

### Modo navegador

`npm run dev:web` abre la interfaz en el navegador. Los navegadores no permiten usar tus sesiones de otros
sitios, así que ahí solo funciona el atlas de artistas (MusicBrainz), la IA local y el reproductor
incrustado de YouTube. Sirve para probar la interfaz; para el uso real, la app de escritorio.

## Limitaciones conocidas

- Spotify no permite reproducir fuera de su app sin una clave de desarrollador: dentro de Atlas Sónico
  todo suena por YouTube Music, y las canciones de Spotify se buscan ahí. «Abrir en Spotify» las abre en su app.
- Sin YouTube Premium, YouTube Music muestra anuncios; la app los detecta y lo indica en el reproductor.
- La API interna de YouTube Music y el reproductor web de Spotify pueden cambiar sin aviso. Si algo deja de
  funcionar, suele bastar con actualizar `youtubei.js` (`npm update youtubei.js`).
- MusicBrainz admite una consulta por segundo: la ubicación de artistas en el mapa se completa en segundo
  plano y queda guardada.
