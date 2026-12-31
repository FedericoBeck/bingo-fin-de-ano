/* ==========================================================================
 * BINGO MUSICAL DE FIN DE AÑO · ENGINE & UI (v1)
 * Zero dependencies · Works on GitHub Pages, localhost & file://
 * Exposes window.BingoEngine (browser) and module.exports (Node tests)
 * ========================================================================== */

(function (root) {
  'use strict';

  var STORAGE_PREFIX = 'bingo_fin_de_ano_v1_';
  var BROADCAST_NAME = 'bingo_fin_de_ano_sync_v1';
  var STORAGE_SIGNAL_KEY = STORAGE_PREFIX + 'sync_signal';

  /* ========================================================================
   * 1. PURE CORE LOGIC (Determinism, Card Generation & Horizontal Evaluation)
   * ======================================================================== */

  function slugify(str) {
    return String(str || '')
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 32) || 'invitado';
  }

  function hashFNV1a(str) {
    var h = 2166136261 >>> 0;
    for (var i = 0; i < str.length; i++) {
      h ^= str.charCodeAt(i);
      h = Math.imul(h, 16777619) >>> 0;
    }
    return h >>> 0;
  }

  function createMulberry32(seed) {
    var a = seed >>> 0;
    return function () {
      a = (a + 0x6d2b79f5) >>> 0;
      var t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function generateCard(round, playerId, data) {
    var cfg = data || root.BINGO_DATA;
    var rows = Number(cfg.GRID_ROWS) || 3;
    var cols = Number(cfg.GRID_COLS) || 3;
    var total = rows * cols;
    var songs = Array.isArray(cfg.SONGS) ? cfg.SONGS.slice() : [];

    if (songs.length < total) {
      throw new Error('Se necesitan al menos ' + total + ' canciones en BINGO_DATA.SONGS');
    }

    var seedStr = String(round) + '::' + String(playerId);
    var rng = createMulberry32(hashFNV1a(seedStr));

    // Fisher-Yates shuffle determinístico
    for (var i = songs.length - 1; i > 0; i--) {
      var j = Math.floor(rng() * (i + 1));
      var tmp = songs[i];
      songs[i] = songs[j];
      songs[j] = tmp;
    }

    return songs.slice(0, total);
  }

  /**
   * Evalúa el cartón.
   * REGLA ESTRICTA:
   *  - LÍNEA = una fila HORIZONTAL completa (ej. [0,1,2], [3,4,5], [6,7,8]).
   *    Columnas verticales y diagonales NO cuentan como línea.
   *  - BINGO = todos los casilleros (rows * cols) marcados.
   */
  function evaluateBoard(markedIndices, rows, cols) {
    var rCount = Number(rows) || 3;
    var cCount = Number(cols) || 3;
    var total = rCount * cCount;
    var markedSet = new Set();

    if (Array.isArray(markedIndices)) {
      for (var k = 0; k < markedIndices.length; k++) {
        var idx = Number(markedIndices[k]);
        if (Number.isInteger(idx) && idx >= 0 && idx < total) {
          markedSet.add(idx);
        }
      }
    }

    var completedRows = [];
    for (var r = 0; r < rCount; r++) {
      var rowComplete = true;
      for (var c = 0; c < cCount; c++) {
        if (!markedSet.has(r * cCount + c)) {
          rowComplete = false;
          break;
        }
      }
      if (rowComplete) {
        completedRows.push(r);
      }
    }

    var markedCount = markedSet.size;
    var hasLinea = completedRows.length > 0;
    var hasBingo = markedCount === total;

    return {
      completedRows: completedRows,
      hasLinea: hasLinea,
      hasBingo: hasBingo,
      markedCount: markedCount,
      total: total
    };
  }

  function makeEventId(type, round, playerId, detail) {
    var rand = Math.random().toString(36).slice(2, 7);
    return type + '-' + round + '-' + slugify(playerId) + '-' + (detail != null ? detail : 'x') + '-' + Date.now().toString(36) + '-' + rand;
  }

  function sanitizeTopic(raw) {
    return String(raw || '')
      .toLowerCase()
      .replace(/[^a-z0-9_-]/g, '-')
      .replace(/-+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 64);
  }

  /* ========================================================================
   * 1B. COMPACT MQTT 3.1.1 BINARY CODEC (Zero dependencies, UTF-8 safe)
   * ======================================================================== */

  var _textEncoder = typeof TextEncoder !== 'undefined' ? new TextEncoder() : null;
  var _textDecoder = typeof TextDecoder !== 'undefined' ? new TextDecoder('utf-8') : null;

  function utf8Encode(str) {
    var s = String(str || '');
    if (_textEncoder) return _textEncoder.encode(s);
    var out = [];
    for (var i = 0; i < s.length; i++) {
      var code = s.charCodeAt(i);
      if (code < 0x80) out.push(code);
      else if (code < 0x800) {
        out.push(0xc0 | (code >> 6), 0x80 | (code & 0x3f));
      } else if (code >= 0xd800 && code <= 0xdbff && i + 1 < s.length) {
        var next = s.charCodeAt(++i);
        var cp = 0x10000 + (((code & 0x3ff) << 10) | (next & 0x3ff));
        out.push(
          0xf0 | (cp >> 18),
          0x80 | ((cp >> 12) & 0x3f),
          0x80 | ((cp >> 6) & 0x3f),
          0x80 | (cp & 0x3f)
        );
      } else {
        out.push(0xe0 | (code >> 12), 0x80 | ((code >> 6) & 0x3f), 0x80 | (code & 0x3f));
      }
    }
    return new Uint8Array(out);
  }

  function utf8Decode(bytes) {
    if (!bytes || !bytes.length) return '';
    if (_textDecoder) return _textDecoder.decode(bytes);
    var out = '';
    for (var i = 0; i < bytes.length; i++) {
      out += String.fromCharCode(bytes[i]);
    }
    return out;
  }

  function encodeRemainingLength(len) {
    var out = [];
    var x = len >>> 0;
    do {
      var digit = x % 128;
      x = Math.floor(x / 128);
      if (x > 0) digit = digit | 0x80;
      out.push(digit);
    } while (x > 0);
    return out;
  }

  function encodeMqttString(str) {
    var bytes = utf8Encode(str);
    var out = new Uint8Array(2 + bytes.length);
    out[0] = (bytes.length >> 8) & 0xff;
    out[1] = bytes.length & 0xff;
    out.set(bytes, 2);
    return out;
  }

  function concatBytes(parts) {
    var total = 0;
    for (var i = 0; i < parts.length; i++) total += parts[i].length;
    var out = new Uint8Array(total);
    var offset = 0;
    for (var j = 0; j < parts.length; j++) {
      out.set(parts[j], offset);
      offset += parts[j].length;
    }
    return out;
  }

  function buildConnectPacket(clientId, keepAliveSec) {
    var ka = keepAliveSec != null ? (keepAliveSec & 0xffff) : 30;
    var vh = new Uint8Array([0x00, 0x04, 0x4d, 0x51, 0x54, 0x54, 0x04, 0x02, (ka >> 8) & 0xff, ka & 0xff]);
    var pl = encodeMqttString(clientId);
    var rem = new Uint8Array(encodeRemainingLength(vh.length + pl.length));
    return concatBytes([new Uint8Array([0x10]), rem, vh, pl]);
  }

  function buildSubscribePacket(packetId, topicFilter, qos) {
    var pid = (packetId & 0xffff) || 1;
    var vh = new Uint8Array([(pid >> 8) & 0xff, pid & 0xff]);
    var topicBytes = encodeMqttString(topicFilter);
    var qosByte = new Uint8Array([(qos != null ? qos : 1) & 0x03]);
    var bodyLen = vh.length + topicBytes.length + qosByte.length;
    var rem = new Uint8Array(encodeRemainingLength(bodyLen));
    return concatBytes([new Uint8Array([0x82]), rem, vh, topicBytes, qosByte]);
  }

  function buildPublishPacket(topic, payloadStr, packetId, opts) {
    var qos = (opts && opts.qos != null) ? (opts.qos & 0x03) : 0;
    var retain = !!(opts && opts.retain);
    var dup = !!(opts && opts.dup);
    var header = 0x30 | (dup ? 0x08 : 0) | (qos << 1) | (retain ? 0x01 : 0);
    var topicBytes = encodeMqttString(topic);
    var pidBytes = qos > 0
      ? new Uint8Array([((packetId || 1) >> 8) & 0xff, (packetId || 1) & 0xff])
      : new Uint8Array(0);
    var payloadBytes = payloadStr ? utf8Encode(payloadStr) : new Uint8Array(0);
    var bodyLen = topicBytes.length + pidBytes.length + payloadBytes.length;
    var rem = new Uint8Array(encodeRemainingLength(bodyLen));
    return concatBytes([new Uint8Array([header]), rem, topicBytes, pidBytes, payloadBytes]);
  }

  function buildPubackPacket(packetId) {
    var pid = (packetId & 0xffff) || 1;
    return new Uint8Array([0x40, 0x02, (pid >> 8) & 0xff, pid & 0xff]);
  }

  function buildPingreqPacket() {
    return new Uint8Array([0xc0, 0x00]);
  }

  function parseMqttPackets(input) {
    var bytes = input instanceof Uint8Array ? input : new Uint8Array(input || 0);
    var packets = [];
    var offset = 0;

    while (offset < bytes.length) {
      var start = offset;
      var headerByte = bytes[offset++];
      var packetType = headerByte >> 4;
      var flags = headerByte & 0x0f;

      // Decodificar Remaining Length (variable byte integer, 1..4 bytes)
      var multiplier = 1;
      var remLen = 0;
      var encodedByte = 0;
      var rlBytes = 0;
      var incomplete = false;

      do {
        if (offset >= bytes.length) {
          incomplete = true;
          break;
        }
        encodedByte = bytes[offset++];
        remLen += (encodedByte & 0x7f) * multiplier;
        multiplier *= 128;
        rlBytes++;
        if (rlBytes > 4) {
          return { packets: packets, remainder: new Uint8Array(0) };
        }
      } while ((encodedByte & 0x80) !== 0);

      if (incomplete || offset + remLen > bytes.length) {
        offset = start;
        break;
      }

      var body = bytes.subarray(offset, offset + remLen);
      offset += remLen;

      if (packetType === 2) {
        // CONNACK
        packets.push({
          type: 'CONNACK',
          sessionPresent: !!(body[0] & 0x01),
          returnCode: body[1]
        });
      } else if (packetType === 3) {
        // PUBLISH
        var qos = (flags >> 1) & 0x03;
        var retain = !!(flags & 0x01);
        var dup = !!(flags & 0x08);
        if (body.length < 2) continue;
        var topicLen = (body[0] << 8) | body[1];
        var pos = 2 + topicLen;
        if (pos > body.length) continue;
        var topic = utf8Decode(body.subarray(2, pos));
        var pid = null;
        if (qos > 0) {
          if (pos + 2 > body.length) continue;
          pid = (body[pos] << 8) | body[pos + 1];
          pos += 2;
        }
        var payload = utf8Decode(body.subarray(pos));
        packets.push({
          type: 'PUBLISH',
          topic: topic,
          payload: payload,
          qos: qos,
          retain: retain,
          dup: dup,
          packetId: pid
        });
      } else if (packetType === 4) {
        // PUBACK
        packets.push({
          type: 'PUBACK',
          packetId: ((body[0] || 0) << 8) | (body[1] || 0)
        });
      } else if (packetType === 9) {
        // SUBACK
        packets.push({
          type: 'SUBACK',
          packetId: ((body[0] || 0) << 8) | (body[1] || 0),
          returnCodes: Array.from(body.subarray(2))
        });
      } else if (packetType === 13) {
        // PINGRESP
        packets.push({ type: 'PINGRESP' });
      } else {
        packets.push({ type: 'OTHER', packetType: packetType });
      }
    }

    return {
      packets: packets,
      remainder: offset < bytes.length ? bytes.slice(offset) : new Uint8Array(0)
    };
  }

  var MqttCodec = {
    encodeRemainingLength: encodeRemainingLength,
    encodeMqttString: encodeMqttString,
    buildConnectPacket: buildConnectPacket,
    buildSubscribePacket: buildSubscribePacket,
    buildPublishPacket: buildPublishPacket,
    buildPubackPacket: buildPubackPacket,
    buildPingreqPacket: buildPingreqPacket,
    parseMqttPackets: parseMqttPackets
  };

  function formatRank(rank) {
    var n = Math.max(1, Number(rank) || 1);
    var medal = n === 1 ? '🥇' : (n === 2 ? '🥈' : (n === 3 ? '🥉' : '🏅'));
    var short = n + '.º';
    return {
      medal: medal,
      short: short,
      label: short + ' Ganador/a'
    };
  }

  /**
   * Calcula el ranking cronológico ordenado (1.º, 2.º, 3.º...) por ronda.
   * - Excluye eventos descartados (`dismissedIds`).
   * - Deduplica por `playerId` en cada podio: la primera Línea/Bingo válida
   *   del jugador fija su puesto; líneas secundarias quedan marcadas `isSecondary: true`.
   */
  function computeRankings(events, round, dismissedIds) {
    var targetRound = Number(round);
    var dismissedSet = new Set(Array.isArray(dismissedIds) ? dismissedIds : []);
    var filtered = (Array.isArray(events) ? events : []).filter(function (e) {
      return e &&
        (e.type === 'LINEA' || e.type === 'BINGO') &&
        Number(e.round) === targetRound &&
        !dismissedSet.has(e.eventId);
    });

    filtered.sort(function (a, b) {
      var dt = (Number(a.ts) || 0) - (Number(b.ts) || 0);
      if (dt !== 0) return dt;
      return String(a.eventId || '').localeCompare(String(b.eventId || ''));
    });

    var lineaWinners = [];
    var bingoWinners = [];
    var seenLinea = new Set();
    var seenBingo = new Set();
    var rankByEventId = {};

    for (var i = 0; i < filtered.length; i++) {
      var ev = filtered[i];
      var pKey = slugify(ev.playerId || ev.playerName || ev.eventId);
      if (ev.type === 'LINEA') {
        if (!seenLinea.has(pKey)) {
          seenLinea.add(pKey);
          var lRank = lineaWinners.length + 1;
          lineaWinners.push({ rank: lRank, event: ev });
          rankByEventId[ev.eventId] = { rank: lRank, type: 'LINEA', isSecondary: false };
        } else {
          rankByEventId[ev.eventId] = { rank: null, type: 'LINEA', isSecondary: true };
        }
      } else if (ev.type === 'BINGO') {
        if (!seenBingo.has(pKey)) {
          seenBingo.add(pKey);
          var bRank = bingoWinners.length + 1;
          bingoWinners.push({ rank: bRank, event: ev });
          rankByEventId[ev.eventId] = { rank: bRank, type: 'BINGO', isSecondary: false };
        } else {
          rankByEventId[ev.eventId] = { rank: null, type: 'BINGO', isSecondary: true };
        }
      }
    }

    return {
      lineaWinners: lineaWinners,
      bingoWinners: bingoWinners,
      rankByEventId: rankByEventId
    };
  }

  /* ========================================================================
   * 1C. SPOTIFY HELPERS (pure, unit-testable in Node)
   * ======================================================================== */

  function buildSearchQuery(song) {
    if (!song) return '';
    var title = String(song.title || '').replace(/["“”]/g, '').trim();
    var artistRaw = String(song.artist || '');
    // Keep primary artist before "/" and remove nickname quotes for tighter matches
    var artist = artistRaw.split('/')[0].replace(/["“”]/g, '').trim();
    return (title + (artist ? ' ' + artist : '')).replace(/\s+/g, ' ').trim();
  }

  function buildSpotifySearchUrl(song) {
    return 'https://open.spotify.com/search/' + encodeURIComponent(buildSearchQuery(song));
  }

  function base64UrlEncode(bytes) {
    var arr = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes || 0);
    var bin = '';
    for (var i = 0; i < arr.length; i++) {
      bin += String.fromCharCode(arr[i]);
    }
    var b64;
    if (typeof btoa === 'function') {
      b64 = btoa(bin);
    } else if (typeof Buffer !== 'undefined') {
      b64 = Buffer.from(arr).toString('base64');
    } else {
      throw new Error('No base64 encoder available');
    }
    return b64.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }

  var SpotifyHelpers = {
    buildSearchQuery: buildSearchQuery,
    buildSpotifySearchUrl: buildSpotifySearchUrl,
    base64UrlEncode: base64UrlEncode
  };

  var BingoEngine = {
    generateCard: generateCard,
    evaluateBoard: evaluateBoard,
    formatRank: formatRank,
    computeRankings: computeRankings,
    hashFNV1a: hashFNV1a,
    createMulberry32: createMulberry32,
    slugify: slugify,
    sanitizeTopic: sanitizeTopic,
    _mqtt: MqttCodec,
    _spotify: SpotifyHelpers
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = BingoEngine;
  }
  if (root) {
    root.BingoEngine = BingoEngine;
  }

  // En entorno Node (tests automáticos) terminamos acá.
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return;
  }

  /* ========================================================================
   * 2. WEB AUDIO SYNTH (Zero external audio files)
   * ======================================================================== */

  var SoundFX = {
    ctx: null,
    muted: false,

    loadPref: function () {
      try {
        this.muted = localStorage.getItem(STORAGE_PREFIX + 'muted') === '1';
      } catch (e) {
        this.muted = false;
      }
      return this.muted;
    },

    toggleMute: function () {
      this.muted = !this.muted;
      try {
        localStorage.setItem(STORAGE_PREFIX + 'muted', this.muted ? '1' : '0');
      } catch (e) {}
      return this.muted;
    },

    ensureCtx: function () {
      if (this.muted) return null;
      var AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return null;
      if (!this.ctx) {
        try {
          this.ctx = new AudioCtx();
        } catch (e) {
          return null;
        }
      }
      if (this.ctx.state === 'suspended') {
        this.ctx.resume().catch(function () {});
      }
      return this.ctx;
    },

    tone: function (freq, startOffset, duration, type, gainPeak, endFreq) {
      var ctx = this.ensureCtx();
      if (!ctx) return;
      var now = ctx.currentTime + (startOffset || 0);
      var osc = ctx.createOscillator();
      var gain = ctx.createGain();
      osc.type = type || 'triangle';
      osc.frequency.setValueAtTime(freq, now);
      if (endFreq) {
        osc.frequency.exponentialRampToValueAtTime(Math.max(20, endFreq), now + duration);
      }
      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.linearRampToValueAtTime(gainPeak || 0.14, now + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now);
      osc.stop(now + duration + 0.02);
    },

    noisePop: function (startOffset, duration, gainPeak) {
      var ctx = this.ensureCtx();
      if (!ctx) return;
      var sampleRate = ctx.sampleRate;
      var len = Math.floor(sampleRate * duration);
      var buffer = ctx.createBuffer(1, len, sampleRate);
      var data = buffer.getChannelData(0);
      for (var i = 0; i < len; i++) {
        data[i] = (Math.random() * 2 - 1) * Math.exp(-i / (len * 0.25));
      }
      var src = ctx.createBufferSource();
      src.buffer = buffer;
      var filter = ctx.createBiquadFilter();
      filter.type = 'bandpass';
      filter.frequency.value = 900 + Math.random() * 1400;
      var gain = ctx.createGain();
      var now = ctx.currentTime + (startOffset || 0);
      gain.gain.setValueAtTime(gainPeak || 0.12, now);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);
      src.connect(filter);
      filter.connect(gain);
      gain.connect(ctx.destination);
      src.start(now);
    },

    playTap: function (isMarking, markedCount) {
      if (isMarking) {
        var scale = [523.25, 587.33, 659.25, 783.99, 880, 1046.5, 1174.66, 1318.5, 1567.98];
        var idx = Math.max(0, Math.min(scale.length - 1, (Number(markedCount) || 1) - 1));
        var base = scale[idx];
        this.tone(base, 0, 0.16, 'sine', 0.12, base * 1.015);
        this.tone(base * 1.5, 0.04, 0.24, 'triangle', 0.075);
      } else {
        this.tone(360, 0, 0.1, 'sine', 0.08, 250);
      }
    },

    playLinea: function () {
      var notes = [523.25, 659.25, 783.99, 1046.5];
      for (var i = 0; i < notes.length; i++) {
        this.tone(notes[i], i * 0.09, 0.42, 'triangle', 0.14);
      }
      this.tone(1318.5, 0.36, 0.6, 'sine', 0.11);
    },

    playBingo: function () {
      var fanfare = [
        [523.25, 0, 0.18],
        [659.25, 0.12, 0.18],
        [783.99, 0.24, 0.18],
        [1046.5, 0.36, 0.55],
        [783.99, 0.62, 0.16],
        [1046.5, 0.76, 0.9]
      ];
      for (var i = 0; i < fanfare.length; i++) {
        this.tone(fanfare[i][0], fanfare[i][1], fanfare[i][2], 'triangle', 0.16);
      }
      this.tone(1567.98, 0.76, 0.95, 'sine', 0.12);
      // Firework pops
      for (var p = 0; p < 5; p++) {
        this.noisePop(0.35 + p * 0.38, 0.28, 0.11);
        this.tone(160 + Math.random() * 120, 0.35 + p * 0.38, 0.18, 'sine', 0.08, 60);
      }
    },

    playAdminAlert: function (isBingo) {
      if (isBingo) {
        this.playBingo();
      } else {
        this.tone(880, 0, 0.22, 'sine', 0.16);
        this.tone(1174.66, 0.16, 0.35, 'sine', 0.16);
        this.tone(1318.5, 0.32, 0.45, 'triangle', 0.14);
      }
    },

    playDrawTick: function () {
      this.tone(660, 0, 0.08, 'triangle', 0.09, 990);
    }
  };

  /* ========================================================================
   * 3A. AMBIENT LIQUID LIGHT NEBULA (#ambient-canvas)
   * Slow-drifting luminous aurora pools so every frosted glass pane refracts
   * genuine shifting light + whisper-soft crystal motes.
   * ======================================================================== */

  var AmbientFX = {
    canvas: null,
    ctx: null,
    width: 0,
    height: 0,
    dpr: 1,
    orbs: [],
    motes: [],
    t: 0,
    rafId: null,
    reduced: false,

    init: function () {
      this.canvas = document.getElementById('ambient-canvas');
      if (!this.canvas) return;
      this.reduced = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      this.ctx = this.canvas.getContext('2d');
      this.resize();
      this.seed();
      this.draw();
      if (this.reduced) return;

      var self = this;
      window.addEventListener('resize', function () {
        self.resize();
      });
      document.addEventListener('visibilitychange', function () {
        if (document.hidden) self.stop();
        else self.start();
      });
      this.start();
    },

    resize: function () {
      if (!this.canvas) return;
      this.dpr = Math.min(window.devicePixelRatio || 1, 2);
      this.width = window.innerWidth;
      this.height = window.innerHeight;
      this.canvas.width = Math.floor(this.width * this.dpr);
      this.canvas.height = Math.floor(this.height * this.dpr);
      if (this.ctx) {
        this.ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
      }
    },

    seed: function () {
      this.orbs = [
        { cx: 0.22, cy: 0.18, ax: 0.14, ay: 0.12, fx: 0.00028, fy: 0.00022, p: 0.2, r: 0.56, color: 'rgba(30, 58, 138, 0.36)' }, // Midnight Sapphire
        { cx: 0.74, cy: 0.16, ax: 0.16, ay: 0.11, fx: 0.00024, fy: 0.00031, p: 1.7, r: 0.52, color: 'rgba(231, 194, 114, 0.24)' }, // Warm Champagne
        { cx: 0.42, cy: 0.76, ax: 0.18, ay: 0.12, fx: 0.00021, fy: 0.00027, p: 3.1, r: 0.58, color: 'rgba(109, 74, 255, 0.22)' }, // Iridescent Pearl-Violet
        { cx: 0.84, cy: 0.78, ax: 0.12, ay: 0.14, fx: 0.00026, fy: 0.00019, p: 4.6, r: 0.48, color: 'rgba(217, 91, 138, 0.18)' } // Soft Rose-Dawn
      ];
      this.motes = [];
      for (var i = 0; i < 16; i++) {
        this.motes.push({
          x: Math.random() * (this.width || 1000),
          y: Math.random() * (this.height || 800),
          r: 0.9 + Math.random() * 1.6,
          vy: 0.18 + Math.random() * 0.26,
          phase: Math.random() * Math.PI * 2,
          alpha: 0.12 + Math.random() * 0.24
        });
      }
    },

    start: function () {
      if (this.reduced || this.rafId || !this.ctx) return;
      var self = this;
      var tick = function () {
        self.t += 16;
        self.draw();
        self.rafId = requestAnimationFrame(tick);
      };
      this.rafId = requestAnimationFrame(tick);
    },

    stop: function () {
      if (this.rafId) {
        cancelAnimationFrame(this.rafId);
        this.rafId = null;
      }
    },

    draw: function () {
      var ctx = this.ctx;
      if (!ctx) return;
      var w = this.width;
      var h = this.height;
      var maxDim = Math.max(w, h);

      ctx.fillStyle = '#04060c';
      ctx.fillRect(0, 0, w, h);

      // Slow-drifting luminous aurora pools
      for (var i = 0; i < this.orbs.length; i++) {
        var o = this.orbs[i];
        var ox = (o.cx + Math.sin(this.t * o.fx + o.p) * o.ax) * w;
        var oy = (o.cy + Math.cos(this.t * o.fy + o.p * 1.3) * o.ay) * h;
        var rad = maxDim * o.r;
        var grad = ctx.createRadialGradient(ox, oy, 0, ox, oy, rad);
        grad.addColorStop(0, o.color);
        grad.addColorStop(1, 'rgba(4, 6, 12, 0)');
        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.arc(ox, oy, rad, 0, Math.PI * 2);
        ctx.fill();
      }

      // Whisper-soft floating crystal motes
      for (var m = 0; m < this.motes.length; m++) {
        var mt = this.motes[m];
        mt.phase += 0.012;
        mt.y -= mt.vy;
        mt.x += Math.sin(mt.phase) * 0.2;
        if (mt.y < -10) {
          mt.y = h + 10;
          mt.x = Math.random() * w;
        }
        ctx.save();
        ctx.globalAlpha = mt.alpha * (0.65 + 0.35 * Math.sin(mt.phase * 1.8));
        ctx.fillStyle = '#fff8e7';
        ctx.beginPath();
        ctx.arc(mt.x, mt.y, mt.r, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }
    }
  };

  /* ========================================================================
   * 3B. CANVAS FX ENGINE (Stardust, Metallic Foil & 4-Style Fireworks)
   * ======================================================================== */

  var FXEngine = {
    canvas: null,
    ctx: null,
    width: 0,
    height: 0,
    dpr: 1,
    rafId: null,
    rockets: [],
    particles: [],
    confetti: [],
    flashes: [],
    salvoTimers: [],

    PALETTE_GOLD: ['#ffffff', '#fff6dc', '#f5d892', '#e2e8f0', '#fde68a'],
    PALETTE_PARTY: ['#ffffff', '#fff3cf', '#f5d892', '#bae6fd', '#fda4af', '#c4b5fd', '#a7f3d0'],

    init: function () {
      this.canvas = document.getElementById('fx-canvas');
      if (!this.canvas) return;
      this.ctx = this.canvas.getContext('2d');
      this.resize();
      var self = this;
      window.addEventListener('resize', function () {
        self.resize();
      });
    },

    resize: function () {
      if (!this.canvas) return;
      this.dpr = Math.min(window.devicePixelRatio || 1, 2);
      this.width = window.innerWidth;
      this.height = window.innerHeight;
      this.canvas.width = Math.floor(this.width * this.dpr);
      this.canvas.height = Math.floor(this.height * this.dpr);
      if (this.ctx) {
        this.ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
      }
    },

    ensureLoop: function () {
      if (this.rafId) return;
      var self = this;
      var tick = function () {
        self.updateAndDraw();
        if (self.rockets.length || self.particles.length || self.confetti.length || self.flashes.length) {
          self.rafId = requestAnimationFrame(tick);
        } else {
          self.rafId = null;
          if (self.ctx) {
            self.ctx.clearRect(0, 0, self.width, self.height);
          }
        }
      };
      this.rafId = requestAnimationFrame(tick);
    },

    sparkleAt: function (x, y) {
      if (!this.canvas) this.init();
      var cx = (typeof x === 'number' && x > 0) ? x : this.width * 0.5;
      var cy = (typeof y === 'number' && y > 0) ? y : this.height * 0.5;
      for (var i = 0; i < 16; i++) {
        var angle = (Math.PI * 2 * i) / 16 + (Math.random() - 0.5) * 0.3;
        var speed = 1.6 + Math.random() * 4.2;
        this.particles.push({
          x: cx,
          y: cy,
          vx: Math.cos(angle) * speed,
          vy: Math.sin(angle) * speed - 0.6,
          size: 1.6 + Math.random() * 2.1,
          color: this.PALETTE_GOLD[Math.floor(Math.random() * this.PALETTE_GOLD.length)],
          life: 1,
          decay: 0.032 + Math.random() * 0.02,
          drag: 0.94,
          gravity: 0.08,
          glitter: true,
          crackle: false,
          trail: []
        });
      }
      this.ensureLoop();
    },

    spawnConfettiBurst: function (originX, originY, count, palette, angleMin, angleMax) {
      for (var i = 0; i < count; i++) {
        var angle = angleMin + Math.random() * (angleMax - angleMin);
        var speed = 6.5 + Math.random() * 11.5;
        this.confetti.push({
          x: originX,
          y: originY,
          vx: Math.cos(angle) * speed,
          vy: Math.sin(angle) * speed - (2.4 + Math.random() * 3.2),
          w: 7 + Math.random() * 7,
          h: 3.5 + Math.random() * 4.5,
          rot: Math.random() * Math.PI * 2,
          vrot: (Math.random() - 0.5) * 0.24,
          tilt: Math.random() * Math.PI * 2,
          vtilt: 0.1 + Math.random() * 0.14,
          color: palette[Math.floor(Math.random() * palette.length)],
          life: 1,
          decay: 0.0068 + Math.random() * 0.006,
          gravity: 0.17 + Math.random() * 0.075
        });
      }
      this.ensureLoop();
    },

    spawnRocket: function (targetXRatio) {
      var x = (targetXRatio != null ? targetXRatio : (0.14 + Math.random() * 0.72)) * this.width;
      var targetY = (0.14 + Math.random() * 0.34) * this.height;
      var color = this.PALETTE_PARTY[Math.floor(Math.random() * this.PALETTE_PARTY.length)];
      var styles = ['chrysanthemum', 'willow', 'doubleRing', 'crackle'];
      this.rockets.push({
        x: x,
        y: this.height + 16,
        vx: (Math.random() - 0.5) * 2.2,
        vy: -(11.5 + Math.random() * 4.5),
        targetY: targetY,
        color: color,
        style: styles[Math.floor(Math.random() * styles.length)],
        trail: []
      });
      this.ensureLoop();
    },

    explodeRocket: function (r) {
      this.flashes.push({
        x: r.x,
        y: r.y,
        r: 120 + Math.random() * 60,
        color: r.style === 'willow' ? '#f8de96' : r.color,
        life: 0.42
      });

      if (r.style === 'doubleRing') {
        var outerCount = 46;
        for (var o = 0; o < outerCount; o++) {
          var oa = (o / outerCount) * Math.PI * 2;
          var os = 5.4 + Math.random() * 0.35;
          this.particles.push({
            x: r.x, y: r.y,
            vx: Math.cos(oa) * os, vy: Math.sin(oa) * os,
            size: 2.5, color: r.color, life: 1,
            decay: 0.015, drag: 0.968, gravity: 0.055,
            glitter: true, crackle: false, trail: []
          });
        }
        var innerCount = 26;
        for (var inn = 0; inn < innerCount; inn++) {
          var ia = (inn / innerCount) * Math.PI * 2;
          var is = 2.8 + Math.random() * 0.25;
          this.particles.push({
            x: r.x, y: r.y,
            vx: Math.cos(ia) * is, vy: Math.sin(ia) * is,
            size: 2.2, color: '#fffbe8', life: 1,
            decay: 0.018, drag: 0.965, gravity: 0.05,
            glitter: false, crackle: false, trail: []
          });
        }
        return;
      }

      var isWillow = r.style === 'willow';
      var isCrackle = r.style === 'crackle';
      var count = isWillow ? 66 : (isCrackle ? 48 : 62);
      var palette = isWillow
        ? this.PALETTE_GOLD
        : [r.color, '#fffbe8', this.PALETTE_PARTY[Math.floor(Math.random() * this.PALETTE_PARTY.length)]];

      for (var i = 0; i < count; i++) {
        var angle = Math.random() * Math.PI * 2;
        var speed = 1.4 + Math.random() * (isWillow ? 5.6 : 6.8);
        this.particles.push({
          x: r.x,
          y: r.y,
          vx: Math.cos(angle) * speed,
          vy: Math.sin(angle) * speed,
          size: isWillow ? 2.1 : (1.9 + Math.random() * 2.2),
          color: palette[Math.floor(Math.random() * palette.length)],
          life: 1,
          decay: isWillow ? (0.0095 + Math.random() * 0.005) : (0.014 + Math.random() * 0.01),
          drag: isWillow ? 0.958 : 0.972,
          gravity: isWillow ? 0.102 : 0.068,
          glitter: Math.random() < 0.4,
          crackle: isCrackle && Math.random() < 0.35,
          trail: []
        });
      }
    },

    playLinea: function () {
      if (!this.canvas) this.init();
      this.resize();
      this.spawnConfettiBurst(0, this.height * 0.72, 58, this.PALETTE_GOLD, -1.25, -0.35);
      this.spawnConfettiBurst(this.width, this.height * 0.72, 58, this.PALETTE_GOLD, Math.PI + 0.35, Math.PI + 1.25);
      var self = this;
      setTimeout(function () {
        self.spawnConfettiBurst(self.width * 0.5, self.height * 0.22, 42, self.PALETTE_GOLD, -Math.PI, 0);
        self.sparkleAt(self.width * 0.32, self.height * 0.36);
        self.sparkleAt(self.width * 0.68, self.height * 0.36);
      }, 240);
    },

    playBingo: function () {
      if (!this.canvas) this.init();
      this.resize();
      var self = this;

      for (var t = 0; t < this.salvoTimers.length; t++) {
        clearTimeout(this.salvoTimers[t]);
      }
      this.salvoTimers = [];

      this.spawnConfettiBurst(0, this.height * 0.62, 68, this.PALETTE_PARTY, -1.18, -0.05);
      this.spawnConfettiBurst(this.width, this.height * 0.62, 68, this.PALETTE_PARTY, Math.PI + 0.05, Math.PI + 1.18);

      var waves = [
        [0, [0.22, 0.5, 0.78]],
        [420, [0.34, 0.66]],
        [920, [0.18, 0.5, 0.82]],
        [1480, [0.28, 0.72]],
        [2080, [0.16, 0.38, 0.62, 0.84]],
        [2820, [0.32, 0.68]],
        [3420, [0.22, 0.5, 0.78]]
      ];

      waves.forEach(function (wave) {
        var timer = setTimeout(function () {
          wave[1].forEach(function (xr) {
            self.spawnRocket(xr);
          });
        }, wave[0]);
        self.salvoTimers.push(timer);
      });

      var confettiWave = setTimeout(function () {
        self.spawnConfettiBurst(self.width * 0.5, -12, 85, self.PALETTE_GOLD, Math.PI * 0.15, Math.PI * 0.85);
      }, 1150);
      this.salvoTimers.push(confettiWave);
    },

    updateAndDraw: function () {
      var ctx = this.ctx;
      if (!ctx) return;
      ctx.clearRect(0, 0, this.width, this.height);

      // Detonation sky flashes
      for (var f = this.flashes.length - 1; f >= 0; f--) {
        var fl = this.flashes[f];
        fl.life -= 0.028;
        if (fl.life <= 0) {
          this.flashes.splice(f, 1);
          continue;
        }
        var fg = ctx.createRadialGradient(fl.x, fl.y, 0, fl.x, fl.y, fl.r);
        fg.addColorStop(0, fl.color);
        fg.addColorStop(1, 'rgba(0,0,0,0)');
        ctx.save();
        ctx.globalAlpha = fl.life * 0.32;
        ctx.fillStyle = fg;
        ctx.beginPath();
        ctx.arc(fl.x, fl.y, fl.r, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }

      // Rockets
      for (var i = this.rockets.length - 1; i >= 0; i--) {
        var r = this.rockets[i];
        r.trail.push({ x: r.x, y: r.y });
        if (r.trail.length > 12) r.trail.shift();

        r.x += r.vx;
        r.y += r.vy;
        r.vy += 0.145;

        ctx.beginPath();
        for (var j = 0; j < r.trail.length; j++) {
          var p = r.trail[j];
          if (j === 0) ctx.moveTo(p.x, p.y);
          else ctx.lineTo(p.x, p.y);
        }
        ctx.strokeStyle = 'rgba(255, 240, 195, 0.78)';
        ctx.lineWidth = 2.4;
        ctx.stroke();

        ctx.beginPath();
        ctx.arc(r.x, r.y, 3.2, 0, Math.PI * 2);
        ctx.fillStyle = '#fffbe8';
        ctx.fill();

        if (r.y <= r.targetY || r.vy >= -1.2) {
          this.explodeRocket(r);
          this.rockets.splice(i, 1);
        }
      }

      // Explosion sparks with trailing tails & crackle sub-bursts
      for (var k = this.particles.length - 1; k >= 0; k--) {
        var sp = this.particles[k];
        if (sp.trail) {
          sp.trail.push({ x: sp.x, y: sp.y });
          if (sp.trail.length > 5) sp.trail.shift();
        }
        sp.vx *= sp.drag;
        sp.vy = sp.vy * sp.drag + sp.gravity;
        sp.x += sp.vx;
        sp.y += sp.vy;
        sp.life -= sp.decay;

        if (sp.life <= 0) {
          if (sp.crackle) {
            for (var sub = 0; sub < 4; sub++) {
              var sa = Math.random() * Math.PI * 2;
              this.particles.push({
                x: sp.x, y: sp.y,
                vx: Math.cos(sa) * (1.2 + Math.random() * 1.8),
                vy: Math.sin(sa) * (1.2 + Math.random() * 1.8),
                size: 1.4, color: '#fffbe8', life: 0.7,
                decay: 0.05, drag: 0.92, gravity: 0.04,
                glitter: true, crackle: false, trail: null
              });
            }
          }
          this.particles.splice(k, 1);
          continue;
        }

        var alpha = sp.glitter && Math.random() < 0.28 ? sp.life * 0.3 : sp.life;
        ctx.save();
        ctx.globalAlpha = Math.max(0, Math.min(1, alpha));
        if (sp.trail && sp.trail.length > 1) {
          ctx.beginPath();
          for (var ti = 0; ti < sp.trail.length; ti++) {
            if (ti === 0) ctx.moveTo(sp.trail[ti].x, sp.trail[ti].y);
            else ctx.lineTo(sp.trail[ti].x, sp.trail[ti].y);
          }
          ctx.strokeStyle = sp.color;
          ctx.lineWidth = sp.size * 0.8;
          ctx.stroke();
        }
        ctx.fillStyle = sp.color;
        ctx.shadowColor = sp.color;
        ctx.shadowBlur = 9;
        ctx.beginPath();
        ctx.arc(sp.x, sp.y, sp.size, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }

      // 3D-tumbling metallic foil confetti ribbons
      for (var c = this.confetti.length - 1; c >= 0; c--) {
        var cf = this.confetti[c];
        cf.x += cf.vx;
        cf.y += cf.vy;
        cf.vy += cf.gravity;
        cf.vx *= 0.986;
        cf.rot += cf.vrot;
        cf.tilt = (cf.tilt || 0) + (cf.vtilt || 0.12);
        cf.life -= cf.decay;

        if (cf.life <= 0 || cf.y > this.height + 40) {
          this.confetti.splice(c, 1);
          continue;
        }

        ctx.save();
        ctx.globalAlpha = Math.max(0, Math.min(1, cf.life));
        ctx.translate(cf.x, cf.y);
        ctx.rotate(cf.rot);
        ctx.scale(1, Math.cos(cf.tilt));
        ctx.fillStyle = cf.color;
        ctx.fillRect(-cf.w / 2, -cf.h / 2, cf.w, cf.h);
        ctx.restore();
      }
    }
  };

  /* ========================================================================
   * 4. DUAL-LAYER REAL-TIME SYNC (MQTT over WSS + BroadcastChannel + localStorage)
   * ======================================================================== */

  var DEFAULT_BROKERS = [
    'wss://broker.hivemq.com:8884/mqtt',
    'wss://broker.emqx.io:8084/mqtt'
  ];

  var SyncEngine = {
    topic: '',
    topicRoot: '',
    brokers: [],
    brokerIdx: 0,
    channel: null,
    ws: null,
    connected: false,
    connecting: false,
    connectTimer: null,
    reconnectTimer: null,
    pingTimer: null,
    backoffAttempt: 0,
    rxBuffer: new Uint8Array(0),
    nextPacketId: 1,
    pendingPubacks: {},
    connectWaiters: [],
    seenIds: new Set(),
    onEvent: null,
    onStatus: null,
    status: 'connecting',

    init: function (topic, onEvent, onStatus) {
      this.topic = sanitizeTopic(topic) || 'bingo-fin-de-ano-default';
      this.topicRoot = 'bingo-fin-de-ano/' + this.topic;
      this.brokers = (root.BINGO_DATA && Array.isArray(root.BINGO_DATA.SYNC_BROKERS) && root.BINGO_DATA.SYNC_BROKERS.length)
        ? root.BINGO_DATA.SYNC_BROKERS.slice()
        : DEFAULT_BROKERS.slice();
      this.onEvent = onEvent;
      this.onStatus = onStatus;

      var self = this;

      // BroadcastChannel (misma máquina / pestañas)
      if (typeof BroadcastChannel !== 'undefined') {
        try {
          if (this.channel) this.channel.close();
          this.channel = new BroadcastChannel(BROADCAST_NAME + '_' + this.topic);
          this.channel.onmessage = function (ev) {
            if (ev && ev.data) {
              self.receive(ev.data, 'local');
            }
          };
        } catch (e) {}
      }

      // localStorage storage event fallback entre pestañas
      window.addEventListener('storage', function (ev) {
        if (ev.key === STORAGE_SIGNAL_KEY && ev.newValue) {
          try {
            var parsed = JSON.parse(ev.newValue);
            if (parsed && parsed.topic === self.topic && parsed.payload) {
              self.receive(parsed.payload, 'storage');
            }
          } catch (e) {}
        }
      });

      // Reconexión rápida al recuperar internet o desbloquear el celular
      window.addEventListener('online', function () {
        if (!self.connected) {
          self.backoffAttempt = 0;
          self.connect(true);
        }
      });
      document.addEventListener('visibilitychange', function () {
        if (document.visibilityState === 'visible' && !self.connected) {
          self.backoffAttempt = 0;
          self.connect(true);
        }
      });

      this.setStatus('reconnecting');
      this.connect(false);
    },

    allocPacketId: function () {
      var id = this.nextPacketId++;
      if (this.nextPacketId > 65000) this.nextPacketId = 1;
      return id;
    },

    setStatus: function (next) {
      this.status = next;
      if (typeof this.onStatus === 'function') {
        this.onStatus(next);
      }
    },

    receive: function (payload, source) {
      if (!payload || typeof payload !== 'object' || !payload.type) return;
      var id = payload.eventId || (payload.type + '-' + payload.round + '-' + (payload.playerId || '') + '-' + (payload.ts || ''));
      if (this.seenIds.has(id)) return;
      this.seenIds.add(id);
      if (typeof this.onEvent === 'function') {
        this.onEvent(payload, source);
      }
    },

    clearTimers: function () {
      if (this.connectTimer) {
        clearTimeout(this.connectTimer);
        this.connectTimer = null;
      }
      if (this.pingTimer) {
        clearInterval(this.pingTimer);
        this.pingTimer = null;
      }
    },

    flushConnectWaiters: function (ok) {
      var waiters = this.connectWaiters.slice();
      this.connectWaiters = [];
      for (var i = 0; i < waiters.length; i++) {
        try { waiters[i](ok); } catch (e) {}
      }
    },

    rejectPendingPubacks: function (reason) {
      var keys = Object.keys(this.pendingPubacks);
      for (var i = 0; i < keys.length; i++) {
        var entry = this.pendingPubacks[keys[i]];
        if (entry) {
          clearTimeout(entry.timer);
          entry.resolve({ ok: false, error: reason || 'disconnected' });
        }
        delete this.pendingPubacks[keys[i]];
      }
    },

    scheduleReconnect: function () {
      if (this.reconnectTimer) return;
      var delays = [1500, 3000, 6000];
      var delay = delays[Math.min(this.backoffAttempt, delays.length - 1)];
      this.backoffAttempt++;
      var self = this;
      this.reconnectTimer = setTimeout(function () {
        self.reconnectTimer = null;
        self.connect(false);
      }, delay);
    },

    sendRaw: function (bytes) {
      if (!this.ws || this.ws.readyState !== 1) return false;
      try {
        this.ws.send(bytes);
        return true;
      } catch (e) {
        return false;
      }
    },

    subscribeRoot: function () {
      if (!this.connected) return false;
      var pid = this.allocPacketId();
      var pkt = buildSubscribePacket(pid, this.topicRoot + '/#', 1);
      return this.sendRaw(pkt);
    },

    connect: function (resetBroker) {
      if (typeof WebSocket === 'undefined') {
        this.setStatus('local');
        this.flushConnectWaiters(false);
        return;
      }
      if (this.reconnectTimer) {
        clearTimeout(this.reconnectTimer);
        this.reconnectTimer = null;
      }
      if (resetBroker) {
        this.brokerIdx = 0;
      }
      if (this.ws) {
        try {
          this.ws.onopen = null;
          this.ws.onmessage = null;
          this.ws.onerror = null;
          this.ws.onclose = null;
          this.ws.close();
        } catch (e) {}
        this.ws = null;
      }

      this.clearTimers();
      this.connected = false;
      this.connecting = true;
      this.rxBuffer = new Uint8Array(0);

      var self = this;
      var brokerUrl = this.brokers[this.brokerIdx % this.brokers.length];
      var clientId = 'bingo_' + Math.random().toString(36).slice(2, 10) + '_' + Date.now().toString(36).slice(-4);
      var failedOver = false;

      function handleFailure(nextStatus) {
        if (failedOver) return;
        failedOver = true;
        self.clearTimers();
        self.connected = false;
        self.connecting = false;
        self.rejectPendingPubacks('disconnected');
        self.brokerIdx = (self.brokerIdx + 1) % self.brokers.length;
        self.setStatus(nextStatus || (navigator.onLine === false ? 'offline' : 'reconnecting'));
        self.flushConnectWaiters(false);
        self.scheduleReconnect();
      }

      this.setStatus(navigator.onLine === false ? 'offline' : 'reconnecting');

      var ws;
      try {
        ws = new WebSocket(brokerUrl, 'mqtt');
        ws.binaryType = 'arraybuffer';
        this.ws = ws;
      } catch (e) {
        handleFailure('offline');
        return;
      }

      this.connectTimer = setTimeout(function () {
        if (!self.connected) {
          try { ws.close(); } catch (e) {}
          handleFailure('reconnecting');
        }
      }, 5000);

      ws.onopen = function () {
        if (self.ws !== ws) return;
        self.sendRaw(buildConnectPacket(clientId, 30));
      };

      ws.onmessage = function (ev) {
        if (self.ws !== ws || !ev || !ev.data) return;
        var chunk = new Uint8Array(ev.data);
        var merged = chunk;
        if (self.rxBuffer.length > 0) {
          merged = concatBytes([self.rxBuffer, chunk]);
        }
        var parsed = parseMqttPackets(merged);
        self.rxBuffer = parsed.remainder;

        for (var i = 0; i < parsed.packets.length; i++) {
          var pkt = parsed.packets[i];
          if (pkt.type === 'CONNACK') {
            if (pkt.returnCode === 0) {
              self.clearTimers();
              self.connected = true;
              self.connecting = false;
              self.backoffAttempt = 0;
              self.setStatus('online');
              self.subscribeRoot();
              self.pingTimer = setInterval(function () {
                if (self.connected) {
                  self.sendRaw(buildPingreqPacket());
                }
              }, 20000);
              self.flushConnectWaiters(true);
            } else {
              handleFailure('reconnecting');
            }
          } else if (pkt.type === 'PUBLISH') {
            if (pkt.qos === 1 && pkt.packetId != null) {
              self.sendRaw(buildPubackPacket(pkt.packetId));
            }
            if (pkt.payload) {
              try {
                var data = JSON.parse(pkt.payload);
                self.receive(data, 'mqtt');
              } catch (e) {}
            }
          } else if (pkt.type === 'PUBACK') {
            var pending = self.pendingPubacks[pkt.packetId];
            if (pending) {
              clearTimeout(pending.timer);
              delete self.pendingPubacks[pkt.packetId];
              pending.resolve({ ok: true, packetId: pkt.packetId });
            }
          }
        }
      };

      ws.onerror = function () {
        if (self.ws !== ws) return;
        handleFailure(navigator.onLine === false ? 'offline' : 'reconnecting');
      };

      ws.onclose = function () {
        if (self.ws !== ws) return;
        handleFailure(navigator.onLine === false ? 'offline' : 'reconnecting');
      };
    },

    waitForConnection: function (timeoutMs) {
      if (this.connected) return Promise.resolve(true);
      var self = this;
      if (!this.connecting) {
        this.connect(false);
      }
      return new Promise(function (resolve) {
        var done = false;
        var timer = setTimeout(function () {
          if (done) return;
          done = true;
          resolve(false);
        }, timeoutMs || 6000);
        self.connectWaiters.push(function (ok) {
          if (done) return;
          done = true;
          clearTimeout(timer);
          resolve(ok);
        });
      });
    },

    /**
     * Fuerza re-sincronización de mensajes retenidos (botón "↻ Actualizar avisos").
     */
    pollOnce: function () {
      var self = this;
      if (this.connected) {
        this.sendRaw(buildPingreqPacket());
        this.subscribeRoot();
        return Promise.resolve(true);
      }
      this.backoffAttempt = 0;
      this.connect(true);
      return this.waitForConnection(5000);
    },

    /**
     * Publica en:
     *  1) BroadcastChannel + localStorage (instantáneo en el mismo dispositivo)
     *  2) Broker MQTT sobre WebSocket seguro (QoS 1 + retain: true)
     */
    publish: function (payload) {
      var enriched = Object.assign({}, payload, {
        eventId: payload.eventId || makeEventId(payload.type, payload.round, payload.playerId, payload.rowIndex),
        ts: payload.ts || Date.now()
      });

      this.seenIds.add(enriched.eventId);

      // 1) Mirror local instantáneo
      if (this.channel) {
        try { this.channel.postMessage(enriched); } catch (e) {}
      }
      try {
        localStorage.setItem(STORAGE_SIGNAL_KEY, JSON.stringify({
          topic: this.topic,
          nonce: Math.random(),
          payload: enriched
        }));
      } catch (e) {}

      // 2) MQTT WebSocket (QoS 1 + retain para que el Admin vea avisos incluso si recarga)
      var subtopic = (payload.type === 'NEW_ROUND' || payload.type === 'RESET_ALL')
        ? '/state/round'
        : '/ev/' + encodeURIComponent(enriched.eventId);
      var fullTopic = this.topicRoot + subtopic;
      var bodyStr = JSON.stringify(enriched);
      var self = this;
      var startTs = Date.now();

      return this.waitForConnection(6000).then(function (isReady) {
        if (!isReady || !self.connected) {
          return { ok: false, error: 'offline', eventId: enriched.eventId, payload: enriched };
        }
        var remaining = Math.max(1500, 6000 - (Date.now() - startTs));
        return new Promise(function (resolve) {
          var pid = self.allocPacketId();
          var timer = setTimeout(function () {
            delete self.pendingPubacks[pid];
            resolve({ ok: false, error: 'timeout', eventId: enriched.eventId, payload: enriched });
          }, remaining);

          self.pendingPubacks[pid] = {
            timer: timer,
            resolve: function (res) {
              resolve(Object.assign({}, res, { eventId: enriched.eventId, payload: enriched }));
            }
          };

          var pkt = buildPublishPacket(fullTopic, bodyStr, pid, { qos: 1, retain: true });
          if (!self.sendRaw(pkt)) {
            clearTimeout(timer);
            delete self.pendingPubacks[pid];
            resolve({ ok: false, error: 'send_failed', eventId: enriched.eventId, payload: enriched });
          }
        });
      });
    }
  };

  /* ========================================================================
   * 5. APPLICATION STATE & PERSISTENCE
   * ======================================================================== */

  var DATA = root.BINGO_DATA;
  var params = new URLSearchParams(window.location.search);
  var activeTopic = sanitizeTopic(params.get('sala') || DATA.SYNC_TOPIC) || DATA.SYNC_TOPIC;

  var appState = {
    view: 'welcome', // 'welcome' | 'player' | 'admin'
    round: Number(DATA.DEFAULT_ROUND) || 1,
    pendingRound: null,
    player: null, // { id, name, emoji }
    lastCelebration: null, // { type: 'LINEA'|'BINGO', songs: [...], rowIndex }
    lastFailedNotify: null,
    isAdminUnlocked: false,
    tvMode: false,
    admin: {
      playedSongIds: [],
      lastDrawnSongId: null,
      events: [],
      verifiedIds: [],
      dismissedIds: [],
      clearedBeforeTs: 0,
      lastResetAt: 0
    }
  };

  function getJsonStorage(key, fallback) {
    try {
      var raw = localStorage.getItem(key);
      if (!raw) return fallback;
      return JSON.parse(raw);
    } catch (e) {
      return fallback;
    }
  }

  function setJsonStorage(key, val) {
    try {
      localStorage.setItem(key, JSON.stringify(val));
    } catch (e) {}
  }

  function playerStateKey(round, playerId) {
    return STORAGE_PREFIX + 'card_' + activeTopic + '_r' + round + '_' + playerId;
  }

  function loadPlayerCardState(round, playerId) {
    return getJsonStorage(playerStateKey(round, playerId), {
      marked: [],
      notifiedRows: [],
      notifiedBingo: false
    });
  }

  function savePlayerCardState(round, playerId, state) {
    setJsonStorage(playerStateKey(round, playerId), state);
  }

  function clearLocalPlayerCards() {
    var prefix = STORAGE_PREFIX + 'card_' + activeTopic + '_';
    try {
      var toRemove = [];
      for (var i = 0; i < localStorage.length; i++) {
        var k = localStorage.key(i);
        if (k && k.indexOf(prefix) === 0) toRemove.push(k);
      }
      for (var j = 0; j < toRemove.length; j++) {
        localStorage.removeItem(toRemove[j]);
      }
    } catch (e) {}
  }

  function adminStateKey() {
    return STORAGE_PREFIX + 'admin_' + activeTopic;
  }

  function loadAdminState() {
    var saved = getJsonStorage(adminStateKey(), null);
    if (saved && typeof saved === 'object') {
      appState.round = Math.max(Number(DATA.DEFAULT_ROUND) || 1, Number(saved.round) || 1);
      appState.admin.playedSongIds = Array.isArray(saved.playedSongIds) ? saved.playedSongIds : [];
      appState.admin.lastDrawnSongId = saved.lastDrawnSongId || null;
      appState.admin.events = Array.isArray(saved.events) ? saved.events : [];
      appState.admin.verifiedIds = Array.isArray(saved.verifiedIds) ? saved.verifiedIds : [];
      appState.admin.dismissedIds = Array.isArray(saved.dismissedIds) ? saved.dismissedIds : [];
      appState.admin.clearedBeforeTs = Number(saved.clearedBeforeTs) || 0;
      appState.admin.lastResetAt = Number(saved.lastResetAt) || 0;
    }
  }

  function saveAdminState() {
    setJsonStorage(adminStateKey(), {
      round: appState.round,
      playedSongIds: appState.admin.playedSongIds,
      lastDrawnSongId: appState.admin.lastDrawnSongId,
      events: appState.admin.events.slice(0, 120),
      verifiedIds: appState.admin.verifiedIds,
      dismissedIds: appState.admin.dismissedIds,
      clearedBeforeTs: appState.admin.clearedBeforeTs || 0,
      lastResetAt: appState.admin.lastResetAt || 0
    });
  }

  /* ========================================================================
   * 6. UI HELPERS
   * ======================================================================== */

  function el(id) {
    return document.getElementById(id);
  }

  function escapeHtml(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function showToast(msg) {
    var container = el('toast-container');
    if (!container) return;
    var node = document.createElement('div');
    node.className = 'toast';
    node.textContent = msg;
    container.appendChild(node);
    setTimeout(function () {
      node.style.opacity = '0';
      node.style.transition = 'opacity 0.25s ease';
      setTimeout(function () {
        if (node.parentNode) node.parentNode.removeChild(node);
      }, 280);
    }, 3000);
  }

  function formatTime(ts) {
    try {
      var d = new Date(ts || Date.now());
      return d.toLocaleTimeString('es-AR', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
    } catch (e) {
      return '';
    }
  }

  function getBaseUrl() {
    if (window.location.protocol === 'file:') {
      return DATA.PUBLIC_URL || window.location.href.split('?')[0];
    }
    return window.location.origin + window.location.pathname;
  }

  function buildShareUrl(extraParams) {
    var base = getBaseUrl();
    var p = new URLSearchParams();
    if (activeTopic !== DATA.SYNC_TOPIC) {
      p.set('sala', activeTopic);
    }
    if (extraParams) {
      Object.keys(extraParams).forEach(function (k) {
        p.set(k, extraParams[k]);
      });
    }
    var qs = p.toString();
    return qs ? (base + '?' + qs) : base;
  }

  function findSongById(songId) {
    for (var i = 0; i < DATA.SONGS.length; i++) {
      if (DATA.SONGS[i].id === songId) return DATA.SONGS[i];
    }
    return null;
  }

  function updateSoundButtons() {
    var icon = SoundFX.muted ? '🔇' : '🔊';
    var b1 = el('btn-player-sound');
    var b2 = el('btn-admin-sound');
    if (b1) b1.textContent = icon;
    if (b2) b2.textContent = icon;
  }

  function updateSyncBadges(status) {
    var pairs = [
      ['welcome-sync-pill', 'welcome-sync-text'],
      ['player-sync-pill', 'player-sync-text'],
      ['admin-sync-pill', 'admin-sync-text']
    ];
    var cls = 'pill pill-online';
    var text = 'En vivo';
    if (status === 'reconnecting') {
      cls = 'pill pill-warn';
      text = 'Reconectando…';
    } else if (status === 'offline') {
      cls = 'pill pill-error';
      text = 'Sin conexión';
    } else if (status === 'local') {
      cls = 'pill pill-warn';
      text = 'Solo local';
    }
    pairs.forEach(function (pair) {
      var pill = el(pair[0]);
      var label = el(pair[1]);
      if (pill) pill.className = cls;
      if (label) label.textContent = text;
    });
    var shareState = el('share-sync-state');
    if (shareState) {
      shareState.className = cls;
      shareState.textContent = text;
    }
  }

  function setView(viewName) {
    appState.view = viewName;
    el('view-welcome').classList.toggle('hidden', viewName !== 'welcome');
    el('view-player').classList.toggle('hidden', viewName !== 'player');
    el('view-admin').classList.toggle('hidden', viewName !== 'admin');

    if (viewName === 'welcome') {
      renderWelcome();
    } else if (viewName === 'player') {
      renderPlayerCard();
    } else if (viewName === 'admin') {
      renderAdmin();
    }
  }

  /* ========================================================================
   * 7. WELCOME VIEW
   * ======================================================================== */

  function renderWelcome() {
    el('welcome-year-label').textContent = 'Fin de Año · ' + DATA.YEAR_FROM + ' → ' + DATA.YEAR_TO;
    el('welcome-title').textContent = DATA.TITLE;
    el('welcome-round-pill').textContent = 'Ronda ' + appState.round;

    var grid = el('player-grid');
    grid.innerHTML = '';

    DATA.PLAYERS.forEach(function (player, idx) {
      var cardState = loadPlayerCardState(appState.round, player.id);
      var btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'player-btn';
      btn.style.animationDelay = Math.min(idx * 42, 480) + 'ms';
      btn.setAttribute('role', 'listitem');
      var badge = cardState.marked && cardState.marked.length > 0
        ? '<span class="player-saved-badge">' + cardState.marked.length + '/9</span>'
        : '';
      btn.innerHTML = badge +
        '<span class="player-emoji">' + escapeHtml(player.emoji) + '</span>' +
        '<span class="player-name">' + escapeHtml(player.name) + '</span>';
      btn.addEventListener('click', function () {
        selectPlayer(player);
      });
      grid.appendChild(btn);
    });
  }

  function selectPlayer(player) {
    SoundFX.ensureCtx();
    appState.player = {
      id: slugify(player.id || player.name),
      name: String(player.name).trim(),
      emoji: player.emoji || '🎶'
    };
    appState.lastCelebration = null;
    appState.lastFailedNotify = null;
    setJsonStorage(STORAGE_PREFIX + 'last_player_' + activeTopic, appState.player);
    el('player-delivery-box').classList.add('hidden');
    el('btn-replay-celebration').classList.add('hidden');
    setView('player');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  /* ========================================================================
   * 8. PLAYER BINGO CARD VIEW
   * ======================================================================== */

  function renderPlayerRankPill() {
    var pill = el('player-rank-pill');
    if (!pill) return;
    if (!appState.player) {
      pill.classList.add('hidden');
      return;
    }
    var rankings = computeRankings(appState.admin.events, appState.round, appState.admin.dismissedIds);
    var myId = slugify(appState.player.id || appState.player.name);
    var bingoEntry = rankings.bingoWinners.find(function (w) {
      return slugify(w.event.playerId || w.event.playerName) === myId;
    });
    if (bingoEntry) {
      var bf = formatRank(bingoEntry.rank);
      pill.textContent = bf.medal + ' ' + bf.short + ' en Bingo';
      pill.classList.remove('hidden');
      return;
    }
    var lineaEntry = rankings.lineaWinners.find(function (w) {
      return slugify(w.event.playerId || w.event.playerName) === myId;
    });
    if (lineaEntry) {
      var lf = formatRank(lineaEntry.rank);
      pill.textContent = lf.medal + ' ' + lf.short + ' en Línea';
      pill.classList.remove('hidden');
      return;
    }
    pill.classList.add('hidden');
  }

  function renderPlayerCard(shimmerRowIndex) {
    if (!appState.player) {
      setView('welcome');
      return;
    }

    var rows = Number(DATA.GRID_ROWS) || 3;
    var cols = Number(DATA.GRID_COLS) || 3;
    var cardSongs = generateCard(appState.round, appState.player.id, DATA);
    var pState = loadPlayerCardState(appState.round, appState.player.id);
    var evaluation = evaluateBoard(pState.marked, rows, cols);

    el('player-badge-emoji').textContent = appState.player.emoji;
    el('player-badge-name').textContent = appState.player.name;
    el('player-badge-round').textContent = 'Ronda ' + appState.round + ' · Cartón único';

    var pct = Math.round((evaluation.markedCount / evaluation.total) * 100);
    el('player-progress-fill').style.width = pct + '%';
    el('player-progress-label').textContent = evaluation.markedCount + ' / ' + evaluation.total;
    el('player-lines-pill').textContent = evaluation.completedRows.length + ' / ' + rows + ' líneas';
    var almostBingo = !evaluation.hasBingo && evaluation.markedCount === evaluation.total - 1;
    el('player-almost-pill').classList.toggle('hidden', !almostBingo);
    el('player-bingo-pill').classList.toggle('hidden', !evaluation.hasBingo);
    el('bingo-card-frame').classList.toggle('is-bingo', evaluation.hasBingo);
    renderPlayerRankPill();

    // Banner de nueva ronda si llegó evento del admin
    var banner = el('round-update-banner');
    if (appState.pendingRound && appState.pendingRound > appState.round) {
      el('round-update-number').textContent = 'Ronda ' + appState.pendingRound;
      banner.classList.remove('hidden');
    } else {
      banner.classList.add('hidden');
    }

    var rowsContainer = el('bingo-rows');
    rowsContainer.innerHTML = '';

    for (var r = 0; r < rows; r++) {
      var rowMarkedCount = 0;
      for (var cc = 0; cc < cols; cc++) {
        if (pState.marked.indexOf(r * cols + cc) !== -1) rowMarkedCount++;
      }
      var isComplete = evaluation.completedRows.indexOf(r) !== -1;
      var isAlmostRow = !isComplete && rowMarkedCount === cols - 1;

      var wrap = document.createElement('div');
      wrap.className = 'bingo-row-wrap' +
        (isComplete ? ' row-complete' : (isAlmostRow ? ' row-almost' : '')) +
        (shimmerRowIndex === r ? ' row-shimmer' : '');

      var pipsHtml = '';
      for (var pi = 0; pi < cols; pi++) {
        pipsHtml += '<span class="row-pip' + (pi < rowMarkedCount ? ' lit' : '') + '"></span>';
      }

      var rightBadge = isComplete
        ? '<span class="row-complete-badge">✨ ¡Línea!</span>'
        : (isAlmostRow ? '<span class="row-almost-badge">⚡ ¡A 1 de Línea!</span>' : '<span>' + rowMarkedCount + ' / ' + cols + '</span>');

      var meta = document.createElement('div');
      meta.className = 'row-meta';
      meta.innerHTML = '<span class="row-meta-left"><span>Fila ' + (r + 1) + '</span><span class="row-pips" aria-hidden="true">' + pipsHtml + '</span></span>' + rightBadge;
      wrap.appendChild(meta);

      var rowDiv = document.createElement('div');
      rowDiv.className = 'bingo-row';

      for (var c = 0; c < cols; c++) {
        (function (cellIdx) {
          var song = cardSongs[cellIdx];
          var isMarked = pState.marked.indexOf(cellIdx) !== -1;
          var btn = document.createElement('button');
          btn.type = 'button';
          btn.className = 'song-cell' + (isMarked ? ' marked' : '');
          btn.setAttribute('aria-pressed', isMarked ? 'true' : 'false');
          btn.innerHTML =
            '<span class="song-title">' + escapeHtml(song.title) + '</span>' +
            '<span class="song-artist">' + escapeHtml(song.artist) + '</span>' +
            '<span class="cell-stamp" aria-hidden="true">✓</span>';
          btn.addEventListener('click', function (ev) {
            onToggleSongCell(cellIdx, cardSongs, ev);
          });
          rowDiv.appendChild(btn);
        })(r * cols + c);
      }

      wrap.appendChild(rowDiv);
      rowsContainer.appendChild(wrap);
    }

    if (evaluation.hasBingo || pState.notifiedRows.length > 0) {
      el('btn-replay-celebration').classList.remove('hidden');
    }
  }

  function onToggleSongCell(cellIdx, cardSongs, clickEv) {
    if (!appState.player) return;
    SoundFX.ensureCtx();

    var rows = Number(DATA.GRID_ROWS) || 3;
    var cols = Number(DATA.GRID_COLS) || 3;
    var pState = loadPlayerCardState(appState.round, appState.player.id);
    var prevEval = evaluateBoard(pState.marked, rows, cols);

    var pos = pState.marked.indexOf(cellIdx);
    var isMarking = pos === -1;
    if (isMarking) {
      pState.marked.push(cellIdx);
    } else {
      pState.marked.splice(pos, 1);
    }

    var nextEval = evaluateBoard(pState.marked, rows, cols);
    SoundFX.playTap(isMarking, nextEval.markedCount);

    if (isMarking) {
      if (clickEv && typeof clickEv.clientX === 'number') {
        FXEngine.sparkleAt(clickEv.clientX, clickEv.clientY);
      }
      if (navigator.vibrate) {
        try { navigator.vibrate(18); } catch (e) {}
      }
    }

    // Determinar si hay transición a BINGO o nueva LÍNEA horizontal (sin apilar modales)
    var triggeredType = null;
    var triggeredRow = null;
    var shimmerRow = null;

    if (!prevEval.hasBingo && nextEval.hasBingo) {
      if (!pState.notifiedBingo) {
        pState.notifiedBingo = true;
        triggeredType = 'BINGO';
      }
      // Marcar filas como notificadas también para evitar alertas duplicadas después
      pState.notifiedRows = [0, 1, 2].slice(0, rows);
    } else {
      for (var i = 0; i < nextEval.completedRows.length; i++) {
        var rIdx = nextEval.completedRows[i];
        if (prevEval.completedRows.indexOf(rIdx) === -1 && pState.notifiedRows.indexOf(rIdx) === -1) {
          pState.notifiedRows.push(rIdx);
          triggeredType = 'LINEA';
          triggeredRow = rIdx;
          shimmerRow = rIdx;
          break;
        }
      }
    }

    savePlayerCardState(appState.round, appState.player.id, pState);
    renderPlayerCard(shimmerRow);

    if (triggeredType === 'BINGO') {
      handlePlayerWin('BINGO', cardSongs, null);
    } else if (triggeredType === 'LINEA') {
      var start = triggeredRow * cols;
      var rowSongs = cardSongs.slice(start, start + cols);
      handlePlayerWin('LINEA', rowSongs, triggeredRow);
    }
  }

  function handlePlayerWin(type, songs, rowIndex) {
    var isBingo = type === 'BINGO';
    appState.lastCelebration = { type: type, songs: songs, rowIndex: rowIndex };
    el('btn-replay-celebration').classList.remove('hidden');

    // Animación + sonido inmediato
    if (isBingo) {
      SoundFX.playBingo();
      FXEngine.playBingo();
    } else {
      SoundFX.playLinea();
      FXEngine.playLinea();
    }

    var payload = {
      type: type,
      round: appState.round,
      playerId: appState.player.id,
      playerName: appState.player.name,
      playerEmoji: appState.player.emoji,
      rowIndex: rowIndex,
      songs: songs.map(function (s) {
        return { id: s.id, title: s.title, artist: s.artist };
      }),
      ts: Date.now()
    };

    var title = isBingo
      ? 'BINGO de ' + appState.player.name
      : 'LINEA de ' + appState.player.name;
    var meta = {
      title: title,
      priority: isBingo ? '5' : '4',
      tags: isBingo ? 'fireworks,trophy,sparkles' : 'sparkles,musical_note'
    };

    openCelebrationModal(type, songs, rowIndex, 'sending');
    sendWinNotification(payload, meta);
  }

  function sendWinNotification(payload, meta) {
    var statusEl = el('celeb-status');
    var dBox = el('player-delivery-box');
    var dText = el('player-delivery-text');
    var retryBtn = el('btn-retry-notify');
    var waBtn = el('btn-whatsapp-fallback');

    var waText = (payload.type === 'BINGO' ? '🎆 ¡¡¡HICE BINGO!!!' : '✨ ¡HICE LÍNEA!') +
      ' — ' + payload.playerName + ' (Ronda ' + payload.round + '): ' +
      payload.songs.map(function (s) { return s.title; }).join(' · ');
    var waUrl = 'https://wa.me/?text=' + encodeURIComponent(waText);

    SyncEngine.publish(payload, meta).then(function (result) {
      dBox.classList.remove('hidden');
      if (result.ok) {
        appState.lastFailedNotify = null;
        if (statusEl) {
          statusEl.textContent = '✓ Aviso enviado al Admin en vivo';
          statusEl.style.background = 'var(--mint-bg)';
          statusEl.style.color = '#bbf7d0';
        }
        dBox.className = 'delivery-box ok';
        dText.textContent = '✓ Último aviso (' + (payload.type === 'BINGO' ? 'BINGO' : 'LÍNEA') + ') enviado al Admin.';
        retryBtn.classList.add('hidden');
        waBtn.classList.add('hidden');
      } else {
        appState.lastFailedNotify = { payload: payload, meta: meta };
        if (statusEl) {
          statusEl.textContent = '⚠️ Sin señal remota — guardamos tu festejo';
          statusEl.style.background = 'var(--amber-bg)';
          statusEl.style.color = '#fde68a';
        }
        dBox.className = 'delivery-box warn';
        dText.textContent = '⚠️ No pudimos enviar el aviso al Admin (sin internet).';
        retryBtn.classList.remove('hidden');
        waBtn.href = waUrl;
        waBtn.classList.remove('hidden');
      }
    });
  }

  function openCelebrationModal(type, songs, rowIndex, deliveryState) {
    var isBingo = type === 'BINGO';
    var card = el('celebration-card');
    card.classList.toggle('is-bingo', isBingo);

    el('celeb-emoji').textContent = isBingo ? '🎆' : '✨';
    el('celeb-title').textContent = isBingo ? '¡¡¡BINGO!!!' : '¡LÍNEA!';
    el('celeb-sub').textContent = isBingo
      ? '¡FELICITACIONES ' + (appState.player ? appState.player.name.toUpperCase() : '') + '! Completaste las 9 canciones del cartón.'
      : '¡Completaste la Fila ' + ((rowIndex || 0) + 1) + ' horizontal!';

    var songsWrap = el('celeb-songs');
    songsWrap.innerHTML = '';
    songs.forEach(function (s) {
      var chip = document.createElement('span');
      chip.className = 'song-chip played';
      chip.textContent = s.title;
      songsWrap.appendChild(chip);
    });

    var statusEl = el('celeb-status');
    if (deliveryState === 'sending') {
      statusEl.textContent = '📡 Avisando al Admin…';
      statusEl.style.background = 'rgba(245, 200, 96, 0.16)';
      statusEl.style.color = '#ffe8a3';
    } else if (deliveryState === 'replay') {
      statusEl.textContent = '🎉 ¡Seguí celebrando!';
      statusEl.style.background = 'var(--mint-bg)';
      statusEl.style.color = '#bbf7d0';
    }

    el('btn-celeb-more-fx').classList.toggle('hidden', !isBingo);
    el('celebration-modal').classList.remove('hidden');
  }

  /* ========================================================================
   * 9. ADMIN DASHBOARD & BIG SCREEN TV MODE
   * ======================================================================== */

  function onIncomingSyncEvent(ev) {
    if (ev.type === 'RESET_ALL') {
      var resetTs = Number(ev.resetAt) || Number(ev.ts) || Date.now();
      if (resetTs <= (appState.admin.lastResetAt || 0)) {
        return;
      }
      appState.admin.lastResetAt = resetTs;
      appState.admin.clearedBeforeTs = resetTs;
      appState.round = Number(ev.round) || Number(DATA.DEFAULT_ROUND) || 1;
      appState.pendingRound = null;
      appState.lastCelebration = null;
      appState.lastFailedNotify = null;
      appState.admin.playedSongIds = [];
      appState.admin.lastDrawnSongId = null;
      appState.admin.events = [];
      appState.admin.verifiedIds = [];
      appState.admin.dismissedIds = [];
      clearLocalPlayerCards();
      saveAdminState();
      el('admin-live-alert').classList.add('hidden');
      el('player-delivery-box').classList.add('hidden');
      el('btn-replay-celebration').classList.add('hidden');
      if (appState.view === 'admin') renderAdmin();
      else if (appState.view === 'player') renderPlayerCard();
      else renderWelcome();
      showToast('🔄 El Admin reinició el bingo desde cero');
      return;
    }

    if (ev.type === 'NEW_ROUND') {
      var nextRound = Number(ev.round) || 1;
      if (nextRound > appState.round) {
        if (appState.view === 'player') {
          appState.pendingRound = nextRound;
          renderPlayerCard();
          showToast('🎉 ¡El Admin inició la Ronda ' + nextRound + '!');
        } else {
          appState.round = nextRound;
          appState.admin.playedSongIds = [];
          appState.admin.lastDrawnSongId = null;
          saveAdminState();
          if (appState.view === 'admin') renderAdmin();
          if (appState.view === 'welcome') renderWelcome();
        }
      }
      return;
    }

    if (ev.type === 'LINEA' || ev.type === 'BINGO') {
      // Ignorar avisos retenidos anteriores al último "Limpiar avisos" del Admin
      if ((ev.ts || 0) < (appState.admin.clearedBeforeTs || 0)) {
        return;
      }

      // Guardar evento en el historial del admin (dedup por eventId)
      var exists = appState.admin.events.some(function (item) {
        return item.eventId === ev.eventId;
      });
      if (!exists) {
        appState.admin.events.unshift(ev);
        appState.admin.events.sort(function (a, b) {
          return (b.ts || 0) - (a.ts || 0);
        });
        saveAdminState();
      }

      // Solo disparar alerta audiovisual si el evento es de la ronda actual y es reciente (< 2 min)
      var isFresh = (Date.now() - (ev.ts || 0)) < 120000;
      if (appState.view === 'admin' && isFresh && !exists) {
        triggerAdminCelebration(ev);
      }
      if (appState.view === 'admin') {
        renderAdmin();
      } else if (appState.view === 'player') {
        renderPlayerRankPill();
      }
    }
  }

  function getEventRankInfo(ev) {
    if (!ev) return null;
    var rankings = computeRankings(appState.admin.events, appState.round, appState.admin.dismissedIds);
    return rankings.rankByEventId[ev.eventId] || null;
  }

  function triggerAdminCelebration(ev) {
    var isBingo = ev.type === 'BINGO';
    var rankInfo = getEventRankInfo(ev);
    var rFmt = (rankInfo && rankInfo.rank) ? formatRank(rankInfo.rank) : null;
    SoundFX.playAdminAlert(isBingo);
    if (isBingo) {
      FXEngine.playBingo();
    } else {
      FXEngine.playLinea();
    }

    var prefix = rFmt ? (rFmt.medal + ' ' + rFmt.short + ' ') : '';
    el('admin-live-alert-title').textContent = isBingo
      ? '🎆 ' + prefix + 'BINGO de ' + ev.playerName + '!'
      : '✨ ' + prefix + 'LÍNEA de ' + ev.playerName + '!';
    el('admin-live-alert-desc').textContent = isBingo
      ? (rFmt ? rFmt.label + ' · ' : '') + 'Completó las 9 canciones del cartón (Ronda ' + ev.round + ').'
      : (rFmt ? rFmt.label + ' · ' : '') + 'Completó la Fila ' + ((Number(ev.rowIndex) || 0) + 1) + ' horizontal (Ronda ' + ev.round + ').';
    el('admin-live-alert').classList.remove('hidden');

    if (appState.tvMode) {
      updateTVOverlayWinner(ev, rankInfo);
    }
  }

  function updateTVOverlayWinner(ev, rankInfoOpt) {
    if (!ev) return;
    var isBingo = ev.type === 'BINGO';
    var rankInfo = rankInfoOpt !== undefined ? rankInfoOpt : getEventRankInfo(ev);
    var rFmt = (rankInfo && rankInfo.rank) ? formatRank(rankInfo.rank) : null;
    el('tv-kicker').textContent = rFmt
      ? (rFmt.medal + ' ' + rFmt.short + ' EN HACER ' + (isBingo ? 'BINGO' : 'LÍNEA'))
      : (isBingo ? '🎆 ¡¡¡TENEMOS BINGO!!!' : '✨ ¡TENEMOS LÍNEA!');
    el('tv-main-title').textContent = (ev.playerEmoji ? ev.playerEmoji + ' ' : '') + ev.playerName;
    el('tv-sub').textContent = isBingo
      ? (rFmt ? rFmt.short + ' lugar · ' : '') + 'Ronda ' + ev.round + ' · Completadas las 9 canciones.'
      : (rFmt ? rFmt.short + ' lugar · ' : '') + 'Completó 3 canciones en fila horizontal (Fila ' + ((Number(ev.rowIndex) || 0) + 1) + ').';
  }

  function renderRankingList(containerId, winners, type) {
    var container = el(containerId);
    if (!container) return;
    if (!winners.length) {
      container.innerHTML = '<div class="ranking-empty">' +
        (type === 'BINGO'
          ? 'Todavía nadie completó las 9 canciones.'
          : 'Todavía nadie completó 3 en fila horizontal.') +
        '</div>';
      return;
    }

    var verifiedSet = new Set(appState.admin.verifiedIds);
    container.innerHTML = '';

    winners.forEach(function (entry) {
      var fmt = formatRank(entry.rank);
      var ev = entry.event;
      var isVerified = verifiedSet.has(ev.eventId);
      var row = document.createElement('div');
      row.className = 'ranking-row' + (entry.rank <= 3 ? ' rank-' + entry.rank : '');
      var detail = type === 'LINEA'
        ? 'Fila ' + ((Number(ev.rowIndex) || 0) + 1) + ' · ' + formatTime(ev.ts)
        : 'Cartón lleno · ' + formatTime(ev.ts);
      row.innerHTML =
        '<div class="ranking-pos">' + fmt.medal + ' ' + fmt.short + '</div>' +
        '<div class="ranking-info">' +
          '<div class="ranking-name">' + escapeHtml((ev.playerEmoji || '') + ' ' + ev.playerName) + '</div>' +
          '<div class="ranking-meta">' + escapeHtml(detail) + '</div>' +
        '</div>' +
        (isVerified ? '<span class="ranking-verified">✓ OK</span>' : '');
      container.appendChild(row);
    });
  }

  function renderTVPodium(rankings) {
    var container = el('tv-podium');
    if (!container) return;
    function buildCol(title, winners) {
      if (!winners.length) {
        return '<div class="tv-podium-col"><div class="tv-podium-title">' + title + '</div>' +
          '<div class="tv-podium-empty">Esperando ganador/a…</div></div>';
      }
      var rowsHtml = winners.slice(0, 6).map(function (entry) {
        var fmt = formatRank(entry.rank);
        var ev = entry.event;
        return '<div class="ranking-row' + (entry.rank <= 3 ? ' rank-' + entry.rank : '') + '" style="margin-bottom:6px;">' +
          '<div class="ranking-pos">' + fmt.medal + ' ' + fmt.short + '</div>' +
          '<div class="ranking-name">' + escapeHtml((ev.playerEmoji || '') + ' ' + ev.playerName) + '</div>' +
        '</div>';
      }).join('');
      return '<div class="tv-podium-col"><div class="tv-podium-title">' + title + '</div>' + rowsHtml + '</div>';
    }
    container.innerHTML =
      buildCol('✨ Podio de Línea', rankings.lineaWinners) +
      buildCol('🎆 Podio de Bingo', rankings.bingoWinners);
  }

  function renderAdmin() {
    el('admin-meta-label').textContent = 'Ronda ' + appState.round + ' · Sala: ' + activeTopic;

    var roundEvents = appState.admin.events.filter(function (e) {
      return Number(e.round) === appState.round;
    });
    var rankings = computeRankings(appState.admin.events, appState.round, appState.admin.dismissedIds);
    var lineas = roundEvents.filter(function (e) { return e.type === 'LINEA'; });
    var bingos = roundEvents.filter(function (e) { return e.type === 'BINGO'; });

    el('stat-round').textContent = String(appState.round);
    el('stat-played').textContent = appState.admin.playedSongIds.length + ' / ' + DATA.SONGS.length;
    el('stat-lineas').textContent = String(lineas.length);
    el('stat-bingos').textContent = String(bingos.length);
    el('dj-progress-pill').textContent = appState.admin.playedSongIds.length + ' / ' + DATA.SONGS.length;

    el('ranking-linea-count').textContent = String(rankings.lineaWinners.length);
    el('ranking-bingo-count').textContent = String(rankings.bingoWinners.length);
    renderRankingList('ranking-linea-list', rankings.lineaWinners, 'LINEA');
    renderRankingList('ranking-bingo-list', rankings.bingoWinners, 'BINGO');
    renderTVPodium(rankings);

    // TV footer stats
    el('tv-stat-played').textContent = 'Canciones sonadas: ' + appState.admin.playedSongIds.length + '/' + DATA.SONGS.length;
    el('tv-stat-lineas').textContent = 'Líneas: ' + rankings.lineaWinners.length;
    el('tv-stat-bingos').textContent = 'Bingos: ' + rankings.bingoWinners.length;

    renderAdminFeed(roundEvents, rankings);
    renderDJList();
    renderAdminPlayers();
  }

  function renderAdminFeed(roundEvents, rankings) {
    var feed = el('admin-feed');
    if (!roundEvents.length) {
      feed.innerHTML = '<div class="feed-empty">Todavía no llegaron avisos en esta ronda.<br />Cuando alguien haga Línea o Bingo, va a aparecer acá al instante.</div>';
      return;
    }

    var playedSet = new Set(appState.admin.playedSongIds);
    var rankMap = (rankings && rankings.rankByEventId) ? rankings.rankByEventId : {};
    feed.innerHTML = '';

    roundEvents.forEach(function (ev) {
      var isBingo = ev.type === 'BINGO';
      var isVerified = appState.admin.verifiedIds.indexOf(ev.eventId) !== -1;
      var isDismissed = appState.admin.dismissedIds.indexOf(ev.eventId) !== -1;
      var rankEntry = rankMap[ev.eventId];
      var rankBadgeHtml = '';

      if (isDismissed) {
        rankBadgeHtml = '<span class="feed-rank-badge muted">Descartado</span>';
      } else if (rankEntry && rankEntry.rank) {
        var fmt = formatRank(rankEntry.rank);
        var clsExtra = rankEntry.rank === 2 ? ' rank-2' : (rankEntry.rank === 3 ? ' rank-3' : '');
        rankBadgeHtml = '<span class="feed-rank-badge' + clsExtra + '">' + fmt.medal + ' ' + fmt.short + '</span>';
      } else if (rankEntry && rankEntry.isSecondary) {
        rankBadgeHtml = '<span class="feed-rank-badge muted">Otra línea</span>';
      }

      var item = document.createElement('div');
      item.className = 'feed-item' +
        (isBingo ? ' bingo' : '') +
        (isVerified ? ' verified' : '') +
        (isDismissed ? ' dismissed' : '');

      var songs = Array.isArray(ev.songs) ? ev.songs : [];
      var matchCount = 0;
      var chipsHtml = songs.map(function (s) {
        var ok = playedSet.has(s.id);
        if (ok) matchCount++;
        return '<span class="song-chip ' + (ok ? 'played' : 'missing') + '">' +
          (ok ? '✓ ' : '· ') + escapeHtml(s.title) + '</span>';
      }).join('');

      var checkText = songs.length
        ? matchCount + '/' + songs.length + ' confirmadas en DJ'
        : '';

      item.innerHTML =
        '<div class="feed-head">' +
          '<div class="feed-title">' + rankBadgeHtml + (isBingo ? '🎆 BINGO · ' : '✨ LÍNEA · ') +
            escapeHtml((ev.playerEmoji || '') + ' ' + ev.playerName) + '</div>' +
          '<div class="feed-time">' + escapeHtml(formatTime(ev.ts)) + '</div>' +
        '</div>' +
        (ev.type === 'LINEA' ? '<div style="font-size:0.78rem;color:var(--gold-bright);margin-top:3px;">Fila ' + ((Number(ev.rowIndex) || 0) + 1) + ' horizontal</div>' : '') +
        '<div class="feed-songs">' + chipsHtml + '</div>' +
        '<div class="feed-actions">' +
          '<span style="font-size:0.78rem;color:var(--text-muted);">' + escapeHtml(checkText) + '</span>' +
          '<div style="display:flex;gap:6px;flex-wrap:wrap;">' +
            '<button type="button" class="btn btn-mint btn-sm" data-act="verify">' + (isVerified ? '✓ Verificado' : 'Confirmar') + '</button>' +
            '<button type="button" class="btn btn-gold btn-sm" data-act="fx">🎆</button>' +
            '<button type="button" class="btn btn-ghost btn-sm" data-act="dismiss">' + (isDismissed ? 'Restaurar' : 'Descartar') + '</button>' +
          '</div>' +
        '</div>';

      item.querySelector('[data-act="verify"]').addEventListener('click', function () {
        var idx = appState.admin.verifiedIds.indexOf(ev.eventId);
        if (idx === -1) appState.admin.verifiedIds.push(ev.eventId);
        else appState.admin.verifiedIds.splice(idx, 1);
        saveAdminState();
        renderAdmin();
      });

      item.querySelector('[data-act="fx"]').addEventListener('click', function () {
        triggerAdminCelebration(ev);
      });

      item.querySelector('[data-act="dismiss"]').addEventListener('click', function () {
        var idx = appState.admin.dismissedIds.indexOf(ev.eventId);
        if (idx === -1) appState.admin.dismissedIds.push(ev.eventId);
        else appState.admin.dismissedIds.splice(idx, 1);
        saveAdminState();
        renderAdmin();
      });

      feed.appendChild(item);
    });
  }

  /* ========================================================================
   * 9A. DIRECT NATIVE AUDIO PLAYER (Works identically on iPad, iPhone & Mac)
   * Uses official Apple/iTunes AR 30s previews with synchronous Safari unlock.
   * ======================================================================== */

  var AUDIO_CACHE_KEY = STORAGE_PREFIX + 'audio_cache_v1';
  var SILENT_WAV_URI = 'data:audio/wav;base64,UklGRigAAABXQVZFZm10IBIAAAABAAEARKwAAIhYAQACABAAAABkYXRhAgAAAAEA';

  function formatSec(sec) {
    var s = Math.max(0, Math.floor(Number(sec) || 0));
    var m = Math.floor(s / 60);
    var r = s % 60;
    return m + ':' + (r < 10 ? '0' + r : r);
  }

  var DirectAudioPlayer = {
    audio: null,
    unlocked: false,
    loop: false,
    isPlaying: false,
    currentSong: null,
    cache: {}, // songId -> { previewUrl, artwork, trackName, artistName }

    init: function () {
      this.cache = getJsonStorage(AUDIO_CACHE_KEY, {}) || {};
      this.audio = new Audio();
      this.audio.preload = 'auto';
      this.audio.volume = 0.8;
      this.audio.setAttribute('playsinline', '');

      var self = this;
      this.audio.addEventListener('play', function () {
        self.isPlaying = true;
        self.syncUI();
      });
      this.audio.addEventListener('pause', function () {
        self.isPlaying = false;
        self.syncUI();
      });
      this.audio.addEventListener('ended', function () {
        self.isPlaying = false;
        self.syncUI();
      });
      this.audio.addEventListener('timeupdate', function () {
        self.updateProgress();
      });
    },

    /**
     * MUST be called synchronously inside a user tap/click handler so iPadOS
     * and iOS Safari allow subsequent async audio.play() calls after fetch().
     */
    unlockFromGesture: function () {
      if (!this.audio) this.init();
      if (this.unlocked) return;
      try {
        var prevSrc = this.audio.src;
        this.audio.src = SILENT_WAV_URI;
        var p = this.audio.play();
        if (p && typeof p.then === 'function') {
          p.then(function () {
            DirectAudioPlayer.unlocked = true;
          }).catch(function () {});
        } else {
          this.unlocked = true;
        }
        this.audio.pause();
        if (prevSrc && prevSrc !== SILENT_WAV_URI) {
          this.audio.src = prevSrc;
        }
      } catch (e) {}
    },

    updateProgress: function () {
      var fill = el('audio-progress-fill');
      var label = el('audio-time-label');
      if (!this.audio) return;
      var dur = (this.audio.duration && isFinite(this.audio.duration)) ? this.audio.duration : 30;
      var cur = this.audio.currentTime || 0;
      if (fill) fill.style.width = Math.min(100, (cur / dur) * 100) + '%';
      if (label) label.textContent = formatSec(cur) + ' / ' + formatSec(dur);
    },

    seekToRatio: function (ratio) {
      if (!this.audio || !this.audio.duration || !isFinite(this.audio.duration)) return;
      this.audio.currentTime = Math.max(0, Math.min(1, ratio)) * this.audio.duration;
      this.updateProgress();
    },

    syncUI: function () {
      var hasTrack = !!(this.currentSong && this.audio && this.audio.src && this.audio.src !== SILENT_WAV_URI);
      var pWrap = el('audio-progress-wrap');
      var togBtn = el('btn-audio-toggle');
      var loopBtn = el('btn-audio-loop');
      var volWrap = el('spotify-volume-wrap');
      var vinylEl = el('dj-vinyl');

      if (pWrap) pWrap.classList.toggle('hidden', !hasTrack);
      if (togBtn) {
        togBtn.classList.toggle('hidden', !hasTrack);
        togBtn.textContent = this.isPlaying ? '⏸ Pausar' : '▶ Reanudar';
      }
      if (loopBtn) {
        loopBtn.classList.toggle('hidden', !hasTrack);
        loopBtn.classList.toggle('btn-loop-active', this.loop);
      }
      if (volWrap && (hasTrack || SpotifyController.isConnected())) {
        volWrap.classList.remove('hidden');
      }
      if (vinylEl) {
        vinylEl.classList.toggle('spinning', this.isPlaying || SpotifyController.isPlaying);
      }
      this.updateProgress();
    },

    resolvePreview: function (song) {
      if (!song) return Promise.resolve(null);
      if (this.cache[song.id] && this.cache[song.id].previewUrl) {
        return Promise.resolve(this.cache[song.id]);
      }
      var self = this;
      var q = buildSearchQuery(song);
      function fetchCountry(country) {
        var url = 'https://itunes.apple.com/search?term=' + encodeURIComponent(q) +
                  '&media=music&entity=song&country=' + country + '&limit=5';
        return fetch(url)
          .then(function (res) {
            if (!res.ok) throw new Error('HTTP ' + res.status);
            return res.json();
          })
          .then(function (data) {
            var results = (data && Array.isArray(data.results)) ? data.results : [];
            var hit = results.find(function (x) { return x && x.previewUrl; });
            if (!hit) return null;
            var art = (hit.artworkUrl100 || '').replace('100x100bb', '300x300bb');
            var info = {
              previewUrl: hit.previewUrl,
              artwork: art,
              trackName: hit.trackName || song.title,
              artistName: hit.artistName || song.artist
            };
            self.cache[song.id] = info;
            setJsonStorage(AUDIO_CACHE_KEY, self.cache);
            return info;
          })
          .catch(function () { return null; });
      }

      return fetchCountry('AR').then(function (hit) {
        return hit || fetchCountry('US');
      });
    },

    playSong: function (song) {
      if (!song) return Promise.resolve(false);
      if (!this.audio) this.init();
      var self = this;
      this.currentSong = song;
      SpotifyController.setStatusNote('Cargando audio de "' + song.title + '"…');

      return this.resolvePreview(song).then(function (info) {
        if (!info || !info.previewUrl) {
          self.syncUI();
          SpotifyController.setStatusNote('Este tema no tiene vista previa directa — tocá "Abrir en Spotify ↗".');
          return false;
        }
        if (info.artwork) {
          var img = el('dj-cover-img');
          if (img) {
            img.src = info.artwork;
            img.alt = info.trackName;
            img.classList.remove('hidden');
          }
        }
        self.audio.src = info.previewUrl;
        self.audio.loop = self.loop;
        self.audio.currentTime = 0;
        var p = self.audio.play();
        if (p && typeof p.then === 'function') {
          return p.then(function () {
            self.isPlaying = true;
            self.syncUI();
            SpotifyController.setStatusNote('▶ Sonando en este dispositivo: ' + info.trackName);
            showToast('🎧 Sonando: ' + song.title);
            return true;
          }).catch(function () {
            self.isPlaying = false;
            self.syncUI();
            SpotifyController.setStatusNote('Tocá "▶ Reanudar" para escuchar "' + song.title + '" en este iPad/celu.');
            return false;
          });
        }
        self.isPlaying = true;
        self.syncUI();
        return true;
      });
    },

    togglePlayPause: function () {
      if (!this.audio || !this.audio.src || this.audio.src === SILENT_WAV_URI) return;
      if (this.audio.paused) {
        this.audio.play().catch(function () {});
      } else {
        this.audio.pause();
      }
    },

    toggleLoop: function () {
      this.loop = !this.loop;
      if (this.audio) this.audio.loop = this.loop;
      this.syncUI();
      showToast(this.loop ? '↻ Repetir activado' : '↻ Repetir desactivado');
    },

    setVolume: function (percent) {
      if (!this.audio) return;
      this.audio.volume = Math.max(0, Math.min(1, (Number(percent) || 0) / 100));
    },

    stop: function () {
      if (this.audio) {
        try {
          this.audio.pause();
          this.audio.currentTime = 0;
        } catch (e) {}
      }
      this.isPlaying = false;
      this.currentSong = null;
      this.syncUI();
    }
  };

  /* ========================================================================
   * 9B. SPOTIFY CONNECT DJ CONTROLLER (OAuth 2.0 PKCE + Web API + Embed fallback)
   * ======================================================================== */

  var SPOTIFY_AUTH_KEY = STORAGE_PREFIX + 'spotify_auth';
  var SPOTIFY_PKCE_KEY = STORAGE_PREFIX + 'spotify_pkce';
  var SPOTIFY_CACHE_KEY = STORAGE_PREFIX + 'spotify_tracks_v1';
  var SPOTIFY_SCOPES = 'user-read-playback-state user-modify-playback-state user-read-currently-playing';

  var SpotifyController = {
    auth: null, // { accessToken, refreshToken, expiresAt, clientId }
    trackCache: {}, // songId -> { id, uri, name, artist, image, url }
    devices: [],
    selectedDeviceId: '',
    isPlaying: false,
    currentTrackId: '',
    volTimer: null,

    init: function () {
      this.auth = getJsonStorage(SPOTIFY_AUTH_KEY, null);
      this.trackCache = getJsonStorage(SPOTIFY_CACHE_KEY, {}) || {};
      this.syncUI();
      if (this.isConnected()) {
        this.refreshDevices(true);
      }
    },

    getRedirectUri: function () {
      return getBaseUrl();
    },

    getStoredClientId: function () {
      if (this.auth && this.auth.clientId) return this.auth.clientId;
      var saved = getJsonStorage(SPOTIFY_PKCE_KEY, null);
      if (saved && saved.clientId) return saved.clientId;
      try {
        var cid = localStorage.getItem(STORAGE_PREFIX + 'spotify_client_id');
        if (cid) return cid;
      } catch (e) {}
      return (DATA && DATA.SPOTIFY_CLIENT_ID) ? String(DATA.SPOTIFY_CLIENT_ID).trim() : '';
    },

    isConnected: function () {
      return !!(this.auth && this.auth.accessToken && this.auth.clientId);
    },

    setStatusNote: function (msg) {
      var note = el('spotify-status-note');
      if (note) note.textContent = msg;
    },

    renderEmbed: function (trackId) {
      var wrap = el('spotify-embed-wrap');
      if (!wrap) return;
      if (!trackId) {
        wrap.innerHTML = '';
        wrap.classList.add('hidden');
        return;
      }
      if (this.currentTrackId === trackId && !wrap.classList.contains('hidden')) {
        return;
      }
      this.currentTrackId = trackId;
      wrap.innerHTML = '<iframe src="https://open.spotify.com/embed/track/' + encodeURIComponent(trackId) + '?theme=0" allow="autoplay; clipboard-write; encrypted-media; fullscreen; picture-in-picture" loading="lazy" title="Spotify Player"></iframe>';
      wrap.classList.remove('hidden');
    },

    hideEmbed: function () {
      var wrap = el('spotify-embed-wrap');
      if (wrap) {
        wrap.innerHTML = '';
        wrap.classList.add('hidden');
      }
      this.currentTrackId = '';
    },

    updateCoverForSong: function (song) {
      var img = el('dj-cover-img');
      if (!img) return;
      var cached = song ? this.trackCache[song.id] : null;
      var directCached = song ? DirectAudioPlayer.cache[song.id] : null;
      var src = (cached && cached.image) || (directCached && directCached.artwork) || '';
      if (src) {
        img.src = src;
        img.alt = (cached && cached.name) || (directCached && directCached.trackName) || song.title;
        img.classList.remove('hidden');
      } else {
        img.classList.add('hidden');
      }
    },

    syncUI: function () {
      var connected = this.isConnected();
      var topBtn = el('btn-admin-spotify');
      if (topBtn) {
        topBtn.textContent = connected ? '🎧 Spotify OK' : '🎧 Conectar Spotify';
        topBtn.classList.toggle('btn-spotify-connected', connected);
      }

      var badge = el('spotify-conn-badge');
      if (badge) {
        badge.textContent = connected ? 'Conectado' : 'Desconectado';
        badge.className = connected ? 'pill pill-online' : 'pill';
      }

      var disconnectBtn = el('btn-spotify-disconnect');
      if (disconnectBtn) disconnectBtn.classList.toggle('hidden', !connected);

      var devSel = el('spotify-device-select');
      var refBtn = el('btn-spotify-refresh-devices');
      var togBtn = el('btn-spotify-toggle');
      var volWrap = el('spotify-volume-wrap');
      if (devSel) devSel.classList.toggle('hidden', !connected);
      if (refBtn) refBtn.classList.toggle('hidden', !connected);
      if (togBtn) {
        togBtn.classList.toggle('hidden', !connected);
        togBtn.textContent = this.isPlaying ? '⏸ Pausar' : '▶ Play / Pausa';
      }
      if (volWrap) volWrap.classList.toggle('hidden', !(connected || DirectAudioPlayer.currentSong));

      var lastSong = appState.admin.lastDrawnSongId ? findSongById(appState.admin.lastDrawnSongId) : null;
      var openLink = el('btn-spotify-open');
      if (openLink) {
        if (lastSong) {
          var cached = this.trackCache[lastSong.id];
          openLink.href = (cached && cached.url) ? cached.url : buildSpotifySearchUrl(lastSong);
          openLink.classList.remove('hidden');
        } else {
          openLink.classList.add('hidden');
        }
      }
      this.updateCoverForSong(lastSong);
    },

    openModal: function () {
      var redir = el('spotify-redirect-url');
      if (redir) redir.value = this.getRedirectUri();
      var inp = el('spotify-client-id-input');
      if (inp) inp.value = this.getStoredClientId();
      this.syncUI();
      el('spotify-modal').classList.remove('hidden');
    },

    generateVerifier: function () {
      var bytes = new Uint8Array(64);
      window.crypto.getRandomValues(bytes);
      return base64UrlEncode(bytes).slice(0, 96);
    },

    startLogin: function (rawClientId) {
      var clientId = String(rawClientId || '').trim();
      if (!clientId) {
        showToast('Pegá tu Spotify Client ID');
        return;
      }
      if (!window.crypto || !window.crypto.subtle) {
        showToast('Tu navegador no soporta OAuth PKCE (usá HTTPS)');
        return;
      }
      try {
        localStorage.setItem(STORAGE_PREFIX + 'spotify_client_id', clientId);
      } catch (e) {}

      var verifier = this.generateVerifier();
      var redirectUri = this.getRedirectUri();
      var enc = new TextEncoder().encode(verifier);

      return window.crypto.subtle.digest('SHA-256', enc).then(function (digest) {
        var challenge = base64UrlEncode(new Uint8Array(digest));
        setJsonStorage(SPOTIFY_PKCE_KEY, {
          verifier: verifier,
          clientId: clientId,
          redirectUri: redirectUri
        });
        var authParams = new URLSearchParams({
          client_id: clientId,
          response_type: 'code',
          redirect_uri: redirectUri,
          scope: SPOTIFY_SCOPES,
          code_challenge_method: 'S256',
          code_challenge: challenge,
          state: 'spotify_admin'
        });
        window.location.href = 'https://accounts.spotify.com/authorize?' + authParams.toString();
      });
    },

    handleCallbackIfPresent: function () {
      var code = params.get('code');
      var state = params.get('state');
      var spError = params.get('error');
      if (state !== 'spotify_admin') return Promise.resolve(false);

      if (spError || !code) {
        try { window.history.replaceState({}, '', this.getRedirectUri() + '?admin=1'); } catch (e) {}
        showToast('Conexión con Spotify cancelada');
        return Promise.resolve(true);
      }

      var pkce = getJsonStorage(SPOTIFY_PKCE_KEY, null);
      if (!pkce || !pkce.verifier || !pkce.clientId) {
        try { window.history.replaceState({}, '', this.getRedirectUri() + '?admin=1'); } catch (e) {}
        showToast('Falta el verificador PKCE; reintentá conectar Spotify');
        return Promise.resolve(true);
      }

      var self = this;
      var body = new URLSearchParams({
        client_id: pkce.clientId,
        grant_type: 'authorization_code',
        code: code,
        redirect_uri: pkce.redirectUri || this.getRedirectUri(),
        code_verifier: pkce.verifier
      });

      return fetch('https://accounts.spotify.com/api/token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: body.toString()
      })
        .then(function (res) {
          if (!res.ok) throw new Error('HTTP ' + res.status);
          return res.json();
        })
        .then(function (tok) {
          self.auth = {
            accessToken: tok.access_token,
            refreshToken: tok.refresh_token || '',
            expiresAt: Date.now() + ((Number(tok.expires_in) || 3600) * 1000),
            clientId: pkce.clientId
          };
          setJsonStorage(SPOTIFY_AUTH_KEY, self.auth);
          try { localStorage.removeItem(SPOTIFY_PKCE_KEY); } catch (e) {}
          try { window.history.replaceState({}, '', self.getRedirectUri() + '?admin=1'); } catch (e) {}
          showToast('🎧 Spotify conectado correctamente');
          return true;
        })
        .catch(function () {
          try { window.history.replaceState({}, '', self.getRedirectUri() + '?admin=1'); } catch (e) {}
          showToast('No se pudo conectar Spotify. Revisá el Client ID y Redirect URI.');
          return true;
        });
    },

    ensureValidToken: function () {
      if (!this.isConnected()) return Promise.resolve(null);
      if (Date.now() < (Number(this.auth.expiresAt) || 0) - 60000) {
        return Promise.resolve(this.auth.accessToken);
      }
      if (!this.auth.refreshToken) {
        return Promise.resolve(this.auth.accessToken);
      }
      var self = this;
      var body = new URLSearchParams({
        grant_type: 'refresh_token',
        refresh_token: this.auth.refreshToken,
        client_id: this.auth.clientId
      });
      return fetch('https://accounts.spotify.com/api/token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: body.toString()
      })
        .then(function (res) {
          if (!res.ok) throw new Error('refresh_failed');
          return res.json();
        })
        .then(function (tok) {
          self.auth.accessToken = tok.access_token;
          if (tok.refresh_token) self.auth.refreshToken = tok.refresh_token;
          self.auth.expiresAt = Date.now() + ((Number(tok.expires_in) || 3600) * 1000);
          setJsonStorage(SPOTIFY_AUTH_KEY, self.auth);
          return self.auth.accessToken;
        })
        .catch(function () {
          return null;
        });
    },

    apiFetch: function (path, options) {
      return this.ensureValidToken().then(function (token) {
        if (!token) throw new Error('not_connected');
        var opts = Object.assign({}, options || {});
        opts.headers = Object.assign({}, opts.headers || {}, {
          Authorization: 'Bearer ' + token
        });
        return fetch('https://api.spotify.com/v1' + path, opts);
      });
    },

    disconnect: function () {
      this.auth = null;
      this.devices = [];
      this.selectedDeviceId = '';
      this.isPlaying = false;
      try { localStorage.removeItem(SPOTIFY_AUTH_KEY); } catch (e) {}
      this.hideEmbed();
      this.syncUI();
      this.setStatusNote('Spotify desconectado. Podés volver a conectarlo o usar "Abrir en Spotify".');
      showToast('Spotify desconectado');
    },

    refreshDevices: function (silent) {
      if (!this.isConnected()) return Promise.resolve([]);
      var self = this;
      return this.apiFetch('/me/player/devices')
        .then(function (res) {
          if (!res.ok) throw new Error('HTTP ' + res.status);
          return res.json();
        })
        .then(function (data) {
          self.devices = Array.isArray(data.devices) ? data.devices : [];
          var sel = el('spotify-device-select');
          if (sel) {
            sel.innerHTML = '';
            if (!self.devices.length) {
              var emptyOpt = document.createElement('option');
              emptyOpt.value = '';
              emptyOpt.textContent = 'Sin dispositivo activo — abrí Spotify';
              sel.appendChild(emptyOpt);
              self.selectedDeviceId = '';
              self.setStatusNote('Abrí Spotify en tu compu, celu o TV en el mismo Wi-Fi y tocá ↻.');
            } else {
              var chosen = self.devices.find(function (d) { return d.id === self.selectedDeviceId; }) ||
                           self.devices.find(function (d) { return d.is_active; }) ||
                           self.devices[0];
              self.selectedDeviceId = chosen ? chosen.id : '';
              self.devices.forEach(function (d) {
                var opt = document.createElement('option');
                opt.value = d.id || '';
                opt.textContent = (d.is_active ? '● ' : '') + d.name + (d.type ? ' (' + d.type + ')' : '');
                if (d.id === self.selectedDeviceId) opt.selected = true;
                sel.appendChild(opt);
              });
              if (!silent) showToast('Dispositivos actualizados (' + self.devices.length + ')');
              if (chosen) self.setStatusNote('Dispositivo listo: ' + chosen.name);
            }
          }
          return self.devices;
        })
        .catch(function () {
          if (!silent) showToast('No se pudieron leer los dispositivos de Spotify');
          return [];
        });
    },

    resolveTrack: function (song) {
      if (!song) return Promise.resolve(null);
      if (song.spotifyId) {
        return Promise.resolve({
          id: song.spotifyId,
          uri: 'spotify:track:' + song.spotifyId,
          name: song.title,
          artist: song.artist,
          image: '',
          url: 'https://open.spotify.com/track/' + song.spotifyId
        });
      }
      if (this.trackCache[song.id]) {
        return Promise.resolve(this.trackCache[song.id]);
      }
      if (!this.isConnected()) {
        return Promise.resolve(null);
      }
      var self = this;
      var q = buildSearchQuery(song);
      return this.apiFetch('/search?q=' + encodeURIComponent(q) + '&type=track&market=AR&limit=3')
        .then(function (res) {
          if (!res.ok) throw new Error('HTTP ' + res.status);
          return res.json();
        })
        .then(function (data) {
          var item = data && data.tracks && data.tracks.items && data.tracks.items[0];
          if (!item) return null;
          var track = {
            id: item.id,
            uri: item.uri,
            name: item.name,
            artist: (item.artists || []).map(function (a) { return a.name; }).join(', '),
            image: (item.album && item.album.images && item.album.images[1] && item.album.images[1].url) ||
                   (item.album && item.album.images && item.album.images[0] && item.album.images[0].url) || '',
            url: (item.external_urls && item.external_urls.spotify) || ('https://open.spotify.com/track/' + item.id)
          };
          self.trackCache[song.id] = track;
          setJsonStorage(SPOTIFY_CACHE_KEY, self.trackCache);
          return track;
        })
        .catch(function () {
          return null;
        });
    },

    playSong: function (song) {
      if (!song) return Promise.resolve();
      var openLink = el('btn-spotify-open');
      if (openLink) {
        var cached0 = this.trackCache[song.id];
        openLink.href = (cached0 && cached0.url) ? cached0.url : buildSpotifySearchUrl(song);
        openLink.classList.remove('hidden');
      }

      // Si no hay Spotify Connect, reproducir directo dentro del navegador (iPad/iPhone/Mac)
      if (!this.isConnected()) {
        this.hideEmbed();
        return DirectAudioPlayer.playSong(song);
      }

      var self = this;
      this.setStatusNote('Buscando "' + song.title + '" en Spotify…');

      function attemptPlay(track, retried) {
        var qs = self.selectedDeviceId ? ('?device_id=' + encodeURIComponent(self.selectedDeviceId)) : '';
        return self.apiFetch('/me/player/play' + qs, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ uris: [track.uri] })
        }).then(function (res) {
          if (res.status === 204 || res.status === 200) {
            DirectAudioPlayer.stop();
            self.isPlaying = true;
            self.hideEmbed();
            self.syncUI();
            self.setStatusNote('▶ Sonando en Spotify: ' + track.name);
            showToast('🎧 Reproduciendo en Spotify: ' + song.title);
          } else if (res.status === 404 && !retried) {
            return self.refreshDevices(true).then(function (devs) {
              if (devs && devs.length) {
                return attemptPlay(track, true);
              }
              self.isPlaying = false;
              self.syncUI();
              self.renderEmbed(track.id);
              return DirectAudioPlayer.playSong(song);
            });
          } else if (res.status === 403 || res.status === 404) {
            self.isPlaying = false;
            self.syncUI();
            self.renderEmbed(track.id);
            return DirectAudioPlayer.playSong(song);
          } else {
            self.renderEmbed(track.id);
            return DirectAudioPlayer.playSong(song);
          }
        });
      }

      return this.resolveTrack(song).then(function (track) {
        if (!track) {
          return DirectAudioPlayer.playSong(song);
        }
        self.updateCoverForSong(song);
        if (openLink) openLink.href = track.url;
        return attemptPlay(track, false);
      }).catch(function () {
        return DirectAudioPlayer.playSong(song);
      });
    },

    togglePlayPause: function () {
      if (!this.isConnected()) return;
      var self = this;
      this.apiFetch('/me/player').then(function (res) {
        if (res.status === 204) {
          var lastSong = appState.admin.lastDrawnSongId ? findSongById(appState.admin.lastDrawnSongId) : null;
          if (lastSong) self.playSong(lastSong);
          return;
        }
        return res.json().then(function (state) {
          var playing = !!(state && state.is_playing);
          var qs = self.selectedDeviceId ? ('?device_id=' + encodeURIComponent(self.selectedDeviceId)) : '';
          return self.apiFetch('/me/player/' + (playing ? 'pause' : 'play') + qs, { method: 'PUT' }).then(function () {
            self.isPlaying = !playing;
            self.syncUI();
            self.setStatusNote(self.isPlaying ? '▶ Reproduciendo' : '⏸ En pausa');
          });
        });
      }).catch(function () {
        showToast('Abrí Spotify en un dispositivo activo');
      });
    },

    setVolume: function (percent) {
      if (!this.isConnected()) return;
      var vol = Math.max(0, Math.min(100, Math.round(Number(percent) || 0)));
      var self = this;
      if (this.volTimer) clearTimeout(this.volTimer);
      this.volTimer = setTimeout(function () {
        var qs = '?volume_percent=' + vol + (self.selectedDeviceId ? '&device_id=' + encodeURIComponent(self.selectedDeviceId) : '');
        self.apiFetch('/me/player/volume' + qs, { method: 'PUT' }).catch(function () {});
      }, 180);
    }
  };

  function renderDJList() {
    var lastSong = appState.admin.lastDrawnSongId ? findSongById(appState.admin.lastDrawnSongId) : null;
    var vinylEl = el('dj-vinyl');
    if (vinylEl) vinylEl.classList.toggle('spinning', !!lastSong);
    if (lastSong) {
      el('drawer-song-title').textContent = lastSong.title;
      el('drawer-song-artist').textContent = lastSong.artist + (lastSong.tag ? ' · ' + lastSong.tag : '');
    } else {
      el('drawer-song-title').textContent = 'Lista para sortear';
      el('drawer-song-artist').textContent = '—';
    }
    SpotifyController.syncUI();

    var query = (el('dj-search-input').value || '').toLowerCase().trim();
    var list = el('dj-song-list');
    list.innerHTML = '';

    DATA.SONGS.forEach(function (song) {
      if (query) {
        var hay = (song.title + ' ' + song.artist + ' ' + (song.tag || '')).toLowerCase();
        if (hay.indexOf(query) === -1) return;
      }
      var isPlayed = appState.admin.playedSongIds.indexOf(song.id) !== -1;
      var btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'dj-item' + (isPlayed ? ' played' : '');
      btn.innerHTML =
        '<div class="dj-item-main">' +
          '<div class="dj-item-title">' + escapeHtml(song.title) + '</div>' +
          '<div class="dj-item-artist">' + escapeHtml(song.artist) + (song.tag ? ' · ' + escapeHtml(song.tag) : '') + '</div>' +
        '</div>' +
        '<div class="dj-item-actions">' +
          '<span class="dj-play-btn" role="button" tabindex="0" title="Reproducir en Spotify" aria-label="Reproducir ' + escapeHtml(song.title) + '">▶</span>' +
          '<span class="dj-check">' + (isPlayed ? '✓' : '') + '</span>' +
        '</div>';

      var playBtn = btn.querySelector('.dj-play-btn');
      playBtn.addEventListener('click', function (ev) {
        ev.stopPropagation();
        DirectAudioPlayer.unlockFromGesture();
        if (appState.admin.playedSongIds.indexOf(song.id) === -1) {
          appState.admin.playedSongIds.push(song.id);
        }
        appState.admin.lastDrawnSongId = song.id;
        saveAdminState();
        renderAdmin();
        SpotifyController.playSong(song);
      });

      btn.addEventListener('click', function () {
        var idx = appState.admin.playedSongIds.indexOf(song.id);
        if (idx === -1) {
          appState.admin.playedSongIds.push(song.id);
          appState.admin.lastDrawnSongId = song.id;
          SoundFX.playTap(true);
        } else {
          appState.admin.playedSongIds.splice(idx, 1);
          SoundFX.playTap(false);
        }
        saveAdminState();
        renderAdmin();
      });
      list.appendChild(btn);
    });
  }

  function drawRandomSong() {
    DirectAudioPlayer.unlockFromGesture();
    var remaining = DATA.SONGS.filter(function (s) {
      return appState.admin.playedSongIds.indexOf(s.id) === -1;
    });
    if (!remaining.length) {
      showToast('¡Ya sonaron todas las canciones!');
      return;
    }
    var pick = remaining[Math.floor(Math.random() * remaining.length)];
    appState.admin.playedSongIds.push(pick.id);
    appState.admin.lastDrawnSongId = pick.id;
    SoundFX.playDrawTick();
    saveAdminState();
    renderAdmin();
    showToast('🎶 Sorteada: ' + pick.title);
    SpotifyController.playSong(pick);
  }

  function renderAdminPlayers() {
    var grid = el('admin-player-grid');
    grid.innerHTML = '';
    DATA.PLAYERS.forEach(function (player) {
      var btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'admin-player-chip';
      btn.innerHTML = '<span>' + escapeHtml(player.emoji + ' ' + player.name) + '</span><span style="color:var(--gold-bright);">Ver →</span>';
      btn.addEventListener('click', function () {
        openInspectorModal(player);
      });
      grid.appendChild(btn);
    });
  }

  function openInspectorModal(player) {
    var cardSongs = generateCard(appState.round, player.id, DATA);
    var playedSet = new Set(appState.admin.playedSongIds);
    el('inspector-title').textContent = player.emoji + ' Cartón de ' + player.name;
    el('inspector-sub').textContent = 'Ronda ' + appState.round + ' · En verde las canciones marcadas en el DJ.';

    var grid = el('inspector-grid');
    grid.innerHTML = '';
    cardSongs.forEach(function (song, idx) {
      var ok = playedSet.has(song.id);
      var cell = document.createElement('div');
      cell.className = 'inspector-cell' + (ok ? ' played' : '');
      cell.innerHTML =
        '<div style="font-size:0.65rem;color:var(--text-muted);margin-bottom:3px;">Fila ' + (Math.floor(idx / 3) + 1) + '</div>' +
        '<div class="inspector-cell-title">' + escapeHtml(song.title) + '</div>' +
        '<div class="inspector-cell-artist">' + escapeHtml(song.artist) + '</div>';
      grid.appendChild(cell);
    });

    el('inspector-open-link').href = buildShareUrl({ u: player.id });
    el('inspector-modal').classList.remove('hidden');
  }

  function openShareModal() {
    el('share-player-url').value = buildShareUrl();
    el('share-admin-url').value = buildShareUrl({ admin: '1' });
    el('share-topic-value').value = activeTopic;
    el('share-modal').classList.remove('hidden');
  }

  function copyInputValue(inputId) {
    var input = el(inputId);
    if (!input) return;
    var val = input.value;
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(val).then(function () {
        showToast('✓ Link copiado');
      }).catch(function () {
        input.select();
        document.execCommand('copy');
        showToast('✓ Link copiado');
      });
    } else {
      input.select();
      document.execCommand('copy');
      showToast('✓ Link copiado');
    }
  }

  /* ========================================================================
   * 10. EVENT WIRING & BOOTSTRAP
   * ======================================================================== */

  function bindEvents() {
    // Welcome custom player
    el('custom-player-form').addEventListener('submit', function (ev) {
      ev.preventDefault();
      var name = (el('custom-player-input').value || '').trim();
      if (!name) return;
      selectPlayer({ id: slugify(name), name: name, emoji: '🎤' });
      el('custom-player-input').value = '';
    });

    // Player topbar
    el('btn-back-welcome').addEventListener('click', function () {
      setView('welcome');
    });

    el('btn-player-sound').addEventListener('click', function () {
      SoundFX.toggleMute();
      updateSoundButtons();
    });

    el('btn-accept-new-round').addEventListener('click', function () {
      if (appState.pendingRound && appState.pendingRound > appState.round) {
        appState.round = appState.pendingRound;
        appState.pendingRound = null;
        saveAdminState();
        el('player-delivery-box').classList.add('hidden');
        el('btn-replay-celebration').classList.add('hidden');
        renderPlayerCard();
        showToast('🎉 Cartón actualizado para la Ronda ' + appState.round);
      }
    });

    el('btn-clear-marks').addEventListener('click', function () {
      if (!appState.player) return;
      if (!confirm('¿Limpiar todas las marcas de tu cartón actual?')) return;
      savePlayerCardState(appState.round, appState.player.id, {
        marked: [],
        notifiedRows: [],
        notifiedBingo: false
      });
      el('btn-replay-celebration').classList.add('hidden');
      renderPlayerCard();
    });

    el('btn-replay-celebration').addEventListener('click', function () {
      if (!appState.lastCelebration) {
        if (!appState.player) return;
        var pState = loadPlayerCardState(appState.round, appState.player.id);
        var cardSongs = generateCard(appState.round, appState.player.id, DATA);
        var ev = evaluateBoard(pState.marked, DATA.GRID_ROWS, DATA.GRID_COLS);
        if (ev.hasBingo) {
          appState.lastCelebration = { type: 'BINGO', songs: cardSongs, rowIndex: null };
        } else if (ev.completedRows.length > 0) {
          var r = ev.completedRows[0];
          appState.lastCelebration = { type: 'LINEA', songs: cardSongs.slice(r * 3, r * 3 + 3), rowIndex: r };
        } else {
          return;
        }
      }
      var c = appState.lastCelebration;
      if (c.type === 'BINGO') {
        SoundFX.playBingo();
        FXEngine.playBingo();
      } else {
        SoundFX.playLinea();
        FXEngine.playLinea();
      }
      openCelebrationModal(c.type, c.songs, c.rowIndex, 'replay');
    });

    el('btn-retry-notify').addEventListener('click', function () {
      if (appState.lastFailedNotify) {
        sendWinNotification(appState.lastFailedNotify.payload, appState.lastFailedNotify.meta);
      }
    });

    // Celebration modal
    el('btn-celeb-close').addEventListener('click', function () {
      el('celebration-modal').classList.add('hidden');
    });
    el('btn-celeb-more-fx').addEventListener('click', function () {
      SoundFX.playBingo();
      FXEngine.playBingo();
    });

    // Admin topbar & actions
    el('btn-admin-back').addEventListener('click', function () {
      setView('welcome');
    });
    el('btn-admin-sound').addEventListener('click', function () {
      SoundFX.toggleMute();
      updateSoundButtons();
    });
    el('btn-admin-share').addEventListener('click', openShareModal);

    el('btn-admin-tv').addEventListener('click', function () {
      appState.tvMode = true;
      el('tv-kicker').textContent = 'Ronda ' + appState.round + ' · En vivo';
      el('tv-overlay').classList.remove('hidden');
      renderAdmin();
    });
    el('btn-tv-close').addEventListener('click', function () {
      appState.tvMode = false;
      el('tv-overlay').classList.add('hidden');
    });
    el('btn-tv-fireworks').addEventListener('click', function () {
      SoundFX.playBingo();
      FXEngine.playBingo();
    });

    el('btn-admin-alert-fireworks').addEventListener('click', function () {
      SoundFX.playBingo();
      FXEngine.playBingo();
    });
    el('btn-admin-alert-dismiss').addEventListener('click', function () {
      el('admin-live-alert').classList.add('hidden');
    });

    var testLineaIdx = 0;
    var testBingoIdx = 0;

    el('btn-test-linea').addEventListener('click', function () {
      var p = DATA.PLAYERS[testLineaIdx % DATA.PLAYERS.length] || { id: 'prueba', name: 'Prueba', emoji: '✨' };
      testLineaIdx++;
      var sampleSongs = DATA.SONGS.slice(0, 3).map(function (s) {
        return { id: s.id, title: s.title, artist: s.artist };
      });
      var ev = {
        eventId: makeEventId('LINEA', appState.round, p.id + '-test-' + testLineaIdx, testLineaIdx % 3),
        type: 'LINEA',
        round: appState.round,
        playerId: p.id,
        playerName: p.name,
        playerEmoji: p.emoji,
        rowIndex: testLineaIdx % 3,
        songs: sampleSongs,
        ts: Date.now()
      };
      onIncomingSyncEvent(ev);
    });

    el('btn-test-bingo').addEventListener('click', function () {
      var p = DATA.PLAYERS[testBingoIdx % DATA.PLAYERS.length] || { id: 'prueba', name: 'Prueba', emoji: '🎆' };
      testBingoIdx++;
      var sampleSongs = DATA.SONGS.slice(0, 9).map(function (s) {
        return { id: s.id, title: s.title, artist: s.artist };
      });
      var ev = {
        eventId: makeEventId('BINGO', appState.round, p.id + '-test-' + testBingoIdx, 'all'),
        type: 'BINGO',
        round: appState.round,
        playerId: p.id,
        playerName: p.name,
        playerEmoji: p.emoji,
        rowIndex: null,
        songs: sampleSongs,
        ts: Date.now()
      };
      onIncomingSyncEvent(ev);
    });

    el('btn-admin-refresh').addEventListener('click', function () {
      SyncEngine.pollOnce().then(function () {
        showToast('✓ Avisos actualizados');
      });
    });

    el('btn-clear-feed').addEventListener('click', function () {
      if (!confirm('¿Limpiar la lista de avisos guardados en el panel?')) return;
      appState.admin.events = [];
      appState.admin.verifiedIds = [];
      appState.admin.dismissedIds = [];
      appState.admin.clearedBeforeTs = Date.now();
      saveAdminState();
      el('admin-live-alert').classList.add('hidden');
      renderAdmin();
    });

    el('btn-reset-all').addEventListener('click', function () {
      if (!confirm('¿Resetear TODO el bingo de cero? Se vuelve a Ronda 1 y se borran todas las métricas, podios, avisos, canciones sonadas y cartones (tu conexión de Spotify se mantiene).')) return;
      var now = Date.now();
      appState.round = Number(DATA.DEFAULT_ROUND) || 1;
      appState.pendingRound = null;
      appState.lastCelebration = null;
      appState.lastFailedNotify = null;
      testLineaIdx = 0;
      testBingoIdx = 0;
      appState.admin.playedSongIds = [];
      appState.admin.lastDrawnSongId = null;
      appState.admin.events = [];
      appState.admin.verifiedIds = [];
      appState.admin.dismissedIds = [];
      appState.admin.clearedBeforeTs = now;
      appState.admin.lastResetAt = now;
      clearLocalPlayerCards();
      DirectAudioPlayer.stop();
      SpotifyController.hideEmbed();
      saveAdminState();
      el('admin-live-alert').classList.add('hidden');
      el('tv-kicker').textContent = 'Ronda ' + appState.round + ' · En vivo';
      el('tv-main-title').textContent = 'Que suene la música';
      el('tv-sub').textContent = '3 en fila horizontal para Línea · 9 canciones para Bingo';
      SyncEngine.publish({
        type: 'RESET_ALL',
        round: appState.round,
        resetAt: now,
        ts: now
      });
      renderAdmin();
      showToast('✓ Bingo y métricas reseteados de cero (Ronda 1)');
    });

    el('btn-new-round').addEventListener('click', function () {
      var nextRound = appState.round + 1;
      if (!confirm('¿Iniciar la Ronda ' + nextRound + '? Se generarán cartones nuevos para todos los invitados.')) return;
      appState.round = nextRound;
      appState.admin.playedSongIds = [];
      appState.admin.lastDrawnSongId = null;
      saveAdminState();
      el('admin-live-alert').classList.add('hidden');
      SyncEngine.publish({
        type: 'NEW_ROUND',
        round: nextRound,
        ts: Date.now()
      }, {
        title: 'Nueva Ronda ' + nextRound,
        priority: '3',
        tags: 'repeat'
      });
      renderAdmin();
      showToast('🎉 Ronda ' + nextRound + ' iniciada y avisada en vivo');
    });

    el('btn-draw-song').addEventListener('click', drawRandomSong);
    el('btn-reset-songs').addEventListener('click', function () {
      if (!confirm('¿Desmarcar todas las canciones sonadas del DJ?')) return;
      appState.admin.playedSongIds = [];
      appState.admin.lastDrawnSongId = null;
      saveAdminState();
      renderAdmin();
    });
    el('dj-search-input').addEventListener('input', renderDJList);

    // Inspector modal
    el('btn-inspector-close').addEventListener('click', function () {
      el('inspector-modal').classList.add('hidden');
    });
    el('btn-inspector-done').addEventListener('click', function () {
      el('inspector-modal').classList.add('hidden');
    });

    // Share modal
    el('btn-share-close').addEventListener('click', function () {
      el('share-modal').classList.add('hidden');
    });
    el('btn-share-done').addEventListener('click', function () {
      el('share-modal').classList.add('hidden');
    });
    el('btn-copy-player-url').addEventListener('click', function () {
      copyInputValue('share-player-url');
    });
    el('btn-copy-admin-url').addEventListener('click', function () {
      copyInputValue('share-admin-url');
    });

    // Spotify Connect controls & modal
    el('btn-admin-spotify').addEventListener('click', function () {
      SpotifyController.openModal();
    });
    el('btn-spotify-close').addEventListener('click', function () {
      el('spotify-modal').classList.add('hidden');
    });
    el('btn-spotify-done').addEventListener('click', function () {
      el('spotify-modal').classList.add('hidden');
    });
    el('btn-copy-spotify-redirect').addEventListener('click', function () {
      copyInputValue('spotify-redirect-url');
    });
    el('spotify-form').addEventListener('submit', function (ev) {
      ev.preventDefault();
      SpotifyController.startLogin(el('spotify-client-id-input').value);
    });
    el('btn-spotify-disconnect').addEventListener('click', function () {
      SpotifyController.disconnect();
    });
    el('btn-spotify-refresh-devices').addEventListener('click', function () {
      SpotifyController.refreshDevices(false);
    });
    el('btn-spotify-toggle').addEventListener('click', function () {
      SpotifyController.togglePlayPause();
    });
    el('spotify-device-select').addEventListener('change', function (ev) {
      SpotifyController.selectedDeviceId = ev.target.value || '';
    });
    el('btn-audio-toggle').addEventListener('click', function () {
      DirectAudioPlayer.togglePlayPause();
    });
    el('btn-audio-loop').addEventListener('click', function () {
      DirectAudioPlayer.toggleLoop();
    });
    el('audio-progress-bar').addEventListener('click', function (ev) {
      var rect = ev.currentTarget.getBoundingClientRect();
      if (rect.width > 0) {
        DirectAudioPlayer.seekToRatio((ev.clientX - rect.left) / rect.width);
      }
    });
    el('spotify-volume').addEventListener('input', function (ev) {
      DirectAudioPlayer.setVolume(ev.target.value);
      SpotifyController.setVolume(ev.target.value);
    });

    // Cerrar modales al tocar el fondo oscuro
    ['celebration-modal', 'inspector-modal', 'share-modal', 'spotify-modal'].forEach(function (modalId) {
      var backdrop = el(modalId);
      if (!backdrop) return;
      backdrop.addEventListener('click', function (ev) {
        if (ev.target === backdrop) {
          backdrop.classList.add('hidden');
        }
      });
    });

    // Tecla Escape para cerrar cualquier modal o el Modo Pantalla
    document.addEventListener('keydown', function (ev) {
      if (ev.key !== 'Escape') return;
      var modalIds = ['celebration-modal', 'inspector-modal', 'share-modal', 'spotify-modal'];
      for (var i = 0; i < modalIds.length; i++) {
        var m = el(modalIds[i]);
        if (m && !m.classList.contains('hidden')) {
          m.classList.add('hidden');
          return;
        }
      }
      if (appState.tvMode) {
        appState.tvMode = false;
        el('tv-overlay').classList.add('hidden');
      }
    });
  }

  function startCountdownTicker() {
    var targetYear = Number(DATA.YEAR_TO) || 2027;
    var targetMs = new Date(targetYear, 0, 1, 0, 0, 0).getTime();
    function pad2(n) { return n < 10 ? '0' + n : String(n); }
    function update() {
      var diff = targetMs - Date.now();
      var text;
      if (diff <= 0) {
        text = '¡Feliz ' + targetYear + '! 🥂';
      } else {
        var totalSec = Math.floor(diff / 1000);
        var days = Math.floor(totalSec / 86400);
        var hrs = Math.floor((totalSec % 86400) / 3600);
        var mins = Math.floor((totalSec % 3600) / 60);
        var secs = totalSec % 60;
        text = targetYear + ' en ' + (days > 0 ? days + 'd ' : '') + pad2(hrs) + 'h ' + pad2(mins) + 'm ' + pad2(secs) + 's';
      }
      var w = el('welcome-countdown');
      var t = el('tv-countdown');
      if (w) w.textContent = text;
      if (t) t.textContent = text;
    }
    update();
    setInterval(update, 1000);
  }

  function bindGlassLight() {
    document.addEventListener('pointermove', function (ev) {
      if (ev.pointerType === 'touch') return;
      var target = ev.target && ev.target.closest ? ev.target.closest('.song-cell, .player-btn') : null;
      if (!target) return;
      var rect = target.getBoundingClientRect();
      var x = ev.clientX - rect.left;
      var y = ev.clientY - rect.top;
      target.style.setProperty('--gx', x + 'px');
      target.style.setProperty('--gy', y + 'px');
    }, { passive: true });
  }

  function bootstrap() {
    loadAdminState();
    SoundFX.loadPref();
    updateSoundButtons();
    DirectAudioPlayer.init();
    AmbientFX.init();
    FXEngine.init();
    bindGlassLight();
    startCountdownTicker();
    bindEvents();

    SyncEngine.init(activeTopic, onIncomingSyncEvent, updateSyncBadges);

    SpotifyController.handleCallbackIfPresent().then(function (handledSpotify) {
      SpotifyController.init();

      if (handledSpotify || params.get('admin') === '1') {
        appState.isAdminUnlocked = true;
        setView('admin');
        return;
      }

      var userParam = params.get('u');
      if (userParam) {
        var targetId = slugify(userParam);
        var found = null;
        for (var i = 0; i < DATA.PLAYERS.length; i++) {
          if (slugify(DATA.PLAYERS[i].id) === targetId || slugify(DATA.PLAYERS[i].name) === targetId) {
            found = DATA.PLAYERS[i];
            break;
          }
        }
        if (found) {
          selectPlayer(found);
          return;
        }
        selectPlayer({ id: targetId, name: userParam, emoji: '🎤' });
        return;
      }

      setView('welcome');
    });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', bootstrap);
  } else {
    bootstrap();
  }
})(typeof window !== 'undefined' ? window : globalThis);
