import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { get, holds, judge, problems } from '../lib/judge.js';

const s = { screen: 'game', hp: 3, 'a.b': 1, p: { x: [5, 6] }, r: [10, 20, 30, 40], none: [], off: false };

test('keys reach into objects and lists, and a key with a dot in it is found', () => {
  assert.equal(get(s, 'p.x.1'), 6);
  assert.equal(get(s, 'a.b'), 1);
  assert.equal(get(s, 'p.nope.deep'), undefined);
});

test('holds: every pair, exact or by operator', () => {
  assert.ok(holds(s, { screen: 'game', hp: { gt: 2, le: 3 } }));
  assert.ok(!holds(s, { screen: 'game', hp: 4 }));
  assert.ok(!holds(null, {}));
  assert.ok(holds(s, (v) => v.hp === 3));
});

test('numbers compare only with numbers', () => {
  assert.ok(!judge({ v: '9' }, { key: 'v', gt: 1 }).ok);
  assert.ok(!judge({}, { key: 'v', lt: 1 }).ok);
});

test('an unknown operator, or none, fails rather than passes', () => {
  assert.match(judge(s, { key: 'hp', gte: 1 }).problem, /gte/);
  assert.ok(!judge(s, { key: 'hp' }).ok);
});

test('flags, and a flag set to false asks for the opposite', () => {
  assert.ok(judge(s, { key: 'none', empty: true }).ok);
  assert.ok(judge(s, { key: 'off', truthy: false }).ok);
  assert.ok(!judge(s, { key: 'hp', truthy: false }).ok);
});

test('inside the view, and inside its safe area', () => {
  const view = { width: 40, height: 60, safeArea: [0, 25, 0, 0] };
  assert.ok(judge(s, { key: 'r', inside: true }, view).ok);
  assert.ok(!judge(s, { key: 'r', insideSafe: true }, view).ok);
  assert.ok(!judge(s, { key: 'r', inside: true }, { width: 39, height: 60 }).ok);
});

test('a config with a slip in it is refused', () => {
  const bad = (c) => problems({ cases: [c] }).join();
  assert.equal(problems({}).length, 0);
  assert.match(bad({ name: 'a', stpes: [] }), /stpes/);
  assert.match(bad({ name: 'a', steps: [{ pres: 'x' }] }), /pres/);
  assert.match(bad({ name: 'a', steps: [{ touch: 'x' }] }), /mobile/);
  assert.equal(bad({ name: 'a', steps: [{ drag: 'x', to: [1, 2] }] }), '');
  for (const s of [{ drag: 'x' }, { to: 'x' }, { drag: 'x', to: [1] }, { drag: true, to: 'x' }]) {
    assert.match(bad({ name: 'a', steps: [s] }), /"drag" and "to"/);
  }
  assert.match(bad({ name: '../a' }), /name/);
  assert.equal(bad({ name: 'a', steps: [{ pad: 'dpad-up' }] }), '');
  assert.match(bad({ name: 'a', steps: [{ pad: 'jump' }] }), /"pad" is one of a, b/);
  assert.match(problems({ cases: [{ name: 'a' }, { name: 'a' }] }).join(), /twice/);
});

test("the example's copy of the Godot helper is the one that ships", () => {
  const read = (f) => fs.readFileSync(new URL(f, import.meta.url), 'utf8');
  assert.equal(read('../example/web_status.gd'), read('../godot/web_status.gd'));
});
