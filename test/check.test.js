import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { check, serve } from '../index.js';

const pages = fileURLToPath(new URL('./pages', import.meta.url));
// busyAt over 1: a shared CI machine must not turn a failure under test into a skip.
const base = { gpu: false };
const play = (cases, extra = {}, config = {}) => check(pages, { ...base, ...extra, config: { busyAt: 2, cases: [].concat(cases), ...config } });
const failed = (r) => r.results.filter((x) => x.verdict === 'fail').map((x) => `${x.case}: ${x.what}`);

test('a game that works passes, step by step', async () => {
  const r = await play([
    { name: 'play', until: { screen: 'title' }, steps: [
      { audio: 'silent' }, { canvas: 'covers' },
      { drag: 'card', to: [300, 220], until: { card: [280, 200, 40, 40], dropped: false } },
      { drag: [300, 220], to: 'slot', until: { dropped: true } },
      { press: 'start', until: { screen: 'game' } }, { audio: 'plays' },
      { pad: 'a', until: { pad: 'a', padConnected: true } },
      { key: 'Escape', until: { screen: 'paused' } }, { reload: true, until: { screen: 'title', visits: 2 } }],
    expect: [{ key: 'fps', ge: 30 }] },
    { name: 'phone', iphone: true, standalone: true, width: 390, height: 844, safeArea: [0, 47, 0, 34],
      until: { inset: 47, standalone: true }, steps: [
        { fingers: 'start', points: [{ at: 'start', dy: 200, id: 1 }, { xy: [20, 300], id: 2 }], until: { fingers: 2 } },
        { fingers: 'end', points: [], until: { fingers: 0 } },
        { touch: 'start', until: { screen: 'game' } }] },
  ]);
  assert.deepEqual(failed(r), []);
  assert.equal(r.status, 'passed');
});

const FAULTS = [
  ['error', {}, /no errors on the console/],
  ['missing', {}, /every file/],
  ['badjson', {}, /no errors on the console/],
  ['nostatus', { timeout: 500 }, /printed a status/],
  ['letterbox', { steps: [{ canvas: 'covers' }] }, /covers the page/],
  ['dead', { steps: [{ press: 'start', until: { screen: 'game' }, timeout: 500 }] }, /pressing start/],
  ['mute', { steps: [{ press: 'start' }, { audio: 'plays', timeout: 300, tries: 2 }] }, /sound reaches/],
  ['none', { steps: [{ press: 'nowhere' }] }, /nowhere is on the screen/],
];
for (const [fault, more, want] of FAULTS) {
  test(`it notices: ${fault}`, async () => {
    const r = await play({ name: 'c', query: `fault=${fault}`, ...more });
    const f = failed(r);
    assert.equal(f.length, 1, f.join('\n'));
    assert.match(f[0], want);
    assert.equal(r.status, 'failed');
  });
}

test('a warning is a note, not a failure', async () => {
  const lines = [];
  const r = await play({ name: 'c', query: 'fault=warning' }, { log: (l) => lines.push(l) });
  assert.deepEqual(failed(r), []);
  assert.ok(lines.some((l) => /note: WARNING: only a warning/.test(l)));
});

test('an engine that never starts fails the boot check', async () => {
  const r = await check(pages, { ...base, bootOnly: true, config: { query: 'fault=noboot', bootTimeout: 500 } });
  assert.deepEqual(failed(r), ['boot: the engine starts']);
});

test('a slow frame rate fails on a quiet machine, and is not judged on a busy one', async () => {
  const slow = { name: 'c', query: 'fps=5', expect: [{ key: 'fps', ge: 30 }] };
  assert.equal((await play(slow)).status, 'failed');
  const r = await play(slow, {}, { busyAt: 0, quietWait: 0 });
  assert.equal(r.status, 'skipped');
  assert.equal(r.skipped, 1);   // it was run twice and counted once
});

test('silence on a busy machine: not judged if a sound was started, a failure if none was', async () => {
  const mute = (query, steps) => play({ name: 'c', query, steps: [...steps, { audio: 'plays', timeout: 300, tries: 1 }] }, {}, { busyAt: 0, quietWait: 0 });
  assert.equal((await mute('fault=mute', [{ press: 'start' }])).status, 'skipped');
  assert.equal((await mute('', [])).status, 'failed');
});

test('files that did not arrive are asked for once more', async () => {
  let drops = 0;
  const onRequest = (req) => { if (drops++ < 1) { req.socket.destroy(); return true; } return false; };
  const lines = [];
  const r = await check(pages, { ...base, bootOnly: true, onRequest, log: (l) => lines.push(l) });
  assert.equal(r.status, 'passed', failed(r).join());
  assert.ok(drops > 1);
});

test('screenshots, logs and the last status are saved', async () => {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'gwc-'));
  await play({ name: 'c', steps: [{ shot: '_a' }] }, { out });
  assert.deepEqual(fs.readdirSync(out).sort(), ['boot.json', 'boot.log', 'boot.png', 'c.json', 'c.log', 'c_a.png']);
  fs.rmSync(out, { recursive: true });
});

test('the server stays inside its folder and says what was missing', async () => {
  const s = await serve(path.join(pages));
  const raw = (p) => new Promise((ok) => http.get({ port: new URL(s.url).port, host: '127.0.0.1', path: p }, (r) => { r.resume(); ok(r.statusCode); }));
  assert.equal(await raw('/'), 200);
  assert.equal(await raw('/..%2fcheck.test.js'), 403);
  assert.equal(await raw('/%E0%A4%A'), 400);
  assert.equal(await raw('/gone.wasm'), 404);
  assert.deepEqual(s.missing, ['gone.wasm']);
  await s.close();
});

test('the command: help runs nothing, a wrong folder is exit 2', () => {
  const run = (...a) => spawnSync(process.execPath, [fileURLToPath(new URL('../bin/godot-web-check.js', import.meta.url)), ...a], { encoding: 'utf8' });
  assert.equal(run('--help').status, 0);
  assert.equal(run().status, 2);
  assert.match(run('no-such-folder').stderr, /no index.html/);
  assert.equal(run('no-such-folder').status, 2);
  assert.equal(run('x', '--caes', 'y').status, 2);
});
