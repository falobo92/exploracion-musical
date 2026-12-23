---
name: diseno
description: Puerta de entrada para cualquier trabajo de interfaz en Atlas Sónico. Úsala al crear, cambiar, criticar o revisar pantallas, componentes, movimiento, textos visibles, tamaños o accesibilidad. Elige la skill especialista, los agentes y el ciclo de verificación visual.
---

# Diseño

`DESIGN.md` manda en lo visual y trae el orden de decisión para cuando algo choca. Los fundamentos y sus fuentes, en `design-foundations`.

## Una skill dirige

Elige una principal y, si hace falta, hasta dos de apoyo. Nunca las cargues todas.

| Trabajo | Principal | Apoyo útil |
| --- | --- | --- |
| Una duda de medida, jerarquía, estados o plataforma; dos reglas que chocan | `design-foundations` | |
| Dirección visual o pantalla nueva | `frontend-design:frontend-design` | `impeccable` (layout) |
| Flujo, navegación, sistema de componentes | `ui-ux-pro-max` | `impeccable` (operate) |
| Ajustes, biblioteca, tablas y vistas densas | `impeccable` (operate) | `ui-ux-pro-max` |
| Criticar o refinar algo existente | `impeccable` (critique-rubric, quieter, distill) | |
| Animación o transición | `animate` | `animation-performance` |
| Cualquier pantalla del teléfono | `telefono` | `gestures` |
| El globo: color, relieve, zoom, avión | `globo` | `animation-performance` |
| Arrastrar, deslizar, hojas del teléfono | `gestures` | `telefono`, `animation-performance` |
| Acabado: alineación, estados, bordes, iconos | `make-interfaces-feel-better` | `impeccable` (polish) |
| Auditar accesibilidad y buenas prácticas | `web-design-guidelines` | `design-foundations` (revision), `ver.mjs` |
| Textos, errores, estados vacíos | `impeccable` (clarify, harden) | |

`DESIGN.md` recoge cómo se resuelven los choques conocidos entre ellas.

## Quién participa

| Alcance | Reparto |
| --- | --- |
| Un detalle o un componente | Tú, sin agentes |
| Una pantalla con dirección clara | `ingeniero-interfaz` y después `critico-visual` |
| Flujo nuevo o reordenar navegación | `arquitecto-ux` → `ingeniero-interfaz` → `critico-visual` |
| Rediseño o cambio de identidad | `director-diseno` → propuestas → **el usuario elige** → implementación → `critico-visual` |

`disenador-visual` entra cuando hay que definir un componente o un sistema antes de programarlo. `qa-tecnico` ejecuta las comprobaciones. Antes de otro cambio visual grande el usuario quiere ver propuestas dibujadas y elegir.

## Ciclo

1. Escribe el objetivo de la pantalla: qué viene a hacer la persona y qué debe ver primero.
2. Lee en `DESIGN.md` lo que toca y mira cómo está hoy: `node .claude/scripts/ver.mjs --escena …`.
3. Elige skill y dirección. Reutiliza `components/ui.tsx` antes de crear.
4. Implementa, con todos los estados: reposo, encima, foco, pulsado, desactivado, cargando, vacío y error.
5. Ejecuta `tokens.mjs` y `ver.mjs --comparar`, y **abre cada captura afectada con Read**. Un comando en verde no es haberla visto.
6. Recorre escritorio, tableta y teléfono (también 320 px), oscuro y claro, y teclado si cambió algo interactivo.
7. Crítica por alguien que no lo escribió, desde el alcance de «una pantalla».
8. Corrige lo grave, repite 5 y para. Dos vueltas bastan; si no, el problema es la dirección.

Lo que ya fallaba antes de tu cambio se informa, no se arregla de paso.

Prohibido decir que algo se ve bien sin haber mirado la captura. Si no se pudo capturar, dilo.

Los agentes leen la skill por su ruta (`.claude/skills/<nombre>/SKILL.md`): nómbrala en el encargo. Solo `director-diseno` puede cargar `frontend-design`, que es un plugin.
