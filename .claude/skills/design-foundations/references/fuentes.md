# Fuentes, decisiones y límites

Leídas el 23 de diciembre de 2026. Aquí hay síntesis propias, no copias. Si una cifra importa, vuelve a la página: cambian.

## Qué aportó cada una

| Fuente | Qué se tomó |
| --- | --- |
| [Apple HIG](https://developer.apple.com/design/human-interface-guidelines) (layout, typography, accessibility, motion) | Lo importante arriba y al inicio; 44 pt; pesos finos no; no animar lo frecuente |
| Material 3: [cortes](https://m3.material.io/foundations/layout/breakpoints/overview), [movimiento](https://m3.material.io/styles/motion/easing-and-duration/tokens-specs), [estructura](https://m3.material.io/foundations/designing/structure) | Paneles según el ancho; 48 dp y 8 dp entre zonas |
| Fluent 2: [layout](https://fluent2.microsoft.design/layout), [texto](https://fluent2.microsoft.design/typography), [movimiento](https://fluent2.microsoft.design/motion), [elevación](https://fluent2.microsoft.design/elevation) | Escalera de 4; ajustes ópticos de 2, 6 y 10; más tiempo a lo más grande |
| NN/g: [tiempos](https://www.nngroup.com/articles/response-times-3-important-limits/), [animación](https://www.nngroup.com/articles/animation-duration/), [heurísticas](https://www.nngroup.com/articles/ten-usability-heuristics/), [menús](https://www.nngroup.com/articles/menu-design/) | 0,1, 1 y 10 s; salir más rápido que entrar; no esconder la navegación |
| [WCAG 2.2](https://www.w3.org/TR/WCAG22/) | Contraste, foco, 24 px, alternativa a arrastrar, 320 px |
| [GOV.UK](https://design-system.service.gov.uk/) | Largo de línea; error junto al campo; no borrar lo escrito |
| [Carbon](https://carbondesignsystem.com/) | Tokens por función; profundidad por capas |
| [Atlassian](https://atlassian.design/) | Superficie y sombra van juntas |
| [Ant Design](https://ant.design/docs/spec/introduce) | Un solo borde de inicio; cifras a la derecha |
| [Primer](https://primer.style/) | Niveles de densidad; tamaños de control en escalera |
| [Radix Primitives](https://www.radix-ui.com/primitives) | El estado vive en un atributo; teclado según WAI-ARIA |
| [Polaris](https://shopify.dev/docs/api/polaris) | Tonos con nombre; etiqueta en cada campo |
| [Laws of UX](https://lawsofux.com/) | Fitts, Hick, Doherty, región común, Von Restorff |

## Qué se adoptó como propio

Nueve tamaños de texto, radios de 5 a 24 px, cuatro duraciones, una curva, base de 4 px, tres pisos de profundidad y tres densidades. Los números salen de lo que la app ya usaba, reducido; no de una marca.

## Conflictos y cómo se resolvieron

| Choque | Decisión |
| --- | --- |
| Toque: 44 (Apple, Fluent, WCAG AAA), 48 (Material) o 24 (WCAG AA) | 44 con el dedo; 24 como suelo absoluto. El teléfono del usuario es un iPhone |
| Hick pide menos opciones; NN/g, no esconder la navegación | Tres secciones visibles, y las variantes dentro de un menú |
| Profundidad por capas (Carbon) o por sombra (Atlassian, Fluent) | Capa y línea; sombra solo si flota |
| Curvas y duraciones (Fluent, Carbon) o resortes (Material reciente) | Curva única en CSS; resortes solo en lo que sigue al dedo |
| Skills de terceros que piden efectos vistosos | Pierden ante la identidad: el color lo ponen las carátulas |

## Descartado

- Biblioteca de componentes ajena: ya existe `components/ui.tsx`.
- Lighthouse: en una app privada tras contraseña mide sobre todo cosas de sitio público, y la accesibilidad ya la cubre axe.
- Playwright: `ver.mjs` usa el Electron que ya está instalado.
- Tokens en tres niveles, como Primer: con un solo producto, el tercero sería trámite.

## Límites

- De Apple no se leyeron color, botones, audio ni mapas. De Carbon faltan visualización de datos y retícula; de Ant, diseño de página y densidad.
- *Refactoring UI* es un libro de pago: solo se vio la portada pública. No se le atribuye ninguna regla.
- De Laws of UX, Miller, Jakob, proximidad y carga cognitiva se vieron solo en resumen.
- No se buscó una fuente sobre interfaces de mapa a pantalla completa, y ninguna de las leídas detalla la alineación óptica: esas reglas son criterio propio.
- `datos.md` es criterio general: ninguna fuente de datos se leyó para esto.
