---
name: orquestar
description: Planifica y reparte trabajos complejos o críticos (niveles C y D de CLAUDE.md) entre los subagentes del proyecto, con el modelo más barato que alcance. Úsala también cuando un intento falló y hay que decidir si escalar. No hace falta para cambios simples o de camino conocido.
---

# Orquestar

Tú decides, repartes y verificas. Lo que un modelo menor resuelve igual de bien no lo haces tú.

## Quién hace qué

| Agente | Modelo | Para |
| --- | --- | --- |
| `explorador` | Haiku | Buscar, inventariar, leer registros, reunir contexto |
| `implementador` | Sonnet | Lógica, servidor, integraciones, pruebas, refactorizaciones |
| `revisor` | Opus | Revisión independiente de cambios críticos o estructurales |
| `qa-tecnico` | Haiku | Ejecutar comprobaciones y contar qué falló |
| `arquitecto-ux`, `disenador-visual`, `ingeniero-interfaz`, `critico-visual` | Sonnet | Interfaz: ver la skill `diseno` |
| `director-diseno` | Opus | Dirección visual y conflictos de diseño |

Para planificar arquitectura, decide en esta conversación; `Plan` sirve si el análisis ensuciaría el contexto.

## Ciclo

1. **Aceptación.** Escribe en 2 a 5 líneas qué se podrá comprobar al final.
2. **Contexto.** Lee tú lo que cabe en pocas lecturas; si no, uno o dos `explorador` con preguntas concretas. No repitas su búsqueda.
3. **Reparto.** Cada tarea con un dueño y archivos que nadie más toca. En paralelo solo lo independiente y como mucho tres a la vez. Si dos tareas necesitan el mismo archivo, van en serie.
4. **Integración.** Mira el diff, no solo el informe.
5. **Control.** `node .claude/scripts/comprobar.mjs`, y capturas si hay interfaz.
6. **Revisión.** En el nivel D siempre, con `revisor`. En el C, si el cambio toca contratos (`AtlasBridge`, tareas de IA, datos guardados) o quedan dudas. Una pasada; otra solo si hubo correcciones de fondo.

## Qué se le dice a un agente

Objetivo, archivos con ruta y línea, restricciones, criterio de término y formato de respuesta. Pasa conclusiones, no volcados: él no ve esta conversación. Para continuar, envíale un mensaje al mismo agente en vez de abrir otro.

Usa `isolation: worktree` solo si dos agentes deben escribir en zonas que se cruzan. La copia parte de tu último commit: no trae los cambios sin confirmar, y `node_modules` es un enlace al original, así que ahí no se instala nada.

## Cuando algo falla

1. Busca la causa antes de repetir. ¿Faltaba contexto, estaba mal definida la tarea, falló una herramienta o un servicio externo, o fue el razonamiento?
2. Contexto o definición: corrige el encargo y repite con el mismo modelo.
3. Servicio externo caído (MusicBrainz, Wikidata, Spotify): no es un fallo del código. Espera un minuto, repite una vez y sigue sin él.
4. Razonamiento, tras dos intentos con enfoques distintos: sube un nivel con un resumen de lo descartado (Haiku → Sonnet → Opus).
5. Si Opus tampoco puede, para y explica el bloqueo: qué se probó, qué se sabe y qué decisión falta. `codex:rescue` da una segunda opinión de otro modelo, y gasta el plan de ChatGPT del usuario: ofrécelo, no lo lances por tu cuenta.

## Coste

- Esfuerzo `high` como máximo, por decisión del usuario.
- Ultracode y los flujos dinámicos solo para barridos que un puñado de agentes no cubre (auditoría de todo el código, migración masiva) y si el usuario los pide. Van limitados a menos de cinco agentes.
- Advisor no se usa: Anthropic lo retira el 5 de enero de 2027.
- Un guion determinista antes que un agente; una lectura por tramos antes que un archivo entero.
