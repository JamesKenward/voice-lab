// The funny noises. Each kind is made up by the code below until real recordings are listed here.
export const FILES = { fart: [], squeak: [], burp: [], giggle: [], pop: [], sip: [], cheer: [] };

const TAU = Math.PI * 2, R = (a, b) => a + Math.random() * (b - a);
const make = (sr, secs, f) => { const b = new Float32Array(Math.round(sr * secs)); for (let i = 0; i < b.length; i++) b[i] = f(i / sr, i / b.length); return b; };
const level = (b, to = 0.8) => { let p = 1e-9; for (const v of b) p = Math.max(p, Math.abs(v)); for (let i = 0; i < b.length; i++) b[i] *= to / p; return b; };
const band = sr => { let l = 0, b = 0; return (x, f, q) => { const k = 2 * Math.sin(Math.PI * Math.min(f, sr / 7) / sr); l += k * b; b += k * (x - l - q * b); return b; }; };
const ends = (u, a, z) => Math.min(1, u / a, (1 - u) / z);

// A flapping pulse, uneven like the real thing, buzzing through two resonances
function fart(sr, secs, from, to, wet = 0.3) {
  const a = band(sr), c = band(sr), d = band(sr); let ph = 0, wob = 0, amp = 1, flap = 1; const sway = R(3, 7), tone = R(0.85, 1.25);
  return level(make(sr, secs, (t, u) => {
    wob += (R(-1, 1) - wob) * 0.002;
    ph += from * Math.pow(to / from, u) * (1 + wob * 6 + 0.12 * Math.sin(TAU * sway * t) - (u > 0.8 ? (u - 0.8) * 1.8 : 0)) / sr;
    if (ph >= 1) { ph -= 1; amp = R(0.55, 1); flap = Math.random() < (u > 0.75 ? 0.3 : 0.04) ? 0.1 : 1; }
    const s = (Math.pow(1 - ph, 4) - 0.2 + R(-1, 1) * wet * (1 - ph)) * amp * flap;
    return Math.tanh((a(s, 260 * tone, 0.5) + c(s, 720 * tone, 0.35) * 1.3 + d(s, 1500 * tone, 0.5) * 0.7) * 3) * ends(u, 0.03, 0.08);
  }));
}
// Slow, rough throat pulses through an opening and closing mouth
function burp(sr, secs, f) {
  const a = band(sr), c = band(sr), d = band(sr); let ph = 0, step = 1, amp = 1;
  return level(make(sr, secs, (t, u) => {
    ph += f * (1.25 - 0.5 * u) * step / sr;
    if (ph >= 1) { ph -= 1; step = R(0.75, 1.3); amp = R(0.5, 1); }
    const s = (Math.pow(1 - ph, 6) - 0.14 + R(-1, 1) * 0.12) * amp, o = Math.sin(Math.PI * Math.min(1, u * 1.15));
    return Math.tanh((a(s, 380 + 420 * o, 0.18) + c(s, 850 + 450 * o, 0.18) * 0.9 + d(s, 2300, 0.3) * 0.35) * 4) * ends(u, 0.06, 0.25);
  }));
}
// A bang, then air escaping with a wandering squeak
function pop(sr, secs) {
  const a = band(sr), c = band(sr); let ph = 0, fl = 0, drift = 0;
  return level(make(sr, secs, (t, u) => {
    const bang = Math.exp(-t * 90) * R(-1, 1) * 2.5 + Math.exp(-t * 40) * Math.sin(TAU * 180 * t);
    if (t < 0.12) return bang;
    const v = (t - 0.12) / (secs - 0.12); drift += (R(-1, 1) - drift) * 0.0008;
    fl += (150 - 95 * v) / sr; ph += (1500 - 1050 * v) * (1 + drift * 9 + 0.1 * Math.sin(TAU * 9 * t)) / sr;
    const flap = 0.35 + 0.65 * Math.pow(1 - (fl % 1), 2);
    return (a(R(-1, 1), 1700 - 900 * v, 0.5) * 0.5 + c(Math.sin(TAU * ph) + 0.5 * Math.sin(TAU * 2 * ph), 1300, 1) * 0.5) * flap * Math.min(1, v * 30, (1 - v) * 5);
  }));
}
function giggle(sr) {
  const a = band(sr), c = band(sr); let ph = 0;
  return level(make(sr, 0.72, t => {
    const k = t % 0.18, n = Math.floor(t / 0.18); ph = (ph + (470 + n * 25 - k * 500) / sr) % 1;
    const s = (Math.pow(1 - ph, 3) - 0.25) * (k > 0.04 ? 1 : 0) + R(-1, 1) * (k < 0.05 ? 0.35 : 0.05);
    return (a(s, 480, 0.2) + c(s, 2400, 0.2) * 0.8) * Math.sin(Math.PI * Math.min(1, k / 0.15)) * (1 - n * 0.13);
  }), 0.6);
}
const sip = sr => { const a = band(sr); return level(make(sr, 0.45, (t, u) => a(R(-1, 1), 900 + 2600 * u, 0.25) * ends(u, 0.3, 0.1)), 0.35); };
function cheer(sr) {
  const a = band(sr), c = band(sr); let clap = 0, whoo = 0;
  return level(make(sr, 2.2, (t, u) => {
    if (Math.random() < 90 / sr) clap = R(0.4, 1); clap *= 1 - 180 / sr;
    whoo += (900 + 500 * Math.sin(Math.min(1, u * 2.2) * Math.PI)) / sr;
    return (c(R(-1, 1), 1500, 0.8) * clap * 1.6 + a(R(-1, 1), 900 + 200 * Math.sin(t * 5), 0.6) * 0.35 + Math.sin(TAU * whoo) * 0.12 * (u < 0.45 ? Math.sin(Math.PI * u / 0.45) : 0)) * ends(u, 0.1, 0.5);
  }), 0.55);
}

// ---------- pop songs: four bars of drums, bass and chords. chords are steps of the major scale. ----------
export const SCALE = [0, 2, 4, 5, 7, 9, 11];
export const note = d => 12 * Math.floor(d / 7) + SCALE[((d % 7) + 7) % 7];
const SONGS = [
  { bpm: 118, root: 261.63, chords: [0, 4, 5, 3], kick: [0, 2, 4, 6], bounce: 0 },
  { bpm: 104, root: 220, chords: [5, 3, 0, 4], kick: [0, 3, 4], bounce: 1 },
  { bpm: 130, root: 293.66, chords: [0, 5, 3, 4], kick: [0, 2, 4, 6], bounce: 2 },
];
function song(sr, s) {
  const half = 30 / s.bpm, b = new Float32Array(Math.round(half * 32 * sr)), hz = d => s.root * Math.pow(2, note(d) / 12);
  const put = (at, secs, f) => { const o = Math.round(at * sr), n = Math.round(secs * sr); for (let i = 0; i < n; i++) b[(o + i) % b.length] += f(i / sr, i / n); };
  const saw = p => 2 * (p % 1) - 1;
  for (let e = 0; e < 32; e++) {
    const at = e * half, k = e % 8, ch = s.chords[e >> 3];
    if (s.kick.includes(k)) put(at, 0.22, (t, u) => Math.sin(TAU * (60 * t + 4 * (1 - Math.exp(-t * 35)))) * (1 - u) * 0.9 + R(-1, 1) * Math.exp(-t * 300) * 0.4);
    if (k === 2 || k === 6) put(at, 0.16, (t, u) => (R(-1, 1) * 0.45 + Math.sin(TAU * 190 * t) * 0.3) * Math.exp(-t * 22));
    put(at + half / 2, 0.05, t => R(-1, 1) * 0.16 * Math.exp(-t * 90));
    if (s.bounce !== 1 || k % 2 === 0 || k === 3) { const f = hz(ch) / (s.root > 250 ? 2 : 1) / 2 * (s.bounce === 2 && k % 2 ? 2 : 1); put(at, half * 0.8, (t, u) => Math.tanh(Math.sin(TAU * f * t) * 2.5) * 0.32 * Math.min(1, (1 - u) * 6)); }
    if (s.bounce === 0 ? k % 2 === 1 : s.bounce === 1 ? k === 0 || k === 3 || k === 6 : k % 2 === 1 || k === 0)
      for (const d of [0, 2, 4]) { const f = hz(ch + d); put(at, half * 0.7, (t, u) => (saw(f * t) + saw(f * 1.006 * t)) * 0.045 * (1 - u) * Math.min(1, t * 300)); }
  }
  return { ...s, buf: level(b, 0.7) };
}

export function makeSounds(sr) {
  return {
    // Smallest first; the last one is the enormous one
    fart: [fart(sr, 0.28, 130, 100), fart(sr, 0.4, 95, 150, 0.2), fart(sr, 0.6, 85, 65, 0.4), fart(sr, 0.8, 150, 60), fart(sr, 1.1, 70, 95, 0.45), fart(sr, 2.6, 110, 48, 0.4)],
    squeak: [fart(sr, 0.2, 240, 430, 0.1), fart(sr, 0.3, 380, 260, 0.1)],
    burp: [burp(sr, 0.3, 95), burp(sr, 0.45, 80), burp(sr, 0.7, 70), burp(sr, 1, 62), burp(sr, 2.3, 54)],
    giggle: [giggle(sr)], pop: [pop(sr, 1.1), pop(sr, 1.6)], sip: [sip(sr)], cheer: [cheer(sr)],
    songs: SONGS.map(s => song(sr, s)),
  };
}

// Swap in real recordings where there are any
export async function loadSounds(ctx) {
  const all = makeSounds(ctx.sampleRate);
  for (const [kind, names] of Object.entries(FILES)) {
    const got = [];
    for (const n of names) try {
      const a = await ctx.decodeAudioData(await (await fetch('sounds/' + n)).arrayBuffer());
      got.push(level(a.getChannelData(0).slice(0, a.sampleRate * 6)));
    } catch (e) { console.warn('Could not use sounds/' + n, e); }
    if (got.length) all[kind] = got.sort((a, b) => a.length - b.length);
  }
  return all;
}
