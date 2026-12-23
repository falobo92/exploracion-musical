---
paths:
  - "server/**"
  - "vercel.json"
---

- Es una sola función de Vercel, privada: cada ruta comprueba la sesión, y las que escriben exigen además `x-atlas` y mismo origen.
- Los errores salen con código y texto en español, sin detalles internos ni secretos.
- La memoria de la función se pierde entre llamadas: lo que deba durar va en Redis, que es opcional. Tiene que funcionar sin él.
- Nivel D si toca el acceso, las cookies o la sincronización: pide una pasada de `revisor`.
