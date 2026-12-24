# Diseño de Atlas Sónico

La referencia visual del proyecto. Describe la interfaz que existe hoy y lo que el usuario ya decidió. Se cambia a propósito, cuando se aprueba una decisión nueva, nunca como efecto de una skill.

Los valores viven en `src/renderer/src/tokens.css`; los del planeta, en `components/globe/globe.css`. Si este documento y el código difieren, mira el código y corrige aquí. Los fundamentos detrás de cada regla están en la skill `design-foundations`.

## Orden de decisión

Cuando dos cosas chocan, gana la de más arriba: lo que la persona necesita; accesibilidad, seguridad y que funcione; identidad del producto; este documento y los tokens; convenciones de la plataforma; fundamentos profesionales; gusto de una skill de terceros; preferencia de quien lo hace.

## Qué es y para quién

Una herramienta personal para descubrir música por lugar, época y estilo. La usa una persona curiosa, en sesiones largas, a menudo de noche, con la música sonando mientras explora. No es una página que convence a nadie: es un instrumento que se usa a diario.

## Principios

1. **El globo es el concepto.** La música vive en un lugar; tocar el lugar lleva a ella. Una pantalla que ignora esto necesita un motivo.
2. **La música manda.** Explorar nunca corta lo que suena. Pasar tarjetas no cambia la canción.
3. **Decir la verdad.** Lo comprobado, lo dudoso y lo desconocido se distinguen a simple vista.
4. **Calma.** Pocos elementos a la vez. El usuario ya rechazó dos versiones por su ruido visual.
5. **Lo que se toca obedece.** Nada salta, vibra ni gira solo mientras el dedo está encima.

## Dirección de arte

El planeta de noche, y encima lo que suena. Los fondos son el tono de su mar; el color lo ponen las carátulas. **La app no tiene color propio: toma el del disco que está sonando.** Los nombres van grandes y en una sola familia que se ensancha o se angosta, como los rótulos de un equipo de sonido.

Referencias, y qué se toma de cada una: las carátulas y fundas de vinilo (el arte manda sobre el marco), los atlas impresos (nombres escritos sobre el mapa) y el dial de una radio (sintonizar un lugar).

## Color

| Token | Oscuro | Claro | Uso |
| --- | --- | --- | --- |
| `paper` | `#0a0d10` | `#f3f5f3` | Fondo |
| `surface` | `#11161a` | `#ffffff` | Tarjetas, menús |
| `sunken` | `#1a2126` | `#e5e9e8` | Controles, píldoras |
| `ink` | `#f0f1ed` | `#11171a` | Texto principal |
| `ink-2` | `#b3babb` | `#424b4f` | Texto secundario |
| `ink-3` | `#8a9396` | `#59646a` | Texto auxiliar |
| `accent`, `accent-text` | de la carátula; en reposo `#ffc46b` | de la carátula; en reposo `#865000` | Lo que suena y lo que sigue, y nada más |
| `cta` | `#f0f1ed` | `#11171a` | El botón lleno: escuchar, buscar |
| `place` | `#8ec5ff` | ver `globe.css` | Borde fino del país que suena, y nombres de lugar |

- El acento significa una cosa: esto suena o es lo que sigue. Un botón, un filtro elegido o un adorno nunca lo usan.
- `lib/soundColor.ts` toma solo el matiz de la carátula y fija la luz, para que cualquier portada pase 4,5:1 en los tres fondos (lo cuida `colorDeLoQueSuena.test.ts`). Una carátula casi gris deja el ámbar de reposo, que es la luz de las ciudades del globo.
- Un solo botón lleno por pantalla. Las opciones elegidas van en gris (`.segments`, `line-2`), no en blanco: el lleno es para escuchar.
- El borde del país que suena es celeste y fino. El usuario probó y rechazó el naranja y el aguamarina.
- Todos los textos pasan 4,5:1 en `paper`, `surface` y `sunken`, en los dos temas. Los números, con `node .claude/scripts/tokens.mjs --tabla`.
- `danger`, `ok` y `warn` nunca van solos: siempre con texto o icono.
- Sin colores sueltos en los componentes. Un color nuevo entra como token y en los dos temas.

## Tipografía

Una sola familia, **Archivo variable**, y el ancho hace el trabajo de una segunda:

- `.headline` nombra lo que se viene a buscar: el lugar, el disco, la página. Peso 580, interletrado −0,032 em y el ancho que da `nameWidth(texto)`: «Locura» va a 116 %, un título de treinta letras a 74 %. Un nombre largo se angosta antes de achicarse.
- En una columna angosta, `--w-most` limita el ancho para que un nombre corto no se parta en dos.
- El resto va a ancho normal. Los estilos escritos sobre el globo, a peso 600.
- Trae vietnamita y latín extendido: un título como «Đêm đông mở đường» no cambia de letra a mitad de palabra. Revísalo si algún día se cambia de familia.

| Token | px | Uso |
| --- | --- | --- |
| `text-micro` | 12 | Contadores, teclas |
| `text-note` | 13 | Rótulos del mapa, tiempos |
| `text-label` | 14 | Datos de apoyo, pestañas |
| `text-body` | 15 | Texto normal y controles |
| `text-lead` | 17 | Títulos de fila y de sección |
| `text-title` | 21 | Canción en una tarjeta |
| `text-heading` | 26 | Título de zona |
| `text-display` | 32 | Nombre del disco |
| `text-hero` | 40 | El protagonista de la pantalla |
| `text-page` | 36 a 58 | Título de una página; crece con la ventana |

- Los títulos que crecen con la ventana usan `clamp()`. Ningún otro tamaño suelto.
- Cifras que cambian o se comparan, con `.num`.
- Texto siempre a la izquierda, nunca justificado (el usuario lo probó y lo descartó). Sin mayúsculas sostenidas: en español, solo la primera letra.

## Espacio, radios y profundidad

- Base de 4 px (Tailwind). Dentro de un grupo, 4 a 12; entre grupos, 24 a 32; entre secciones, 40 o más.
- Radios: `sm` 5 (toda carátula), `md` 7, `lg` 10, `xl` 14, `2xl` 18, `3xl` 24 y `full`. En piezas anidadas, el de dentro es el de fuera menos el espacio.
- Tres pisos: `paper`; `surface` con línea fina; y lo que flota, con `--shadow`. El vidrio queda para lo que flota sobre el mundo: los mandos del globo (`.glass`), la franja de un tablero y la paleta de comandos (`.glass-obsidian`).
- **Botones** (`Button`, `IconButton`): suaves, sin bordes duros ni bloques grises. El principal es lleno, con un filo de luz arriba y una sombra corta; el secundario, un vidrio que deja ver lo de atrás; el fantasma solo aparece al señalarlo. Al pulsar ceden un poco. No se escriben botones con sus propios colores.
- **Lo ocasional, a un toque.** Una pantalla enseña lo que se usa siempre; lo demás va en «más» (`Ellipsis`). El mando de una fila sale al señalarla, sobre su carátula; con el dedo está siempre.

## Rejilla y tamaños

- Escritorio: tres zonas. A la izquierda, una columna de lectura de 360 a 496 px, que desde 1440 px de ventana crece hasta 640; el globo ocupa el resto; a la derecha, a pedido, el panel de lo que suena o el disco abierto (440 px). Abajo, el reproductor de 84 px. Las cuentas, en `lib/atlasLayout.ts`.
- El panel de la derecha y el disco abierto no conviven: el segundo en abrirse cierra al otro.
- Por debajo de 1100 px el disco abierto tapa la columna de lectura, no el globo.
- Teléfono hasta 767 px, y también apaisado y táctil. Tiene componentes propios en `components/phone/`: no es el escritorio encogido.
- Cortes en uso: 640, 768, 800, 1100, 1180, 1240 y 1660 px. No agregues otro sin motivo.
- Tres densidades: contemplar (104 px o más por fila), explorar (64 a 72) y administrar (36 a 44).
- Todo se comprueba también a 320 px de ancho.

## Iconos e imágenes

- **Font Awesome Free**, siempre por `components/icons.tsx`: ahí tienen nombre por lo que significan y un mismo cuadro. De 12 a 20 px. Nadie dibuja iconos a mano; tampoco emojis ni símbolos sueltos. `Heart` y `ThumbsUp` van vacíos o llenos según `fill-current`.
- **Todo vinilo dibujado tiene su agujero**, oscuro y con canto; en el plato de Sobremesa asoma el eje.
- **Los atajos no se escriben en la interfaz**, ni en los rótulos de ayuda. Existen (`aria-keyshortcuts`) y su lista está en Ajustes, «Atajos». El usuario lo pidió así.
- **Las carátulas van a la máxima calidad.** Se pide siempre más de lo que ocupan (`lib/cover.ts`): la fila, el doble; en grande, 1080 o 1400 px. La pequeña se muestra mientras llega la grande.
- Las carátulas reales mandan. Si no hay, la funda generada (`SleevePrint`), no un hueco gris. Los estados vacíos y las listas sin portada llevan un `Emblem`: el símbolo rodeado de líneas paralelas, sin disco, cartón ni sombra.
- Se piden al tamaño en que se ven (`size` en `Artwork`). En grande, si solo hay un fotograma de vídeo, se busca la portada del disco.

## Piezas propias

- **Pin de disco.** Una carátula real clavada en su ciudad, con el nombre debajo. Uno por país y por artista, doce como máximo, y solo con carátula: sin ella no hay pin. Primero tus hallazgos, luego clásicos del día.
- **Disco abierto.** Pulsar un pin o una fila abre una columna entera junto al globo, que queda a la vista y gira hasta el lugar: carátula con su vinilo, historia, canciones del disco y qué más suena allí. Todo seguido, sin pestañas; una sección sin datos no aparece. Flechas para el siguiente, Escape para cerrar. Abrirlo no cambia lo que suena.
- **El destacado.** El primer disco de la lista y su pin se reconocen: el pin es más grande y lleva un aro con la luz de las ciudades; el globo abre con ese lugar a la vista y su rótulo dice la canción y la ciudad.
- **Pines encimados.** Si un disco tapa más de un tercio de otro, el de atrás no se dibuja hasta que haya sitio. El de delante lleva un sello «+2» con las canciones que no se ven, sean de su mismo sitio o de un vecino tapado.
- **Pila desplegada** (`globe/Stack.tsx`). Con el mouse encima, todas las carátulas de la pila salen a una bandeja al lado, incluidas las de los pines que tapa, con el nombre de la que se señala. Se abre hacia donde no estorba a otra pila. Los recuadros de ayuda van siempre por encima de las carátulas.
- **Rótulos con una búsqueda hecha.** Los de otros países se atenúan, y solo cinco muestran estilos; el resto dice su nombre, para ubicarse.
- **De dónde es la lista.** Los países de unos resultados caben en un control, «Todos los lugares», con su cuenta. Una fila de botones por país se volvía un muro en cuanto pasaban de ocho.
- **Reproductor.** Una barra apoyada abajo. El avance es su borde superior: una línea, sin ondas dibujadas, porque una onda inventada no dice nada de la canción.
- **Inicio del teléfono («Órbita»).** El globo es la pantalla: se gira para buscar un lugar y las tarjetas de abajo lo acompañan. Los modos están en la pantalla de búsqueda. Sin pestañas: abajo, la barra; arriba, un menú.
- **Barra del teléfono.** Dos piezas flotantes: la cápsula y la lupa, que nunca cambia de sitio. En silencio, «Al azar» y el buscador entero; con música, la cápsula es el reproductor: a los lados cambia de canción y hacia arriba se abre.
- **Una sola tarjeta de canción** (`SongCard`), la misma en el inicio y en los resultados.
- **Los menús solo traen lo que se puede hacer ahora.** Lo no disponible no sale apagado, y lo que ya hace un toque en la fila no se repite. La popularidad de una lista está en su menú.
- **El lugar al frente.** Se enciende y lleva su nombre. No hay mira, punto ni coordenadas: el usuario los rechazó.
- **El avión.** Va de una canción a la siguiente: una silueta sola de 16 px (`Jet.tsx`), blanca con filo oscuro, sin motores ni sombra. Crece al despegar y mengua al posarse. El acento va en la estela, una cinta corta que lo sigue y se recoge en el destino. Entre vecinos no vuela: basta el aro.
- **Postal, viaje y mismo año.** Una canción se comparte como imagen con su lugar, en el estilo que se elija; una lista se ordena como un viaje, con sus kilómetros, y se lleva a Google Earth; de una canción se salta a lo que sonaba ese año en otro continente.
- **Mapa limpio** (`atlas/Roam.tsx`): un salvapantallas de música. Una sola parada a la vez: bandera, lugar, estilo, una curiosidad con su fuente y la hora de allí. La anterior sale entera antes de que entre la siguiente. El avión va de una a otra. Sin discos, nombres ni puntos.
  - Con sonido, la carátula del fragmento pone el acento: su aro, la canción, el altavoz, la raya y la estela. El país lleva el borde celeste de lo que suena. En silencio no hay acento en el panel y el borde es claro.
  - La raya es el tiempo que queda; se detiene con el puntero o el foco encima. Tocar el globo para el paseo.
  - A los 5 s sin tocar nada se apagan los mandos. Cerrar queda siempre a la vista y responde al primer toque; cualquier otro solo despierta la pantalla.
  - La mezcla (`atlas/Mix.tsx`) se abre en la misma columna, o en una hoja en el teléfono, y el globo enciende los países que entran.

## Componentes

Viven en `components/ui.tsx`: `Button`, `IconButton`, `Toggle`, `Kbd`, `Spinner`, `Artwork`, `SleevePrint`, `Cover`, `EmptyState`, `PageTitle`, `Floating`, `Menu`, `Combobox`, `Modal`. Se amplían antes de crear otro parecido.

- Un botón principal por vista. Los demás, `secondary` o `ghost`.
- Alto de control: 36 px en escritorio, 44 px en el teléfono. `IconButton` ya agranda su zona de toque.
- Estados obligatorios: reposo, encima, foco, pulsado, desactivado, cargando, vacío y error. Los errores dicen qué pasó y qué hacer.
- Los cambios en curso y lo que se cargó a medias se muestran; nunca se finge que terminó.

## Movimiento

- Sirve para explicar de dónde viene algo o a dónde va: la tarjeta que vuela a su lugar. Si no explica nada, no se anima.
- `--fast` 120 ms en controles, `--base` 200 en cambios, `--slow` 320 en entradas, `--travel` 420 en viajes largos. Una sola curva: `--ease`.
- Solo `transform` y `opacity`, interrumpible, y nunca bloquea una acción.
- Con movimiento reducido, todo llega a su estado final sin recorrido.
- Se usa `motion`, que ya está. Ninguna otra librería de animación ni de componentes.

## Accesibilidad: WCAG 2.2 AA

- Contraste de 4,5:1 en texto y 3:1 en texto grande y controles.
- Todo se alcanza y se opera con teclado; foco visible (`outline` de 2 px en `ink`); Escape cierra lo que flota y devuelve el foco.
- Toque: 44 px en el teléfono. Nunca menos de 24 px en ningún sitio. Lo mide `ver.mjs`.
- El nombre accesible empieza por el texto visible. Lo que solo es un icono lleva `aria-label`.
- El color nunca es la única señal. Se respetan el movimiento reducido y los colores forzados.
- El globo tiene siempre un camino equivalente sin él: buscar y la lista de resultados.

## Lo que no se hace

- Lo que delata una interfaz genérica: degradados morados, texto con degradado, brillos de color, vidrio como adorno, cuadrículas de tarjetas iguales con icono y título, cifras gigantes sin sentido, etiquetas pequeñas encima de cada título, tarjetas dentro de tarjetas, una barra de color al borde.
- Frases de vendedor, signos de exclamación y emojis.
- Texto sobre una foto sin un fondo que asegure el contraste.
- Un modal para algo que cabe en su sitio.
- Datos de relleno que parezcan reales.

## Cuando las skills se contradicen

| Choque | Se resuelve |
| --- | --- |
| `frontend-design` pide emparejar una letra de título con otra de texto | Una sola familia con eje de ancho: el contraste sale del ancho, y todos los idiomas comparten letra |
| Impeccable admite animar desenfoque y sombra; Vercel y Emil, no | Solo `transform` y `opacity` |
| Impeccable prohíbe toda etiqueta encima de un título | Se permite como dato sobre una imagen («Escena destacada»), no como adorno de sección |
| Vercel pide Mayúsculas En Cada Palabra y comillas inglesas | Español: solo la primera letra, y «comillas latinas» |
| Emil y `gestures` recomiendan Base UI o Vaul | Componentes propios y `motion` |
| Curvas, radios o escalas propias de una skill | Los tokens de este documento |
| 44, 48 o 24 px de toque, según a quién se lea | 44 con el dedo, 36 con el ratón, 24 como suelo |
| Sombras o capas para la profundidad | Capa y línea; sombra solo si flota |

## Criterios de aceptación visual

1. En tres segundos se entiende qué se puede hacer y qué suena.
2. Una sola cosa llama primero la atención, y es la que importa.
3. Nada se corta, se encima ni desborda a 320, 390, 1024 y 1440 px, con títulos largos.
4. Funciona en oscuro y en claro.
5. Todos los estados existen y se vieron.
6. `tokens.mjs` y `ver.mjs` no traen avisos nuevos.
7. Quitar cualquier elemento empeoraría la pantalla.
8. No serviría igual para otra app: se nota que trata de música y lugares.
9. Alguien que no la hizo miró las capturas.

## Excepciones

Un valor fuera de los tokens lleva en su línea, o en la anterior, un comentario `óptico:`, `funcional:` o `accesible:` con el motivo. Sin él, `comprobar.mjs` falla.

## Modos

Los modos están en un solo menú del inicio, «Modos»; en el teléfono, en la pantalla de búsqueda; y en la paleta de comandos. `lib/modes.ts` guarda su nombre, su icono y su frase: nadie los vuelve a escribir.

**Disposiciones del escritorio** (`lib/layouts.ts` decide cuál, sola, según el modo). Un modo nuevo elige una de estas; no inventa otra.

| Disposición | Qué manda | Quién la usa |
| --- | --- | --- |
| Panel y mundo (`panel`) | Una columna para leer y el mundo al lado | Inicio, lugares, resultados, Dial de época, Lado A/B |
| Sala (`room`) | El objeto; el mundo, a una esquina | Museo de vinilos |
| Tablero (`board`) | El mundo entero, visto desde lejos; la partida, en una franja abajo | Radio, Seis grados, Ciego al mapa |
| Escena | Nada más que la música, con los mandos apagados en reposo | Sobremesa, mapa limpio |

En el tablero, el título deja un hueco donde el globo no escribe nombres y los mandos del mapa se apoyan en la franja. En el teléfono todo va en la hoja.

- **Compartir va al lado del corazón** (`ShareButton`): en la barra, en Sobremesa y en la tarjeta del globo. En las listas sigue en «Más opciones».
- **Un mismo corazón.** Un clic guarda en Atlas; doble clic, «Me gusta» en YouTube Music (`useHeart`). Vale en la barra, las listas y Sobremesa.
- **Nada salta al abrir.** El inicio sale con los discos que dejó listos la sesión anterior (`stores/today.ts`) y no cambia solo: lo nuevo espera a la próxima apertura o a «Otros discos». Lo que no está listo no se dibuja a medias.
- **Volver es seguir.** Salir de un modo no lo reinicia: lo elegido y lo encontrado viven en `stores/labMemory.ts` (`useKept`), y atrás y adelante también pasan por los modos.
- **Siempre una canción de verdad.** Un modo pone a sonar a alguien que consta que es de ese lugar (`lib/sceneSongs.ts`), nunca el nombre de un estilo. Lo que falta se dice en su fila, sin avisos encima.
- **Museo de vinilos.** El disco es la pieza. Si la imagen es la foto de una etiqueta, gira entera; si es una portada, va cuadrada en su funda con un vinilo negro detrás (`Disc`): una portada nunca se recorta en círculo. Si el identificador no lo aclara, lo decide la foto (`lib/discCentre.ts`), que también dice dónde está el agujero: el disco gira sobre él, no sobre la mitad de la imagen. Al dar play nada cambia de sitio: el alto del reproductor ya está guardado. Al lado, el año y el nombre; debajo, la cartela. Un solo buscador para todas las salas, que enseña lo que entendió y deja quitarlo, y se ordena por relevancia, año o país.
- **Dial de época.** El año, o el rango, manda en tamaño, y las barras son las escenas vivas de cada año. Los filtros caben en una línea. El país va siempre bajo el nombre. Las efemérides son de Wikipedia, se encienden aparte y citan su fuente una vez.
- **Radio del mundo.** Una franja de dos líneas: el país con su aguja, y sus emisoras. `accent` solo en la que suena. «Otro país» es el único botón; las guardadas y lo demás, en «más». En el teléfono, las guardadas van primero y plegadas a cinco.
- **Seis grados.** El globo enseña la ruta entera y no se va detrás de cada canción; si la ruta da media vuelta al mundo, mira la parada que suena. En los tableros solo se escriben países, no estilos.
- **Ciego al mapa.** Hasta la apuesta, nada delata el país: ni la barra, ni el color, ni el globo.
- **Sobremesa.** En escritorio, un tocadiscos 3D («Estudio Cartográfico», Three.js en carga diferida) con plinto CNC biselado, visor monocromático fresado con la silueta vectorial del país, coordenadas y hora local (clicable para abrir en el globo), botón Start/Stop físico, brazo en J con cardán, contrapeso numerado, cápsula y aguja del color de lo que suena, que se levanta de verdad, y *seek* directo sobre los surcos. Las piezas van a escala (1 unidad = 10 cm). El brillo del disco no se pinta: sale de la anisotropía del surco. Metal y vinilo reflejan siempre un estudio oscuro, también en tema claro. La galleta se imprime con los colores de la portada (la misma de «Etiqueta» al compartir), y las portadas de las fundas conservan su color real en los dos temas. Cambia a goma laca satinada a 78 RPM para discos del archivo. Detrás apoya un estante físico con las próximas fundas de la cola. Ofrece vistas `Mesa`, `Cenital` y `Funda`, avance físico de las fundas en el estante trasero al cambiar de canción (la siguiente pasa de atrás hacia adelante), acabados `Según el tema` (obsidiana oscuro / aluminio plata claro), `Obsidiana`, `Plata` y `Nogal`, temporizador de sueño y `PersonalNote`. Los mandos se atenúan a los 5 s y Cerrar queda. El teléfono conserva la vista ligera de funda y vinilo sin cargar Three.js. El acento sigue siendo un punto desplegable con los siete tonos de `lib/tabletopAccent.ts`, todos por encima de 4,5:1.
- **Compartir como imagen (4:5 y 9:16).** Una canción sale en Eclipse, Funda, Obi, Etiqueta o Embarque; el pasaporte sonoro, desde «Mi mapa», en Libreta, Planisferio, Disco, Sellos o Cartel. El usuario eligió los diez. El mismo selector (`PicturePicker.tsx`) sirve a los dos: la imagen de verdad en grande, los cinco estilos en pequeño y el formato; se recuerda lo último elegido. Los dibujos no siguen el tema de la app. Lo dudoso no se imprime: país sin confirmar, ciudad o estilo que dijo la IA, año estimado. Un título largo se angosta, luego baja de cuerpo y luego parte renglón; nunca se sale. La portada va cuadrada, nunca en círculo.
- **Notas personales:** editor discreto en la ficha de la canción y la página del país.
