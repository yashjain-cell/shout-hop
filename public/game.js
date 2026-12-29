// The rules of the game. No DOM and no audio, so test.js can play it.
export const W = 1400; // where obstacles start, far enough to see them coming
export const FLY = 330; // altitude in px at full shout (level 1)
export const CHICKEN = { x: 160, w: 44 };

export const KINDS = {
  small: { points: 10, words: ['हे', 'ओए', 'हो'], roman: ['HEY!', 'OYE!', 'HO!'], tip: 'छोटी चीख' },
  long: { points: 20, words: ['हा', 'आ', 'ओ'], roman: ['HAAAAAA', 'AAAAAA', 'OOOOOO'], tip: 'लंबा खींचो, साँस मत तोड़ो' },
  tall: { points: 25, words: ['जाओ', 'उड़ो', 'चलो'], roman: ['JAAOOO!', 'UDOOO!', 'CHALOOO!'], tip: 'और ज़ोर से!' },
  boss: { points: 50, words: ['बचाओ', 'भागो', 'हा'], roman: ['BACHAAOOO!!', 'BHAAGOOO!!', 'HAAAAAA!!'], tip: 'पूरी ताक़त! ज़ोर से और लंबा!' },
};

// What an obstacle looks like. Its kind alone decides the size and points.
export const LOOKS = {
  pot: { kind: 'small' },
  uncle: { kind: 'small', word: 'उठो', roman: 'UTHO!' },
  cooker: { kind: 'small' },
  croc: { kind: 'long' },
  buffalo: { kind: 'long' },
  wall: { kind: 'tall' },
  laddoo: { kind: 'tall' },
  truck: { kind: 'boss' },
  elephant: { kind: 'boss' },
};
export const OPENING = ['uncle', 'cooker', 'buffalo', 'laddoo', 'elephant']; // a new surprise each time

export const BIRDS = [
  { min: 0, name: 'चूज़ा', en: 'Chick', body: '#ffd84d', wing: '#f5b921' },
  { min: 100, name: 'मुर्गी', en: 'Hen', body: '#ffffff', wing: '#e3dccf' },
  { min: 250, name: 'मुर्गा', en: 'Rooster', body: '#e2703a', wing: '#8f3518' },
  { min: 500, name: 'मोर', en: 'Peacock', body: '#1f8fb8', wing: '#17a673' },
  { min: 900, name: 'बाज़', en: 'Falcon', body: '#6b4a34', wing: '#3d291c' },
];
export const birdFor = (score) => BIRDS.findLast((b) => score >= b.min);
export const nextBird = (score) => BIRDS.find((b) => score < b.min);
export const GOAL = BIRDS.at(-1).min; // becoming the last bird wins
export const HEART_BONUS = 100; // for each heart left at the win

// Avagraha is how Hindi writes a stretched vowel: हाऽऽऽ
export const stretch = (word, seconds) => word + 'ऽ'.repeat(Math.min(8, Math.floor(seconds * 5)));

// Loudness in dB to a level: 0 is silence, 1 is this player's own full shout.
export function toLevel(db, floor, max) {
  const quiet = floor + 6;
  return Math.min(1.1, Math.max(0, (db - quiet) / (max - quiet)));
}

export function newGame(rand = Math.random) {
  return {
    rand, t: 0, alt: 0, level: 0, lives: 3, score: 0, count: 0, speed: 260,
    obstacles: [], scream: 0, bestScream: 0, hurtUntil: 0, over: false, won: false, bonus: 0, events: [],
  };
}

function spawn(g) {
  const n = g.count++;
  const d = Math.min(1, n / 40);
  const any = (list) => list[Math.floor(g.rand() * list.length)];
  const kind = LOOKS[OPENING[n]]?.kind ?? (n % 5 === 4 ? 'boss' : any(['small', 'long', 'tall']));
  const look = OPENING[n] ?? any(Object.keys(LOOKS).filter((name) => LOOKS[name].kind === kind));
  const h = { small: 70, long: 50, tall: 165 + 45 * d, boss: 205 + 45 * d }[kind];
  const hold = { small: 0.18, long: 1.3 + 1.2 * d, tall: 0.18, boss: 0.9 + 0.9 * d }[kind];
  g.speed = 260 + 160 * d;
  const pick = Math.floor(g.rand() * 3);
  g.obstacles.push({
    kind, look, h, x: W, w: hold * g.speed,
    word: LOOKS[look].word ?? KINDS[kind].words[pick], roman: LOOKS[look].roman ?? KINDS[kind].roman[pick],
    need: (h + 30) / FLY, hit: false, passed: false,
  });
}

export function step(g, level, dt) {
  if (g.over) return;
  g.t += dt;
  g.level = level;

  // Louder is higher. Quick to rise and slower to sink, so a breath is not fatal.
  const target = level * FLY;
  g.alt += (target - g.alt) * (1 - Math.exp(-(target > g.alt ? 9 : 4) * dt));

  g.scream = level > 0.12 ? g.scream + dt : 0;
  g.bestScream = Math.max(g.bestScream, g.scream);

  const last = g.obstacles.at(-1);
  const gap = (2.2 - 0.7 * Math.min(1, g.count / 40)) * g.speed;
  if (!last || last.x + last.w + gap <= W) spawn(g);

  for (const o of g.obstacles) {
    o.x -= g.speed * dt;
    const touching = o.x < CHICKEN.x + CHICKEN.w && o.x + o.w > CHICKEN.x;
    if (touching && !o.hit && g.alt < o.h - 8) {
      o.hit = true;
      g.lives--;
      g.hurtUntil = g.t + 1.2;
      g.events.push('hit');
      if (g.lives === 0) {
        g.over = true;
        g.events.push('over');
        return;
      }
    }
    if (!o.passed && o.x + o.w <= CHICKEN.x) {
      o.passed = true;
      if (!o.hit) {
        g.score += KINDS[o.kind].points;
        g.events.push(`+${KINDS[o.kind].points}`);
        if (g.score >= GOAL) {
          g.won = g.over = true;
          g.bonus = g.lives * HEART_BONUS;
          g.score += g.bonus;
          g.events.push('over');
          return;
        }
      }
    }
  }
  g.obstacles = g.obstacles.filter((o) => o.x + o.w > -50);
}

export const nextObstacle = (g) => g.obstacles.find((o) => !o.passed && !o.hit);
