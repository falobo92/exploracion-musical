---
paths:
  - "src/renderer/src/**/*.tsx"
  - "src/renderer/src/**/*.css"
---

- `DESIGN.md` manda. Texto, colores, radios, duraciones y curvas salen de `tokens.css`; una excepción lleva su motivo (`óptico:`, `funcional:` o `accesible:`); los botones, menús y hojas, de `components/ui.tsx`.
- El acento (`accent`) sale de la carátula que suena (ámbar `#ffc46b` en reposo) y solo marca lo que suena o lo que sigue. No decora; la acción principal usa `cta`.
- La interfaz habla con la plataforma solo por `AtlasBridge`; no importa nada de `src/main`.
- Teléfono y escritorio tienen componentes distintos: revisa si el cambio toca a los dos.
- Área de toque de 44 px en el teléfono, nombre accesible en cada botón de icono y foco visible.
- Antes de terminar, mira las capturas de `node .claude/scripts/ver.mjs`.
