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
    // From size onwards these are set by presets only. size: octaves, minus = bigger mouth and throat.
    // flat: 1 = one-note, minus = more sing-song. tremor: elderly wobble. rasp: gravel.
    // speed: of the words. pause: how much longer the silences get. fall: drop at the end of a sentence.
    // rise: climb through it. swoop: jump up on loud words. creak: croak as it ends. shout: gravel on
    // loud words. airy: breathy. thin: less chest.
    this.t = { volume: 0.6, special: 0, size: 0, flat: 0, boost: 0, nasal: 0, warm: 0, bright: 0, tremor: 0, rasp: 0,
      speed: 1, pause: 1, fall: 0, rise: 0, swoop: 0, creak: 0, shout: 0, airy: 0, thin: 0 }; this.p = { ...this.t }; this.kind = '';
    for (const k of FX) this.t[k] = this.p[k] = 0;
    this.k = 1 - Math.exp(-1 / (0.02 * sr));
    this.pitch = new Pitch(sr);
    this.vib = new Ring(sr * 0.03);
    this.comb = new Ring(sr * 0.02);
    this.echo = new Ring(sr * 0.5);
    this.cave = new Cave(sr);
    this.f = [new Biquad('hp', 500, 0.8, sr), new Biquad('hp', 500, 0.8, sr), new Biquad('lp', 2600, 0.9, sr), new Biquad('lp', 2600, 0.9, sr)];
    this.sea = [new Biquad('lp', 650, 0.9, sr), new Biquad('lp', 900, 0.7, sr)];
    this.tone = [new Biquad('hp', 900, 0.9, sr), new Biquad('lp', 1500, 0.9, sr), new Biquad('lp', 260, 0.7, sr), new Biquad('hp', 1900, 0.7, sr), new Biquad('hp', 420, 0.7, sr)];
    this.ph = 0; this.vp = 0; this.env = 0; this.lim = 0;
  }
  set(params) { for (const k in params) if (k in this.t) this.t[k] = Math.min(k === 'speed' || k === 'pause' ? 2 : 1, Math.max(k === 'size' || k === 'flat' ? -1 : k === 'speed' || k === 'pause' ? 0.5 : 0, +params[k] || 0)); }
  clear() {
    this.pitch.clear(); this.vib.clear(); this.comb.clear(); this.echo.clear(); this.cave.clear();
    for (const f of [...this.f, ...this.sea, ...this.tone]) f.clear();
    this.env = this.lim = 0;
  }
  glide() { const { p, t } = this; for (const k in t) p[k] += (t[k] - p[k]) * this.k; }
  // extra = a preset's own sound (breathing, bubbles...). shifted = the pitch is already done by Player.
  run(x, extra = 0, shifted = false, over = 0) { // over = noises laid on top, with no effects on them
    const { p, sr } = this;
    if (!shifted) this.glide();
    x += 1e-18; // keeps fading tails away from very slow tiny numbers

    // Up to one octave up or down
    let y = shifted ? x : this.pitch.run(x, Math.pow(2, p.chipmunk - p.monster));

    // Tone of a person: honky nose, chesty warmth, crisp brightness
    if (shifted) {
      const [h, l, w, b, c] = this.tone; y += (c.run(y) * 1.25 - y) * p.thin;
      const nose = l.run(h.run(y)), chest = w.run(y), air = b.run(y);
      y = y * (1 - 0.35 * p.nasal) + nose * 2.2 * p.nasal + chest * 1.2 * p.warm + air * 2.5 * p.bright;
    }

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

    if (this.kind === 'bubbles') {
      const w = this.sea[1].run(this.sea[0].run(y)) * 1.5;
      y += (w - y) * Math.min(1, p.special * 2);
    }
    y += extra;

    const e = this.echo.at(0.28 * sr);
    this.echo.push(y + e * (0.2 + 0.5 * p.echo));
    const c = this.cave.run(y, 0.7 + 0.22 * p.cave);
    y = y * (1 - 0.35 * p.cave) + e * p.echo * 0.8 + c * p.cave * 0.9;

    y += over;

    // Volume, then a limiter so no slider mix can blast out of the speaker
    y *= p.volume * p.volume * 3 * (1 + p.boost);
    const a = Math.abs(y);
    this.lim = a > this.lim ? a : this.lim * (1 - 1 / (0.1 * sr));
    if (this.lim > 0.85) y *= 0.85 / this.lim;
    return y;
  }
}

// ---------- working out the speaker's pitch ----------
// Finds the pitch every 10 ms, the typical pitch (hz), and a mark on every vocal pulse.
export function analyse(x, sr) {
  const q = Math.max(1, Math.round(sr / 8000)), n = Math.floor(x.length / q), fs = sr / q, d = new Float32Array(n);
  let lp = 0; const a = 1 - Math.exp(-TAU * 900 / sr), soft = new Float32Array(x.length); let l2 = 0;
  for (let i = 0; i < x.length; i++) { lp += (x[i] - lp) * a; l2 += (lp - l2) * a; soft[i] = l2; }
  for (let i = 0; i < n; i++) d[i] = soft[i * q];
  let peak = 0; for (const v of d) peak = Math.max(peak, Math.abs(v));
  const hop = Math.round(fs * 0.01), win = Math.round(fs * 0.028), lo = Math.floor(fs / 550), hi = Math.ceil(fs / 65), f0 = [];
  const c = new Float32Array(hi + 2);
  for (let s = 0; s + win + hi + 1 < n; s += hop) {
    let e = 0; for (let i = 0; i < win; i++) e += d[s + i] ** 2;
    if (Math.sqrt(e / win) < peak * 0.04 || peak < 1e-4) { f0.push(0); continue; }
    let max = 0;
    for (let l = lo - 1; l <= hi + 1; l++) {
      let k = 0, z = 0; for (let i = 0; i < win; i++) { const w = d[s + i + l]; k += d[s + i] * w; z += w * w; }
      c[l] = k / Math.sqrt(e * z + 1e-12); if (l >= lo && l <= hi && c[l] > max) max = c[l];
    }
    let f = 0;
    // First strong peak, so a low voice is not mistaken for one an octave lower still
    if (max > 0.6) for (let l = lo; l <= hi; l++) if (c[l] > max * 0.88 && c[l] >= c[l - 1] && c[l] >= c[l + 1]) {
      const b = c[l - 1] - 2 * c[l] + c[l + 1]; f = fs / (l + (b ? 0.5 * (c[l - 1] - c[l + 1]) / b : 0)); break;
    }
    f0.push(f);
  }
  const mid = v => v.sort((m, k) => m - k)[v.length >> 1];
  const smooth = f0.map((f, i) => { const w = f0.slice(Math.max(0, i - 2), i + 3).filter(Boolean); return w.length >= 3 ? mid(w) : 0; });
  const said = smooth.filter(Boolean), hz = said.length >= 12 ? mid([...said]) : 0;
  let sign = 0; for (const v of soft) sign += v * v * v;
  sign = sign < 0 ? -1 : 1;
  const at = [], per = [], talk = []; let t = 0;
  while (t < x.length) {
    const f = smooth[Math.min(smooth.length - 1, Math.floor(t / q / hop))] || 0;
    let P = f ? sr / f : sr * 0.006;
    if (f) { // settle on the loudest point near where the next pulse should be
      const w = Math.round(P * (talk[talk.length - 1] ? 0.18 : 0.5)); let b = -1e9, m = t;
      for (let i = Math.max(0, t - w); i <= Math.min(x.length - 1, t + w); i++) if (soft[i] * sign > b) { b = soft[i] * sign; m = i; }
      if (at.length && m <= at[at.length - 1] + P * 0.4) m = t;
      t = m;
    }
    at.push(t); per.push(P); talk.push(f ? 1 : 0); t = Math.round(t + P);
  }
  // How loud each pulse is (1 = a loud word), and how far through its sentence it falls (0 to 1).
  // A sentence ends where the voice stops for a quarter of a second.
  const sum = new Float64Array(x.length + 1); for (let i = 0; i < x.length; i++) sum[i + 1] = sum[i] + x[i] * x[i];
  const w = Math.round(sr * 0.03), rms = at.map(m => { const a = Math.max(0, m - w), b = Math.min(x.length, m + w); return Math.sqrt((sum[b] - sum[a]) / (b - a)); });
  const top = [...rms].sort((a, b) => a - b)[Math.floor(rms.length * 0.92)] || 1;
  const loud = Float32Array.from(rms, v => Math.min(1, v / top)), pos = new Float32Array(at.length);
  let from = -1, last = -1;
  const close = () => { if (from >= 0) for (let i = from; i <= last; i++) pos[i] = (at[i] - at[from]) / Math.max(1, at[last] - at[from]); };
  for (let i = 0; i < at.length; i++) if (loud[i] > 0.08) {
    if (last >= 0 && at[i] - at[last] > sr * 0.25) { close(); from = i; }
    if (from < 0) from = i;
    last = i;
  }
  close();
  // Quiet spots between words, where a noise can butt in
  const gaps = []; let q0 = -1, heard = false;
  for (let i = 0; i < at.length; i++) {
    if (loud[i] < 0.22) { if (q0 < 0) q0 = at[i]; continue; }
    if (q0 >= 0 && heard && at[i] - q0 > sr * 0.045) gaps.push(Math.round((q0 + at[i]) / 2));
    q0 = -1; heard = true;
  }
  return { gaps, hz, at: Int32Array.from(at), per: Float32Array.from(per), talk: Uint8Array.from(talk), loud, pos };
}

// Plays the recording by re-spacing its vocal pulses. Spacing sets the pitch; stretching each
// pulse sets how big the speaker sounds. That keeps the two separate.
class Speaker {
  constructor(sr) { this.sr = sr; this.g = []; this.load(new Float32Array(0), { hz: 0, at: [], per: [], talk: [], loud: [], pos: [] }); }
  load(x, m) { this.x = x; this.m = m; this.reset(); }
  reset() { this.g.length = 0; this.i = 0; this.wait = 0; this.odd = 0; this.dry = 1; this.shake = 0; this.bend = 0; }
  // How fast to move through the recording right now
  pace(p) { const quiet = this.m.loud[this.i] < 0.05; return quiet ? p.speed / p.pause : p.speed; }
  read(t) { const i = Math.floor(t), f = t - i, x = this.x; return i < 0 || i + 1 >= x.length ? 0 : x[i] * (1 - f) + x[i + 1] * f; }
  // mod = what a misbehaving voice is doing to the words at this moment
  run(t, p, kind, mod) {
    const { m, sr, g } = this, growl = Math.max(p.rasp, kind === 'growl' ? Math.min(1, p.special * 1.6) : 0), hush = kind === 'whisper' ? Math.min(1, p.special * 1.4) : 0;
    const k = mod ? mod.k : 1, po = 2 * (p.chipmunk - p.monster) * k + (mod ? mod.oct : 0), fo = k * Math.max(-1.2, Math.min(1.2, 0.8 * p.chipmunk - 0.9 * p.monster + p.size));
    if (mod) this.dry = 0;
    const plain = !mod && Math.abs(po) < 0.003 && Math.abs(fo) < 0.003 && Math.abs(p.flat) < 0.003 && growl + hush + p.tremor + p.fall + p.rise + p.swoop + p.creak + p.shout < 0.003 && Math.abs(p.speed - 1) < 0.003;
    // Uneven 5 to 6 Hz shake in pitch and strength, like an older voice
    this.shake = (this.shake + TAU * (5.4 + Math.sin(t / sr * 1.7)) / sr) % TAU;
    const old = Math.sin(this.shake) * p.tremor;
    this.dry += ((plain ? 1 : 0) - this.dry) * 0.002;
    if (--this.wait <= 0 && !(mod && mod.still) && t >= 0 && t < this.x.length && m.at.length) {
      while (this.i + 1 < m.at.length && Math.abs(m.at[this.i + 1] - t) <= Math.abs(m.at[this.i] - t)) this.i++;
      while (this.i > 0 && m.at[this.i] - t > m.per[this.i]) this.i--;
      const P = m.per[this.i], f = Math.pow(2, fo); let hop = P, v = 1;
      const ends = Math.max(0, m.pos[this.i] - 0.6) / 0.4, big = Math.max(0, m.loud[this.i] - 0.45) / 0.55;
      const rough = Math.min(1, growl + p.creak * ends * ends), hoarse = p.shout * big; // hoarse is uneven, but never an octave down
      // Ease towards the new tune so it slides like a voice instead of stepping
      const tune = p.rise * (m.pos[this.i] - 0.5) - p.fall * ends * ends * (3 - 2 * ends) + p.swoop * (big - 0.6);
      this.bend += (tune - this.bend) * Math.min(1, P / sr / 0.04);
      if (m.talk[this.i]) {
        const own = sr / P, hz = mod && mod.hz ? mod.hz : Math.max(45, Math.min(900, Math.pow(own, 1 - p.flat) * Math.pow(m.hz || own, p.flat) * Math.pow(2, po + old * 0.09 + this.bend)));
        hop = sr / hz * (1 + (Math.random() - 0.5) * (rough * 0.22 + hoarse * 0.2 + hush * 0.8));
        v *= 1 + old * 0.25;
        v *= 1 + (Math.random() - 0.5) * hoarse * 0.8;
        if (rough && (this.odd ^= 1)) v *= 1 - 0.75 * rough;
        if (Math.random() < hush * 0.5) v = -v;
      } else if (p.speed < 0.97 && Math.random() < 0.5) v = -v; // stops a stretched "sss" from buzzing
      v *= Math.max(0.5, Math.min(1.6, Math.sqrt(hop * f / P)));
      g.push({ c: m.at[this.i], k: -P / f, h: P / f, f, v });
      this.wait += hop; if (this.wait < 1) this.wait = 1;
    }
    let y = 0;
    for (let j = g.length - 1; j >= 0; j--) {
      const a = g[j];
      y += this.read(a.c + a.k * a.f) * (0.5 + 0.5 * Math.cos(Math.PI * a.k / a.h)) * a.v;
      if (++a.k >= a.h) { g[j] = g[g.length - 1]; g.pop(); }
    }
    return this.dry > 0.001 ? y + (this.read(t) - y) * this.dry : y;
  }
}

// Loops the recording and adds each preset's own sound around it.
export class Player {
  constructor(sr, engine) {
    this.sr = sr; this.e = engine; this.s = new Speaker(sr); this.t = 0;
    this.s2 = new Speaker(sr); this.snd = []; this.cuts = []; this.sounds = null;
    this.mod = { k: 1, oct: 0, pace: 1, hz: 0, still: false }; this.mod2 = { ...this.mod }; this.prog = 0;
    this.bub = []; this.lp = this.bp = 0; this.ph = 0; this.env = 0; this.busy = 0; this.clock = 0; this.air = 0;
  }
  load(clip, marks) { this.s.load(clip, marks); this.s2.load(clip, marks); this.start(); }
  start() {
    this.loop(); this.clock = 0; this.busy = 0; this.bub.length = 0; this.env = 0; this.lp = this.bp = 0;
    if (this.e.kind === 'breath') this.t = -1.2 * this.sr; // one breath in before the first word
  }
  loop() {
    this.t = this.e.kind === 'beeps' ? -0.4 * this.sr : 0; this.s.reset(); this.s2.reset();
    this.snd.length = 0; this.cuts = []; this.hold = 0; this.from = 0; this.prog = 0;
    if (this.acting()) this.plan();
  }
  acting() { return this.sounds && ['fart', 'burp', 'helium', 'pop'].includes(this.e.kind); }

  // ---------- the four voices that misbehave ----------
  // Decide what goes wrong this time. Runs on every play, so no two are the same.
  plan() {
    const { sr, s } = this, n = s.x.length, gaps = s.m.gaps || [], kind = this.e.kind;
    if (kind === 'pop') {
      this.song = this.sounds.songs[Math.floor(Math.random() * this.sounds.songs.length)];
      this.beat = 60 / this.song.bpm * sr; this.t = -2 * this.beat; this.clock = 0; this.e8 = -1; this.deg = 0; this.tune = 0; this.tune2 = 4; this.gi = 0; this.done = 0;
      // The last word or two is the hook, and gets sung again and again
      this.hook = [...gaps].reverse().find(g => n - g > 0.35 * sr && n - g < 1.6 * sr) ?? Math.max(0, n - Math.round(sr));
      this.hooks = 2 + Math.floor(Math.random() * 2);
      return;
    }
    let last = 0;
    if (kind === 'helium') {
      this.t = -0.5 * sr; this.play(this.sounds.sip[0], 1);
      let next = (2 + Math.random() * 2.5) * sr;
      for (const g of gaps) if (g - last > next && n - g > 1.2 * sr) { this.cuts.push({ at: g }); last = g; next = (2 + Math.random() * 2.5) * sr; }
    } else {
      for (const g of gaps) if (g - last > 0.6 * sr && n - g > 0.25 * sr && Math.random() < 0.7) { this.cuts.push({ at: g }); last = g; }
      // Nobody paused? Interrupt them anyway.
      if (!this.cuts.length && n > 1.1 * sr) this.cuts.push({ at: Math.round(n * (0.35 + Math.random() * 0.35)) });
    }
    this.cuts.push({ at: n, end: true });
  }
  play(b, g = 1, wait = 0) { if (b) this.snd.push({ b, g, i: -Math.round(wait * this.sr) }); }
  // Louder talking makes a bigger noise
  fire(cut) {
    const { sr, s, sounds } = this, kind = this.e.kind, m = s.m;
    if (kind === 'helium') { const b = sounds.pop[Math.floor(Math.random() * sounds.pop.length)]; this.play(b); this.hold = b.length + 0.15 * sr; return; }
    let v = 0, c = 0; for (let i = 0; i < m.at.length; i++) if (m.at[i] > cut.at - 0.7 * sr && m.at[i] <= cut.at) { v += m.loud[i]; c++; }
    const set = sounds[kind], top = set.length - 1, huge = cut.end && Math.random() < 0.45;
    const size = Math.min(1, (c ? v / c : 0.5) * 0.9 + Math.random() * 0.45), b = set[huge ? top : Math.min(Math.max(0, top - 1), Math.floor(size * top))];
    this.play(b, huge ? 1.15 : 0.75 + 0.35 * size);
    this.hold = b.length * 0.92;
    // A tiny one, or a giggle, after a moment of silence
    if (huge || (cut.end && Math.random() < 0.4)) { const x = kind === 'fart' ? sounds.squeak : sounds.giggle; this.play(x[Math.floor(Math.random() * x.length)], 0.8, b.length / sr + 0.45); }
  }
  misbehave(n) {
    const { sr, mod } = this;
    mod.k = 1; mod.oct = 0; mod.pace = 1; mod.hz = 0; mod.still = this.hold > 0;
    if (this.hold > 0) this.hold--;
    if (this.e.kind === 'pop') return this.sing(n);
    const c = this.cuts[0];
    if (c && !mod.still && this.t >= c.at) { this.cuts.shift(); this.from = c.at; this.fire(c); mod.still = true; }
    const next = this.cuts[0];
    if (this.e.kind === 'helium') { // fills up from normal to frantic, then bursts
      const p = mod.still || !next ? 0 : Math.max(0, Math.min(1, (this.t - this.from) / (next.at - this.from)));
      this.prog = p; mod.k = 0.12 + 0.88 * Math.pow(p, 1.3); mod.pace = 0.95 + 0.6 * p;
    } else { // the voice strains just before it happens
      const d = next ? (next.at - this.t) / (0.45 * sr) : 1, p = mod.still || d < 0 ? 0 : Math.max(0, 1 - d);
      this.prog = mod.still ? 1 : p; mod.oct = p * 0.45 + p * 0.07 * Math.sin(this.t / sr * TAU * 11); mod.pace = 1 - 0.3 * p;
    }
  }
  sing(n) {
    const { sr, mod, mod2, song, beat } = this, half = beat / 2, e = Math.floor(this.clock / half), m = this.s.m;
    if (e !== this.e8) {
      this.e8 = e; const ch = song.chords[(e >> 3) % 4];
      if (e % 4 === 0 || Math.random() < 0.6) { // hop to a nearby note of the chord
        const near = [ch - 7, ch - 5, ch - 3, ch, ch + 2, ch + 4].filter(d => d > -4 && d < 8 && Math.abs(d - this.deg) < 6);
        this.deg = near[Math.floor(Math.random() * near.length)] ?? ch;
      }
      this.at8 = this.clock;
    }
    const glide = 1 / (0.018 * sr), semis = d => 12 * Math.floor(d / 7) + [0, 2, 4, 5, 7, 9, 11][((d % 7) + 7) % 7];
    this.tune += (semis(this.deg) - this.tune) * glide; this.tune2 += (semis(this.deg + 2) - this.tune2) * glide;
    const base = song.root * Math.pow(2, Math.round(Math.log2((m.hz || 220) * 1.1 / song.root)));
    const vib = 1 + 0.013 * Math.sin(this.clock / sr * TAU * 5.6) * Math.min(1, (this.clock - this.at8) / (0.2 * sr));
    mod.hz = base * Math.pow(2, this.tune / 12) * vib; mod2.hz = base * Math.pow(2, this.tune2 / 12) * vib;
    // Hold the vowels, hurry the rest, and start each word on the beat
    const i = this.s.i; mod.pace = m.talk[i] && m.loud[i] > 0.4 ? 0.6 : 1.1;
    const wait = () => { const r = half - this.clock % half; if (r > 0.02 * sr) { this.hold = r; mod.still = true; } };
    const gaps = m.gaps || [];
    if (!mod.still && this.gi < gaps.length && this.t >= gaps[this.gi]) { this.gi++; wait(); }
    if (this.t >= n && this.done < this.hooks) { this.done++; this.t = this.hook; this.gi = gaps.filter(g => g <= this.hook).length; wait(); if (this.done === this.hooks) this.last = true; }
    else if (this.t >= n && this.last) { this.last = false; this.play(this.sounds.cheer[0], 0.8); }
    mod2.still = mod.still; mod2.pace = mod.pace; this.prog = 1 - (this.clock % beat) / beat;
  }
  noises(n) {
    const list = this.snd; let y = 0, busy = false;
    for (let j = list.length - 1; j >= 0; j--) { const s = list[j]; if (s.i >= 0) { y += s.b[s.i] * s.g; busy = true; } if (++s.i >= s.b.length) list.splice(j, 1); }
    this.noisy = busy;
    if (this.e.kind === 'pop') { const b = this.song.buf, over = this.t - n; y += b[this.clock % b.length] * 0.42 * (over > 0 ? Math.max(0, 1 - over / (1.6 * this.sr)) : 1); }
    return y * this.e.p.special * 1.7;
  }
  gap() { return ({ fart: 0.7, burp: 0.7, helium: 0.6, pop: 2.4, breath: 2.2, beeps: 1.3, stomps: 2.2 }[this.e.kind] || 0.9) * this.sr; }
  next() {
    const e = this.e, sr = this.sr, n = this.s.x.length;
    e.glide();
    if (this.t >= n + this.gap() && !this.snd.length) this.loop();
    const act = this.acting(); let over = 0;
    if (act) { if (e.kind !== this.was) { this.was = e.kind; this.loop(); } this.misbehave(n); over = this.noises(n); } else this.was = '';
    const mod = act ? this.mod : null;
    let x = this.s.run(this.t, e.p, e.kind, mod);
    // From the first repeat of the hook, a backing singer joins in
    if (act && e.kind === 'pop') { const h = this.s2.run(this.t, e.p, e.kind, this.mod2); if (this.done) x = x * 0.85 + h * 0.5; }
    this.env += (Math.abs(x) - this.env) * (Math.abs(x) > this.env ? 0.02 : 0.0008);
    const said = Math.min(1, this.env * 8); // how much talking there is right now, let go slowly
    this.busy += (said - this.busy) / (sr * (said > this.busy ? 0.03 : 0.15));
    const y = this.extra(this.t / sr, (this.t - n) / sr, this.clock / sr, e.kind, e.p.special);
    if (!(mod && mod.still)) this.t += this.t >= 0 && this.t < n ? this.s.pace(e.p) * (mod ? mod.pace : 1) : 1; this.clock++;
    if (e.p.airy > 0.003) { const h = Math.random() * 2 - 1; this.air += (h - this.air) * 0.25; x = x * (1 - 0.25 * e.p.airy) + (h - this.air) * this.env * 0.55 * e.p.airy; }
    return e.run(x, y, true, over);
  }
  // t = seconds from the start of the words, u = seconds since they ended, c = seconds since Play.
  // These run all the way through: softer under the words, full strength in every pause.
  extra(t, u, c, kind, a) {
    if (!a || !kind) return 0;
    a *= 0.06; // set by ear on a phone: the 50% starting point is what used to be 3%
    const sr = this.sr, under = 1 - 0.5 * this.busy, noise = Math.random() * 2 - 1;
    const hiss = (f, q) => { const k = 2 * Math.sin(Math.PI * f / sr); this.lp += k * this.bp; const h = noise - this.lp - q * this.bp; this.bp += k * h; return this.bp; };
    const hump = (v, len) => v > 0 && v < len ? Math.sin(Math.PI * v / len) ** 0.7 : 0;
    if (kind === 'breath') {
      const v = c % 2.9, i = hump(v, 1.1), o = hump(v - 1.3, 1.4), s = hiss(v > 1.2 ? 420 : 900 + 500 * v, 0.25);
      return s * (i * 0.32 + o * 0.6) * a * under;
    }
    if (kind === 'growl') return hiss(300, 0.5) * this.env * 0.9 * a;
    if (kind === 'whisper') return hiss(1800, 0.8) * this.env * 0.35 * a;
    if (kind === 'beeps') {
      // Loud beep either side of the words, small blips and radio static all the way through
      const v = c % 1.6 - 1.2, blip = v > 0 && v < 0.09, first = t > -0.35 && t < -0.1, last = u > 0.12 && u < 0.37;
      const on = first ? 2525 : last ? 2475 : blip ? 1900 : 0, fuzz = hiss(2200, 1) * 0.13 * a * under;
      if (!on) return fuzz;
      this.ph = (this.ph + TAU * on / sr) % TAU;
      const edge = first ? Math.min(t + 0.35, -0.1 - t) : last ? Math.min(u - 0.12, 0.37 - u) : Math.min(v, 0.09 - v);
      return fuzz + Math.sin(this.ph) * (first || last ? 0.16 : 0.15 * under) * a * Math.min(1, edge * 200);
    }
    if (kind === 'stomps') {
      let y = 0; const v = c % 0.75; // one heavy footstep every three quarters of a second
      if (v < 0.5) y = Math.sin(TAU * (90 * v + 6 * (1 - Math.exp(-v * 25)))) * Math.exp(-v * 9) * Math.min(1, v * 400) + noise * 0.3 * Math.exp(-v * 50);
      return Math.tanh(y * 3) * 0.4 * a * (1 - 0.3 * this.busy); // the crunch is what a small phone speaker can play
    }
    if (kind === 'bubbles') {
      if (Math.random() < 7 / sr) this.bub.push({ v: 0, f: 250 + Math.random() * 500, l: 0.05 + Math.random() * 0.09, g: 0.05 + Math.random() * 0.12, ph: 0 });
      let y = 0;
      this.bub = this.bub.length && this.bub.some(b => b.v >= 1) ? this.bub.filter(b => b.v < 1) : this.bub;
      for (const b of this.bub) { b.v += 1 / (b.l * sr); b.ph += TAU * b.f * (1 + b.v * 1.2) / sr; y += Math.sin(b.ph) * Math.sin(Math.PI * Math.min(1, b.v)) * b.g; }
      return y * a;
    }
    return 0;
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
      this.pl = new Player(sampleRate, this.e); this.rec = new Float32Array(4096); this.ri = 0;
      this.li = 0; this.lo = 0; this.lc = 0;
      this.port.onmessage = ({ data: m }) => {
        if (m.params) this.e.set(m.params);
        if ('guard' in m) this.guard = m.guard;
        if (m.sounds) this.pl.sounds = m.sounds;
        if ('kind' in m) this.e.kind = m.kind;
        if (m.again) this.pl.start();
        if (m.clip) this.pl.load(m.clip, m.marks);
        if (m.mode) {
          if (this.mode === 'rec' && m.mode !== 'rec') {
            this.port.postMessage({ rec: this.rec.slice(0, this.ri), end: true }); this.ri = 0;
          }
          if (m.mode !== 'idle') { this.e.clear(); this.g.reset(); this.pl.start(); this.out = 0; }
          this.mode = m.mode;
        }
      };
    }
    process(ins, outs) {
      const mic = ins[0][0], o = outs[0][0], mode = this.mode;
      for (let i = 0; i < o.length; i++) {
        const m = mic ? mic[i] : 0;
        let x = 0;
        if (mode === 'live') x = m * 1.5;
        else if (mode === 'rec') {
          this.rec[this.ri++] = m;
          if (this.ri === 4096) { this.port.postMessage({ rec: this.rec.slice() }); this.ri = 0; }
        }
        const on = mode === 'live' || mode === 'play' ? 1 : 0;
        this.out += (on - this.out) * 0.003;
        let y = (mode === 'play' ? this.pl.next() : this.e.run(x)) * this.out;
        if (mode === 'live' && this.guard) y *= this.g.run(m);
        o[i] = y;
        const s = mode === 'rec' ? m * 2 : mode === 'play' ? this.pl.env * 2 : x;
        this.li = Math.max(this.li, Math.abs(s)); this.lo = Math.max(this.lo, Math.abs(y));
      }
      this.lc += o.length;
      if (this.lc > sampleRate / 30) {
        this.port.postMessage({ level: this.li, out: this.lo, prog: this.pl.prog, noisy: !!this.pl.noisy, howl: this.g.hit });
        this.li = this.lo = this.lc = 0; this.g.hit = false;
      }
      return true;
    }
  });
}
