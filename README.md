# Bingo Musical · Fin de Año 2026 → 2027

Aplicación web estática (cero dependencias, lista para GitHub Pages) para jugar al **Bingo Musical de Fin de Año** desde el celular, con avisos en vivo al administrador y animaciones de festejo.

## Links
- **Invitados (Bienvenida y cartón):** https://federicobeck.github.io/bingo-fin-de-ano/
- **Panel Admin (directo sin PIN):** https://federicobeck.github.io/bingo-fin-de-ano/?admin=1
- **PIN alternativo (botón `👑 Admin` al pie):** `2027`

## Cómo funciona (v1 base)
1. **Menú inicial de bienvenida:** cada invitado toca su nombre (o ingresa uno nuevo) y recibe su cartón único 3×3 determinístico.
2. **Cartón interactivo:** tocás cada canción cuando suena. Tu progreso queda guardado en `localStorage`.
3. **Línea horizontal:** completar **3 casilleros en la misma fila horizontal** dispara una animación dorada con confeti champagne, sonido y aviso instantáneo al panel Admin. (Columnas verticales y diagonales no cuentan como línea.)
4. **Bingo:** completar las **9 canciones** dispara un espectáculo de **fuegos artificiales** a pantalla completa, fanfarria y aviso prioritario al Admin (si marcás la 9.ª canción, solo sale el festejo de Bingo, sin superponer el modal de Línea).
5. **Panel Admin y Modo Pantalla:**
   - Feed de avisos en vivo con validación automática contra las canciones marcadas en el DJ.
   - Destacados de **Primera Línea** y **Primer Bingo**.
   - Control de canciones (checklist + sorteo aleatorio).
   - Inspector de cartones por invitado, reinicio de ronda en vivo y **📺 Modo Pantalla** para la TV.
6. **Sincronización en vivo:** usa **MQTT 3.1.1 sobre WebSockets seguros (`wss://`)** con failover automático (`wss://broker.hivemq.com:8884/mqtt` → `wss://broker.emqx.io:8084/mqtt`), confirmaciones QoS 1 y mensajes retenidos para el Admin, más `BroadcastChannel` + `localStorage` entre pestañas del mismo equipo.

## Cómo cargar tus canciones e invitados reales
Editá únicamente [`data.js`](data.js):
- `PLAYERS`: reemplazá la lista de nombres y emojis de ejemplo.
- `SONGS`: catálogo exacto de 40 canciones confirmadas por el organizador.
- **Spotify Connect en Panel Admin (`?admin=1`):** tocá **`🎧 Conectar Spotify`**, creá una app gratuita en `developer.spotify.com/dashboard` con el Redirect URI que te muestra el modal y pegá tu `Client ID` para reproducir, pausar, elegir dispositivo Wi-Fi y manejar el volumen directo desde la consola (con fallback automático a Spotify Embed y "Abrir en Spotify").
- `ADMIN_PIN` / `SYNC_TOPIC`: opcional si querés cambiarlos antes de la fiesta.

## Verificación local
```bash
node scripts/verify.cjs
```

## Publicación en GitHub Pages
Cualquier `git push origin main` actualiza la web publicada en `https://federicobeck.github.io/bingo-fin-de-ano/`.
