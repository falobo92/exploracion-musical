# La app instalable para iPhone (sin publicar)

El camino recomendado es la [página web](iphone.md). Esta app no se ha probado en un iPhone real y no se publica sola: para armarla hay que
lanzar a mano el flujo «App para iPhone» en GitHub.

Una app propia para iPhone (iOS 17 o más nuevo; el iPhone 11 sirve). Lleva la misma interfaz que el escritorio, suena con
la pantalla apagada y, si la conectas con tu computador, usa también sus IA y su catálogo.

No está en la App Store: se instala con tu propia cuenta de Apple, gratis, y hay que **renovarla cada 7 días**.

## Qué funciona

| | Sola | Con tu computador encendido |
| --- | --- | --- |
| Buscar, explorar por lugar, globo, fichas, radio | Sí | Sí |
| YouTube Music con tu cuenta: tus listas, «Me gusta», 256 kb/s con Premium | Sí | Sí |
| Seguir sonando con la pantalla apagada, botones de la pantalla de bloqueo y audífonos | Sí | Sí |
| IA con clave (Gemini gratis, Groq, OpenRouter, Mistral, DeepSeek) | Sí | Sí |
| Claude, ChatGPT y Gemini con tu cuenta; Ollama | No | Sí |
| Discos de Discogs, Spotify | No | Sí |
| Favoritas, historial y listas compartidas | No | Sí |
| «Seguir en el computador»: la lista continúa allá, en el mismo segundo | No | Sí |

## Antes de instalar

- **Cuenta de Apple.** Instalar así usa tu Apple ID con una herramienta que no es de Apple. Hay personas que cuentan que les
  bloquearon la cuenta. Conviene crear una **secundaria** solo para esto.
- **YouTube.** La app abre YouTube Music dentro de una ventana suya y maneja su reproductor. Google desaconseja iniciar
  sesión en ventanas así, y las condiciones de YouTube limitan el uso automatizado. Es para uso personal y a tu criterio.
- **Tailscale.** El nombre de tu computador queda en un registro público de certificados. Si lleva tu nombre, cámbialo
  antes en la página de Tailscale.

## 1. Instalar la app

En el computador (Arch o CachyOS):

```bash
sudo pacman -S usbmuxd
```

1. Descarga [iloader](https://github.com/nab138/iloader/releases/latest) (`iloader-linux-amd64.AppImage`), dale permiso de ejecución y ábrelo.
2. Conecta el iPhone por cable y pulsa «Confiar» en el teléfono.
3. En iloader, entra con tu Apple ID e instala **SideStore**.
4. En el iPhone:
   - *Ajustes → General → VPN y gestión de dispositivos*: confía en tu cuenta.
   - *Ajustes → Privacidad y seguridad → Modo de desarrollador*: actívalo y reinicia.
   - Instala **LocalDevVPN** desde la App Store: SideStore la necesita para instalar y renovar.
5. Descarga en el iPhone el `AtlasSonico.ipa` que armó GitHub y ábrelo con SideStore.

Con una cuenta gratis caben 3 apps a la vez, contando SideStore. Para **renovar**, abre SideStore con LocalDevVPN y Wi-Fi encendidos
y pulsa «Refresh all» antes de los 7 días. Si se vence, la app no abre hasta renovarla. Tus datos siguen ahí mientras no la borres.

Si SideStore falla, [Impactor](https://github.com/claration/Impactor) instala el `.ipa` directo por cable, también desde Linux; hay que repetirlo cada
semana. Con la cuenta de desarrollador de Apple (99 USD al año) dura un año. La [guía de SideStore](https://docs.sidestore.io/) tiene los problemas más comunes.

## 2. Entrar y dejarla lista

1. *Ajustes → Música y reproducción*: entra en YouTube Music, en la página oficial de Google.
2. *Ajustes → Inteligencia artificial*: pega tu clave gratis de Gemini, si quieres buscar con IA sin el computador.

## 3. Conectarla con tu computador

Usa [Tailscale](https://tailscale.com), una red privada entre tus aparatos (gratis para uso personal). Nada queda abierto a internet.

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

1. Instala Tailscale en el iPhone desde la App Store y entra con la misma cuenta.
2. En el computador, abre Atlas Sónico → *Ajustes → Teléfono* y activa «Atender por la red privada». Si falta algo, la misma página dice qué.
3. Pulsa «Emparejar teléfono».
4. En el iPhone: *Ajustes → Tu computador → Leer el código*.

El computador tiene que estar encendido y con Atlas abierto. «No dejar que el equipo se duerma» lo mantiene disponible.

LocalDevVPN y Tailscale son las dos una VPN, y el iPhone solo usa una a la vez: enciende LocalDevVPN para renovar, y después
vuelve a Tailscale.

## Seguridad del enlace

- El servidor escucha solo en el propio computador; quien lo muestra a tus aparatos, con cifrado, es Tailscale.
- El código para emparejar sirve una vez y dura 3 minutos. Cada teléfono recibe su llave, que queda en el llavero del iPhone; el computador guarda solo su huella.
- El teléfono puede pedir una lista cerrada de cosas (buscar, preguntar a la IA de música, sincronizar). No puede leer tus claves ni tus archivos, ni
  abrir programas.
- *Ajustes → Teléfono* muestra los teléfonos emparejados y permite quitarlos.

## Probar sin un iPhone

`npm run phone:sim` abre la app del teléfono en este computador, con un doble de la parte nativa. GitHub compila el `.ipa` en un Mac
(`.github/workflows/iphone.yml`): no hace falta tener uno.
