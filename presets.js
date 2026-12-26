// The ready-made voices. hz = the pitch to aim for (none = keep the speaker's own pitch).
// size = how small the mouth and throat sound: a grown man is 1, a child about 1.25, a giant about 0.65.
// flat = 1 speaks on one note. boost evens out the loudness.
// special = [sound, its slider name, amount]. Everything else is a slider amount, 0 to 100.
export const PRESETS = [
  { id: 'villain', name: 'Space Villain', color: '#ff5a4d', boost: 0.6, hz: 88, size: 0.82, flat: 0.5, robot: 12, radio: 12, cave: 10, special: ['breath', 'Breathing', 50] },
  { id: 'robot', name: 'Robot', color: '#2fd67b', boost: 0.8, hz: 140, size: 1, flat: 1, robot: 45, radio: 10 },
  { id: 'alien', name: 'Alien', color: '#b6f23c', boost: 0.7, hz: 330, size: 0.85, robot: 15, wobble: 45, echo: 20 },
  { id: 'giant', name: 'Giant', color: '#ff8a1f', boost: 0.2, hz: 72, size: 0.66, cave: 30, special: ['stomps', 'Stomps', 50] },
  { id: 'ghost', name: 'Ghost', color: '#d9e6ff', hz: 230, size: 1, wobble: 30, echo: 45, cave: 60, special: ['whisper', 'Whisper', 50] },
  { id: 'chipmunk', name: 'Chipmunk', color: '#ff2e88', boost: 0.25, hz: 480, size: 1.75 },
  { id: 'dragon', name: 'Dragon', color: '#a56bff', boost: 0.5, hz: 80, size: 0.7, cave: 30, special: ['growl', 'Growl', 50] },
  { id: 'baby', name: 'Baby', color: '#ffb3d1', boost: 0.2, hz: 400, size: 1.5, wobble: 8 },
  { id: 'astronaut', name: 'Astronaut', color: '#ffffff', radio: 70, echo: 6, special: ['beeps', 'Beeps', 50] },
  { id: 'underwater', name: 'Underwater', color: '#27a9ff', wobble: 35, special: ['bubbles', 'Bubbles', 50] },

  // People. The child does the accent; line gives them something to act out.
  { id: 'butler', name: 'Posh Butler', color: '#8fd3ff', boost: 0.35, hz: 115, size: 0.97, flat: -0.35, nasal: 0.45, warm: 0.2, lines: ['Dinner is served. I do hope you like sprouts.', 'Sir, there appears to be a hippo in the bath.', 'I shall fetch your slippers at once, Your Grace.'] },
  { id: 'lady', name: 'Posh Lady', color: '#f3a6ff', boost: 0.4, hz: 235, size: 1.1, flat: -0.35, nasal: 0.35, bright: 0.3, lines: ['Darling, who put jam on my tiara?', 'One simply does not eat soup with a fork!', 'Somebody fetch my smallest, fluffiest dog.'] },
  { id: 'trailer', name: 'Movie Trailer', color: '#ff5a4d', hz: 76, size: 0.85, flat: 0.35, warm: 0.9, rasp: 0.12, speed: 0.8, pause: 1.5, fall: 0.45, creak: 0.6, cave: 12, lines: ['In a world with no biscuits... one kid stood up.', 'This summer... bedtime... is cancelled.', 'They told him to tidy his room. He said... NO.'] },
  { id: 'wizard', name: 'Old Wizard', color: '#a56bff', boost: 0.4, hz: 108, size: 0.95, flat: -0.3, tremor: 0.45, rasp: 0.25, cave: 25, lines: ['Who dares to wake me from my nap?', 'Beware! That potion turns you into a turnip.', 'I had a spell for this. Now, where are my glasses?'] },
  { id: 'granny', name: 'Granny', color: '#ffb3d1', boost: 0.75, hz: 215, size: 1.12, flat: -0.25, tremor: 0.6, nasal: 0.25, speed: 0.88, pause: 1.2, fall: 0.12, airy: 0.5, thin: 0.5, creak: 0.3, lines: ['Ooh, have you grown? Have another cake, dear.', 'Turn that music down! Actually, turn it up.', 'In my day, we had one toy, and it was a stick.'] },
  { id: 'pirate', name: 'Pirate', color: '#ff8a1f', boost: 0.4, hz: 96, size: 0.9, flat: -0.35, rasp: 0.5, warm: 0.3, lines: ['Arrr! Who has eaten all me fish fingers?', 'Walk the plank, ye smelly sock!', 'There be treasure under the sofa, I tell ye!'] },
  { id: 'commentator', name: 'Sports Fan', color: '#2fd67b', boost: 0.75, hz: 175, size: 1.02, flat: -0.3, bright: 0.45, speed: 1.22, pause: 0.6, rise: 0.4, swoop: 0.3, shout: 0.5, radio: 14, lines: ['She shoots... she scores! The crowd goes bananas!', 'And here comes Dad, last again, in his slippers!', 'Unbelievable! He has dropped his ice cream!'] },
  { id: 'geezer', name: 'Geezer', color: '#ffd21e', boost: 0.4, hz: 110, size: 1, flat: -0.15, nasal: 0.75, rasp: 0.15, lines: ['Oi oi! Who wants a cup of tea, then?', 'Lovely jumpers, two for a pound!', 'You are only supposed to eat ONE biscuit!'] },
];

// The engine settings a preset uses that have no slider
const PLAIN = { flat: 0, boost: 0, nasal: 0, warm: 0, bright: 0, tremor: 0, rasp: 0, speed: 1, pause: 1, fall: 0, rise: 0, swoop: 0, creak: 0, shout: 0, airy: 0, thin: 0 };
export const hidden = p => Object.fromEntries(Object.entries(PLAIN).map(([k, v]) => [k, p?.[k] ?? v]));

// Typical mouth-and-throat size for a speaking pitch: man 120 Hz = 1, woman 210 = 1.17, child 270 = 1.25
const ownSize = hz => Math.max(0.95, Math.min(1.32, 1 + 0.214 * Math.log2(hz / 120)));

// Slider positions that turn this speaker (at speakerHz) into the preset. Unknown pitch: assume a child.
export function fit(p, speakerHz) {
  const hz = speakerHz || 270, oct = p.hz ? Math.log2(p.hz / hz) : 0, pc = v => Math.round(Math.max(0, Math.min(1, v / 2)) * 100);
  const chipmunk = pc(oct), monster = pc(-oct);
  const size = p.size ? Math.log2(p.size / ownSize(hz)) - 0.008 * chipmunk + 0.009 * monster : 0;
  return { chipmunk, monster, size };
}
