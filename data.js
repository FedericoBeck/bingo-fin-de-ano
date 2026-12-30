/* ==========================================================================
 * BINGO MUSICAL DE FIN DE AÑO · CONFIGURACIÓN Y DATOS BASE (v1)
 * --------------------------------------------------------------------------
 * Editá este archivo para cambiar:
 *   - Los nombres de los invitados (PLAYERS)
 *   - Las canciones reales de la fiesta (SONGS)
 *   - El PIN de administrador (ADMIN_PIN)
 *   - El canal de sincronización en vivo (SYNC_TOPIC)
 *
 * No usa imports/exports de ES Modules para funcionar sin servidor en
 * GitHub Pages, localhost y file://.
 * ========================================================================== */

(function (root) {
  'use strict';

  const BINGO_DATA = {
    TITLE: 'Bingo Musical',
    SUBTITLE: 'Fin de Año · Edición Especial',
    YEAR_FROM: '2026',
    YEAR_TO: '2027',
    DEFAULT_ROUND: 1,

    // Grilla 3x3: una LÍNEA = 3 casilleros en la MISMA FILA horizontal
    // BINGO = los 9 casilleros tachados.
    GRID_ROWS: 3,
    GRID_COLS: 3,

    // PIN para entrar al panel de administrador desde el botón "Admin".
    // Tip: el link con ?admin=1 entra directo sin pedir PIN.
    ADMIN_PIN: '2027',

    // Canal único para avisos en tiempo real entre celulares (WebSocket MQTT).
    // Podés sobreescribirlo agregando ?sala=otro-nombre en la URL.
    SYNC_TOPIC: 'bingo-fin-de-ano-fede-2026-v1-k8m3x9q2',

    // Brokers WebSocket seguros públicos con failover automático.
    // HiveMQ primero porque soporta entrega en vivo + mensajes retenidos.
    SYNC_BROKERS: [
      'wss://broker.hivemq.com:8884/mqtt',
      'wss://broker.emqx.io:8084/mqtt'
    ],

    // URL base opcional de GitHub Pages (se detecta automático en el navegador)
    PUBLIC_URL: 'https://federicobeck.github.io/bingo-fin-de-ano/',

    // ========================================================================
    // INVITADOS (lista de ejemplo — reemplazar por los nombres reales)
    // Cada invitado necesita un `id` único, `name` y un `emoji`.
    // ========================================================================
    PLAYERS: [
      { id: 'federico', name: 'Federico', emoji: '👑' },
      { id: 'maite', name: 'Maite', emoji: '✨' },
      { id: 'sofia', name: 'Sofía', emoji: '🥂' },
      { id: 'lucas', name: 'Lucas', emoji: '🎸' },
      { id: 'martina', name: 'Martina', emoji: '💃' },
      { id: 'mateo', name: 'Mateo', emoji: '🥁' },
      { id: 'valentina', name: 'Valentina', emoji: '🎤' },
      { id: 'julian', name: 'Julián', emoji: '🕺' },
      { id: 'camila', name: 'Camila', emoji: '🌟' },
      { id: 'tomas', name: 'Tomás', emoji: '🎺' },
      { id: 'lucia', name: 'Lucía', emoji: '🎶' },
      { id: 'nicolas', name: 'Nicolás', emoji: '🍾' }
    ],

    // ========================================================================
    // CANCIONES (30 temas de ejemplo — reemplazar cuando tengas la playlist)
    // Mínimo requerido: GRID_ROWS * GRID_COLS (9 canciones).
    // Recomendado: 24 a 40 canciones para que los cartones varíen bien.
    // ========================================================================
    SONGS: [
      { id: 's01', title: 'La Vida Es Un Carnaval', artist: 'Celia Cruz', tag: 'Clásico' },
      { id: 's02', title: 'Persiana Americana', artist: 'Soda Stereo', tag: 'Rock AR' },
      { id: 's03', title: 'De Música Ligera', artist: 'Soda Stereo', tag: 'Rock AR' },
      { id: 's04', title: 'Baila Esta Cumbia', artist: 'Selena', tag: 'Cumbia' },
      { id: 's05', title: 'Bombón Asesino', artist: 'Los Palmeras', tag: 'Cumbia' },
      { id: 's06', title: 'Soy Sabalero', artist: 'Los Palmeras', tag: 'Cumbia' },
      { id: 's07', title: 'La Bestia Pop', artist: 'Patricio Rey', tag: 'Rock AR' },
      { id: 's08', title: 'El Farolito', artist: 'Los Piojos', tag: 'Rock AR' },
      { id: 's09', title: 'Lamento Boliviano', artist: 'Enanitos Verdes', tag: 'Rock AR' },
      { id: 's10', title: 'Color Esperanza', artist: 'Diego Torres', tag: 'Pop' },
      { id: 's11', title: 'Un Año Más', artist: 'Mecano', tag: 'Fin de Año' },
      { id: 's12', title: 'Dancing Queen', artist: 'ABBA', tag: 'Disco' },
      { id: 's13', title: 'I Will Survive', artist: 'Gloria Gaynor', tag: 'Disco' },
      { id: 's14', title: 'Uptown Funk', artist: 'Bruno Mars', tag: 'Pop' },
      { id: 's15', title: 'Happy', artist: 'Pharrell Williams', tag: 'Pop' },
      { id: 's16', title: 'Don’t Stop Me Now', artist: 'Queen', tag: 'Rock' },
      { id: 's17', title: 'Gasolina', artist: 'Daddy Yankee', tag: 'Fiesta' },
      { id: 's18', title: 'Danza Kuduro', artist: 'Don Omar', tag: 'Fiesta' },
      { id: 's19', title: 'La Bicicleta', artist: 'Shakira & Carlos Vives', tag: 'Latino' },
      { id: 's20', title: 'Vivir Mi Vida', artist: 'Marc Anthony', tag: 'Salsa' },
      { id: 's21', title: 'Beso a Beso', artist: 'La Mona Jiménez', tag: 'Cuarteto' },
      { id: 's22', title: 'Soy Cordobés', artist: 'Rodrigo', tag: 'Cuarteto' },
      { id: 's23', title: 'Y Nos Dieron las Diez', artist: 'Joaquín Sabina', tag: 'Clásico' },
      { id: 's24', title: 'Noche de Paz Party Mix', artist: 'Los Auténticos Decadentes', tag: 'Fiesta' },
      { id: 's25', title: 'La Guitarra', artist: 'Los Auténticos Decadentes', tag: 'Rock AR' },
      { id: 's26', title: 'Loco (Tu Forma de Ser)', artist: 'Los Auténticos Decadentes', tag: 'Clásico' },
      { id: 's27', title: 'Flaca', artist: 'Andrés Calamaro', tag: 'Rock AR' },
      { id: 's28', title: 'Blinding Lights', artist: 'The Weeknd', tag: 'Pop' },
      { id: 's29', title: 'BZRP Music Sessions #52', artist: 'Quevedo', tag: 'Urbano' },
      { id: 's30', title: 'Tití Me Preguntó', artist: 'Bad Bunny', tag: 'Urbano' }
    ]
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = BINGO_DATA;
  }
  if (root) {
    root.BINGO_DATA = BINGO_DATA;
  }
})(typeof window !== 'undefined' ? window : globalThis);
