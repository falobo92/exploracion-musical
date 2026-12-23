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
- Tres pisos: `paper`; `surface` con línea fina; y lo que flota, con `--shadow`. El vidrio (`.glass-obsidian`) queda solo en la paleta de comandos.

## Rejilla y tamaños

- Escritorio: tres zonas. A la izquierda, una columna de lectura de 360 a 496 px, que desde 1440 px de ventana crece hasta 640; el globo ocupa el resto; a la derecha, a pedido, el panel de lo que suena o el disco abierto (440 px). Abajo, el reproductor de 84 px. Las cuentas, en `lib/atlasLayout.ts`.
- El panel de la derecha y el disco abierto no conviven: el segundo en abrirse cierra al otro.
- Por debajo de 1100 px el disco abierto tapa la columna de lectura, no el globo.
- Teléfono hasta 767 px, y también apaisado y táctil. Tiene componentes propios en `components/phone/`: no es el escritorio encogido.
- Cortes en uso: 640, 768, 800, 1100, 1180, 1240 y 1660 px. No agregues otro sin motivo.
- Tres densidades: contemplar (104 px o más por fila), explorar (64 a 72) y administrar (36 a 44).
- Todo se comprueba también a 320 px de ancho.

## Iconos e imágenes

- `lucide-react`, trazo 1,75; 2,2 para destacar. De 13 a 18 px. Un solo juego: nada de emojis ni símbolos sueltos.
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
- **Portada del teléfono.** El globo es la pantalla y abre con un disco sobre su ciudad. Girarlo busca otro lugar. Sin pestañas: abajo, los discos del día en tarjetas y la barra; arriba, un menú.
- **Barra del teléfono.** Dos piezas flotantes: la cápsula y la lupa, que nunca cambia de sitio. En silencio, «Al azar» y el buscador entero; con música, la cápsula es el reproductor: a los lados cambia de canción y hacia arriba se abre.
- **Una sola tarjeta de canción** (`SongCard`), la misma en el inicio y en los resultados.
- **Los menús solo traen lo que se puede hacer ahora.** Lo no disponible no sale apagado, y lo que ya hace un toque en la fila no se repite. La popularidad de una lista está en su menú.
- **El lugar al frente.** Se enciende y lleva su nombre. No hay mira, punto ni coordenadas: el usuario los rechazó.
- **El avión.** Va de una canción a la siguiente, dibujado en `Jet.tsx`, con sombra en el suelo. Las puntas, la deriva y la estela llevan el acento.
- **Postal, viaje y mismo año.** Una canción se comparte como imagen con su lugar; una lista se ordena como un viaje, con sus kilómetros, y se lleva a Google Earth; de una canción se salta a lo que sonaba ese año en otro continente.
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
