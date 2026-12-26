// The four voices. hz = pitch to aim for, size = how small the mouth and throat sound (grown man = 1).
// special = [how it misbehaves, its slider name, starting amount].
export const PRESETS = [
  { id: 'fart', name: 'Fart Monster', color: '#8fdc3c', hz: 88, size: 0.74, flat: -0.2, rasp: 0.2, warm: 0.4, boost: 0.3, special: ['fart', 'Farts', 50] },
  { id: 'burp', name: 'Burp Baby', color: '#ff8fc0', hz: 400, size: 1.5, flat: -0.2, boost: 0.2, special: ['burp', 'Burps', 50] },
  { id: 'helium', name: 'Helium Hamster', color: '#ffa22e', hz: 760, size: 1.85, boost: 0.3, special: ['helium', 'Pops', 50] },
  { id: 'pop', name: 'Accidental Pop Star', color: '#b48cff', bright: 0.25, echo: 14, cave: 8, special: ['pop', 'Music', 50] },
];

// Typical mouth-and-throat size for a speaking pitch: man 120 Hz = 1, woman 210 = 1.17, child 270 = 1.25
const ownSize = hz => Math.max(0.95, Math.min(1.32, 1 + 0.214 * Math.log2(hz / 120)));

// Slider positions that turn this speaker (at speakerHz) into the voice. Unknown pitch: assume a child.
export function fit(p, speakerHz) {
  const hz = speakerHz || 270, oct = p.hz ? Math.log2(p.hz / hz) : 0, pc = v => Math.round(Math.max(0, Math.min(1, v / 2)) * 100);
  const chipmunk = pc(oct), monster = pc(-oct);
  const size = p.size ? Math.log2(p.size / ownSize(hz)) - 0.008 * chipmunk + 0.009 * monster : 0;
  return { chipmunk, monster, size };
}

// The engine settings a voice uses that have no slider
const PLAIN = { flat: 0, boost: 0, nasal: 0, warm: 0, bright: 0, tremor: 0, rasp: 0, speed: 1, pause: 1, fall: 0, rise: 0, swoop: 0, creak: 0, shout: 0, airy: 0, thin: 0 };
export const hidden = p => Object.fromEntries(Object.entries(PLAIN).map(([k, v]) => [k, p?.[k] ?? v]));
