#!/usr/bin/env node
'use strict';

const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
const DATA = require(path.join(ROOT, 'data.js'));
const Engine = require(path.join(ROOT, 'app.js'));

let passed = 0;
function check(name, fn) {
  try {
    fn();
    console.log('✓ ' + name);
    passed++;
  } catch (err) {
    console.error('✗ ' + name);
    console.error('  ' + err.message);
    process.exitCode = 1;
  }
}

// 1. Syntax check with node --check
check('Sintaxis JS válida (data.js y app.js)', () => {
  execFileSync(process.execPath, ['--check', path.join(ROOT, 'data.js')]);
  execFileSync(process.execPath, ['--check', path.join(ROOT, 'app.js')]);
});

// 2. Schema checks
check('Esquema BINGO_DATA válido (jugadores y canciones únicos)', () => {
  assert.ok(DATA.GRID_ROWS === 3 && DATA.GRID_COLS === 3, 'La grilla base debe ser 3x3');
  const total = DATA.GRID_ROWS * DATA.GRID_COLS;
  assert.ok(Array.isArray(DATA.SONGS) && DATA.SONGS.length >= total, 'No hay suficientes canciones para el cartón');
  assert.ok(Array.isArray(DATA.PLAYERS) && DATA.PLAYERS.length >= 2, 'Se necesitan al menos 2 invitados');

  const songIds = new Set(DATA.SONGS.map(s => s.id));
  assert.equal(songIds.size, DATA.SONGS.length, 'Hay IDs de canción duplicados');

  const playerIds = new Set(DATA.PLAYERS.map(p => p.id));
  assert.equal(playerIds.size, DATA.PLAYERS.length, 'Hay IDs de invitados duplicados');
  assert.ok(String(DATA.ADMIN_PIN || '').length > 0, 'Falta ADMIN_PIN');
  assert.ok(String(DATA.SYNC_TOPIC || '').length >= 10, 'SYNC_TOPIC demasiado corto');
});

// 3. Deterministic card generation
check('generateCard determinístico, sin duplicados y único por jugador/ronda', () => {
  const c1a = Engine.generateCard(1, 'federico', DATA);
  const c1b = Engine.generateCard(1, 'federico', DATA);
  assert.equal(c1a.length, 9);
  assert.deepEqual(c1a.map(s => s.id), c1b.map(s => s.id), 'El mismo jugador/ronda debe recibir el mismo cartón');
  assert.equal(new Set(c1a.map(s => s.id)).size, 9, 'El cartón no puede repetir canciones');

  const cOther = Engine.generateCard(1, 'maite', DATA);
  assert.notDeepEqual(c1a.map(s => s.id), cOther.map(s => s.id), 'Jugadores distintos deben recibir cartones distintos');

  const cRound2 = Engine.generateCard(2, 'federico', DATA);
  assert.notDeepEqual(c1a.map(s => s.id), cRound2.map(s => s.id), 'Rondas distintas deben variar el cartón');
});

// 4. Horizontal-only Línea detection
check('evaluateBoard detecta las 3 filas horizontales como LÍNEA', () => {
  const r0 = Engine.evaluateBoard([0, 1, 2], 3, 3);
  assert.equal(r0.hasLinea, true);
  assert.deepEqual(r0.completedRows, [0]);
  assert.equal(r0.hasBingo, false);

  const r1 = Engine.evaluateBoard([3, 4, 5], 3, 3);
  assert.equal(r1.hasLinea, true);
  assert.deepEqual(r1.completedRows, [1]);

  const r2 = Engine.evaluateBoard([6, 7, 8], 3, 3);
  assert.equal(r2.hasLinea, true);
  assert.deepEqual(r2.completedRows, [2]);
});

// 5. Reject vertical and diagonal-only lines
check('evaluateBoard NO cuenta columnas verticales ni diagonales como LÍNEA', () => {
  for (const combo of [
    [0, 3, 6],
    [1, 4, 7],
    [2, 5, 8],
    [0, 4, 8],
    [2, 4, 6]
  ]) {
    const res = Engine.evaluateBoard(combo, 3, 3);
    assert.equal(res.hasLinea, false, 'El combo ' + JSON.stringify(combo) + ' no debe disparar LÍNEA');
    assert.deepEqual(res.completedRows, []);
    assert.equal(res.hasBingo, false);
  }
});

// 6. Full Bingo detection
check('evaluateBoard detecta BINGO con los 9 casilleros marcados', () => {
  const partial = Engine.evaluateBoard([0, 1, 2, 3, 4, 5, 6, 7], 3, 3);
  assert.equal(partial.hasLinea, true);
  assert.equal(partial.hasBingo, false);

  const full = Engine.evaluateBoard([0, 1, 2, 3, 4, 5, 6, 7, 8], 3, 3);
  assert.equal(full.hasLinea, true);
  assert.deepEqual(full.completedRows, [0, 1, 2]);
  assert.equal(full.hasBingo, true);
});

// 7. DOM ID consistency check
check('Consistencia de IDs DOM entre app.js e index.html', () => {
  const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  const appJs = fs.readFileSync(path.join(ROOT, 'app.js'), 'utf8');

  const htmlIds = new Set();
  const idRegex = /\bid="([^"]+)"/g;
  let m;
  while ((m = idRegex.exec(html)) !== null) {
    htmlIds.add(m[1]);
  }

  const refRegex = /\bel\('([^']+)'\)/g;
  const missing = [];
  const checked = new Set();
  while ((m = refRegex.exec(appJs)) !== null) {
    const id = m[1];
    if (checked.has(id)) continue;
    checked.add(id);
    if (!htmlIds.has(id)) missing.push(id);
  }
  assert.equal(missing.length, 0, 'IDs referenciados en app.js ausentes en index.html: ' + missing.join(', '));
  assert.ok(!htmlIds.has('btn-open-admin') && !htmlIds.has('btn-player-admin') && !htmlIds.has('pin-modal'), 'No debe haber botones ni modal de Admin visibles para los invitados');
  assert.ok(htmlIds.has('btn-reset-all'), 'Falta el botón btn-reset-all en el Panel Admin');
});

// 8. MQTT 3.1.1 binary codec tests (multi-byte length, UTF-8 accents/emojis, retain, QoS 1, concat & split frames)
check('Codec MQTT 3.1.1 (_mqtt) codifica/decodifica payloads largos, UTF-8, QoS 1 y frames partidos', () => {
  const mqtt = Engine._mqtt;
  assert.ok(mqtt, 'Falta BingoEngine._mqtt');

  // Remaining length encoding boundaries (127 -> 1 byte, 128 -> 2 bytes, 16384 -> 3 bytes)
  assert.deepEqual(mqtt.encodeRemainingLength(127), [127]);
  assert.deepEqual(mqtt.encodeRemainingLength(128), [0x80, 0x01]);
  assert.deepEqual(mqtt.encodeRemainingLength(16384), [0x80, 0x80, 0x01]);

  // Realistic 9-song Bingo payload (> 500 bytes, Spanish accents & emojis)
  const payloadObj = {
    eventId: 'BINGO-1-sofia-all-test123',
    type: 'BINGO',
    round: 1,
    playerId: 'sofia',
    playerName: 'Sofía',
    playerEmoji: '🎆✨',
    songs: Array.from({ length: 9 }, (_, i) => ({
      id: 's0' + (i + 1),
      title: 'Canción de Fin de Año Nº ' + (i + 1) + ' — ¡Celebración!',
      artist: 'Orquesta Año Nuevo 2027 🥂'
    })),
    ts: 1798595000000
  };
  const payloadStr = JSON.stringify(payloadObj);
  assert.ok(Buffer.byteLength(payloadStr, 'utf8') > 500, 'El payload de prueba debe superar los 500 bytes');

  const topic = 'bingo-fin-de-ano/test-sala/ev/BINGO-1-sofia-all-test123';
  const pubPkt = mqtt.buildPublishPacket(topic, payloadStr, 42, { qos: 1, retain: true });
  const roundTrip = mqtt.parseMqttPackets(pubPkt);
  assert.equal(roundTrip.packets.length, 1);
  assert.equal(roundTrip.remainder.length, 0);
  const msg = roundTrip.packets[0];
  assert.equal(msg.type, 'PUBLISH');
  assert.equal(msg.topic, topic);
  assert.equal(msg.qos, 1);
  assert.equal(msg.retain, true);
  assert.equal(msg.packetId, 42);
  assert.deepEqual(JSON.parse(msg.payload), payloadObj);

  // Concatenated packets: CONNACK + PUBLISH + PUBACK
  const connack = new Uint8Array([0x20, 0x02, 0x00, 0x00]);
  const puback = mqtt.buildPubackPacket(42);
  const combined = new Uint8Array(connack.length + pubPkt.length + puback.length);
  combined.set(connack, 0);
  combined.set(pubPkt, connack.length);
  combined.set(puback, connack.length + pubPkt.length);

  const parsedMulti = mqtt.parseMqttPackets(combined);
  assert.equal(parsedMulti.packets.length, 3);
  assert.equal(parsedMulti.packets[0].type, 'CONNACK');
  assert.equal(parsedMulti.packets[0].returnCode, 0);
  assert.equal(parsedMulti.packets[1].type, 'PUBLISH');
  assert.equal(parsedMulti.packets[2].type, 'PUBACK');
  assert.equal(parsedMulti.packets[2].packetId, 42);
  assert.equal(parsedMulti.remainder.length, 0);

  // Fragmented frame handling
  const splitAt = connack.length + 17;
  const part1 = combined.subarray(0, splitAt);
  const part2 = combined.subarray(splitAt);
  const p1 = mqtt.parseMqttPackets(part1);
  assert.equal(p1.packets.length, 1);
  assert.equal(p1.packets[0].type, 'CONNACK');
  assert.equal(p1.remainder.length, 17);

  const reassembled = new Uint8Array(p1.remainder.length + part2.length);
  reassembled.set(p1.remainder, 0);
  reassembled.set(part2, p1.remainder.length);
  const p2 = mqtt.parseMqttPackets(reassembled);
  assert.equal(p2.packets.length, 2);
  assert.equal(p2.packets[0].type, 'PUBLISH');
  assert.equal(p2.packets[1].type, 'PUBACK');
  assert.equal(p2.remainder.length, 0);
});

// 9. Ordered winner rankings (1.º, 2.º, 3.º, 4.º...)
check('computeRankings y formatRank ordenan ganadores (1.º, 2.º, 3.º…), dedup por jugador y promueven al descartar', () => {
  assert.equal(Engine.formatRank(1).medal, '🥇');
  assert.equal(Engine.formatRank(1).short, '1.º');
  assert.equal(Engine.formatRank(2).medal, '🥈');
  assert.equal(Engine.formatRank(3).medal, '🥉');
  assert.equal(Engine.formatRank(4).medal, '🏅');
  assert.equal(Engine.formatRank(4).short, '4.º');

  const events = [
    // Out of order timestamps + secondary line + other round + separate Bingo ranking
    { eventId: 'l-3', type: 'LINEA', round: 1, playerId: 'sofia', playerName: 'Sofía', ts: 3000 },
    { eventId: 'l-1', type: 'LINEA', round: 1, playerId: 'fede', playerName: 'Federico', ts: 1000 },
    { eventId: 'l-1b', type: 'LINEA', round: 1, playerId: 'fede', playerName: 'Federico', ts: 1500 }, // secondary line
    { eventId: 'l-2', type: 'LINEA', round: 1, playerId: 'maite', playerName: 'Maite', ts: 2000 },
    { eventId: 'l-4', type: 'LINEA', round: 1, playerId: 'lucas', playerName: 'Lucas', ts: 4000 },
    { eventId: 'l-r2', type: 'LINEA', round: 2, playerId: 'mateo', playerName: 'Mateo', ts: 500 }, // other round
    { eventId: 'b-2', type: 'BINGO', round: 1, playerId: 'maite', playerName: 'Maite', ts: 9000 },
    { eventId: 'b-1', type: 'BINGO', round: 1, playerId: 'lucas', playerName: 'Lucas', ts: 8000 }
  ];

  const r1 = Engine.computeRankings(events, 1, []);
  assert.deepEqual(r1.lineaWinners.map(w => [w.rank, w.event.playerId]), [
    [1, 'fede'],
    [2, 'maite'],
    [3, 'sofia'],
    [4, 'lucas']
  ]);
  assert.equal(r1.rankByEventId['l-1b'].isSecondary, true);
  assert.equal(r1.rankByEventId['l-1b'].rank, null);
  assert.equal(r1.rankByEventId['l-r2'], undefined);

  assert.deepEqual(r1.bingoWinners.map(w => [w.rank, w.event.playerId]), [
    [1, 'lucas'],
    [2, 'maite']
  ]);

  // Dismiss 1st place in Línea -> automatic rank promotion
  const rAfterDismiss = Engine.computeRankings(events, 1, ['l-1']);
  assert.deepEqual(rAfterDismiss.lineaWinners.map(w => [w.rank, w.event.playerId]), [
    [1, 'fede'], // promoted via l-1b? Wait: l-1b is still valid for fede!
    [2, 'maite'],
    [3, 'sofia'],
    [4, 'lucas']
  ]);

  // Dismiss both of fede's lines -> Maite becomes 1st, Sofía 2nd, Lucas 3rd
  const rPromote = Engine.computeRankings(events, 1, ['l-1', 'l-1b']);
  assert.deepEqual(rPromote.lineaWinners.map(w => [w.rank, w.event.playerId]), [
    [1, 'maite'],
    [2, 'sofia'],
    [3, 'lucas']
  ]);
});

// 10. Exact 40-song playlist & Spotify helpers
check('Playlist exacta de 40 canciones y helpers Spotify Connect (_spotify)', () => {
  assert.equal(DATA.SONGS.length, 40, 'SONGS debe contener exactamente las 40 canciones confirmadas');
  assert.ok(Engine._spotify, 'Falta BingoEngine._spotify');

  const q1 = Engine._spotify.buildSearchQuery({ title: 'Mi enfermedad', artist: 'Fabiana Cantilo / Los Rodríguez' });
  assert.equal(q1, 'Mi enfermedad Fabiana Cantilo');

  const q2 = Engine._spotify.buildSearchQuery({ title: 'La pollera amarilla', artist: 'Gladys "La Bomba Tucumana"' });
  assert.equal(q2, 'La pollera amarilla Gladys La Bomba Tucumana');

  const searchUrl = Engine._spotify.buildSpotifySearchUrl({ title: 'Brindis', artist: 'Soledad' });
  assert.equal(searchUrl, 'https://open.spotify.com/search/Brindis%20Soledad');

  const b64 = Engine._spotify.base64UrlEncode(new Uint8Array([0xfb, 0xff, 0xfe]));
  assert.equal(b64, '-__-');
});

if (!process.exitCode) {
  console.log('\nTodas las verificaciones pasaron (' + passed + '/10).');
}
