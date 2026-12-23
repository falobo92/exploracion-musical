# Atlas Sónico

Explorador personal de música poco conocida del mundo, como **app de escritorio** (Windows, macOS y Linux),
como **página para el iPhone**, servida por tu computador, y como **página web privada** en Vercel, con usuario y contraseña.
Escribe lo que quieres escuchar con tus palabras («punk escocés», «rap japonés», «canciones que conoces sin
saberlo», «música de comerciales de los 90», «rock sin guitarras»), toca un estilo en el **globo** o ve **al azar**, y elige
**qué tan conocida** quieres que sea la música. De cada canción ves de dónde es quien la hace y **qué dato está
comprobado y cuál no**. Cada exploración trae una **nota** sobre el estilo y el lugar, escrita por tu IA o tomada de Wikipedia. De cualquier canción puedes pedir una **ficha con
curiosidades** (la canción, el álbum, el artista y qué escuchar después) y hacerle preguntas a la IA.

**No necesita claves de API ni variables de entorno.** En el escritorio no hay servidor: todo corre en tu equipo y
con tus cuentas. La versión web usa una sola función de Vercel (ver [Versión web privada](#versión-web-privada-vercel)).

## Cómo funciona sin claves

| Qué | De dónde sale |
| --- | --- |
| Búsqueda, radio, tus listas, «Me gusta», crear listas | **YouTube Music** con tu sesión (la misma API interna que usa music.youtube.com) |
| Reproducción | El reproductor oficial de YouTube Music, con tu sesión, dentro de la app (sin anuncios si tienes Premium) |
| Buscar en Spotify, tus listas, crear listas, abrir en la app | **Spotify** con tu sesión (el token del reproductor web oficial) |
| Artistas reales por país, género y época; de dónde es cada artista | Un **catálogo incluido en la app** (unos 100 mil artistas de 220 países, sacado de Wikidata) y, para lo que falte, **Wikidata**, **MusicBrainz** y categorías musicales de **Wikipedia**, abiertos y gratuitos |
| Entender frases, elegir canciones y escribir la nota | **Tu IA con tu cuenta**: Claude, ChatGPT o Gemini (ver abajo), u Ollama en tu equipo |
| Contexto cuando no hay IA | Datos de las canciones y **Wikipedia** en español para temas generales |

Para iniciar sesión en YouTube Music y Spotify, la app abre las **páginas oficiales**. Las cookies quedan
guardadas solo en este equipo, en un espacio aparte (`persist:atlas-services`). «Desconectar» las borra.
Sin iniciar sesión también funciona: YouTube Music se usa de forma anónima.

## IA con tu cuenta (Claude, ChatGPT o Gemini)

Atlas Sónico no pide claves: usa la **herramienta oficial de línea de comandos** de cada servicio, instalada
en tu equipo y con tu sesión. La app la ejecuta en segundo plano, en una carpeta temporal vacía y sin permiso
para modificar el proyecto. En una misma solicitud, la IA propone canciones y escribe el contexto de la
escena. Atlas busca las canciones a medida que el proveedor las entrega. La respuesta viene en un formato fijo y
se guarda: repetir una búsqueda no vuelve a gastar. Claude y Codex se ejecutan sin tus ajustes, plugins ni
servidores MCP, que se pagarían en tokens en cada consulta. Si la IA falla o se agota el tiempo de espera, los catálogos siguen aplicando los filtros.
La app nunca ve tu contraseña ni tus tokens.

| Servicio | Herramienta | Instalar | Iniciar sesión |
| --- | --- | --- | --- |
| Claude (Pro/Max) | Claude Code | `npm install -g @anthropic-ai/claude-code` | En Ajustes → «Iniciar sesión» (abre `claude auth login`) |
| ChatGPT (Plus/Pro/Team) | Codex CLI | `npm install -g @openai/codex` | En Ajustes → «Iniciar sesión» (abre la página de OpenAI) |
| Gemini (cuenta de Google) | Antigravity CLI (`agy`), el reemplazo de Gemini CLI | Windows (PowerShell): `irm https://antigravity.google/cli/install.ps1 \| iex` · Linux/macOS: `curl -fsSL https://antigravity.google/cli/install.sh \| bash` | En Ajustes → «Iniciar sesión» (abre `agy login`, que te lleva a entrar con Google) |
| Ollama (local, sin cuenta) | Ollama | [ollama.com](https://ollama.com/download) | No hace falta |

- **Modelo y razonamiento**: todas las IA se configuran igual en Ajustes, con dos selectores (qué modelo y
  cuánto piensa). Menos razonamiento = respuestas más rápidas y menos uso de tu plan.
- **Uso de la IA** (Ajustes): tokens de hoy y de la semana, tiempo de respuesta, uso por tarea y, con Claude Code
  y Codex, el % usado de tu sesión de 5 horas y de tu semana, tal como lo informa la propia herramienta. Puedes
  ponerte un presupuesto diario de tokens para ver el % diario y semanal.
- Cada exploración cuenta para los límites de tu plan.
- **Solo para uso personal.** Las condiciones de Anthropic no permiten que aplicaciones de terceros ofrezcan el
  inicio de sesión de Claude.ai a otras personas. Si algún día distribuyes la app, desactiva esta opción o
  cámbiala por la API con su propia cuenta de consola.
- En Ajustes puedes elegir cuál usar o «Sin IA».

## Búsqueda por período y escena

«Bandas chilenas de rock emergente entre 2024 y 2026» pide grabaciones publicadas de 2024 a 2026, ambos
incluidos. Para «emergente», Atlas admite proyectos iniciados en ese período o hasta cinco años antes.
«Bandas formadas entre 2024 y 2026» aplica el intervalo a la formación del grupo.

Atlas contrasta el país, los estilos y las fechas con MusicBrainz y Wikidata. Para búsquedas por país y período
solo admite artistas con origen comprobado. También consulta las fechas de primera publicación de las
grabaciones. Si una canción propuesta por la IA coincide en artista y título pero solo el modelo aporta
el año, se muestra con «?» y se priorizan las fechas de catálogo. Una selección puede tener menos
canciones que las solicitadas.

## Qué está comprobado y qué no

Bajo cada canción se lee lo que falta confirmar, y su ficha muestra cada dato con su fuente. La palabra de la IA
ordena, pero nunca cuenta como comprobación.

- **Origen y estilo**: la ficha del artista en el catálogo de la app, Wikidata o MusicBrainz. Las regiones con música propia (Escocia, País
  Vasco, Rapa Nui, Chiloé, Okinawa, Zanzíbar, Bali, Tuvá…) se comprueban por ciudad: ser británico no basta para «punk escocés».
- **Nombres repetidos**: si varios artistas de YouTube se llaman igual y la ficha no enlaza su canal, el origen queda sin confirmar.
- **Géneros**: un árbol propio (`src/shared/genreTree.ts`) sabe que el oi! es punk o que el ethio-jazz es jazz.
- **Orden**: primero lo comprobado, sin repetir artista hasta agotar los demás, y antes quienes hacen sobre todo ese estilo.
- Se descartan karaokes, tutoriales, mezclas, música de catálogo para vídeos y canales que no son un artista.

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
- **Globo** siempre presente, con los estilos escritos sobre cada lugar (sin teselas ni servicios externos). Toca un estilo y
  vuela hasta allí, lo busca y empieza a sonar. El país que suena lleva su borde en celeste. Toca un país, una región o un continente para abrir su página: resumen de
  Wikipedia, estilos, regiones y vecinos. Al acercarte aparecen más nombres.
  Se ve con **relieve** o **plano** y esquemático, más liviano: se cambia con el botón que está bajo el zoom. Costas y fronteras se dibujan como
  líneas a la resolución de la pantalla, así que siguen nítidas al acercarse. El buscador también encuentra lugares y estilos.
- **Seguir avión** (el botón con el avión, o la tecla G). Cuando la música cambia de lugar, un pequeño avión con una estela de pulsos une los dos puntos.
  Para que la cámara viaje con él, pulsa el botón del globo o la tecla `G`. Vuelve a pulsar, arrastra el globo
  o cambia el zoom para explorar libremente. Si activas la reducción de movimiento del sistema, verás el destino
  directamente. Los pulsos de la estela son una animación gráfica.
- **Buscar por fechas** («2024-2026», «emergentes», «de los 90») deja fuera remasterizados y recopilatorios: cuenta el año en que
  salió la canción, no el de la reedición. En el escritorio, el catálogo de Discogs (opcional) dice además si una banda ya publicaba antes.
- **Reproductor**: la barra, el panel «Suena ahora» y las listas dicen siempre lo mismo: qué suena, de dónde viene y qué sigue.
  Lo que añades tú suena antes que el resto de la lista. El panel muestra el disco o, si la grabación lo tiene, el
  **vídeo**. La cola se ordena arrastrando y se conserva al cerrar la app. Al terminar puede seguir la radio.
  Admite teclas multimedia y guarda un historial (cuenta a los 30 s). Si una versión no se puede reproducir (bloqueada en tu país,
  retirada, con verificación de edad), lo detecta al momento y prueba otra versión de la misma canción antes de
  pasar a la siguiente.
  Con Premium, el escritorio pide siempre el sonido de 256 kb/s y la mejor imagen del vídeo. «Suena ahora» muestra los kb/s que llegan de verdad:
  algunas grabaciones no tienen versión de 256.
- **Sobre la canción** (`I`, su botón en el reproductor o el menú de cualquier canción): una ficha breve con la
  historia de la canción y su época, los discos del artista (año, sello y portada; un clic los pone), datos de los
  catálogos y por dónde seguir: artistas que comparten público y canciones del mismo país, estilo y años. Todo eso sale
  de Discogs y YouTube Music, sin IA; tu IA solo escribe el texto y responde lo que le preguntes, con preguntas
  sugeridas para esa canción. Lo leído y lo respondido queda guardado.
- **Crear una parecida**: con una lista abierta (tuya, de YouTube Music, de Spotify) o desde la cola, arma otra con el
  mismo aire y sin repetir ninguno de sus artistas ni canciones. No gasta IA. «Otra parecida» trae otra tanda.
- **Buscar los datos que faltan**: si una lista tiene canciones sin país, cruza Wikidata, MusicBrainz, Discogs y la ficha de
  YouTube Music (dos fuentes que coinciden distinguen a los que se llaman igual) y le pregunta a tu IA solo por el resto.
  Lo que dice la IA lleva «?» hasta que un catálogo lo confirme.
- **Quedaron fuera**: lo que una búsqueda encontró y no entró sigue al final de la lista, con el motivo (la lista estaba llena,
  no se pudo comprobar, otro estilo, otro año, otro país). Se puede escuchar y agregar.
- **El corazón**: un clic la guarda en favoritas (relleno); doble clic le da además «Me gusta» en YouTube Music (rojo).
- **Popularidad**: siempre empieza en «Cualquiera» y se cambia junto a los resultados (desconocida, de culto, conocida).
- **Lo que escucho**: el mismo globo, iluminado por dónde escuchas más música (historial, favoritas, listas guardadas y, en el escritorio,
  tus «Me gusta» y listas de YouTube Music y Spotify), cuántos países y continentes ya sonaron, ranking de países
  y **próximos destinos**: países que nunca escuchaste, empezando por los continentes que menos recorres.
- **Un país nuevo**: un país que nunca escuchaste y artistas que no están en tu historial, tus favoritas
  ni tus listas. La siguiente queda preparada en segundo plano para que el botón responda al instante.
- **Rápida**: las exploraciones y búsquedas se guardan en caché (una búsqueda repetida sale al instante;
  «Otras canciones» pide canciones distintas, con otro enfoque y sin repetir artistas). El buscador sugiere tus búsquedas y las de YouTube Music, y
  prepara en segundo plano lo que dejas marcado o bajo el cursor.
- **Biblioteca**: favoritas, exploraciones guardadas, historial (canciones escuchadas y búsquedas, también las del mapa), tus listas de YouTube Music y Spotify.
- **Guardar** en la app, como lista privada de YouTube Music o como lista de Spotify. **Exportar** a texto, CSV, JSON o M3U.
- **Atajos**. `Ctrl/⌘ K` buscar, `Espacio` reproducir, `Q` panel, `I` sobre la canción, `L` favorita, `G` activar o soltar el seguimiento del avión, `Alt ←/→` volver o avanzar (lista completa en Ajustes).
- **Empezar de cero** (Ajustes → Datos): elige qué borrar (ajustes, caché, exploraciones, uso de la IA, biblioteca
  y, en el escritorio, las sesiones de YouTube Music y Spotify) y la app vuelve a su estado inicial.
- Tema oscuro de fábrica; el claro y el del sistema se eligen en Ajustes.

## Instalar la app de escritorio

La forma fácil, sin instalar nada para compilar:

1. Abre [la última versión](https://github.com/falobo92/exploracion-musical/releases/latest) en **Releases**
   (no hace falta cuenta de GitHub).
2. Descarga el de tu sistema:
   - **Windows**: `AtlasSonico-<versión>-setup.exe`.
   - **Linux**: `AtlasSonico-<versión>-linux-x86_64.AppImage` (dale permiso de ejecución y ábrelo).
3. Abre el instalador.

Los instaladores no llevan firma de pago, así que el sistema avisa la primera vez:

- **Windows** («Windows protegió su PC»): «Más información» → «Ejecutar de todas formas».

### Actualizaciones automáticas

Cada cambio que se sube a `main` se publica solo como una versión nueva (2.0.N) en **Releases**. La app
instalada la busca al abrirse y cada 4 horas, la descarga en segundo plano y avisa cuando está lista:
pulsa «Reiniciar ahora» o simplemente ciérrala, y la próxima vez abre actualizada. Tus ajustes, sesiones,
historial y listas se conservan. El estado se ve en Ajustes → Acerca de, con el botón «Buscar ahora».

En Linux se actualiza sola el AppImage. Se guardan las 5 versiones más recientes; las ramas de trabajo
solo generan instaladores de prueba en **Actions → Instaladores de escritorio → Artifacts** (duran 30 días).

Una vez instalada: Ajustes → Cuentas para tu YouTube Music, y Ajustes → Inteligencia artificial para tu
Claude, ChatGPT o Gemini (instala antes su herramienta, ver la tabla de arriba).

## En el iPhone

Se abre en Safari la web de Vercel y queda en la pantalla de inicio. Si tu computador está encendido y unido a la web (*Ajustes › Teléfono*), el
teléfono usa también tus IA, los discos de Discogs y tus cuentas de música. Para bloquear la pantalla, abre la canción en YouTube Music o Spotify desde *Suena ahora*. También puedes pasar la cola. La reproducción en segundo plano depende de la otra app y de tu plan.
[Guía paso a paso](docs/iphone.md).

## Uso (desarrollo)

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
| `npm run typecheck` | Revisa los tipos del proceso principal, la interfaz y el servidor web |
| `npm test` | Pruebas unitarias (Vitest) |
| `npm run dev:web` | Versión web en tu equipo (interfaz + `/api` en el mismo servidor de Vite) |
| `npm run build:vercel` | Construye `.vercel/output` (lo que publica Vercel) |
| `npm run data:countries` | Regenera la tabla de países desde `world-countries` |
| `npm run data:genres` | Regenera el árbol de géneros desde Wikidata |
| `npm run data:artists` | Regenera el catálogo de artistas desde Wikidata (después del árbol de géneros; si el espejo agota su cupo por hora, sigue por lotes con el servicio oficial; tarda cerca de media hora) |
| `npm run data:discogs -- <discogs_AAAAMMDD_releases.xml.gz> <salida.sqlite>` | Crea el catálogo de discos de Discogs para el escritorio (unos 8 min). El archivo se baja de [data.discogs.com](https://data.discogs.com) (11 GB, CC0) y el resultado va en la carpeta de datos de la app con el nombre `discogs.sqlite` (en Linux, `~/.config/Atlas Sónico/`). Es opcional y no se sube al repositorio |

## Diseño

El globo comparte la pantalla con la búsqueda y las carátulas de descubrimiento. La interfaz usa Archivo
y toma su color de acento de la carátula que está sonando. Las variables de los temas claro y oscuro
están en `src/renderer/src/tokens.css`, y las reglas, en [DESIGN.md](DESIGN.md). La [revisión de la aplicación](AUDITORIA.md) recoge los cambios y las pruebas.

## Arquitectura

```
src/
  main/        Proceso principal de Electron: sesiones, YouTube Music (youtubei.js), Spotify,
               MusicBrainz, IA con tu cuenta (ai.ts) y el reproductor (una vista de YouTube Music)
  preload/     Puente seguro (contextBridge) y el script del reproductor
  shared/      Tipos, contrato del puente (AtlasBridge), tareas y modelos de IA (aiTasks.ts, aiModels.ts),
               uso y límites (aiUsage.ts), búsqueda en YouTube Music (ytCore.ts), Wikipedia y utilidades
  renderer/    Interfaz React 19 + Tailwind 4 + Zustand
    src/components/globe/  El globo, en WebGL2 sin librerías: relieve (scene.ts), plano (flatScene.ts), nombres que no
                   se pisan (labels.ts) y un dibujo 2D para la carga y los equipos sin WebGL (flat.ts)
    src/stores/player.ts, src/lib/playback.ts  Qué suena y qué sigue, en un solo lugar
    src/lib/       catalog.ts (catálogo de artistas), interpret.ts (frases sin IA), discovery.ts (motor de búsqueda y popularidad),
                   ranking.ts (orden), quality.ts (qué es una canción) y trust.ts (qué está comprobado)
    src/platform/  bridge.ts (escritorio o web, con caché delante) y webBridge.ts (web → /api)
server/        Función de Vercel: acceso (auth.ts), YouTube Music anónimo (youtube.ts), Gemini con tu clave (gemini.ts), IA de Vercel (ai.ts),
               caché en dos niveles (cache.ts), Redis opcional (store.ts) y biblioteca sincronizada (state.ts)
scripts/build-vercel.mjs  Construye la salida para Vercel (Build Output API)
```

Toda la interfaz habla con la plataforma a través de **`AtlasBridge`** (`src/shared/bridge.ts`).

### iPhone

La web se une al computador con un puente: él pregunta (`src/main/relay.ts`), la web deja pedidos en Redis (`server/relay.ts`, `server/relayStore.ts`) y
la página los recoge (`src/renderer/src/platform/relaySend.ts`). Por la red privada, en cambio, la página la sirve el computador
(`src/renderer/src/platform/linkedBridge.ts`).

Hay además una [app instalable](docs/iphone-app.md) (`ios/`, `src/renderer/src/platform/phone/`), sin publicar. Tiene tres piezas:

- **La interfaz**, empaquetada dentro de la app.
- **El agente** (`src/phone/agent.ts`), que vive en la página de YouTube Music y lleva la cola: con la pantalla apagada
  el teléfono duerme la interfaz, pero no la página que suena.
- **Una capa nativa** pequeña en Swift: audio, red, llavero y cámara.

El enlace con el computador está en `src/main/link.ts` (servidor), `src/main/tailscale.ts` y `src/shared/link.ts` (qué se puede pedir).
`npm run build:phone` arma la interfaz y el agente; `npm run phone:sim` la abre en el escritorio.

## Versión web privada (Vercel)

La misma interfaz como página protegida con usuario y contraseña. Corre en una sola función de Vercel
(`server/`) que busca en YouTube Music, guarda en caché y usa Gemini con tu clave gratis (o la IA de tu cuenta de Vercel).
Sin sesión, la página solo muestra la pantalla de acceso y todo `/api/*` responde «no autorizado».

### Publicarla

1. Entra a [vercel.com/new](https://vercel.com/new), importa este repositorio y pulsa **Deploy** sin cambiar
   nada: `vercel.json` ya dice cómo construirla.
2. Vercel publica en producción la rama principal (`main`). Cualquier otra rama genera una vista previa con su
   propio enlace. Para que producción use otra rama: *Settings → Environments → Production → Branch Tracking*.
3. Abre el enlace y entra con tu usuario y la contraseña inicial.

Recomendado (plan gratis):

- **Redis (Upstash)**: en el proyecto, *Storage → Create Database → Upstash for Redis*, conéctalo y vuelve a
  desplegar. Con eso puedes **cambiar la contraseña en Ajustes → Acceso**, cerrar la sesión en todos tus
  dispositivos, sincronizar tu biblioteca entre dispositivos y compartir la caché de búsquedas.
- **IA con Gemini gratis** (lo más simple): crea una clave en [Google AI Studio](https://aistudio.google.com/apikey)
  con tu cuenta de Google (no pide tarjeta) y pégala en *Ajustes → Inteligencia artificial*. Se guarda en tu
  Redis, nunca vuelve al navegador y se prueba antes de guardarla. La app descubre qué modelos de Gemini tiene
  tu clave, usa el mejor Flash y, si se acaba la cuota gratis de uno, prueba otro. El nivel gratis tiene un
  límite diario y Google puede usar lo que envías (aquí, tus búsquedas de música) para mejorar sus productos.
  También sirve la variable `GEMINI_API_KEY` del proyecto en Vercel.
- **IA de Vercel** (alternativa): la AI Gateway de tu cuenta de Vercel, sin claves (token OIDC del proyecto).
  Su crédito gratis exige una tarjeta registrada en el equipo de Vercel. Sin IA, la nota sale de Wikipedia.

Variables opcionales (no hacen falta): `ATLAS_SECRET` (firma de las sesiones; si falta se genera una y, con
Redis, se guarda), `ATLAS_REGION` (región de la función; por defecto `gru1`, São Paulo) y
`AI_GATEWAY_API_KEY` (si prefieres una clave al token OIDC) y `GEMINI_API_KEY` (si prefieres no pegarla en Ajustes).

### Seguridad

- El código no tiene el usuario ni la contraseña en claro: solo un hash PBKDF2-SHA256 de la combinación
  inicial. Como el repositorio es público y la contraseña inicial es corta, **cámbiala apenas publiques**
  (Ajustes → Acceso, con Redis conectado) o deja el repositorio privado.
- La sesión va en una cookie HttpOnly firmada (HMAC) que dura 30 días. Cambiar la contraseña cierra las demás sesiones.
- Tras 6 intentos fallidos desde una conexión se bloquea 15 minutos (y tras 40 en total, una hora).
- Las escrituras exigen una cabecera propia y el mismo origen (protección contra CSRF).

### Qué cambia respecto del escritorio

| | Escritorio | Web |
| --- | --- | --- |
| Búsqueda | YouTube Music con tu sesión | YouTube Music anónimo desde el servidor, con caché |
| IA | Claude, ChatGPT o Gemini con tu suscripción; Ollama | Gemini con tu clave gratis; IA de Vercel; Ollama |
| Tus «Me gusta», listas, crear listas, Spotify | Sí | No (se leen desde la app de escritorio) |
| Biblioteca | En el equipo | En el navegador; con Redis, sincronizada entre dispositivos |

### Velocidad

- Caché en tres niveles: el navegador (IndexedDB), la memoria de la función y Redis. Las búsquedas vacías o
  fallidas no se guardan.
- Precarga: sugerencias marcadas, ejemplos, búsquedas recientes y próximos destinos se preparan en segundo
  plano al dejar el cursor encima.
- La geometría del mundo se descarga aparte, cuando el navegador está libre.
- Para buscar una canción concreta, Atlas prueba primero las canciones del catálogo de YouTube Music.
  Si falta una coincidencia de artista y título, amplía la búsqueda a vídeos y, si está conectado, a Spotify.
- El catálogo de la app contesta sin red. Para los artistas que no están, se pregunta a la vez a Wikidata y a
  MusicBrainz, por lotes. A MusicBrainz se le espera poco, porque su servidor rechaza muchas consultas; lo que falte
  se completa en segundo plano.
  Los límites de espera permiten mostrar resultados parciales mientras llegan más datos.

## Limitaciones conocidas

- La popularidad se mide con las reproducciones de YouTube: una subida concreta no siempre refleja la fama de la canción.
- «Sin guitarras» y similares los resuelve la IA: ningún catálogo dice qué instrumentos suenan. Sin IA se busca lo que
  suele sonar en su lugar (sintetizadores, piano) y puede colarse alguna.
- Spotify no permite reproducir fuera de su app sin una clave de desarrollador: todo suena por YouTube Music.
- Sin YouTube Premium, YouTube Music muestra anuncios; la app lo indica en el reproductor.
- Spotify en el escritorio reutiliza la sesión del reproductor web. La app comprueba el perfil antes
  de indicar que hay conexión. Un error de permisos o una pausa por exceso de peticiones conserva la sesión.
  Cada canción que se exporta debe coincidir en artista y título, salvo que ya tenga su enlace de Spotify.
- La API interna de YouTube Music y el reproductor web de Spotify pueden cambiar sin aviso. Si algo deja de
  funcionar, suele bastar con actualizar `youtubei.js` (`npm update youtubei.js`).
- MusicBrainz admite una consulta por segundo: la ubicación de artistas en el mapa se completa en segundo plano.
- En la web, YouTube puede frenar las búsquedas que llegan desde servidores. Si pasa, la app lo dice; lo que ya
  está en caché sigue funcionando y la app de escritorio no se ve afectada.
- En el iPhone, la página no suena con la pantalla apagada: [qué funciona](docs/iphone.md#qué-funciona).
