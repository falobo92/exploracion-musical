# Atlas Sónico · Revisión de la aplicación

22 de diciembre de 2026 · Aplicación 2.0.0 · Web y escritorio en Linux

La revisión cubrió la aplicación local con los cambios posteriores a `b4bb378`. Se revisaron también las sesiones, la reproducción y el globo incorporados en las revisiones anteriores. El historial permite identificar cambios por archivo, pero no atribuir cada línea a Gemini, Claude o Codex. Había ediciones simultáneas del catálogo y de las búsquedas durante las pruebas.

## Experiencia de escucha

| Problema observado | Cambio y criterio de aceptación |
| --- | --- |
| La vista podía volver al encuadre automático al actualizar una lista. | La cámara distingue una búsqueda nueva de la llegada de más datos. Girar o acercar fija la vista. Al abrir el reproductor, el panel o cambiar el tamaño de la ventana se conserva la zona elegida. Se mantiene el filtro de lugar hasta pedir otra selección. |
| Al acercarse, el terreno quedaba casi de perfil. | La cámara pasa de 0° a un máximo de 9°. El vuelo evita inclinar más la cámara. |
| Disco negro en la Antártida. | La máscara de tierra dejaba sin cubrir los últimos paralelos. Se cerraron los polígonos que rodean los polos, se trató el cruce de 180° y se comprobó que el polo norte siguiera siendo mar. |
| El océano se veía uniforme. | La textura existente aporta variaciones de profundidad, las costas se distinguen del mar abierto y los reflejos cambian con la iluminación. El relieve del océano es una representación visual. |
| Era difícil reconocer el cambio de lugar entre canciones. | El avión recorre el arco corto entre ubicaciones distintas. Su imagen WebP transparente de 5,5 KiB se sitúa sobre los nombres, marcadores y ayudas. Mide 28 px en escritorio y 24 px en móvil. Los pulsos de la estela son gráficos e independientes del audio. Se usa la ciudad cuando está disponible y, en su defecto, la referencia geográfica disponible. Una canción sin ubicación no genera un destino inventado. |
| La cámara podía quedarse a mitad del trayecto tras una pausa. | Al reanudar se retoma el recorrido desde el punto de interrupción. El botón **Seguir avión** y la tecla **G** alternan el seguimiento. Girar, acercar o elegir un lugar devuelve el control manual. |
| La barra vertical de «¿Qué quieres escuchar?» competía con el contenido. | En la portada, los bordes difuminados sustituyen la barra visible. Se conservan la rueda, el gesto táctil y el desplazamiento por teclado. Las listas largas y el modo de alto contraste mantienen su barra. |
| El disco de «Para mí» se cortaba al salir de la funda. | La fila reserva espacio para el vinilo y los surcos giran dentro de su contorno. Se comprobó el margen de las tres carátulas al desplegarse. |

La preferencia de movimiento reducido lleva directamente al destino. La búsqueda mantiene opciones navegables por teclado y el seguimiento expone su estado con `aria-pressed`. Las referencias de interacción fueron el [patrón de búsqueda con sugerencias de WAI](https://www.w3.org/WAI/ARIA/apg/patterns/combobox/) y la [guía sobre control del movimiento](https://www.w3.org/WAI/WCAG22/Understanding/pause-stop-hide.html). La revisión no certifica conformidad integral con WCAG.

## Frontend y reproducción

- **Dibujo del globo.** La estela se pinta en un lienzo independiente. Avión y cámara comparten el reloj y la trayectoria. Se comprobaron cruces del antimeridiano, antípodas, dos canciones del mismo lugar y activación del seguimiento en mitad del trayecto.
- **Carga.** La compilación web separa el código inicial, la interfaz, la geometría y la escena 3D. El archivo JavaScript de entrada ocupa unos 101 kB comprimidos. El catálogo de artistas ocupa unos 2,54 MB comprimidos y merece una medición aparte en una conexión móvil lenta. Esos tamaños corresponden a archivos individuales.
- **Reproducción.** En Chromium se usó una lista guardada con un reproductor simulado y cambios de estado equivalentes a la [API del reproductor de YouTube](https://developers.google.com/youtube/iframe_api_reference). Se comprobaron el cambio de canción, la pausa, el seguimiento, la recuperación del control manual y las carátulas de reserva.
- **Búsqueda.** Se comprobó que la selección general solicita cinco canciones por artista en el flujo de escenas. La búsqueda de rarezas y la búsqueda por época conservan veinte candidatas y esta última transmite el intervalo de años. Se mantienen las comprobaciones de identidad del artista y procedencia de los datos.

## Backend y escritorio

| Área | Comportamiento revisado y cubierto por pruebas |
| --- | --- |
| Acceso y sincronización | Validación de origen, tamaño de entrada, caducidad de sesión, reserva de intentos concurrentes e invalidación de sesiones al cambiar la contraseña. La escritura de revisiones rechaza conflictos. El adaptador Redis utiliza [EVAL de Upstash](https://upstash.com/docs/redis/commands/scripting/eval) para agrupar operaciones relacionadas. |
| Credenciales y cuentas | La aplicación evita sobrescribir otras claves si falla el descifrado. Una respuesta antigua de disponibilidad de IA no desplaza una consulta más reciente. Se comprueba que los mensajes de error no expongan claves. |
| Proveedores de IA | Se manejan proveedores desconocidos, cancelaciones, fin de flujo y respuestas truncadas. Se prueban modelos de reserva y la exclusión de respuestas incompletas de la caché. |
| Electron | Se comprobó el arranque con un perfil temporal, la comunicación con el proceso principal y la navegación por Atlas, Biblioteca y Ajustes. La [guía de seguridad de Electron](https://www.electronjs.org/docs/latest/tutorial/security) orientó la revisión del puente entre procesos. |

## Validación y límites

- Pasaron **787 pruebas de 60 archivos** con `npm test -- --maxWorkers 4`. También pasaron `npm run typecheck`, `npm run build:web`, `npm run build` y `git diff --check`. Las compilaciones se generaron en directorios temporales para conservar el entorno de desarrollo.
- En Chromium se revisaron el recorrido Santiago–Río de Janeiro–Dakar, los dos polos, el zoom, el desplazamiento y la búsqueda. Se probaron los dos temas y las vistas plana y con relieve. El móvil se simuló a 390 × 844. Electron abrió la biblioteca a 1440, 1024, 768 y 390 píxeles de ancho, sin desbordamiento horizontal en la cabecera.
- **Antes de publicar**, probar con cuentas de ensayo una reproducción real continuada en YouTube, la conexión de Spotify, las cuotas de IA y una escritura concurrente contra una instancia de prueba de Upstash. La validación local usó servicios simulados y no hizo un despliegue.
- **En dispositivos físicos**, medir fluidez, consumo y nitidez del globo en Android e iOS. La comprobación WebGL usó renderizado por software. Quedan por validar los instaladores para Windows y macOS y la navegación con lector de pantalla.
