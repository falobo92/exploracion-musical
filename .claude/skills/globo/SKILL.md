---
name: globo
description: Cómo se dibuja y se mide el globo de Atlas Sónico. Color, relieve, zoom, avión y rendimiento. Úsala al tocar components/globe, los mapas o la fluidez del mundo.
---

# Globo

## Qué tiene que parecer

Un atlas nocturno, no una foto de satélite. La foto pone el matiz; la tinta (`--globe-land-low`, `mid` y `high`), la luz.

- Un nombre blanco se lee igual sobre el desierto que sobre la selva. Si para leerlo hace falta una mancha oscura detrás, el fallo es del color del suelo.
- La ladera al sol, cálida; la umbría, azulada, no negra. Las formas grandes y las pequeñas reciben luz a la vez.
- El país al frente se enciende y lleva su nombre (en el mapa limpio el nombre va en el panel, y en el globo solo si es una isla que casi no se ve). Sin mira, sin punto y sin coordenadas: el usuario los rechazó.
- Lo que suena: borde celeste fino, un resplandor suave y el avión. El acento va en la estela; el avión (`Jet.tsx`, Font Awesome) es blanco de noche y de tinta en el tema claro, de 16 px, y mientras vuela se dibuja en todos los cuadros.

## Cerca

`DEEPEST` (en `Globe.tsx`) es el tope: 2.800 píxeles por radián. La foto da 652 y las alturas 1.304; más allá solo hay mancha. Subirlo exige mapas más finos. El grano que se añade de cerca (`grain`, en `shaders.ts`) es tenue: si se nota como textura, sobra.

## Rendimiento

- Los mapas se preparan en `earth.worker.ts`. Si el hilo no arranca, `scene.ts` lo hace en el principal: los dos caminos usan `buildEarth`.
- Las imágenes se abren con `fetch` y `createImageBitmap`; desde un `<img>` bloquean 300 ms.
- Un cálculo de más de 50 ms al abrir se parte con respiros, como `LocalCatalog.prepare`.
- Los colores que llegan del CSS se leen con `rgbOf`: el compilador acorta `#ffffff` a `#fff`.

## Comprobar

`ver.mjs --relieve` dibuja el relieve sin tarjeta gráfica; el color vale, la fluidez no. Mira los dos temas, el plano y el relieve, de lejos y de cerca. La fluidez se mide en una gráfica de verdad y arrastrando.
