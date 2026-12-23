# Decisiones técnicas

Una entrada por decisión con alternativas reales: qué, por qué y qué se descartó. La más nueva, arriba.

## 2026-12-23 · El color es de lo que suena, y Locura llena su cupo

- **Sin color de marca.** El naranja estaba en botones, filtros y adornos, y ya no decía nada. Ahora el acento sale de la carátula que suena, con la luz fija para que siempre se lea. Se descartó otro color de marca: competiría con las carátulas.
- **Una familia en vez de dos.** Instrument Sans no traía vietnamita y cambiaba de letra a mitad de palabra; el serif hacía de adorno. Archivo tiene eje de ancho y cubre los idiomas del atlas. Sale una dependencia.
- **Locura busca hasta llenar la lista.** Hacía una sola pasada con un máximo fijo. Ahora recorre escenas de todos los continentes hasta completar lo pedido, con tope de 45 búsquedas y 30 s: tras unas cien seguidas, YouTube dejó de contestar a esta conexión. Si queda corta por eso, lo dice.
- **El catálogo confirma el origen en Locura.** Buscar «música de Uruguay» traía a The Beatles. Lo que consta de otro país se descarta; lo que no consta queda con su «?».
- **`ver.mjs --relieve` dibuja el relieve de verdad.** Sin tarjeta gráfica caía al mapa plano y las capturas no mostraban lo que ve el usuario.

## 2026-12-23 · Rediseño: sala oscura, globo y discos

- **Los pines son discos, no puntos.** Solo con carátula real, uno por país y artista. Se descartó un pin genérico para lo que no la tiene: ensuciaba el mapa sin decir nada.
- **El disco se abre en una columna junto al globo.** La primera versión iba encima, con pestañas: tapaba medio mundo y contaba poco. Una página aparte escondía el lugar.
- **Los filtros de una búsqueda se quedan con su lista.** Al volver al inicio, «Sorpréndeme» seguía encerrado en el país anterior. Vuelven al regresar a la lista.
- **Barra de reproducción apoyada, sin ondas.** La onda era inventada: no salía de la canción.
- **Sin pestañas en el teléfono.** El usuario aprobó «Órbita»; la barra con cuatro pestañas de «Galería V3» se quitó.
- **Un archivo de tokens y una comprobación que falla.** Había treinta tamaños de texto y más de quince duraciones. Se descartaron los tres niveles de tokens de Primer: para un solo producto, sobran.
- **Las marcas de borrado se guardan cinco años, con tope de 5.000.** Con 180 días, un aparato que volvía de un cajón resucitaba lo borrado.

## 2026-12-23 · Entorno de trabajo con Claude Code

- **Capturas con Electron, no con Playwright.** El proyecto ya trae Chromium; otra descarga no aportaba nada.
- **axe-core aparte, en `.claude/tools`.** No entra en las dependencias de la app ni en sus instaladores.
- **El control de cierre pasa todas las pruebas.** Elegir solo las relacionadas tardaba lo mismo (71 de 91 archivos) y dejaba huecos.
- **Sin servidor de lenguaje.** El plugin oficial necesita `tsserver`, que TypeScript 7 ya no trae, y revisar los tipos tarda 1 s.
