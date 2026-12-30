// Judging a status against what a case wants. No browser in here.

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const number = (v) => typeof v === 'number';
const isRect = (v) => Array.isArray(v) && v.length === 4 && v.every(number);

const OPS = {
  eq: same,
  ne: (v, x) => !same(v, x),
  gt: (v, x) => number(v) && v > x,
  ge: (v, x) => number(v) && v >= x,
  lt: (v, x) => number(v) && v < x,
  le: (v, x) => number(v) && v <= x,
  match: (v, x) => typeof v === 'string' && new RegExp(x).test(v),
};

const within = ([x, y, w, h], view, [l, t, r, b]) =>
  x >= l - 0.5 && y >= t - 0.5 && x + w <= view.width - r + 0.5 && y + h <= view.height - b + 0.5;

// Each is switched on with `true`.
const FLAGS = {
  truthy: (v) => !!v,
  empty: (v) => v === undefined || v === null || v === '' || v === 0 || v === false || (Array.isArray(v) && !v.length),
  rect: isRect,
  inside: (v, view) => isRect(v) && within(v, view, [0, 0, 0, 0]),
  insideSafe: (v, view) => isRect(v) && within(v, view, view.safeArea || [0, 0, 0, 0]),
};
const NOT_OPS = new Set(['key', 'what', 'timing']);

/** The value at a dotted key: "player.hp", "list.0". A key that itself has dots in it is found first. */
export function get(status, key) {
  if (status && typeof status === 'object' && Object.hasOwn(status, key)) return status[key];
  return key.split('.').reduce((v, k) => (v === null || v === undefined ? undefined : v[k]), status);
}

const isOps = (w) => w && typeof w === 'object' && !Array.isArray(w)
  && Object.keys(w).length > 0 && Object.keys(w).every((k) => k in OPS);

/** Whether a status has everything in `want`: exact values, or objects of operators such as {"lt": 5}. */
export function holds(status, want) {
  if (!status) return false;
  if (typeof want === 'function') return !!want(status);
  return Object.entries(want).every(([key, w]) => {
    const v = get(status, key);
    return isOps(w) ? Object.entries(w).every(([op, x]) => OPS[op](v, x)) : same(v, w);
  });
}

/** One expectation. `problem` is set when the expectation itself is wrong: that fails, it never passes. */
export function judge(status, expect, view = { width: 0, height: 0 }) {
  const value = get(status || {}, expect.key);
  const ops = Object.keys(expect).filter((k) => !NOT_OPS.has(k));
  const unknown = ops.filter((k) => !(k in OPS) && !(k in FLAGS));
  if (unknown.length) return { ok: false, value, problem: `unknown operator ${unknown.map((k) => `"${k}"`).join(', ')}` };
  if (!ops.length) return { ok: false, value, problem: 'nothing to compare with' };
  const ok = ops.every((k) => (k in OPS ? OPS[k](value, expect[k]) : FLAGS[k](value, view) === (expect[k] !== false)));
  return { ok, value };
}

const PAD_BUTTONS = ['a', 'b', 'x', 'y', 'lb', 'rb', 'lt', 'rt', 'back', 'start', 'l3', 'r3',
  'dpad-up', 'dpad-down', 'dpad-left', 'dpad-right'];
const CASE_KEYS = ['name', 'query', 'width', 'height', 'mobile', 'iphone', 'userAgent', 'standalone', 'safeArea',
  'until', 'timeout', 'steps', 'expect'];
const isEnd = (v) => (typeof v === 'string' && v !== '') || (Array.isArray(v) && v.length === 2 && v.every(number));
const STEP_KEYS = ['wait', 'shot', 'click', 'tap', 'key', 'pad', 'press', 'touch', 'drag', 'to', 'fingers', 'points', 'reload',
  'until', 'timeout', 'audio', 'tries', 'again', 'canvas', 'check'];

/** What is wrong with a config, as sentences. A misspelt step would otherwise do nothing and pass. */
export function problems(config) {
  const out = [];
  const names = new Set();
  if (config.cases !== undefined && !Array.isArray(config.cases)) return ['"cases" is not a list'];
  for (const [i, c] of (config.cases || []).entries()) {
    const at = c.name || `case ${i + 1}`;
    if (!c.name || !/^[\w.-]+$/.test(c.name)) out.push(`${at}: "name" is needed, in letters, digits, dot, dash and underscore`);
    if (names.has(c.name)) out.push(`${at}: the name is used twice`);
    names.add(c.name);
    for (const k of Object.keys(c)) if (!CASE_KEYS.includes(k)) out.push(`${at}: unknown key "${k}"`);
    for (const [n, s] of (c.steps || []).entries()) {
      for (const k of Object.keys(s)) if (!STEP_KEYS.includes(k)) out.push(`${at}, step ${n + 1}: unknown key "${k}"`);
      if (s.audio && !['plays', 'silent'].includes(s.audio)) out.push(`${at}, step ${n + 1}: "audio" is "plays" or "silent"`);
      if (s.pad && !PAD_BUTTONS.includes(s.pad)) {
        out.push(`${at}, step ${n + 1}: "pad" is one of ${PAD_BUTTONS.join(', ')}`);
      }
      if (s.canvas && s.canvas !== 'covers') out.push(`${at}, step ${n + 1}: "canvas" is "covers"`);
      if ((s.drag !== undefined || s.to !== undefined) && !(isEnd(s.drag) && isEnd(s.to))) {
        out.push(`${at}, step ${n + 1}: "drag" and "to" are each a control's name or [x, y]`);
      }
      if (s.fingers && !['start', 'move', 'end', 'cancel'].includes(s.fingers)) {
        out.push(`${at}, step ${n + 1}: "fingers" is start, move, end or cancel`);
      }
      if ((s.touch || s.tap || s.fingers) && !c.mobile && !c.iphone) {
        out.push(`${at}, step ${n + 1}: touch needs "mobile": true or "iphone": true on the case`);
      }
    }
  }
  return out;
}
