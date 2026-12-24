# Decisiones técnicas

Una entrada por decisión con alternativas reales: qué, por qué y qué se descartó. La más nueva, arriba.

## 2026-12-24 · Sobremesa 3D («Estudio Cartográfico») con Three.js diferido

- **Three.js en chunk `lazy`, no WebGL2 propio.** Para lograr biseles CNC, entorno de estudio PMREM, sombras suaves PCF, reflejo de microsurcos PBR, brazo con elevación física en Z y múltiples ángulos de cámara (`Mesa`, `Cenital`), disco con mapa normal radial y fundas físicas que avanzan de atrás hacia adelante, `three` reduce código frágil y permite iteración visual limpia sin añadir peso al arranque inicial (0 KB hasta abrir Sobremesa).
- **Excluido explícitamente del teléfono.** El usuario eligió conservar la vista ligera de funda y vinilo en CSS en móvil; `Turntable3D` solo se importa cuando `!phone`.
- **Visor cartográfico procedural.** En vez de una pantalla decorativa fija, el visor fresado en el plinto dibuja la silueta vectorial real del país desde `SHAPES` (`worldGeometry.ts`), sus coordenadas y la hora local viva, y actúa como puerta directa a «Ver en el globo».
- **Disco en coordenadas polares.** La textura del vinilo va del centro al borde y da la vuelta, con la tangente hacia fuera: el brillo en haces lo calcula el material (`anisotropy`). Se descartaron los surcos dibujados uno a uno en un mapa plano, que de cerca parecían ondas en agua, y el brillo pintado encima.
- **Sombras solo cuando algo se mueve.** `shadowMap.autoUpdate` está apagado; quien mueva una pieza nueva tiene que avisar en `moved`.
- **Se descartó** cargar archivos HDR externos: el entorno de estudio se genera con `PMREMGenerator` en memoria para funcionar sin red y sin descargas.

## 2026-12-24 · Vuelve el inicio simple, y menos de todo

- **Se retiró «La portada del día».** Se eligió sobre un dibujo y se descartó al usarla: tenía ruido, cargaba y saltaba. Volvieron «¿De dónde suena hoy?» y «Órbita», con los modos en un menú.
- **Los discos se preparan para la próxima vez.** La red tarda varios segundos; se descartó mostrar un esqueleto o ir cambiando la lista. En la app real, con lo guardado, no hay ningún salto de diseño en los primeros 14 s. Solo la primera apertura de todas espera a tenerlos.
- **Font Awesome en lugar de Lucide**, por encargo del usuario, que lo prefiere a los trazos dibujados. Se importan las figuras sueltas y un componente propio las pinta: el paquete de React traía estilos y configuración que no hacen falta.
- **El avión es el de Font Awesome**, blanco de noche y de tinta sobre el mapa claro. Su filo va en el mismo componente que su figura: separados, un cambio a medias lo convertía en un cuadro.
- **Los atajos dejaron de verse.** Siguen funcionando y se leen en Ajustes.
- **El museo no baila.** El cuadrado que gira asomaba por sus esquinas y la barra de desplazamiento iba y venía: 6 px a cada lado, dos veces por segundo. Además las fotos del archivo traen el agujero hasta un 4 % fuera del centro. Se busca por los círculos de la foto; medir si los anillos eran parejos falló con las etiquetas cargadas de texto. Sin un centro claro, gira por la mitad de la foto.
- **Seguir el avión se suelta moviendo el mapa.** El botón solo aparece cuando no se sigue: siempre a la vista era un mando más.

## 2026-12-24 · Un inicio con portada y cuatro disposiciones

- **El usuario eligió sobre dibujos.** Se dibujaron tres Sobremesas, tres inicios y una lámina de disposiciones con Antigravity. Ganaron el tocadiscos y «La portada del día». Se descartó un dial de modos: escondía siete de los ocho.
- **La disposición la decide el modo, no un ajuste.** Un selector sería otra cosa que aprender; así, quien juega tiene el mundo entero y quien mira un disco tiene el disco.
- **El tablero mira desde lejos.** Acercarse al país sintonizado dejaba fuera de la pantalla a todos los demás, que es lo que se viene a tocar.
- **Un clic guarda aquí, dos llevan a YouTube Music.** Lo pidió el usuario. Sobremesa hacía las dos cosas con un toque y era la excepción.
- **Con la radio o el museo sonando, el globo no señala la canción en pausa.** Decía «Kingston, Jamaica» con una emisora irlandesa al aire.

## 2026-12-24 · Los modos encuentran sus canciones y recuerdan dónde estabas

- **Primero se encuentra en YouTube Music, después se muestra.** Los modos elegían en Apple y buscaban al ir a sonar: de ahí los «No encontré…». Ahora la canción llega con su enlace.
- **La misma grabación con el nombre escrito de otra forma.** «Кино» y «Kino», o «Mahmoud» y «Mahmud», se reconocen por título y duración, y solo si con su nombre no aparece en ninguna parte. Sin parecido entre los nombres no se acepta: «Summertime» dura lo mismo en la voz de muchas.
- **Por años manda la fecha del disco en YouTube Music.** Apple suele fechar la reedición y admite unas 18 consultas por minuto: una lista de veinte escenas se atascaba. Sin fecha, solo entra quien dejó de tocar a los pocos años; estar activo en 1974 no prueba que la canción sea de 1974.
- **Lo que el árbol de géneros no conoce** (zamrock, chimurenga) sale de YouTube y se queda con quien consta de ese país.
- **Un avión de 16 px.** El anterior medía 32, con motores, sombra y puntas de color, y se dibujaba a 30 cuadros por segundo. Se compararon doce marcadores a tamaño real, entre ellos una punta de luz, un vencejo y un dardo de papel: el delta sigue diciendo «viaje» y se lee entero.

## 2026-12-24 · Los modos se rehacen con un solo marco

- **La radio y el archivo no funcionaban en el escritorio por el puente.** El proceso principal devolvía los datos sueltos y el preload los esperaba envueltos, así que toda respuesta buena se leía como un error. Los dos lados leen ahora `isWrappedChannel` y una prueba impide que se separen.
- **Las salas del museo se definen por artista.** Buscar «blues» en Internet Archive traía fichas que solo nombraban la palabra. Se descartó filtrar por tema.
- **Los modos no buscan estilos como si fueran canciones.** Seis grados pedía «Post-punk chileno» a YouTube Music. Ahora la canción sale de Apple y el país del artista lo confirma el catálogo local; solo si no conoce a nadie se pregunta fuera.
- **Una emisora y un disco del museo usan la barra de siempre** (`stores/channel.ts`). Se descartaron los mandos flotantes sobre el globo, que lo tapaban.
- **Todas las listas aprenden y piden orígenes por la misma vía** (`lib/knowOrigins.ts`). Una lista de YouTube Music decía «Sin origen» de artistas que el catálogo ya conocía. Por nombre solo se guarda si es inequívoco; si no, por canal.
- **Sobremesa conserva su composición.** Se probó otra y el usuario prefirió la primera: se corrigieron las banderas, el disco sobre el texto y el color a elección.

## 2026-12-24 · Cierre de Olas 1–4: arqueología sin claves, `audioFocus`, iPhone sin Redis y conservación de `file://`

- **Se descartó el protocolo `atlas://` en Electron.** Cambiar el origen del renderer desde `file://` a `atlas://` habría cambiado el origen de `localStorage` e `IndexedDB`, borrando biblioteca, ajustes y hallazgos de usuarios actuales. Se conserva `file://` con validaciones estrictas de IPC y origen.
- **Shim `memoryStore.ts` en `vite.phone.config.ts`.** Excluye `UpstashKv` y `UpstashRelay` (Redis) del bundle del iPhone para aligerarlo y no empaquetar código de servidor innecesario.
- **Árbitro único `lib/audioFocus.ts`.** Coordina por exclusión mutua las fuentes de sonido (`player`, `pocket`, `taste`, `clip`, `radio`, `archive`) para que nunca se superpongan dos audios.
- **Modo Arqueología y Radio en vivo sin API keys ni invención de IA.** La arqueología cruza Internet Archive / Great 78 Project (`shared/archiveOrg.ts`), los crates locales de Discogs (`main/crates.ts`) y MusicBrainz (`shared/musicbrainz.ts`); la radio en vivo consulta emisoras HTTPS de Radio Browser (`shared/radioBrowser.ts`). Ninguna afirmación de IA cuenta como hecho.
- **Exclusiones explícitas del usuario:** no se implementaron exportación en formatos abiertos (M3U8/JSON/CSV/GPX), terminador solar («Sigue al atardecer») ni análisis acústico local (WebAudio/WASM).

## 2026-12-23 · Teléfono con una barra que se desliza, y un globo de atlas

- **Decidido entre Claude y Gemini Neon, por encargo del usuario.** Coincidieron en quitar la mira, unificar las tarjetas y limitar el zoom. Gemini corrigió tres ideas de Claude: la lupa que cambiaba de sitio, un anillo de avance alrededor del botón y las acciones escondidas en pulsaciones largas y dobles toques.
- **Exportar el viaje a Google Earth en vez de un enlace propio.** Gemini proponía un enlace que abriera la lista en la web; la web es privada, y quien lo recibiera no podría entrar.
- **El globo se gradúa como un atlas.** La foto de satélite dejaba la selva en negro y el desierto brillante: los nombres necesitaban una mancha detrás. Ahora la foto pone el matiz, y una tinta de tres tonos, la luz.
- **Tope de zoom en 2.800 px por radián, no mapas más finos.** Los mapas actuales ya son lo más pesado que descarga la app; duplicar su detalle los cuadruplica.
- **Los mapas se preparan en otro hilo.** Bloqueaban la pantalla justo al abrir. Con el índice de artistas por tramos y la apertura de imágenes fuera del hilo principal, las tareas largas del arranque pasaron de unos 1,4 a 0,9 s, y el tirón más largo, de unos 450 a 230 ms (gráfica integrada, cuatro rondas alternando las dos versiones).
- **«Limpiar el mapa» no borra nada.** Guarda dónde se estaba y lo devuelve al salir. El mundo va hacia el este, de un lugar a otro, y de cada uno ofrece un estilo durante 5 s (6,5 si trae una curiosidad; 10 con sonido); tocarlo lo detiene hasta que se le pida seguir. Gemini proponía llamarlo «Mapa limpio» y sumar «Ver canciones»: se dejó el nombre que pidió el usuario, y el nombre del lugar ya abre su página sin cortar la música.
- **El mapa limpio se recorre con una mezcla propia** (`lib/mix.ts`): familias de estilos, estilos escritos, años y carácter. «Raro» y «Psicodélico» filtran; «Caótico» cambia el recorrido: salta lejos y cruza estilos con países donde no constan, y lo dice. Las familias y épocas de cada escena están escritas a mano en `data/sceneTraits.ts`.
- **Diez segundos de cada parada, con los fragmentos de Apple.** Se busca la escena entera en una consulta y solo suena quien consta en el catálogo como del país: en 36 escenas probadas, lo que no constaba eran sobre todo parecidos de nombre. Lo que no tiene, calla y lo dice. Hay **un solo `<audio>`**: la primera versión cruzaba dos y, al pasar rápido, se superponían. El corte lo marca el sonido y no la raya, que puede estar detenida.
- **En reposo se apagan los mandos**, no la salida. El primer toque los trae de vuelta y no pulsa nada.
- **Banderas en WebP y datos de país generados** (`npm run data:places`, de `world-countries`). Sin emojis: en Windows no se ven y en cada sistema son otros.
- **Curiosidades escritas y con enlace a su fuente** (`data/sceneNotes.ts`). El resumen automático de Wikipedia se descartó: estaba vacío en la mitad y traía homónimos («Salsa brava» era la de las patatas; «Rara», un pájaro). La poesía local se pidió y se canceló el mismo día.
- **Los menús del teléfono son hojas.** Un menú junto al botón quedaba arriba, lejos del pulgar, y tapaba lo que se miraba.
- **Las carátulas de los estados vacíos se dibujan con líneas paralelas.** La carpeta de cartón con un icono se veía genérica. Los surcos de un disco y las curvas de nivel son el mismo dibujo, y son lo que junta esta app. Los colores no cambian con el tema: son una carátula.
- **No se adoptó la skill de plataformas de terceros.** Era genérica. Se escribieron dos propias, `telefono` y `globo`, con los números acordados.

## 2026-12-23 · Se comprueba cómo suena cada canción

- **«Rock sin guitarras» es una condición, no una palabra.** Antes «guitarras» solo descartaba títulos que la nombraran, así que Guns N' Roses pasaba. Ahora lo que se excluye, la duración, los BPM y «en vivo» se leen aparte (`src/shared/conditions.ts`) y se comprueban canción por canción (`lib/soundProof.ts`).
- **La prueba sale de Wikipedia, MusicBrainz y Deezer, nunca de la IA.** Wikipedia dice quién toca qué en cada grupo y en cada disco; MusicBrainz, en cada grabación; Deezer mide el tempo. Lo que solo afirma la IA se muestra aparte. De 51 canciones que Gemini propuso para «rock sin guitarras» en tres pruebas, las fuentes contradicen 10, repartidas entre el prompt viejo y los nuevos: un prompt mejor no reemplaza la comprobación.
- **También se busca por cómo suenan.** La enciclopedia cuenta «a guitarless trio»; ningún buscador de música entiende «sin guitarras». Es lo que responde sin IA.
- **Los músicos que acompañan a una persona no la definen.** De un grupo, su formación contradice. De un solista solo vale lo que él toca, porque cada grabación suya puede llevar otra banda.
- **Se descartaron** AcousticBrainz (cerrado a datos nuevos y pide un identificador que casi nunca hay), los créditos por ListenBrainz (piden sesión) y analizar el audio en el equipo (YouTube no lo entrega).
- **Los cupos de IA se cuidan en `lib/ai.ts`.** Una respuesta vale entre 14 y 60 días según la tarea, dos pedidos iguales comparten la misma consulta, y un proveedor sin cupo descansa en vez de recibir reintentos.
- **Con la pantalla apagada: fragmentos o YouTube Music.** iOS detiene el vídeo de YouTube de una página al bloquear. Los fragmentos de 30 s que presta Apple son audio normal y pueden seguir; las canciones enteras se pasan a la app de YouTube Music. Se descartó extraer el audio de YouTube: lo prohíben sus condiciones.

## 2026-12-23 · El color es de lo que suena, y Locura llena su cupo

- **Sin color de marca.** El naranja estaba en botones, filtros y adornos, y ya no decía nada. Ahora el acento sale de la carátula que suena, con la luz fija para que siempre se lea. Se descartó otro color de marca: competiría con las carátulas.
- **Una familia en vez de dos.** Instrument Sans no traía vietnamita y cambiaba de letra a mitad de palabra; el serif hacía de adorno. Archivo tiene eje de ancho y cubre los idiomas del atlas. Sale una dependencia.
- **Locura busca hasta llenar la lista.** Hacía una sola pasada con un máximo fijo. Ahora recorre escenas de todos los continentes hasta completar lo pedido, con tope de 45 búsquedas y 30 s: tras unas cien seguidas, YouTube dejó de contestar a esta conexión. Si queda corta por eso, lo dice.
- **El catálogo confirma el origen en Locura.** Buscar «música de Uruguay» traía a The Beatles. Lo que consta de otro país se descarta; lo que no consta queda con su «?».
- **`ver.mjs --relieve` dibuja el relieve de verdad.** Sin tarjeta gráfica caía al mapa plano y las capturas no mostraban lo que ve el usuario.

## 2026-12-23 · Rediseño: sala oscura, globo y discos

- **Los pines son discos, no puntos.** Solo con carátula real, uno por país y artista. Se descartó un pin genérico para lo que no la tiene: ensuciaba el mapa sin decir nada.
- **El disco se abre en una columna junto al globo.** La primera versión iba encima, con pestañas: tapaba medio mundo y contaba poco. Una página aparte escondía el lugar.
- **Los filtros de una búsqueda se quedan con su lista.** Al volver al inicio, «Sorpréndeme» seguía encerrado en el país anterior. Vuelven al regresar a la lista.
- **Barra de reproducción apoyada, sin ondas.** La onda era inventada: no salía de la canción.
- **Sin pestañas en el teléfono.** El usuario aprobó «Órbita»; la barra con cuatro pestañas de «Galería V3» se quitó.
- **Un archivo de tokens y una comprobación que falla.** Había treinta tamaños de texto y más de quince duraciones. Se descartaron los tres niveles de tokens de Primer: para un solo producto, sobran.
- **Las marcas de borrado se guardan cinco años, con tope de 5.000.** Con 180 días, un aparato que volvía de un cajón resucitaba lo borrado.

## 2026-12-23 · Entorno de trabajo con Claude Code

- **Capturas con Electron, no con Playwright.** El proyecto ya trae Chromium; otra descarga no aportaba nada.
- **axe-core aparte, en `.claude/tools`.** No entra en las dependencias de la app ni en sus instaladores.
- **El control de cierre pasa todas las pruebas.** Elegir solo las relacionadas tardaba lo mismo (71 de 91 archivos) y dejaba huecos.
- **Sin servidor de lenguaje.** El plugin oficial necesita `tsserver`, que TypeScript 7 ya no trae, y revisar los tipos tarda 1 s.
