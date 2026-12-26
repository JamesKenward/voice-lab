// The ready-made voices. hz = the pitch to aim for (none = keep the speaker's own pitch).
// size = how small the mouth and throat sound: a grown man is 1, a child about 1.25, a giant about 0.65.
// flat = 1 speaks on one note. boost evens out the loudness.
// special = [sound, its slider name, amount]. Everything else is a slider amount, 0 to 100.
export const PRESETS = [
  { id: 'villain', name: 'Space Villain', color: '#ff5a4d', boost: 0.6, hz: 88, size: 0.82, flat: 0.5, robot: 12, radio: 12, cave: 10, special: ['breath', 'Breathing', 70] },
  { id: 'robot', name: 'Robot', color: '#2fd67b', boost: 0.8, hz: 140, size: 1, flat: 1, robot: 45, radio: 10 },
  { id: 'alien', name: 'Alien', color: '#b6f23c', boost: 0.7, hz: 330, size: 0.85, robot: 15, wobble: 45, echo: 20 },
  { id: 'giant', name: 'Giant', color: '#ff8a1f', boost: 0.2, hz: 72, size: 0.66, cave: 30, special: ['stomps', 'Stomps', 60] },
  { id: 'ghost', name: 'Ghost', color: '#d9e6ff', hz: 230, size: 1, wobble: 30, echo: 45, cave: 60, special: ['whisper', 'Whisper', 70] },
  { id: 'chipmunk', name: 'Chipmunk', color: '#ff2e88', boost: 0.25, hz: 480, size: 1.75 },
  { id: 'dragon', name: 'Dragon', color: '#a56bff', boost: 0.5, hz: 80, size: 0.7, cave: 30, special: ['growl', 'Growl', 80] },
  { id: 'baby', name: 'Baby', color: '#ffb3d1', boost: 0.2, hz: 400, size: 1.5, wobble: 8 },
  { id: 'astronaut', name: 'Astronaut', color: '#ffffff', radio: 70, echo: 6, special: ['beeps', 'Beeps', 60] },
  { id: 'underwater', name: 'Underwater', color: '#27a9ff', wobble: 35, special: ['bubbles', 'Bubbles', 70] },
];

// Typical mouth-and-throat size for a speaking pitch: man 120 Hz = 1, woman 210 = 1.17, child 270 = 1.25
const ownSize = hz => Math.max(0.95, Math.min(1.32, 1 + 0.214 * Math.log2(hz / 120)));

// Slider positions that turn this speaker (at speakerHz) into the preset. Unknown pitch: assume a child.
export function fit(p, speakerHz) {
  const hz = speakerHz || 270, oct = p.hz ? Math.log2(p.hz / hz) : 0, pc = v => Math.round(Math.max(0, Math.min(1, v / 2)) * 100);
  const chipmunk = pc(oct), monster = pc(-oct);
  const size = p.size ? Math.log2(p.size / ownSize(hz)) - 0.008 * chipmunk + 0.009 * monster : 0;
  return { chipmunk, monster, size };
}
