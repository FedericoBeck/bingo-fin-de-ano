# AGENTS.md — Bingo Musical de Fin de Año (`bingo-fin-de-ano`)

## Arquitectura
- Sitio estático puro (sin build, sin CDN externos, sin ES modules) compatible con GitHub Pages, `localhost` y `file://`.
- Archivos clave:
  - `data.js`: configuración (`TITLE`, `GRID_ROWS`, `GRID_COLS`, `ADMIN_PIN`, `SYNC_TOPIC`), `PLAYERS` y `SONGS`.
  - `index.html`: vistas (Bienvenida, Cartón, Panel Admin, Modo Pantalla) y modales.
  - `styles.css`: tema Midnight Gala & Champagne Gold responsive mobile-first.
  - `app.js`: lógica determinística (`generateCard`, `evaluateBoard`), `SoundFX`, `FXEngine`, `SyncEngine` y controladores de UI.
  - `scripts/verify.cjs`: verificaciones automáticas de sintaxis, esquema, reglas horizontales, IDs DOM y seguridad CORS de `ntfy.sh`.

## Invariantes
- **Línea estrictamente horizontal:** con grilla `3×3`, solo `[0,1,2]`, `[3,4,5]` y `[6,7,8]` son Línea. Columnas verticales y diagonales **nunca** disparan Línea.
- **Sin doble modal en Bingo:** al marcar la última (9.ª) canción, disparar únicamente la celebración y notificación de `BINGO`.
- **CORS simple en `ntfy.sh`:** nunca agregar `headers` personalizados en el `fetch()` POST hacia `ntfy.sh`; enviar `title`, `priority` y `tags` como query params.
- **GitHub Actions:** no crear archivos en `.github/workflows/` (el token OAuth local no tiene permiso `workflow`).

## Flujo de actualización
1. Editar `data.js`, `index.html`, `styles.css` o `app.js`.
2. Ejecutar `node scripts/verify.cjs` y confirmar salida exitosa (`8/8`).
3. Subir cambios con `git push origin main`.
