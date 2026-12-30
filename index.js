// godot-web-check: play a Godot web export in a real browser and say what is broken.
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright-core';
import { serve } from './lib/server.js';
import { get, holds, judge, problems } from './lib/judge.js';
import { TAP, PAD, HEARD, STANDALONE, CANVAS, contextOptions } from './lib/inject.js';
import { watchCpu } from './lib/busy.js';

export { serve, judge, holds, problems };

const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));
const json = (v) => (typeof v === 'function' ? 'the condition' : JSON.stringify(v));

// The browser's files did not arrive: the server or the machine, not the game. The page is opened once more.
const LOAD_FAULT = /network error|Failed to fetch|NetworkError|net::ERR_/i;
// Said on the console by the browser about things that are judged elsewhere (a missing file) or are not faults.
const IGNORED = /favicon|Failed to load resource|AudioContext was not allowed/;

/** Thrown to leave a case whose machine never let the game draw. Never leaves this file. */
class TooBusy extends Error {}

function findBrowser(given) {
  if (given) return { executablePath: given };
  const env = process.env.CHROME;
  if (env) return { executablePath: env };
  const known = {
    darwin: ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'],
    win32: ['C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
      'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'],
    linux: ['/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/usr/bin/chromium', '/usr/bin/chromium-browser'],
  }[process.platform] || [];
  const found = known.find((p) => fs.existsSync(p));
  return found ? { executablePath: found } : {};   // else Playwright's own, if it has been installed
}

function graphics(gpu) {
  if (!gpu) return ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'];
  const angle = { win32: ['--use-angle=d3d11'], darwin: ['--use-angle=metal'] }[process.platform] || [];
  return [...angle, '--enable-gpu', '--ignore-gpu-blocklist'];
}

/**
 * Checks the export in `dir`. Resolves to { status: 'passed' | 'failed' | 'skipped', failed, skipped, results };
 * a fault in the game is a result, never a throw. Throws when the check itself cannot run.
 */
export async function check(dir, options = {}) {
  const o = {
    config: {}, out: null, page: 'index.html', isolate: true, gpu: process.platform === 'win32', bootOnly: false,
    log: () => {}, ...options,
  };
  const cfg = {
    prefix: 'STATUS ', query: 'web_check=1', width: 540, height: 960, refFps: 15, slowCap: 8, busyAt: 0.85,
    quietWait: 120_000, bootTimeout: 60_000, ...o.config,
  };
  const wrong = problems(cfg);
  if (wrong.length) throw new Error(`the cases are not right:\n  ${wrong.join('\n  ')}`);
  if (!fs.existsSync(path.join(dir, o.page))) throw new Error(`no ${o.page} in ${path.resolve(dir)}`);
  if (o.out) fs.mkdirSync(o.out, { recursive: true });

  const cpu = watchCpu();
  const server = await serve(dir, { page: o.page, isolate: o.isolate, onRequest: o.onRequest });
  let browser;
  try {
    browser = await chromium.launch({
      headless: true, ...findBrowser(o.browser),
      // Sound needs a gesture first, as it does for a player.
      args: [...graphics(o.gpu), '--autoplay-policy=document-user-activation-required', ...(o.browserArgs || [])],
    });
    return await new Run({ o, cfg, server, browser, cpu }).all();
  } finally {
    await browser?.close();
    await server.close();
    cpu.stop();
  }
}

class Run {
  constructor(parts) { Object.assign(this, parts); }

  async all() {
    const verdicts = new Map();
    const one = async (name, work) => {
      this.o.log(`> ${name}`);
      this.results = [];
      await work();
      verdicts.set(name, this.results);
    };
    await one('boot', () => this.boot());
    const cases = this.o.bootOnly ? [] : this.cfg.cases || [];
    for (const c of cases) await one(c.name, () => this.case(c));

    // Too busy to judge the first time: once more when the machine is quieter. The second verdict stands.
    const again = cases.filter((c) => verdicts.get(c.name).some((r) => r.verdict === 'skip'));
    const end = Date.now() + this.cfg.quietWait;
    for (const c of again) {
      while (this.cpu.now() >= this.cfg.busyAt && Date.now() < end) await sleep(2000);
      this.o.log('  (again: the machine was too busy to judge it)');
      await one(c.name, () => this.case(c));
    }
    const results = [...verdicts].flatMap(([name, rs]) => rs.map((r) => ({ case: name, ...r })));
    const count = (v) => results.filter((r) => r.verdict === v).length;
    const failed = count('fail'), skipped = count('skip');
    return { status: failed ? 'failed' : skipped ? 'skipped' : 'passed', failed, skipped, results };
  }

  add(verdict, what, detail = '') {
    this.results.push({ verdict, what, detail });
    this.o.log(`  ${{ pass: 'ok  ', fail: 'FAIL', skip: 'SKIP' }[verdict]} ${what}${detail ? ` (${detail})` : ''}`);
    return verdict === 'pass';
  }
  say(ok, what, detail) { return this.add(ok ? 'pass' : 'fail', what, ok ? '' : detail); }

  // ── The page ──

  async open(c) {
    const view = { width: c.width || this.cfg.width, height: c.height || this.cfg.height, safeArea: c.safeArea };
    const context = await this.browser.newContext(contextOptions({ ...c, ...view }));
    const page = await context.newPage();
    const p = { name: c.name, page, context, view, status: null, heard: 0, errors: [], warnings: [], lines: [], busiest: 0 };
    p.cdp = await context.newCDPSession(page);
    await page.addInitScript(TAP);
    await page.addInitScript(PAD);
    if (c.standalone) await page.addInitScript(STANDALONE);
    if (c.safeArea) {
      const [left, top, right, bottom] = c.safeArea;
      try {
        await p.cdp.send('Emulation.setSafeAreaInsetsOverride', { insets: { left, top, right, bottom } });
      } catch {
        this.o.log('  note: this browser is too old to pretend it has a notch, so env(safe-area-inset-*) is 0');
      }
    }
    page.on('console', (m) => {
      const text = m.text();
      p.lines.push(`[${m.type()}] ${text}`);
      if (text.startsWith(this.cfg.prefix)) {
        try { p.status = JSON.parse(text.slice(this.cfg.prefix.length)); p.heard++; } catch { p.errors.push(`a status that is not JSON: ${text.slice(0, 200)}`); }
      } else if (/^\s*(USER )?WARNING:/.test(text)) p.warnings.push(text);   // Godot sends its warnings to console.error
      else if (/^\s*at: /.test(text)) { /* where the line above came from */ }
      else if (m.type() === 'error' || /SCRIPT ERROR|^(USER )?ERROR:/.test(text)) p.errors.push(text);
    });
    page.on('pageerror', (e) => p.errors.push(String(e)));
    this.server.missing.length = 0;
    const query = [this.cfg.query, c.query].filter(Boolean).join('&');
    try {
      await page.goto(`${this.server.url}${query ? `?${query}` : ''}`, { waitUntil: 'domcontentloaded', timeout: 60_000 });
    } catch (e) {
      p.errors.push(String(e).split('\n')[0]);
    }
    return p;
  }

  // Opens the page and waits for `ready`; once more if its files did not arrive.
  async start(c, ready) {
    let p = await this.open(c);
    const fault = () => p.heard === 0 && p.errors.find((e) => LOAD_FAULT.test(e));
    let ok = await ready(p, fault);
    if (!ok && fault()) {
      this.o.log(`  note: the page's files did not load (${fault().slice(0, 120)}); opening it once more`);
      await p.context.close();
      p = await this.open(c);
      ok = await ready(p, fault);
    }
    return { p, ok };
  }

  async finish(p) {
    if (this.o.out) {
      fs.writeFileSync(path.join(this.o.out, `${p.name}.log`), p.lines.join('\n') + '\n');
      if (p.status) fs.writeFileSync(path.join(this.o.out, `${p.name}.json`), JSON.stringify(p.status, null, 1) + '\n');
    }
    const errors = p.errors.filter((e) => !IGNORED.test(e));
    this.say(errors.length === 0, 'no errors on the console', errors.slice(0, 3).join(' | '));
    for (const w of new Set(p.warnings.slice(0, 5))) this.o.log(`  note: ${w}`);
    this.say(this.server.missing.length === 0, 'every file the page asks for is there', [...new Set(this.server.missing)].slice(0, 5).join(', '));
    await p.context.close();
  }

  // Reads the page without counting as a click in it. page.evaluate() and page.screenshot() both count, and
  // would let the game's sound start.
  async look(p, expression) {
    const r = await p.cdp.send('Runtime.evaluate', { expression, returnByValue: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.text);
    return r.result.value;
  }

  async shot(p, suffix = '') {
    if (!this.o.out) return;
    await p.page.screenshot({ path: path.join(this.o.out, `${p.name}${suffix}.png`) });
  }

  // ── Waiting, in frames as well as time ──

  // Done once `ms` has passed AND the page has drawn the frames that `ms` holds at refFps, so a slow machine gives
  // the game as many frames as a fast one. At most slowCap times as long; `starved` says the cap came first.
  async clock(p, ms) {
    const frames = async () => {
      const ask = this.look(p, 'window.__godotWebCheck ? window.__godotWebCheck.frames : 0').then((n) => (p.frames = n), () => p.frames || 0);
      return Promise.race([ask, sleep(3000).then(() => p.frames || 0)]);   // one frame can take many seconds
    };
    const t0 = Date.now(), f0 = await frames(), need = (ms * this.cfg.refFps) / 1000;
    let drawn = 0;
    const d = {
      starved: false,
      over: async () => {
        p.busiest = Math.max(p.busiest, this.cpu.now());
        const t = Date.now() - t0;
        if (t < ms) return false;
        drawn = (await frames()) - f0;
        if (drawn >= need) return true;
        d.starved = t >= ms * this.cfg.slowCap;
        return d.starved;
      },
      how: () => `after ${((Date.now() - t0) / 1000).toFixed(1)} s and ${drawn} frames, processor ${Math.round(p.busiest * 100)}% busy`,
    };
    return d;
  }

  async until(p, want, ms, stop) {
    const test = typeof want === 'function' ? () => want(p.status) : () => holds(p.status, want);
    const d = await this.clock(p, ms);
    let ok = test();
    while (!ok && !(stop && stop()) && !(await d.over())) { await sleep(50); ok = test(); }
    return { ok, starved: !ok && d.starved, how: d.how() };
  }

  // A wait's verdict. A game that never got its frames on a busy machine was not judged; on a quiet one it hangs.
  waited(p, r, what) {
    if (r.ok) return this.say(true, what);
    if (r.starved && p.busiest >= this.cfg.busyAt) {
      this.add('skip', what, `${r.how}: too busy to judge, so the rest of this case was left out`);
      throw new TooBusy();
    }
    return this.say(false, what, `${r.how}; last status ${JSON.stringify(p.status)?.slice(0, 300)}`);
  }

  // ── Boot: what any export can be asked, with no help from the game ──

  async boot() {
    const banner = (p) => p.lines.some((l) => /Godot Engine v\d/.test(l));
    const { p, ok } = await this.start({ name: 'boot' }, async (q, fault) =>
      (await this.until(q, () => banner(q), this.cfg.bootTimeout, fault)).ok);
    this.say(ok, 'the engine starts', `no "Godot Engine" line on the console; ${p.lines.slice(-2).join(' | ').slice(0, 300)}`);
    if (ok) await sleep(2000);
    const c = await this.look(p, CANVAS);
    this.say(!!c && c.bufferWidth > 0 && c.bufferHeight > 0, 'there is a canvas', JSON.stringify(c));
    if (!this.o.bootOnly && p.heard === 0 && this.cfg.cases?.length) {
      this.o.log(`  note: no "${this.cfg.prefix.trim()}" line so far; the cases need the game to print them`);
    }
    await this.shot(p);
    await this.finish(p);
  }

  // ── A case ──

  async case(c) {
    let r;
    const want = c.until || ((s) => s !== null);
    const { p } = await this.start(c, async (q, fault) => (r = await this.until(q, want, c.timeout || 60_000, fault)).ok);
    try {
      if (this.waited(p, r, c.until ? `reached ${json(c.until)}` : 'the game printed a status')) {
        for (const s of c.steps || []) await this.step(p, s);
        for (const e of c.expect || []) await this.expect(p, e);
      }
    } catch (e) {
      if (!(e instanceof TooBusy)) this.say(false, 'the case ran to its end', String(e).split('\n')[0]);
    }
    try {
      if (!(c.steps || []).some((s) => s.shot !== undefined)) await this.shot(p);
    } finally {
      await this.finish(p);
    }
  }

  async expect(p, e) {
    const what = e.what || json(e);
    let r = judge(p.status, e, p.view);
    if (!r.problem && !r.ok && (e.key === 'fps' || e.timing)) {
      // One reading of a frame rate can be one hitch: the best of three seconds.
      let best = r.value;
      const d = await this.clock(p, 3000);
      while (!r.ok && !(await d.over())) {
        await sleep(100);
        r = judge(p.status, e, p.view);
        if (typeof r.value === 'number' && !(best >= r.value)) best = r.value;
      }
      if (!r.ok && Math.max(p.busiest, this.cpu.now()) >= this.cfg.busyAt) {
        this.add('skip', what, `best ${best}, on a machine too busy to judge a frame rate`);
        return;
      }
    }
    this.say(r.ok, what, r.problem || `got ${JSON.stringify(r.value)}`);
  }

  // The middle of a control the game named in its status, waiting a moment for it to be drawn.
  async centre(p, name) {
    const rect = () => { const v = get(p.status, name); return Array.isArray(v) && v.length === 4 ? v : null; };
    if (!rect()) {
      const r = await this.until(p, () => !!rect(), 3000);
      if (!this.waited(p, r, `${name} is on the screen`)) return null;
    }
    const [x, y, w, h] = rect();
    return [x + w / 2, y + h / 2];
  }

  async step(p, s) {
    let did = '';
    if (s.wait) { const d = await this.clock(p, s.wait); while (!(await d.over())) await sleep(Math.min(s.wait, 50)); }
    if (s.shot !== undefined) await this.shot(p, s.shot);
    if (s.click) { await p.page.mouse.click(...s.click); did = `clicking ${s.click}`; }
    if (s.tap) { await p.page.touchscreen.tap(...s.tap); did = `tapping ${s.tap}`; }
    if (s.key) { await p.page.keyboard.press(s.key, { delay: 50 }); did = `the key ${s.key}`; }
    if (s.pad) {
      // Connect first and give the game a moment to start listening, then hold the button long enough
      // for a frame or two to see it down, as a finger would.
      const press = (down) => this.look(p, `window.__godotWebCheck.pad(${JSON.stringify(s.pad)}, ${down})`);
      await press(false);
      await sleep(100);
      await press(true);
      await sleep(150);
      await press(false);
      did = `the pad button ${s.pad}`;
    }
    if (s.reload) {
      p.status = null;   // so that an "until" waits for the new page's own
      await p.page.reload({ waitUntil: 'domcontentloaded' });
      did = 'a reload';
    }
    if (s.press || s.touch) {
      const name = s.press || s.touch, at = await this.centre(p, name);
      if (!at) return;
      if (s.press) await p.page.mouse.click(...at, { delay: 50 }); else await p.page.touchscreen.tap(...at);
      did = `${s.press ? 'pressing' : 'touching'} ${name}`;
    }
    if (s.drag) {
      const ends = [];
      for (const end of [s.drag, s.to]) {
        const at = Array.isArray(end) ? end : await this.centre(p, end);
        if (!at) return;
        ends.push(at);
      }
      const { mouse } = p.page;
      await mouse.move(...ends[0]);
      await mouse.down();
      await sleep(50);
      await mouse.move(...ends[1], { steps: 10 });
      await sleep(50);
      await mouse.up();
      did = `dragging ${s.drag} to ${s.to}`;
    }
    if (s.fingers) {
      const touchPoints = [];
      for (const f of s.points || []) {
        const at = f.xy || await this.centre(p, f.at);
        if (!at) return;
        touchPoints.push({ x: at[0] + (f.dx || 0), y: at[1] + (f.dy || 0), id: f.id ?? 1 });
      }
      const type = { start: 'touchStart', move: 'touchMove', end: 'touchEnd', cancel: 'touchCancel' }[s.fingers];
      await p.cdp.send('Input.dispatchTouchEvent', { type, touchPoints });
      did = `fingers ${s.fingers}`;
    }
    if (s.until) {
      const r = await this.until(p, s.until, s.timeout || (did && !s.reload ? 8000 : 30_000));
      this.waited(p, r, did ? `${did} reaches ${json(s.until)}` : `reached ${json(s.until)}`);
    }
    for (const e of [].concat(s.check || [])) await this.expect(p, e);
    if (s.canvas) {
      const c = await this.look(p, CANVAS);
      const ok = !!c && c.left <= 0.5 && c.top <= 0.5 && c.right >= c.viewWidth - 0.5 && c.bottom >= c.viewHeight - 0.5
        && c.bufferWidth >= Math.floor((c.right - c.left) * c.dpr) - 1 && c.bufferHeight >= Math.floor((c.bottom - c.top) * c.dpr) - 1;
      this.say(ok, 'the canvas covers the page', JSON.stringify(c));
    }
    if (s.audio) await this.audio(p, s);
  }

  async audio(p, s) {
    const running = (a) => /running/.test(a.state);
    if (s.audio === 'silent') {
      const a = await this.look(p, HEARD);
      this.say(!(running(a) && a.peak >= 0.001), 'silent', JSON.stringify(a));
      return;
    }
    let a;
    for (let k = 0; k < (s.tries || 3); k++) {
      if (k > 0) for (const again of [].concat(s.again || [])) await this.step(p, again);
      const d = await this.clock(p, s.timeout || 5000);
      do {
        a = await this.look(p, HEARD);
        if (running(a) && a.peak > 0.002) { this.say(true, 'sound reaches the speakers'); return; }
        await sleep(100);
      } while (!(await d.over()));
    }
    // Decoding a sound can starve while the page still draws. A game that started no sound at all is not that.
    if (p.busiest >= this.cfg.busyAt && a.starts > 0) this.add('skip', 'sound reaches the speakers', `${JSON.stringify(a)}, on a machine too busy to judge`);
    else this.say(false, 'sound reaches the speakers', JSON.stringify(a));
  }
}
