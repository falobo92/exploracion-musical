---
name: telefono
description: Criterios medibles para la interfaz del teléfono de Atlas Sónico. Barra, reproductor, tarjetas, hojas, gestos y zona del pulgar. Úsala al crear, cambiar o revisar cualquier cosa de components/phone o mobile.css.
---

# Teléfono

Acordado entre Claude y Gemini Neon el 2026-12-23, sobre capturas reales. `DESIGN.md` manda; esto añade los números que ahí no están. Todo se comprueba a 390×844 y a 320×640.

## Reparto de la pantalla

- El mundo es la pantalla. Lo de abajo (fila y tarjeta) no pasa de 176 px a 390 de ancho; la barra, 56 (52 a 320).
- Lo que se toca a menudo va en el tercio inferior. Arriba, solo dónde estás, volver y el menú.
- Una zona, una acción. En una tarjeta, el botón redondo reproduce y el resto abre la historia. Lo demás va al menú.
- Un botón cambia de función solo si cambia el estado que se ve (reproducir y pausar), nunca por una pulsación larga ni un doble toque: nadie los descubre, y Safari se queda con el primero.
- La lupa está siempre en el mismo sitio, a la derecha. Lo que se mueve bajo el pulgar se falla.

## Medidas

| Pieza | 390 | 320 |
| --- | --- | --- |
| Margen lateral y hueco de la barra | 16 y 8 | 12 y 8 |
| Carátula en la barra | 40 | 36 a 40 |
| Tarjeta de canción | 116 de alto, carátula 92, asoma 22 | 104, carátula 80, asoma 16 |
| Portada del reproductor | unos 342 | unos 224 |
| Botón de reproducir | 44 en barra y tarjeta, 64 a 68 en el reproductor | 44 y 56 |

Las filas de botones no se cortan en el borde: una acción con texto y el resto en iconos con nombre accesible, o al menú.

## Gestos

- El dedo manda 1:1. El eje se decide a los 10 px. Contra un tope, resistencia al 25 %.
- Se dispara por distancia **o** por velocidad: cambiar de canción, 56 px (72 en la portada) o 0,35 px/ms; cerrar el reproductor, 80 px o 0,45 px/ms.
- Un arrastre nunca cuenta como toque. Al soltar, resorte interrumpible y sin rebote (rigidez 380 a 420, freno 34 a 36).
- Todo gesto tiene su botón. Con movimiento reducido, el resultado llega sin viaje.
- Nada de `setState` en cada movimiento: se mueve con una referencia o un valor de `motion`. `touch-action` dice qué eje es tuyo.
- Pasar tarjetas mueve el mundo, nunca la música. El mundo se detiene en el acto si lo tocan.

## Trampas de iOS

- `navigator.share` y abrir YouTube Music exigen el toque de la persona: lo que se comparte se prepara antes, sin esperas entre el toque y la llamada.
- El vídeo de YouTube se calla al bloquear la pantalla. Para eso está «Sin pantalla».
- Las imágenes se piden al tamaño real en píxeles (`size` en `Artwork`); a densidad 3, una miniatura de 226 se ve borrosa.

## Al terminar

`ver.mjs --escena movil-inicio,movil-resultados,movil-angosto,movil-lista,movil-locura,movil-reproductor`, en los dos temas, **mirando** cada captura. Después `scripts/test-mobile.mjs`, que toca de verdad. En un iPhone solo lo comprueba el usuario: dilo.
