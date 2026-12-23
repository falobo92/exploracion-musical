# Atlas Sónico

Explorador personal de música del mundo sobre un globo. Un solo código para tres salidas: escritorio (Electron), web privada (Vercel) y teléfono. TypeScript 7, React 19, Tailwind 4, Zustand, Vite, Vitest. Mapa del código: skill `arquitectura`. Interfaz: `DESIGN.md`.

## Comandos

- `node .claude/scripts/comprobar.mjs`: tipos y todas las pruebas (10 s). `--tipos` tarda 1 s; `--todo` también compila.
- `node .claude/scripts/ver.mjs`: capturas reales y accesibilidad en siete tamaños (10 s). `--escena`, `--clic`, `--teclas`, `--tema`.
- `npm run dev` abre el escritorio; `npm run dev:web`, la web en el puerto 5180. El usuario suele tener uno abierto: no lo cierres.

## Cómo trabajar

El usuario pidió de forma permanente que delegues en los subagentes del proyecto cuando convenga y que elijas tú el modelo, las skills y las comprobaciones. No hace falta que lo repita. Clasifica cada pedido por alcance, riesgo, incertidumbre y reversibilidad:

| Nivel | Cuándo | Qué hacer |
| --- | --- | --- |
| A | Pregunta, o cambio claro en 1 o 2 archivos | Hazlo directamente, sin plan ni agentes |
| B | Función o arreglo normal, camino conocido | Hazlo directamente o con un `implementador`; búsquedas amplias, a `explorador` |
| C | Varios módulos, camino incierto o cambio visual grande | Carga `orquestar` antes de leer código: plan breve, agentes y una revisión independiente |
| D | Sesiones, credenciales, IPC, sincronización, datos guardados, publicación | Como C, con `revisor` obligatorio y consulta antes de lo irreversible |

Clasifica antes de abrir archivos. Si vas a leer más de cinco para ubicarte, manda un `explorador` y lee tú solo lo decisivo. En la duda entre dos niveles, el menor; sube solo si aparece un motivo. Todo cambio de interfaz pasa por la skill `diseno`.

Un trabajo está terminado cuando cumple lo pedido y se comprobó: código, con `comprobar.mjs`; interfaz, además con capturas miradas de verdad. Di qué no se pudo comprobar. Nunca inventes un resultado.

## Reglas que no se deducen del código

- **Subir a `main` publica una versión** que se instala sola en los equipos de los usuarios, y el repositorio es público. Commits, subidas y despliegues, solo si el usuario los pide.
- Puede haber otra herramienta editando a la vez. Antes de tocar un archivo con cambios sin confirmar, mira su diff; no deshagas ni «arregles» lo ajeno.
- Los archivos `*.generated.*` salen de `npm run data:*`. No se leen enteros (uno tiene 104 mil líneas) ni se editan a mano.
- La palabra de la IA ordena resultados, pero nunca cuenta como comprobación de un dato.
- Todo texto de la interfaz, los comentarios y los commits van en español; los identificadores, en inglés. Los comentarios explican el porqué.
- No agregues dependencias sin una razón que el código propio no resuelva mejor.

Pregunta solo si falta un dato imposible de deducir, si la acción es irreversible, cuesta dinero o pide credenciales, o si hay caminos muy distintos que dependen del gusto del usuario.
