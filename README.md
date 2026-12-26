# AuditShield - Bloqueador Total de Pop-ups

Extensión de navegador (Manifest V3) diseñada para auditar sitios web agresivos sin interrupciones por pop-ups, pop-unders, click-jackers ni overlays invasivos.

## Qué bloquea
1. **Redes de pop-ups a nivel de red (`declarativeNetRequest`)**:
   - Bloquea antes de cargar 50 dominios de las principales redes de pop-unders y push-ads en sitios para adultos (PopAds, PopCash, ExoClick, JuicyAds, TrafficJunky, TrafficStars, PropellerAds/Monetag, Clickadu, HilltopAds, Adsterra, PlugRush, Notix, etc.).
   - Se pausa automáticamente en los dominios donde desactives AuditShield.
2. **Redirecciones forzadas en la misma pestaña**:
   - Impide que scripts externos redirijan tu pestaña actual fuera del dominio auditado (usando la Navigation API de Chrome) y elimina `<meta http-equiv="refresh">` externos.
3. **Ventanas emergentes y pop-unders**:
   - Intercepta `window.open()` (y el bypass vía `iframe.contentWindow.open`) devolviendo una ventana falsa para evitar redirecciones de respaldo.
   - Bloquea clics sintéticos (`a.click()`, `dispatchEvent(click)`) y envíos de formularios ocultos (`form.submit()` con `target="_blank"`).
   - Cierra automáticamente ventanas emergentes y pestañas en segundo plano (pop-unders) o secuestros de clic detectados a nivel de navegador.
4. **Overlays, modales, click-jackers y Shadow DOM**:
   - Expone Shadow DOM cerrados (`attachShadow`) para detectar y limpiar overlays escondidos dentro de Shadow Roots.
   - Elimina capas transparentes sobre reproductores o pantalla completa (click-jacking), modales fijos de `z-index` alto e iframes flotantes externos.
   - Desbloquea automáticamente el scroll (`overflow: hidden`) cuando un overlay queda bloqueado.
5. **Alertas, notificaciones y trampas de salida**:
   - Silencia `alert()`, `confirm()`, `prompt()`, solicitudes de `Notification.requestPermission()` y trampas `beforeunload`.
6. **Herramientas de auditoría**:
   - **Modo Auditoría Estricto**: impide que el sitio abra cualquier pestaña o ventana nueva.
   - **Selector manual (Zapper)**: permite hacer clic sobre cualquier elemento molesto para ocultarlo y recordar la regla en ese dominio.
   - **Registro en vivo**: muestra y permite copiar todas las URLs/eventos bloqueados en la pestaña actual.

## Encender y apagar
- **En un sitio**: abre el panel y toca el botón grande, o usa `Alt+Shift+S` sin abrir nada. El atajo se cambia en `chrome://extensions/shortcuts`.
- **En todos los sitios**: el interruptor «Todos los sitios» del panel.
- El ícono de la barra se ve gris donde está apagado.

## Modo incógnito en Chrome
Si auditas en incógnito, entra a `chrome://extensions` → **Detalles** de *AuditShield* → activa **Permitir en modo de incógnito**.

## Instalación (Chrome, Edge, Brave, Opera, Vivaldi)
1. Abre tu navegador y ve a `chrome://extensions` (o `edge://extensions` / `brave://extensions`).
2. Activa el **Modo de desarrollador** (esquina superior derecha).
3. Haz clic en **Cargar descomprimida** (*Load unpacked*).
4. Selecciona la carpeta `popup-shield-extension`.
5. Fija el ícono de **AuditShield** en la barra de extensiones para acceder rápido al panel y al registro de auditoría.
