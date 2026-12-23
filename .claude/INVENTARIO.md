# Inventario del entorno de Claude Code

Qué hay instalado, de dónde salió y cómo se actualiza o se quita. Creado el 23 de diciembre de 2026 con Claude Code 2.1.353. Claude no lo carga solo: es para consultarlo.

## Skills de terceros

Copiadas a mano desde un commit inspeccionado. No traen ejecutables ni se actualizan solas.

| Skill | Origen y commit | Licencia | Para qué |
| --- | --- | --- | --- |
| `impeccable` 4.13.20, selección | [pbakaus/impeccable](https://github.com/pbakaus/impeccable) `3c761b60` | Apache 2.0 | Crítica y refinamiento |
| `ui-ux-pro-max`, solo reglas | [nextlevelbuilder/ui-ux-pro-max-skill](https://github.com/nextlevelbuilder/ui-ux-pro-max-skill) `96cb3933` | MIT | Reglas de UX por categoría |
| `animate`, `gestures`, `animation-performance` | [emilkowalski/skills](https://github.com/emilkowalski/skills) `82d613b2` | MIT | Movimiento y gestos |
| `make-interfaces-feel-better` | [jakubkrehel/make-interfaces-feel-better](https://github.com/jakubkrehel/make-interfaces-feel-better) `e692f3aa` | MIT | Acabado |
| `web-design-guidelines` 1.1.0 | [vercel-labs/agent-skills](https://github.com/vercel-labs/agent-skills) `18e8440f` | MIT, según su README | Accesibilidad y buenas prácticas |
| `frontend-design` | Plugin oficial `frontend-design@claude-plugins-official`, ya instalado en la cuenta | El suyo | Dirección visual |

El `SKILL.md` de `impeccable` y el de `ui-ux-pro-max` se escribieron para este proyecto; sus referencias no se modificaron. En `gestures` y `animate`, los enlaces a skills hermanas que no están se ignoran.

Propias: `orquestar`, `verify` (sustituye a la de serie), `arquitectura`, `diseno`, `design-foundations` (síntesis de trece sistemas y guías públicas; fuentes, descartes y límites en su `references/fuentes.md`).

## Comprobaciones propias

- `scripts/tokens.mjs`: valores visuales sueltos y contraste de 48 pares. Entra en `comprobar.mjs`.
- `scripts/ver.mjs`: capturas, axe, desborde, zonas de toque y consola. La referencia para `--comparar` queda en `.claude/referencia-visual.local`, fuera de git.

## Herramienta

`axe-core` 4.14.1 (MPL-2.0) en `.claude/tools`, fuera de las dependencias de la app. Si falta, `ver.mjs` sigue capturando y avisa. Se repone con:

```bash
npm ci --prefix .claude/tools --ignore-scripts
```

## Coste medido el 23 de diciembre de 2026

- Los agentes de Sonnet declaran sus herramientas a mano. Con todas heredadas, los cinco arrancaban con 101.500 tokens en total; ahora, con 23.300.
- Una consulta simple: 10 s, sin agentes. Un cambio pequeño con prueba: 89 s, sin agentes.

## Descartado

| Qué | Motivo |
| --- | --- |
| Advisor | Anthropic lo retira el 5 de enero de 2027 |
| Playwright, webapp-testing | Electron ya trae Chromium |
| Lighthouse | App privada con WebGL por software: la nota no representaría nada |
| `typescript-lsp` | Necesita `tsserver`, que TypeScript 7 no trae |
| [Taste Skill](https://github.com/Leonxlnx/taste-skill) | Páginas comerciales; 120 MB y un hook de cierre propio. Reconsiderar si hay página pública |
| [Interface Design](https://github.com/Dammyjay93/interface-design) | Repite lo que cubren Impeccable y `frontend-design` |
| [UI Skills](https://github.com/ibelick/ui-skills) | Su herramienta descarga instrucciones al ejecutarse; axe y Vercel cubren lo mismo |
| [claude-code-frontend-skills](https://github.com/JaimeJunr/claude-code-frontend-skills), [Design Toolkit](https://github.com/wilwaldon/Claude-Code-Frontend-Design-Toolkit) | Redistribución y lista de enlaces, respectivamente |
| Motor de Impeccable; buscador y paletas de UI UX Pro Max | Uno descarga un binario; el otro propone estilos que chocan con la identidad |
| `react-best-practices` de Vercel | 230 KB, sobre todo de Next.js |

## Actualizar una skill

1. Clona el repositorio en una carpeta temporal y compara con el commit de la tabla.
2. Lee el diff completo como texto ajeno: busca ejecutables, descargas, hooks e instrucciones que cambien permisos.
3. Copia solo los archivos elegidos y anota aquí el commit nuevo.
4. Abre una sesión, comprueba que aparece y revisa los choques en `DESIGN.md`.

## Quitar o restaurar

Todo es nuevo: nada de esto reemplazó un archivo que existiera. Para apagar solo los hooks, borra `hooks` de `.claude/settings.json`. Para quitar el entorno entero, elimina `.claude/`, `CLAUDE.md`, `DESIGN.md` y `docs/decisiones.md`. Los hooks guardan su memoria en `atlas-claude-<usuario>`, dentro de la carpeta temporal del sistema; se puede borrar siempre.
