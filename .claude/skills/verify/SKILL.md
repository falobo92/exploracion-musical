---
name: verify
description: Control de calidad de Atlas Sónico. Úsala antes de dar por terminado o confirmar un cambio, y cuando pidan probar, verificar o comprobar que algo funciona de verdad en la app.
---

# Verificar

El hook de cierre ya pasa tipos y pruebas cuando cambió el código. Esto cubre lo que el hook no ve.

## Qué ejecutar según lo que cambió

| Cambió | Comprobación |
| --- | --- |
| Cualquier código | `node .claude/scripts/comprobar.mjs` |
| Configuración de compilación, `package.json`, `src/main`, `src/preload` | `node .claude/scripts/comprobar.mjs --todo` |
| Interfaz | `node .claude/scripts/ver.mjs` y **mirar las capturas** con Read. `--comparar` dice qué pantallas cambiaron respecto de la referencia; `--guardar-referencia` la renueva cuando el cambio se aprueba |
| `src/phone` o `platform/phone` | Además, compilar con salida temporal: `npx vite build --config vite.phone.config.ts --outDir <temporal>` |
| Dependencias | `npm audit --omit=dev` y revisar el diff de `package-lock.json` |
| Hojas, tarjetas o reproductor del teléfono | `npm run test:mobile` (escribe en `out/web`: avisa si el usuario tiene algo abierto ahí) |

`comprobar.mjs` y `ver.mjs` se pueden lanzar a la vez. No recortes la batería de pruebas: completa tarda 10 s.

## Ver una pantalla concreta

`ver.mjs` abre la web compilada con una búsqueda de prueba, sin red ni cuentas, y guarda las capturas en una carpeta temporal. Ejecútalo tal cual, sin leerlo ni envolverlo. Para llegar a otra pantalla, encadena pulsaciones por el nombre accesible del botón; si no existe, el error lista los que hay:

```bash
node .claude/scripts/ver.mjs --escena escritorio-inicio,movil-inicio --clic Biblioteca
```

Lo que no cubre: Electron con sesión real, YouTube, Spotify, el globo con relieve y la fluidez. Para eso, pide al usuario que lo pruebe o dilo como límite.

## Pruebas nuevas

Cada comportamiento nuevo o error corregido lleva su prueba en `tests/`. Escríbela de modo que falle sin el cambio. No aflojes una prueba para que pase.

## Al informar

Qué se ejecutó y su resultado, qué falló con el error exacto y qué quedó sin comprobar. Si un fallo ya estaba antes, demuéstralo (por ejemplo, el archivo no es tuyo) en vez de suponerlo.
