// Voice effects engine. Runs inside an AudioWorklet in the page, and directly in Node for tests.
// Every effect amount is 0..1, where 0 means "not there at all".

export const FX = ['chipmunk', 'monster', 'robot', 'wobble', 'echo', 'cave', 'radio'];

const TAU = Math.PI * 2;

class Ring {
  constructor(n) { let s = 1; while (s < n) s <<= 1; this.b = new Float32Array(s); this.m = s - 1; this.w = 0; }
  push(x) { this.b[this.w] = x; this.w = (this.w + 1) & this.m; }
  // d = delay in samples; 1 is the newest sample
  at(d) {
    const p = this.w - d, i = Math.floor(p), f = p - i;
    return this.b[i & this.m] * (1 - f) + this.b[(i + 1) & this.m] * f;
  }
  clear() { this.b.fill(0); }
}

// Pitch shifter: reads the buffer at a different speed. When it runs out of room it jumps by
// the lag where the waveform best matches itself, so joins land on the voice's own cycle.
class Pitch {
  constructor(sr) {
    this.r = new Ring(sr * 0.2);
    this.xf = Math.round(sr * 0.006);
    this.lo = Math.round(sr * 0.007); this.hi = Math.round(sr * 0.02);
    this.tpl = Math.round(sr * 0.008);
    this.max = this.hi + Math.round(sr * 0.003);
    this.d = 4; this.d2 = 0; this.fade = 0;
  }
  score(d, lag, step) {
    const { b, m, w } = this.r, p = w - Math.round(d);
    let c = 0, e = 1e-9;
    for (let i = 0; i < this.tpl; i += step) {
      const a = b[(p - i) & m], z = b[(p - i - lag) & m];
      c += a * z; e += z * z;
    }
    return c / Math.sqrt(e);
  }
  // dir +1: jump further into the past. -1: jump towards now.
  lag(d, dir) {
    const base = dir > 0 ? d : null;
    let best = this.lo, bs = -1e9;
    const f = (l, s) => this.score(base ?? d - l, l, s);
    for (let l = this.lo; l <= this.hi; l += 4) { const s = f(l, 4); if (s > bs) { bs = s; best = l; } }
    const mid = best; bs = -1e9;
    for (let l = Math.max(this.lo, mid - 4); l <= Math.min(this.hi, mid + 4); l++) { const s = f(l, 2); if (s > bs) { bs = s; best = l; } }
    return best;
  }
  run(x, ratio) {
    this.r.push(x);
    const v = 1 - ratio;
    if (!this.fade) {
      if (Math.abs(v) < 0.002) {
        if (this.d > 5) { this.d2 = this.d; this.d = 4; this.fade = this.xf; }
      } else if (v < 0 && this.d < this.xf * -v + 4) {
        this.d2 = this.d; this.d += this.lag(this.d, 1); this.fade = this.xf;
      } else if (v > 0 && this.d > this.max) {
        this.d2 = this.d; this.d -= this.lag(this.d, -1); this.fade = this.xf;
      }
    }
    let y = this.r.at(this.d);
    if (this.fade) {
      const g = this.fade / this.xf;
      y = y * (1 - g) + this.r.at(this.d2) * g;
      this.d2 = Math.max(2, this.d2 + v); this.fade--;
    }
    this.d = Math.max(2, this.d + v);
    return y;
  }
  clear() { this.r.clear(); this.d = 4; this.fade = 0; }
}

class Biquad {
  constructor(type, f, q, sr) {
    const w = TAU * f / sr, c = Math.cos(w), a = Math.sin(w) / (2 * q), n = 1 + a;
    const k = type === 'lp' ? 1 - c : 1 + c;
    this.b0 = k / 2 / n; this.b1 = (type === 'lp' ? k : -k) / n; this.a1 = -2 * c / n; this.a2 = (1 - a) / n;
    this.clear();
  }
  run(x) {
    const y = this.b0 * x + this.s1;
    this.s1 = this.b1 * x - this.a1 * y + this.s2;
    this.s2 = this.b0 * x - this.a2 * y;
    return y;
  }
  clear() { this.s1 = this.s2 = 0; }
}

class Cave {
  constructor(sr) {
    this.c = [0.0297, 0.0371, 0.0411, 0.0437, 0.0533, 0.0617].map(t => ({ r: new Ring(t * sr + 4), d: Math.round(t * sr), lp: 0 }));
    this.a = [0.005, 0.0017].map(t => ({ r: new Ring(t * sr + 4), d: Math.round(t * sr) }));
  }
  run(x, fb) {
    let y = 0;
    for (const c of this.c) {
      const o = c.r.at(c.d);
      c.lp += (o - c.lp) * 0.6;
      c.r.push(x + c.lp * fb);
      y += o;
    }
    y *= 0.3;
    for (const a of this.a) { const o = a.r.at(a.d), v = y + o * 0.6; a.r.push(v); y = o - v * 0.6; }
    return y;
  }
  clear() { for (const c of this.c) { c.r.clear(); c.lp = 0; } for (const a of this.a) a.r.clear(); }
}

export class VoiceEngine {
  constructor(sr) {
    this.sr = sr;
    this.t = { volume: 0.6 }; this.p = { volume: 0.6 };
    for (const k of FX) this.t[k] = this.p[k] = 0;
    this.k = 1 - Math.exp(-1 / (0.02 * sr));
    this.pitch = new Pitch(sr);
    this.vib = new Ring(sr * 0.03);
    this.comb = new Ring(sr * 0.02);
    this.echo = new Ring(sr * 0.5);
    this.cave = new Cave(sr);
    this.f = [new Biquad('hp', 500, 0.8, sr), new Biquad('hp', 500, 0.8, sr), new Biquad('lp', 2600, 0.9, sr), new Biquad('lp', 2600, 0.9, sr)];
    this.ph = 0; this.vp = 0; this.env = 0; this.lim = 0;
  }
  set(params) { for (const k in params) if (k in this.t) this.t[k] = Math.min(1, Math.max(0, +params[k] || 0)); }
  clear() {
    this.pitch.clear(); this.vib.clear(); this.comb.clear(); this.echo.clear(); this.cave.clear();
    for (const f of this.f) f.clear();
    this.env = this.lim = 0;
  }
  run(x) {
    const { p, t, sr } = this;
    for (const k in t) p[k] += (t[k] - p[k]) * this.k;
    x += 1e-18; // keeps fading tails away from very slow tiny numbers

    // Up to one octave up or down
    let y = this.pitch.run(x, Math.pow(2, p.chipmunk - p.monster));

    // Wobble: the pitch swings up and down 5 times a second
    this.vib.push(y);
    const depth = p.wobble * 0.0065 * sr;
    this.vp += TAU * 5 / sr; if (this.vp > TAU) this.vp -= TAU;
    y = this.vib.at(2 + depth * (1 + Math.sin(this.vp)));

    // Robot: buzzing tone multiplied with the voice, through a short metal-tube resonance
    this.ph += TAU * 70 / sr; if (this.ph > TAU) this.ph -= TAU;
    const rb = Math.min(1, p.robot * 1.2);
    const tube = y * Math.sin(this.ph) * 1.3 + this.comb.at(0.009 * sr) * 0.7 * p.robot;
    this.comb.push(tube);
    y += (tube - y) * rb;

    // Radio: thin, crunchy, with hiss that follows the voice
    this.env += (Math.abs(y) - this.env) * (Math.abs(y) > this.env ? 0.02 : 0.0006);
    let q = y;
    for (const f of this.f) q = f.run(q);
    q = Math.tanh(q * (2 + 10 * p.radio)) * 0.5 + (Math.random() - 0.5) * this.env * 0.5 * p.radio;
    y += (q - y) * Math.min(1, p.radio * 1.5);

    const e = this.echo.at(0.28 * sr);
    this.echo.push(y + e * (0.2 + 0.5 * p.echo));
    const c = this.cave.run(y, 0.7 + 0.22 * p.cave);
    y = y * (1 - 0.35 * p.cave) + e * p.echo * 0.8 + c * p.cave * 0.9;

    // Volume, then a limiter so no slider mix can blast out of the speaker
    y *= p.volume * p.volume * 3;
    const a = Math.abs(y);
    this.lim = a > this.lim ? a : this.lim * (1 - 1 / (0.1 * sr));
    if (this.lim > 0.85) y *= 0.85 / this.lim;
    return y;
  }
}

// Live through a speaker can start to howl. Speech has gaps; a howl does not.
// If the mic stays loud with no gap for 1.5 s, drop the sound for a second, then bring it back.
export class HowlGuard {
  constructor(sr) { this.n = Math.round(sr * 0.02); this.rate = sr; this.reset(); }
  reset() { this.i = 0; this.e = 0; this.loud = 0; this.hold = 0; this.g = 1; this.hit = false; }
  run(x) {
    this.e += x * x;
    if (++this.i >= this.n) {
      this.loud = Math.sqrt(this.e / this.n) > 0.2 ? this.loud + this.n : 0;
      this.e = this.i = 0;
      if (this.loud > 1.5 * this.rate) { this.loud = 0; this.hold = this.rate; this.hit = true; }
    }
    const to = this.hold > 0 ? (this.hold--, 0.1) : 1;
    this.g += (to - this.g) / (this.rate * (to < 1 ? 0.01 : 0.3));
    return this.g;
  }
}

if (typeof registerProcessor !== 'undefined') {
  registerProcessor('voice-fx', class extends AudioWorkletProcessor {
    constructor() {
      super();
      this.e = new VoiceEngine(sampleRate); this.g = new HowlGuard(sampleRate);
      this.mode = 'idle'; this.guard = true; this.out = 0;
      this.clip = null; this.pos = 0; this.rec = new Float32Array(4096); this.ri = 0;
      this.li = 0; this.lo = 0; this.lc = 0;
      this.port.onmessage = ({ data: m }) => {
        if (m.params) this.e.set(m.params);
        if ('guard' in m) this.guard = m.guard;
        if (m.clip) this.clip = m.clip;
        if (m.mode) {
          if (this.mode === 'rec' && m.mode !== 'rec') {
            this.port.postMessage({ rec: this.rec.slice(0, this.ri), end: true }); this.ri = 0;
          }
          if (m.mode !== 'idle') { this.e.clear(); this.g.reset(); this.pos = 0; this.out = 0; }
          this.mode = m.mode;
        }
      };
    }
    process(ins, outs) {
      const mic = ins[0][0], o = outs[0][0], mode = this.mode, gap = sampleRate * 0.9;
      for (let i = 0; i < o.length; i++) {
        const m = mic ? mic[i] : 0;
        let x = 0;
        if (mode === 'live') x = m * 1.5;
        else if (mode === 'play' && this.clip) {
          x = this.pos < this.clip.length ? this.clip[this.pos] : 0;
          if (++this.pos > this.clip.length + gap) this.pos = 0;
        } else if (mode === 'rec') {
          this.rec[this.ri++] = m;
          if (this.ri === 4096) { this.port.postMessage({ rec: this.rec.slice() }); this.ri = 0; }
        }
        const on = mode === 'live' || mode === 'play' ? 1 : 0;
        this.out += (on - this.out) * 0.003;
        let y = this.e.run(x) * this.out;
        if (mode === 'live' && this.guard) y *= this.g.run(m);
        o[i] = y;
        const s = mode === 'rec' ? m * 2 : x;
        this.li = Math.max(this.li, Math.abs(s)); this.lo = Math.max(this.lo, Math.abs(y));
      }
      this.lc += o.length;
      if (this.lc > sampleRate / 30) {
        this.port.postMessage({ level: this.li, out: this.lo, pos: this.clip ? Math.min(1, this.pos / this.clip.length) : 0, howl: this.g.hit });
        this.li = this.lo = this.lc = 0; this.g.hit = false;
      }
      return true;
    }
  });
}
