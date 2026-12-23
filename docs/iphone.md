# Atlas Sónico en el iPhone

Atlas se abre en Safari, en **https://atlas-sonico.vercel.app**, y se deja en la pantalla de inicio con su ícono. No se instala nada ni se
usa tu Apple ID. Con tu computador encendido y unido a la web, el teléfono usa además tus IA, los discos de Discogs y tus cuentas de música.

## 1. Preparar la web (una vez)

1. En [vercel.com](https://vercel.com), abre el proyecto y entra en *Storage › Create Database › Upstash for Redis*. El plan gratis alcanza. Conéctala
   al proyecto y vuelve a publicarlo (*Deployments › Redeploy*).
2. Abre la web, entra con tu usuario y la contraseña inicial, y cámbiala en *Ajustes › Acceso*. Mientras siga la inicial, el computador no se une:
   es corta y su huella está en un repositorio público.

## 2. Unir el computador (una vez)

En la app de escritorio, abre *Ajustes › Teléfono*, escribe el usuario y la contraseña de la web, y pulsa «Unir». Desde ahí se conecta solo cada vez que
abres Atlas. La opción de no dejar que el equipo se duerma está en la misma página.

## 3. En el iPhone

Abre la web en Safari, entra, y elige *Compartir › Agregar a inicio*. En *Ajustes › Tu computador* se ve si está conectado.

Al abrir, el centro del mundo queda en la mira: arrástralo y abajo aparecen el país y sus estilos; el botón de escuchar los pone a sonar. La barra de abajo abre la
búsqueda; cuando suena algo, muestra la canción. Antes de cada búsqueda se muestran sus filtros, para
confirmarlos o cambiarlos. Los resultados son tarjetas sobre el globo: deslízalas y el mundo vuela al lugar de cada una, sin cambiar lo que suena; el
botón de escuchar de la tarjeta la pone. En el mapa, cada hallazgo es su carátula y se puede tocar; las que no se sabe de dónde son están en «Sin lugar».
«Filtrar» deja a la vista una parte de lo encontrado (lugar, estilo, década) sin buscar otra vez, y «Lista» las muestra todas. El botón de arriba a la derecha lleva a **Biblioteca**, **Mi mapa** y **Ajustes**, y cambia el globo entre plano y con relieve.
En horizontal, el globo ocupa la izquierda y la lista queda a la derecha. Si tienes poco alto disponible, la lista aprovecha toda la pantalla.

## Qué funciona

| | Con tu computador | Sin él |
| --- | --- | --- |
| Buscar, explorar por lugar, globo, fichas | Sí | Sí |
| IA | Claude, ChatGPT, Gemini, Ollama y las que tengan clave | Las que tengan clave (Gemini tiene una gratis) |
| Discos de Discogs | Sí | No |
| Favoritas, historial y listas compartidas con el escritorio | Sí | Se guardan en la web y se juntan después |
| Pasar una lista a YouTube Music | Como lista privada de tu cuenta | Como lista de paso, en YouTube |
| Pasar una lista a Spotify | Sí, con Spotify conectado en el escritorio | No |
| «Seguir en el computador» | Sí | No |

## Escuchar

- En Safari, toca la portada del minirreproductor para abrir **Suena ahora**. Ahí puedes adelantar, pausar, marcar una favorita y ver la **Cola**. La primera vez, el navegador puede pedir que toques el vídeo para empezar.
- **Con la pantalla apagada:** el iPhone calla las páginas al salir de ellas o bloquear, y YouTube no permite evitarlo. Toca la **luna** junto a *Reproducir* (o *Pantalla apagada* en *Suena ahora*) y elige:
  - **Canciones enteras, en YouTube Music:** se abre la app con tu cola, hasta 50 canciones, desde la que suena, y Atlas queda en pausa. Con YouTube Premium y la app instalada sigue sonando bloqueado. Es una lista de paso: no se guarda en tu cuenta y dura unas horas. Si no se pudo preparar, abre solo la canción. Al volver, Atlas calcula por el tiempo pasado por cuál irías y ofrece seguir desde ahí; es una estimación y nunca salta solo.
  - **Fragmentos de 30 s, aquí:** suenan dentro de Atlas los fragmentos oficiales de Apple, con los mandos de la pantalla bloqueada y de los auriculares. Recorren la cola desde la canción actual y saltan las que no tienen fragmento. Cada uno enlaza a Apple Music. Al salir, la cola queda en la que estabas oyendo, lista para tocarla entera. Necesitan internet, y Apple limita cuántas consultas admite por minuto.
- Para enviar varias canciones, toca **Pasar como lista**. Incluye la que suena y las que vienen después. En los resultados, la opción está en el menú de tres puntos de la lista.
- El [reproductor de YouTube integrado](https://developers.google.com/youtube/terms/developer-policies) requiere la página visible. Atlas guarda en el teléfono la posición y hasta 300 canciones alrededor de la actual, si hay espacio. Al volver, pulsa **Reproducir** para continuar donde dejaste Atlas. La posición de la otra app se gestiona por separado.

## Seguridad

- El computador no abre ninguna puerta: es él quien pregunta a la web si hay algo que hacer.
- El teléfono solo puede pedir una lista cerrada de cosas (buscar, preguntar a la IA de música, sincronizar, crear una lista). No puede ejecutar
  órdenes, leer archivos ni ver tus claves o sesiones.
- Lo que pides y las respuestas pasan por tu proyecto de Vercel y tu Redis de Upstash. Los pedidos caducan al minuto y las respuestas a los 5.
- Cambiar la contraseña o cerrar todas las sesiones desconecta también el computador: vuelve a entrar en *Ajustes › Teléfono*.
- Solo hay un computador unido a la vez; al unir otro, el anterior queda fuera.

El plan gratis de Upstash incluye 500.000 comandos al mes. En reposo, el computador gasta unos 7.200 al día si está encendido las 24 horas; usar la web suma más.

## Otra forma: red privada con Tailscale

Nada pasa por la web: el teléfono habla directo con el computador. A cambio hay que instalar [Tailscale](https://tailscale.com) en los dos, y con el
computador apagado la página no abre. En Arch o CachyOS:

```bash
sudo pacman -S tailscale
```

```bash
sudo systemctl enable --now tailscaled
```

```bash
sudo tailscale up
```

```bash
sudo tailscale set --operator=$USER
```

La tercera orden da una dirección para crear la cuenta o entrar en ella. El nombre del computador queda en un registro público de certificados: si
lleva tu nombre, cámbialo antes en la [página de Tailscale](https://login.tailscale.com/admin/machines).

1. Instala Tailscale en el iPhone, entra con la misma cuenta y enciéndelo.
2. En el computador, abre *Ajustes › Teléfono › Otra forma* y activa «Atender por la red privada». Si falta algo, la misma página dice qué.
3. Pulsa «Emparejar teléfono», apunta con la cámara del iPhone al código y ábrelo en Safari.

Esa página tiene su propio usuario y contraseña, que se cambian ahí mismo. El código para emparejar sirve una vez y dura 3 minutos, y tras 6 intentos
malos el acceso se cierra 15 minutos.

## La app instalable

También hay una app propia que suena con la pantalla apagada, sin publicar y sin probar en un iPhone real. Tiene
riesgos para tu Apple ID y tu cuenta de Google: [los detalles](iphone-app.md).
