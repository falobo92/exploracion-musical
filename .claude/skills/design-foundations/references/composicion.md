# Composición, texto y color

Las reglas marcadas **U** son universales. Las marcadas **A** son la elección de Atlas Sónico entre opciones válidas.

## Espacio y proximidad

- **U** La distancia dice qué va junto. Más espacio entre grupos que dentro de ellos, siempre, y al menos el doble.
- **A** Base de 4 px (las clases de Tailwind). Dentro de un grupo, 4 a 12. Entre grupos, 24 a 32. Entre secciones, 40 o más.
- **U** Separar con espacio antes que con una línea, y con una línea antes que con una caja. Una caja dentro de otra casi siempre sobra.
- **U** Lo que tiene más aire alrededor se percibe más importante. Para destacar algo, primero vacía su alrededor.

## Retícula

- **U** Pocos bordes de alineación por pantalla. Cuenta las líneas verticales donde empieza algo: más de cuatro en una zona es desorden.
- **A** Escritorio: una columna fija de lectura a la izquierda y el globo en el resto. Nada compite con el globo por el centro. `lib/atlasLayout.ts` hace las cuentas.
- **A** Teléfono: el globo es la pantalla y lo demás se apoya abajo, donde llega el pulgar.
- **U** Párrafos de 45 a 75 caracteres por línea.

## Jerarquía

- **U** Tres niveles por zona: título, contenido, apoyo. El cuarto suele ser ruido.
- **U** Cambia una o dos cosas a la vez entre tamaño, peso y color. Todas a la vez grita; ninguna confunde.
- **U** Lo distinto se recuerda. Por eso solo hay un acento, y solo significa música.
- **U** Mostrar menos primero y el resto a pedido. Pero no escondas la navegación si cabe.

## Texto

Nueve tamaños (**A**), en `tokens.css`:

| Token | px | Para |
| --- | --- | --- |
| `micro` | 12 | Contadores y teclas. Nunca una frase |
| `note` | 13 | Rótulos del mapa, tiempos |
| `label` | 14 | Datos de apoyo, pestañas |
| `body` | 15 | Texto normal y controles |
| `lead` | 17 | Títulos de fila y de sección |
| `title` | 21 | Canción en una tarjeta |
| `heading` | 26 | Título de zona |
| `display` | 32 | Nombre del disco |
| `hero` | 40 | El lugar o el disco protagonista |

- **U** Interlineado: 1,4 a 1,5 en párrafos; 1,0 a 1,15 en títulos grandes.
- **U** Pesos finos no, y menos sobre negro: se adelgazan.
- **A** Una familia, Archivo variable. `.headline` nombra lugares y discos, con el ancho según el largo del nombre (`nameWidth`); el resto va a ancho normal.
- **U** Cifras de ancho fijo donde se comparan o cambian (`.num`).
- **A** A la izquierda siempre. Centrado solo bajo un marcador del mapa.
- **U** Se puede ampliar al 200 % sin perder nada.

## Alineación óptica

- **U** El ojo manda sobre la medida. El triángulo de reproducir se corre 1 o 2 px a la derecha; un icono junto a texto se alinea a la altura de las minúsculas.
- **U** Radio de dentro = radio de fuera − espacio entre ambos.
- **A** Esos retoques son excepciones válidas: comentario `óptico:`.

## Color y contraste

- **U** Texto, 4,5:1; texto grande (24 px, o 19 en negrita) e iconos con significado, 3:1. `tokens.mjs --tabla` da los números.
- **U** El color nunca va solo: lo acompaña una forma, un icono o una palabra.
- **A** Nombres por función (`ink-2`, `surface`), nunca por aspecto. Un componente no sabe qué tema hay.
- **A** Profundidad en tres pisos: `paper`, `surface` con línea fina, y flotante con sombra. En oscuro, lo más alto es más claro.
- **A** El color fuerte lo ponen las carátulas. La interfaz es neutra para no pelear con ellas.

## Iconos

- **A** Font Awesome Free por `components/icons.tsx`, de 12 a 20 px en controles.
- **U** Solo sin texto si es convención fuerte (reproducir, cerrar, buscar). Si dudas, palabra.
- **U** El dibujo puede ser chico; la zona que responde, no.
