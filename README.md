# AuditShield

Extensión para Chrome que bloquea pop-ups, redirecciones forzadas y capas que tapan la página. Se enciende o se apaga en cada sitio con un clic.

![Panel de AuditShield: encendido, ajustes y registro](docs/panel.png)

## Instalar

No está en la Chrome Web Store. Se carga a mano:

1. En esta página, pulsa **Code** y luego **Download ZIP**.
2. Descomprime el ZIP en una carpeta que no vayas a borrar. Chrome lee la extensión desde ahí.
3. Abre `chrome://extensions` y activa el **Modo de desarrollador**, arriba a la derecha.
4. Pulsa **Cargar descomprimida** y elige la carpeta donde está `manifest.json`.
5. Fija AuditShield en la barra desde el ícono de extensiones.
6. Recarga las pestañas que ya tenías abiertas.

Está probada en Chrome. Edge, Brave y otros navegadores basados en Chromium usan los mismos pasos, pero no se han probado.

## Encender y apagar

| Dónde | Cómo |
|---|---|
| En el sitio actual | El botón grande del panel |
| Sin abrir el panel | `Alt+Shift+S` |
| En todos los sitios | El interruptor **Todos los sitios** |

El ícono de la barra se ve gris donde está apagado. El número rojo indica cuántos bloqueos hubo en esa pestaña.

Si una página ya estaba cargada cuando hiciste el cambio, pulsa **Recargar página** para verla con el estado nuevo.

En `fiverr.com` está siempre apagado y no se puede encender: la extensión no carga nada en esas páginas.

## Qué se bloquea

Cada tipo se enciende o se apaga en **Qué se bloquea**:

| Opción | Qué hace |
|---|---|
| Ventanas emergentes | Cierra pop-ups y pestañas que se abren sin que las pidas |
| Redes de anuncios | Impide que carguen 50 direcciones de redes conocidas de pop-ups |
| Redirecciones | Evita que la página te lleve a otro sitio por su cuenta |
| Capas sobre la página | Quita modales y capas invisibles, y libera el scroll |
| Alertas y notificaciones | Silencia alertas, permisos de notificación y avisos al salir |
| Modo estricto | Impide que un sitio abra cualquier pestaña nueva, incluso desde enlaces normales |

El modo estricto viene apagado. Lo demás viene encendido.

## Herramientas

- **Limpiar:** quita en el momento las capas que tapan la página.
- **Ocultar:** haz clic sobre un elemento para esconderlo. AuditShield lo recuerda en ese sitio. `Esc` cancela.
- **Restaurar:** vuelve a mostrar lo oculto en la página y olvida lo que escondiste en ese sitio.
- **Bloqueados en esta pestaña:** muestra qué se bloqueó y a qué hora. Se puede copiar o vaciar.

## Si algo no funciona

- **Una página se ve incompleta o un botón no responde:** apaga AuditShield en ese sitio y recarga. Si se arregla, enciéndelo otra vez y prueba a apagar primero **Capas sobre la página**.
- **No abre una ventana que sí necesitas**, como la de un pago o un inicio de sesión: apágalo en ese sitio mientras la usas.
- **El atajo no responde:** revísalo o cámbialo en `chrome://extensions/shortcuts`. Puede que otra extensión ya lo use.
- **No funciona en incógnito:** en `chrome://extensions`, abre **Detalles** y activa **Permitir en modo de incógnito**.
- **Dice «No disponible aquí»:** Chrome no permite usar extensiones en sus páginas internas.

AuditShield no es un bloqueador de anuncios completo. Los anuncios que van dentro de la página pueden seguir apareciendo.

## Privacidad

AuditShield no envía datos a ningún servidor, no usa analítica y no pide cuenta.

- **En tu navegador se guardan** tus ajustes, los sitios donde lo apagaste y los elementos que ocultaste. Se borran al quitar la extensión.
- **El registro de bloqueos** es temporal. Se borra al cambiar de página, al cerrar la pestaña o al cerrar Chrome.

### Permisos

| Permiso | Para qué se usa |
|---|---|
| Leer y cambiar datos en todos los sitios | Detectar y quitar pop-ups y capas en la página que visitas |
| `tabs` | Saber en qué sitio estás y cerrar las pestañas emergentes |
| `webNavigation` | Detectar cuándo una página abre otra pestaña |
| `declarativeNetRequest` | Bloquear las redes de anuncios antes de que carguen |
| `storage` | Guardar tus ajustes en el navegador |

## Actualizar

Descarga el ZIP otra vez, reemplaza los archivos en la misma carpeta y pulsa recargar en AuditShield, dentro de `chrome://extensions`. Tus ajustes se conservan.

## Reportar un problema

Abre un [issue](https://github.com/pabloWIB/AuditShield/issues) con la versión de Chrome, los pasos y lo que pasó. Los issues son públicos: antes de pegar el registro, quita las direcciones que no quieras mostrar.

## Licencia

[MIT](LICENSE). Íconos del panel: [Lucide](https://lucide.dev), licencia ISC.
