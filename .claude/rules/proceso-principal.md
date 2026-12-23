---
paths:
  - "src/main/**"
  - "src/preload/**"
---

- Zona sensible (nivel D si toca sesiones, IPC, credenciales o el enlace): pide una pasada de `revisor`.
- Guardar un archivo aquí reinicia la app que el usuario tenga abierta con `npm run dev`, y le corta la música. Agrupa los cambios.
- Todo lo que llega por IPC o por el enlace del teléfono se valida; el enlace solo acepta los canales de `LINK_CHANNELS`.
- Nunca registres cookies, claves ni cabeceras de sesión.
- Un método nuevo del puente se implementa también en `platform/webBridge.ts` y `platform/linkedBridge.ts`.
