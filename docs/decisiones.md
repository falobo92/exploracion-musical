# Decisiones técnicas

Una entrada por decisión con alternativas reales: qué, por qué y qué se descartó. La más nueva, arriba.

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
