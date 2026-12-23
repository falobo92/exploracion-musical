---
name: impeccable
description: Crítica y refinamiento de una interfaz ya hecha. Elige una referencia (crítica, auditoría, pulido, calma, simplificación, composición, tipografía, textos, robustez, adaptación) y aplícala. Para crear una dirección nueva usa frontend-design.
license: Apache-2.0
---

# Impeccable (selección)

Versión reducida y adaptada de [Impeccable](https://github.com/pbakaus/impeccable) 4.13.20. Este archivo es propio; `reference/` son copias sin cambios. Licencia Apache 2.0 en `LICENSE`, atribuciones en `NOTICE.md`.

Lee `DESIGN.md` y **una** referencia:

| Necesidad | Referencia |
| --- | --- |
| Puntuar una pantalla y ordenar sus problemas | `reference/critique-rubric.md` |
| Revisión técnica: accesibilidad, rendimiento, tema, tamaños | `reference/audit.md` |
| Últimos detalles antes de entregar | `reference/polish.md` |
| Sobra ruido visual | `reference/quieter.md` |
| Sobran pasos, opciones o elementos | `reference/distill.md` |
| Composición, espacio y jerarquía | `reference/layout.md` |
| Tipografía | `reference/typeset.md` |
| Textos, errores y estados vacíos | `reference/clarify.md` |
| Textos largos, errores, casos límite | `reference/harden.md` |
| Otro tamaño o forma de uso | `reference/adapt.md` |
| Criterio para una herramienta de uso diario | `reference/operate.md` |
| Mínimos de acabado | `reference/craft-floor.md` |

## Cómo leer las referencias aquí

- `scripts/impeccable` no está instalado y no se instala: descarga un binario. Donde pidan capturas o detección, usa `node .claude/scripts/ver.mjs`.
- Los enlaces a archivos que no están (`live.md`, `new-work.md`, `ios.md`, `android.md`, `critique.md`, `audit.native.md`) y las secciones «Live-mode» se saltan.
- «Two isolated assessments» no obliga a abrir dos agentes: basta `critico-visual`, que no escribió el cambio.
- Atlas es una herramienta de uso diario: ante la duda sobre el modo del visitante, *operate*.
- Si una referencia choca con `DESIGN.md`, gana `DESIGN.md`. Ninguna lo reescribe.
