# Atlas Sónico en el iPhone, como página web

Atlas se abre en Safari y se deja en la pantalla de inicio, con su ícono. No se instala ninguna app fuera de la App Store, no se usa
tu Apple ID y no inicias sesión en Google dentro de Atlas en el teléfono. Para seguir escuchando con la pantalla apagada, pasas la
lista a la app oficial de YouTube Music o de Spotify.

## Qué funciona

| | Con tu computador | En la página de Vercel |
| --- | --- | --- |
| Necesita el computador encendido y Atlas abierto | Sí | No |
| Buscar, explorar por lugar, globo, fichas | Sí | Sí |
| IA | Claude, ChatGPT, Gemini, Ollama y las que tengan clave | Las que tengan clave (Gemini tiene una gratis) |
| Favoritas, historial y listas compartidas con el escritorio | Sí | No |
| Escuchar en la página, con la pantalla encendida | Sí | Sí |
| Pasar una lista a YouTube Music | Como lista privada de tu cuenta | Como lista de paso, en YouTube |
| Pasar una lista a Spotify | Sí, con Spotify conectado en el escritorio | No |
| «Seguir en el computador» | Sí | No |

## 1. Preparar el computador (una vez)

[Tailscale](https://tailscale.com) es una red privada entre tus aparatos, gratis para uso personal. Con ella el teléfono llega a tu
computador desde cualquier parte, con cifrado y sin abrir nada a internet. En Arch o CachyOS:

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

La tercera orden da una dirección para crear la cuenta o entrar en ella.

El nombre del computador queda en un registro público de certificados. Si lleva tu nombre, cámbialo antes en la
[página de Tailscale](https://login.tailscale.com/admin/machines).

## 2. Conectar el iPhone

1. Instala **Tailscale** desde la App Store, entra con la misma cuenta y enciéndelo.
2. En el computador, abre Atlas › *Ajustes › Teléfono* y activa «Atender a mi teléfono». Si falta algo, la misma página dice qué.
3. Pulsa «Emparejar teléfono».
4. Apunta con la cámara del iPhone al código y ábrelo en Safari.
5. En Safari: *Compartir › Agregar a inicio*.

También puedes entrar sin el código: abre en Safari la dirección que muestra *Ajustes › Teléfono* y escribe tu usuario y tu contraseña.
Lo mismo si el ícono te lo pide: a veces el iPhone no le pasa el acceso de Safari.

**Cambia la contraseña inicial** en *Ajustes › Teléfono › Usuario y contraseña*, en el computador. Es fácil de adivinar y su huella está en un
repositorio público. Al cambiarla, todos los teléfonos tienen que entrar de nuevo. Si la olvidas, pon otra ahí mismo.

## 3. Escuchar

- **En la página.** La primera vez, el iPhone puede pedir que toques el vídeo o el botón de reproducir. Después las canciones pasan solas
  mientras la pantalla siga encendida.
- **Con la pantalla apagada.** En los resultados, en la cola o en Biblioteca, usa «Pasar a YouTube o Spotify»: *Crear lista* y después *Abrir*. La lista
  queda también en tu cuenta. Que siga sonando con la pantalla apagada depende de tu plan: YouTube Music lo permite con Premium.

## Lo que conviene saber

- Dentro de la página suena el reproductor incrustado de YouTube. Puede mostrar anuncios aunque tengas Premium.
- Las listas las crea la app de escritorio, con la sesión de YouTube Music o de Spotify que ya tiene.
- Spotify limita cuántas consultas acepta. Si pide esperar, la lista puede tardar o quedar a medias, y Atlas lo dice.
- Con el computador apagado, el ícono no abre. Para esos casos sirve la página de Vercel.

## Seguridad del enlace

- El servidor escucha solo en el propio computador; quien lo muestra a tus aparatos, con cifrado, es Tailscale.
- El código para emparejar sirve una vez y dura 3 minutos. El computador guarda solo la huella de la llave de cada teléfono.
- Del usuario y la contraseña solo se guarda la huella. Tras 6 intentos malos, ese acceso se cierra 15 minutos.
- El teléfono puede pedir una lista cerrada de cosas (buscar, preguntar a la IA de música, sincronizar, crear una lista). No puede leer tus
  claves ni tus archivos, ni abrir programas.
- *Ajustes › Teléfono* muestra los teléfonos emparejados y permite quitarlos.

## La app instalable

También hay una app propia que suena con la pantalla apagada, sin publicar y sin probar en un iPhone real. Tiene
riesgos para tu Apple ID y tu cuenta de Google: [los detalles](iphone-app.md).
