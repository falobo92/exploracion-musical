# Interacción

**U** universal, **A** elección de Atlas Sónico.

## Tamaños

- **U** Mínimo legal: 24 × 24 px (WCAG 2.5.8, AA).
- **A** 44 px con el dedo y 36 px con el ratón. Donde se dibuja menos, la zona se agranda con un pseudo-elemento.
- **U** Lo frecuente, grande y cerca; lo peligroso, lejos de lo frecuente.
- **U** Todo lo que se arrastra tiene otra forma de hacerse sin arrastrar: girar el globo también se hace con flechas, y una tarjeta también se elige en la lista.

## Navegación

- **U** Se ve dónde estás y cómo se vuelve. Volver hace siempre lo mismo.
- **A** Escritorio: tres secciones a la vista y Ajustes como icono. Teléfono: sin pestañas; el globo es el inicio y lo demás está en un menú.
- **U** Menos opciones a la vez se deciden antes. Una acción principal por vista; las variantes, en su menú.
- **U** Menús de un nivel, que se abren pulsando. Lo que solo aparece al pasar el ratón no existe en un teléfono.

## Estados

Todo control tiene: reposo, encima, foco, pulsado, elegido, desactivado y cargando. Toda vista tiene: vacía, cargando, parcial, error y llena.

- **U** Encima y pulsado se distinguen del reposo sin mover nada de su sitio.
- **U** El foco se ve: `outline` de 2 px, y nada flotante lo tapa entero.
- **U** Desactivado solo si se entiende por qué. Si no, déjalo activo y explica al pulsar.
- **A** Atributos para el estado (`aria-selected`, `data-on`), y el CSS mira el atributo: así lo que se ve y lo que se anuncia no se separan.

## Tiempo de respuesta

| Espera | Qué se hace |
| --- | --- |
| Hasta 0,1 s | Nada: se siente inmediato |
| Hasta 1 s | Marcar que se pulsó |
| Más de 1 s | Decir qué se está haciendo |
| Más de 10 s | Progreso, poder cancelar y seguir usando lo demás |

## Movimiento

- **A** Cuatro duraciones: `--fast` 120 ms (respuesta), `--base` 200 (cambio), `--slow` 320 (entrada), `--travel` 420 (viaje largo). Una curva: `--ease`.
- **U** Pasados 400 ms molesta, y más si se repite. Lo frecuente se anima menos.
- **U** Salir dura menos que entrar. Se puede interrumpir.
- **U** Solo si explica de dónde viene algo o a dónde va.
- **U** Con movimiento reducido, estado final directo. Lo que se mueve solo más de 5 s se puede parar.
- **A** El mundo nunca gira solo mientras se toca.

## Formularios y búsqueda

- **U** Etiqueta visible siempre; el texto de ejemplo no la reemplaza.
- **U** El orden del tabulador es el de lectura. Enter envía, Escape cierra y devuelve el foco.
- **U** Se valida al terminar, no a cada letra. No se borra lo escrito.
- **A** En el teléfono la búsqueda enseña los filtros entendidos antes de lanzarse.

## Errores

- **U** Primero evitarlos: valores por defecto buenos, deshacer en vez de confirmar.
- **U** Confirmar solo lo que no se puede deshacer.
- **U** El mensaje dice qué pasó y qué hacer, junto a lo que falló, sin códigos ni culpas.
- **U** Se anuncia a un lector de pantalla sin robar el foco (`role="status"`).
- **A** Si un catálogo no responde, la música sigue y se dice qué quedó sin comprobar.
