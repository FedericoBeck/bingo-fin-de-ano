# AGENTS.md — Bingo Musical de Fin de Año (`bingo-fin-de-ano`)

## Arquitectura
- Sitio estático puro (sin build, sin CDN externos, sin ES modules) compatible con GitHub Pages, `localhost` y `file://`.
- Archivos clave:
  - `data.js`: configuración (`TITLE`, `GRID_ROWS`, `GRID_COLS`, `ADMIN_PIN`, `SYNC_TOPIC`), `PLAYERS` y `SONGS`.
  - `index.html`: vistas (Bienvenida, Cartón, Panel Admin, Modo Pantalla) y modales.
  - `styles.css`: tema Midnight Gala & Champagne Gold responsive mobile-first.
  - `app.js`: lógica determinística (`generateCard`, `evaluateBoard`), `SoundFX`, `FXEngine`, `SyncEngine` y controladores de UI.
  - `scripts/verify.cjs`: verificaciones automáticas de sintaxis, esquema, reglas horizontales, IDs DOM y codec binario MQTT 3.1.1.

## Invariantes
- **Línea estrictamente horizontal:** con grilla `3×3`, solo `[0,1,2]`, `[3,4,5]` y `[6,7,8]` son Línea. Columnas verticales y diagonales **nunca** disparan Línea.
- **Sin doble modal en Bingo:** al marcar la última (9.ª) canción, disparar únicamente la celebración y notificación de `BINGO`.
- **Sincronización en vivo (MQTT over WSS):** no usar `ntfy.sh` para publicar desde navegadores (bloquea `Origin` con HTTP 403 `code: 40399`). Usar `SyncEngine` con MQTT 3.1.1 sobre WebSockets seguros (`wss://broker.hivemq.com:8884/mqtt` y failover `wss://broker.emqx.io:8084/mqtt`), QoS 1 + `retain: true`.
- **Spotify Connect (OAuth 2.0 PKCE):** `SpotifyController` opera 100% client-side (sin secretos en el repo), con búsqueda automática `market=AR`, cache en `localStorage`, control de dispositivos/volumen y fallback a Spotify Embed.
- **GitHub Actions:** no crear archivos en `.github/workflows/` (el token OAuth local no tiene permiso `workflow`).

## Flujo de actualización
1. Editar `data.js`, `index.html`, `styles.css` o `app.js`.
2. Ejecutar `node scripts/verify.cjs` y confirmar salida exitosa (`8/8`).
3. Subir cambios con `git push origin main`.
