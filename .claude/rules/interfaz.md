---
paths:
  - "src/renderer/src/**/*.tsx"
  - "src/renderer/src/**/*.css"
---

- `DESIGN.md` manda. Texto, colores, radios, duraciones y curvas salen de `tokens.css`; una excepción lleva su motivo (`óptico:`, `funcional:` o `accesible:`); los botones, menús y hojas, de `components/ui.tsx`.
- El naranja (`accent`) significa que algo suena o es la acción principal. No decora.
- La interfaz habla con la plataforma solo por `AtlasBridge`; no importa nada de `src/main`.
- Teléfono y escritorio tienen componentes distintos: revisa si el cambio toca a los dos.
- Área de toque de 44 px en el teléfono, nombre accesible en cada botón de icono y foco visible.
- Antes de terminar, mira las capturas de `node .claude/scripts/ver.mjs`.
