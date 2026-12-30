// Scripts put into the page before the game's own.

// Counts the page's animation frames (Godot runs its main loop once in each), and taps every AudioContext: what
// reaches the speakers also reaches a worklet that sees every sample. Godot's web export can play sounds as Web
// Audio samples that never pass through its own mixer, so the game cannot answer for them.
export const TAP = `(() => {
  const S = window.__godotWebCheck = { frames: 0, peak: 0, starts: 0, contexts: [] };
  const raf = () => { S.frames++; requestAnimationFrame(raf); };
  requestAnimationFrame(raf);
  const Base = window.AudioContext || window.webkitAudioContext;
  if (!Base) return;
  const WORKLET = 'registerProcessor("gwc-peak", class extends AudioWorkletProcessor {' +
    'constructor() { super(); this.m = 0; this.n = 0; }' +
    'process(ins) { for (const i of ins) for (const ch of i) for (const s of ch) { const v = Math.abs(s); if (v > this.m) this.m = v; }' +
    'if (++this.n >= 16) { if (this.m > 0) this.port.postMessage(this.m); this.m = 0; this.n = 0; } return true; } });';
  let url = null;
  const connect = AudioNode.prototype.connect;
  class Tapped extends Base {
    constructor(...a) {
      super(...a);
      S.contexts.push(this);
      const tap = this.__gwcTap = this.createGain();
      // Read every 20 ms, for where there is no worklet. A busy page reads it seldom and misses short sounds.
      const an = this.createAnalyser(), buf = new Float32Array(an.fftSize);
      connect.call(tap, an);
      const tick = () => {
        if (this.state === 'closed') return;
        an.getFloatTimeDomainData(buf);
        for (const v of buf) S.peak = Math.max(S.peak, Math.abs(v));
        setTimeout(tick, 20);
      };
      tick();
      try {
        url = url || URL.createObjectURL(new Blob([WORKLET], { type: 'application/javascript' }));
        this.audioWorklet.addModule(url).then(() => {
          const node = new AudioWorkletNode(this, 'gwc-peak', { numberOfInputs: 1, numberOfOutputs: 1 });
          node.port.onmessage = (e) => { S.peak = Math.max(S.peak, e.data); };
          const mute = this.createGain();
          mute.gain.value = 0;
          connect.call(tap, node); connect.call(node, mute); connect.call(mute, this.destination);
        }).catch(() => {});
      } catch (e) {}
    }
  }
  window.AudioContext = Tapped;
  if (window.webkitAudioContext) window.webkitAudioContext = Tapped;
  AudioNode.prototype.connect = function (dest, ...rest) {
    const r = connect.call(this, dest, ...rest);
    if (this.context && this.context.__gwcTap && dest === this.context.destination) connect.call(this, this.context.__gwcTap);
    return r;
  };
  const start = AudioScheduledSourceNode.prototype.start;
  AudioScheduledSourceNode.prototype.start = function (...a) { S.starts++; return start.apply(this, a); };
})();`;

// The loudest moment since the last look.
export const HEARD = `(() => { const S = window.__godotWebCheck; if (!S) return { state: '', peak: 0, starts: 0 };
  const peak = S.peak; S.peak = 0;
  return { state: S.contexts.map((c) => c.state).join(','), peak: Math.round(peak * 1e4) / 1e4, starts: S.starts }; })()`;

// A gamepad that is not there until a pad step presses it: navigator.getGamepads() answers with it, and the
// page is sent gamepadconnected first, because Godot only starts listening to a pad it has been told about.
// Button names are the standard mapping, in its order.
export const PAD_BUTTONS = ['a', 'b', 'x', 'y', 'lb', 'rb', 'lt', 'rt', 'back', 'start', 'l3', 'r3',
  'dpad-up', 'dpad-down', 'dpad-left', 'dpad-right'];
export const PAD = `(() => {
  const names = ${JSON.stringify(PAD_BUTTONS)};
  const buttons = names.map(() => ({ pressed: false, touched: false, value: 0 }));
  const pad = { id: 'godot-web-check pad', index: 0, connected: false, mapping: 'standard',
    axes: [0, 0, 0, 0], buttons, timestamp: 0 };
  let shown = false;
  try { Object.defineProperty(Navigator.prototype, 'getGamepads', { configurable: true,
    value: () => [shown ? pad : null, null, null, null] }); } catch (e) {}
  const S = window.__godotWebCheck = window.__godotWebCheck || {};
  S.pad = (name, pressed) => {
    const i = names.indexOf(name);
    if (i < 0) return false;
    if (!shown) {
      shown = true; pad.connected = true; pad.timestamp = performance.now();
      const e = new Event('gamepadconnected');
      Object.defineProperty(e, 'gamepad', { value: pad });
      window.dispatchEvent(e);
    }
    buttons[i] = { pressed, touched: pressed, value: pressed ? 1 : 0 };
    pad.timestamp = performance.now();
    return true;
  };
})();`;

// What a page can see of having been opened from a phone's home screen.
export const STANDALONE = `(() => {
  try { Object.defineProperty(Navigator.prototype, 'standalone', { get: () => true, configurable: true }); } catch (e) {}
  const mm = window.matchMedia.bind(window);
  window.matchMedia = (q) => (/display-mode:\\s*(standalone|fullscreen)/.test(q))
    ? { matches: true, media: q, onchange: null, addListener() {}, removeListener() {}, addEventListener() {},
        removeEventListener() {}, dispatchEvent() { return false; } }
    : mm(q);
})();`;

export const CANVAS = `(() => {
  const el = document.querySelector('canvas');
  if (!el) return null;
  const b = el.getBoundingClientRect(), d = document.documentElement;
  return { left: b.left, top: b.top, right: b.right, bottom: b.bottom, bufferWidth: el.width, bufferHeight: el.height,
    viewWidth: Math.max(innerWidth, d.clientWidth), viewHeight: Math.max(innerHeight, d.clientHeight), dpr: devicePixelRatio || 1 };
})()`;

const ANDROID = 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/129.0 Mobile Safari/537.36';
const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1';

export function contextOptions(c) {
  const o = { viewport: { width: c.width, height: c.height }, deviceScaleFactor: 1 };
  if (c.mobile || c.iphone) Object.assign(o, { isMobile: true, hasTouch: true, userAgent: c.iphone ? IPHONE : ANDROID });
  if (c.userAgent) o.userAgent = c.userAgent;
  return o;
}
