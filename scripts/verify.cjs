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
});

// 8. ntfy.sh CORS simple request safety check (no custom headers on POST)
check('SyncEngine publica sin custom HTTP headers en ntfy.sh', () => {
  const appJs = fs.readFileSync(path.join(ROOT, 'app.js'), 'utf8');
  const postBlock = appJs.match(/fetch\(url,\s*\{[\s\S]*?\}\)/);
  assert.ok(postBlock, 'No se encontró fetch POST en app.js');
  assert.ok(!/headers\s*:/i.test(postBlock[0]), 'El POST a ntfy.sh no debe incluir headers personalizados');
});

if (!process.exitCode) {
  console.log('\nTodas las verificaciones pasaron (' + passed + '/8).');
}
