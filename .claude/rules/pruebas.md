---
paths:
  - "tests/**"
---

- Nombres en español que digan el comportamiento, no la función.
- Sin red ni relojes reales: datos fijos y tiempo simulado.
- Cada prueba tiene que fallar sin el cambio que protege. No aflojes una para que pase.
- El entorno es Node, sin DOM: la interfaz se comprueba con `ver.mjs`.
