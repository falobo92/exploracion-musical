---
name: design-foundations
description: Base profesional de diseño de Atlas Sónico. Úsala al decidir o revisar retícula, espaciado, jerarquía, tipografía, color, densidad, tamaños de toque, navegación, formularios, estados, movimiento, errores o datos, y cuando dos referencias o skills se contradigan. Trae escalas, criterios comprobables y sus fuentes.
---

# Fundamentos de diseño

Sirve para decidir con criterio, no para imitar a nadie. `DESIGN.md` dice cómo es Atlas Sónico y `src/renderer/src/tokens.css` guarda los valores. Esta skill explica por qué, y qué hacer cuando ahí no hay respuesta.

## Orden de decisión

Cuando algo choca, manda lo que esté más arriba:

1. Lo que la persona necesita hacer.
2. Accesibilidad, seguridad y que funcione.
3. Identidad y requisitos del producto.
4. El sistema establecido: `DESIGN.md` y los tokens.
5. Convenciones de la plataforma (iOS, web, escritorio).
6. Fundamentos profesionales: las referencias de aquí.
7. Gusto de las skills de terceros.
8. Preferencias tuyas.

## Qué leer

Una referencia por duda, no todas:

| Duda | Archivo |
| --- | --- |
| Dónde va cada cosa, cuánto aire, qué se ve primero, texto, color, iconos | `references/composicion.md` |
| Navegar, elegir, tocar, estados, formularios, errores, movimiento | `references/interaccion.md` |
| Escritorio, web o iPhone: qué es universal y qué es costumbre de cada uno | `references/plataformas.md` |
| Gráficos, cifras y listas densas | `references/datos.md` |
| De dónde sale una regla, qué se descartó y qué no se pudo leer | `references/fuentes.md` |

Plantillas: `templates/componente.md` para especificar uno nuevo, `templates/revision.md` para revisar una pantalla.

## Cómo se trabaja

1. Escribe qué viene a hacer la persona y qué debe ver primero. Si no cabe en dos frases, la pantalla tiene dos trabajos.
2. Elige valores de los tokens. Si ninguno sirve, explica por qué en un comentario de la misma línea: `óptico:`, `funcional:` o `accesible:`. «Se ve mejor» no es un motivo; «el triángulo de play pesa a la izquierda» sí.
3. Separa lo universal de la costumbre. El contraste vale en todas partes; una barra de pestañas, no.
4. Comprueba:

```bash
node .claude/scripts/tokens.mjs
```

```bash
node .claude/scripts/ver.mjs --comparar
```

El primero encuentra valores sueltos y pares de color sin contraste. El segundo captura las pantallas, pasa axe, mide zonas de toque, busca desbordes y dice cuánto cambió cada una. Después **abre las capturas**: ninguna herramienta ve la jerarquía ni la alineación.

## Se acepta cuando

- `tokens.mjs` y `ver.mjs` no traen avisos nuevos.
- Lo primero que se ve es lo que importa, a un metro y en tres segundos.
- Lo que está junto está relacionado; lo que comparte forma hace lo mismo.
- Se completa entero con teclado y con el pulgar.
- Aguanta títulos largos, listas vacías, errores y 320 px.
- Cada excepción tiene su motivo escrito.

No digas que algo es accesible o cumple WCAG: di qué se comprobó y qué falta. axe cubre solo una parte.
