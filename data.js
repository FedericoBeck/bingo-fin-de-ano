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

    // Client ID opcional de Spotify Developer App (OAuth 2.0 PKCE).
    // También podés pegarlo y guardarlo directo desde el botón "Conectar Spotify" en el Panel Admin.
    SPOTIFY_CLIENT_ID: '',

    // URL base opcional de GitHub Pages (se detecta automático en el navegador)
    PUBLIC_URL: 'https://federicobeck.github.io/bingo-fin-de-ano/',

    // ========================================================================
    // INVITADOS (16 participantes confirmados)
    // ========================================================================
    PLAYERS: [
      { id: 'tania', name: 'Tania', emoji: '✨' },
      { id: 'manu', name: 'Manu', emoji: '🎸' },
      { id: 'marisol', name: 'Marisol', emoji: '🥂' },
      { id: 'cabecita', name: 'Cabecita', emoji: '🎉' },
      { id: 'rulo', name: 'Rulo', emoji: '🥁' },
      { id: 'flor', name: 'Flor', emoji: '🌸' },
      { id: 'nico-s', name: 'Nico S', emoji: '🍾' },
      { id: 'feli', name: 'Feli', emoji: '🌟' },
      { id: 'ariel', name: 'Ariel', emoji: '🎷' },
      { id: 'isabel', name: 'Isabel', emoji: '💫' },
      { id: 'ale', name: 'Ale', emoji: '🎶' },
      { id: 'angi', name: 'Angi', emoji: '💃' },
      { id: 'nico-b', name: 'Nico B', emoji: '🎺' },
      { id: 'ale-p', name: 'Ale P', emoji: '🎤' },
      { id: 'carla', name: 'Carla', emoji: '🪩' },
      { id: 'claudia', name: 'Claudia', emoji: '🎆' }
    ],

    // ========================================================================
    // CANCIONES (40 canciones confirmadas)
    // ========================================================================
    SONGS: [
      // Clásicos de Brindis y Fin de Año
      { id: 's01', title: 'Brindis', artist: 'Soledad', tag: 'Brindis' },
      { id: 's02', title: 'Color Esperanza', artist: 'Diego Torres', tag: 'Brindis' },
      { id: 's03', title: 'Muchachos, ahora nos volvimos a ilusionar', artist: 'La Mosca', tag: 'Brindis' },
      { id: 's04', title: 'Para no verte más', artist: 'La Mosca', tag: 'Brindis' },
      { id: 's05', title: 'La vida es un carnaval', artist: 'Celia Cruz', tag: 'Brindis' },
      { id: 's06', title: 'Vivir mi vida', artist: 'Marc Anthony', tag: 'Brindis' },

      // Cumbia y Cuarteto
      { id: 's07', title: 'El bombón asesino', artist: 'Los Palmeras', tag: 'Cumbia' },
      { id: 's08', title: 'Soy sabalero', artist: 'Los Palmeras', tag: 'Cumbia' },
      { id: 's09', title: 'No me arrepiento de este amor', artist: 'Gilda', tag: 'Cumbia' },
      { id: 's10', title: 'Fuiste', artist: 'Gilda', tag: 'Cumbia' },
      { id: 's11', title: 'Soy cordobés', artist: 'Rodrigo', tag: 'Cuarteto' },
      { id: 's12', title: 'Ocho cuarenta', artist: 'Rodrigo', tag: 'Cuarteto' },
      { id: 's13', title: 'La mano de Dios', artist: 'Rodrigo', tag: 'Cuarteto' },
      { id: 's14', title: 'Quién se ha tomado todo el vino', artist: 'La Mona Jiménez', tag: 'Cuarteto' },
      { id: 's15', title: 'Beso a beso', artist: 'La Mona Jiménez', tag: 'Cuarteto' },
      { id: 's16', title: 'La pollera amarilla', artist: 'Gladys "La Bomba Tucumana"', tag: 'Cumbia' },
      { id: 's17', title: 'Mentirosa', artist: 'Ráfaga', tag: 'Cumbia' },
      { id: 's18', title: 'Una cerveza', artist: 'Ráfaga', tag: 'Cumbia' },
      { id: 's19', title: 'La cumbia de los trapos', artist: 'Yerba Brava', tag: 'Cumbia' },
      { id: 's20', title: 'La morocha', artist: 'Luck Ra', tag: 'Cuarteto' },

      // Rock Nacional y Pop de Fiesta
      { id: 's21', title: 'La guitarra', artist: 'Los Auténticos Decadentes', tag: 'Rock AR' },
      { id: 's22', title: 'Loco (Tu forma de ser)', artist: 'Los Auténticos Decadentes', tag: 'Rock AR' },
      { id: 's23', title: 'De música ligera', artist: 'Soda Stereo', tag: 'Rock AR' },
      { id: 's24', title: 'Persiana americana', artist: 'Soda Stereo', tag: 'Rock AR' },
      { id: 's25', title: 'Lamento boliviano', artist: 'Los Enanitos Verdes', tag: 'Rock AR' },
      { id: 's26', title: 'Tu cárcel', artist: 'Los Enanitos Verdes', tag: 'Rock AR' },
      { id: 's27', title: 'Matador', artist: 'Los Fabulosos Cadillacs', tag: 'Rock AR' },
      { id: 's28', title: 'Vasos vacíos', artist: 'Los Fabulosos Cadillacs', tag: 'Rock AR' },
      { id: 's29', title: 'Mil horas', artist: 'Los Abuelos de la Nada', tag: 'Rock AR' },
      { id: 's30', title: 'Costumbres argentinas', artist: 'Los Abuelos de la Nada', tag: 'Rock AR' },
      { id: 's31', title: 'Mariposa tecknicolor', artist: 'Fito Páez', tag: 'Rock AR' },
      { id: 's32', title: 'Verano del 92', artist: 'Los Piojos', tag: 'Rock AR' },
      { id: 's33', title: 'Ji Ji Ji', artist: 'Patricio Rey y sus Redonditos de Ricota', tag: 'Rock AR' },
      { id: 's34', title: 'Mi enfermedad', artist: 'Fabiana Cantilo / Los Rodríguez', tag: 'Rock AR' },

      // Clásicos de Siempre y Nostalgia
      { id: 's35', title: 'La felicidad', artist: 'Palito Ortega', tag: 'Clásico' },
      { id: 's36', title: 'Despeinada', artist: 'Palito Ortega', tag: 'Clásico' },
      { id: 's37', title: 'Dame fuego', artist: 'Sandro', tag: 'Clásico' },
      { id: 's38', title: 'Rosa, rosa', artist: 'Sandro', tag: 'Clásico' },
      { id: 's39', title: 'Qué tendrá el petiso', artist: 'Ricky Maravilla', tag: 'Clásico' },
      { id: 's40', title: 'El tren del cielo', artist: 'Soledad', tag: 'Clásico' }
    ]
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = BINGO_DATA;
  }
  if (root) {
    root.BINGO_DATA = BINGO_DATA;
  }
})(typeof window !== 'undefined' ? window : globalThis);
