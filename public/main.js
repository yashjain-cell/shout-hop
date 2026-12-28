import { birdFor, CHICKEN, FLY, KINDS, newGame, nextObstacle, step, stretch, toLevel, W } from './game.js';

const H = 540;
const GROUND = 440;
const FONT = '"Baloo 2", "Nirmala UI", "Kohinoor Devanagari", "Noto Sans Devanagari", sans-serif';
const $ = (id) => document.getElementById(id);
const canvas = $('c');
const ctx = canvas.getContext('2d');
const pick = (list) => list[Math.floor(Math.random() * list.length)];
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

const PRAISE = ['शाबाश!', 'वाह!', 'क्या चीख है!', 'पड़ोसी जाग गए!', 'एकदम झकास!', 'गला है या लाउडस्पीकर?'];
const TEASE = ['अरे मुर्गी!', 'नाश्ता नहीं किया क्या?', 'इतना धीरे? मच्छर हो क्या?', 'ज़ोर से बोलो ना!', 'आवाज़ कहाँ गई?'];

let game = newGame();
let playing = false;
let voice; // { read, context } once the microphone is on
let useKeys = false;
let calibration; // { floor, max }
let held = false;
let keyLevel = 0;
let toast = { text: '', until: 0 };

// ---------- microphone ----------

async function openMic() {
  // The browser's voice clean-up treats a long "haaaa" as noise and evens out loudness. Turn it all off.
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
  });
  const context = new AudioContext();
  await context.resume();
  const analyser = context.createAnalyser();
  analyser.fftSize = 2048;
  context.createMediaStreamSource(stream).connect(analyser);
  const samples = new Float32Array(analyser.fftSize);
  stream.getAudioTracks()[0].onended = () => {
    voice = undefined;
    playing = false;
    home('माइक बंद हो गया', 'Your microphone was disconnected. Plug it in and try again.');
  };
  const read = () => {
    analyser.getFloatTimeDomainData(samples);
    let sum = 0;
    for (const s of samples) sum += s * s;
    return Math.max(-90, 10 * Math.log10(sum / samples.length + 1e-12));
  };
  return { read, context };
}

// Loudness that `share` of the samples stay under, over `ms`.
async function measure(ms, share) {
  const heard = [];
  for (const end = performance.now() + ms; performance.now() < end; await sleep(30)) {
    if (!voice) throw new Error('Microphone lost');
    heard.push(voice.read());
  }
  return heard.sort((a, b) => a - b)[Math.floor(heard.length * share)];
}

async function calibrate() {
  show('🤫 चुप रहो…', 'दो सेकंड बिल्कुल शांत।', 'Stay quiet for two seconds.');
  await sleep(400);
  const floor = await measure(1600, 0.8);
  for (;;) {
    show('📢 अब चीखो: हाऽऽऽऽऽ!', 'पूरी ताक़त से, रुकना मत!', 'Shout HAAAAA as loud as you will in the game.');
    await sleep(700);
    const max = await measure(2000, 0.7);
    if (max - floor >= 15) return { floor, max };
    show('😴 बस इतना?', 'मुर्गी को सुनाई नहीं दिया। फिर से!', 'Too quiet. Try again, or move closer to the mic.');
    await sleep(1800);
  }
}

// A rubber-chicken squawk.
function squawk() {
  if (!voice) return;
  const { context } = voice;
  const now = context.currentTime;
  const osc = context.createOscillator();
  const gain = context.createGain();
  osc.type = 'sawtooth';
  osc.frequency.setValueAtTime(500, now);
  osc.frequency.linearRampToValueAtTime(1150, now + 0.1);
  osc.frequency.linearRampToValueAtTime(380, now + 0.45);
  gain.gain.setValueAtTime(0.12, now);
  gain.gain.exponentialRampToValueAtTime(0.001, now + 0.45);
  osc.connect(gain).connect(context.destination);
  osc.start(now);
  osc.stop(now + 0.45);
}

function currentLevel(dt) {
  if (!useKeys) return voice ? toLevel(voice.read(), calibration.floor, calibration.max) : 0;
  keyLevel = Math.min(1, Math.max(0, keyLevel + (held ? 1.8 : -4) * dt));
  return keyLevel;
}

// ---------- screens ----------

function show(title, text, sub, buttons = false) {
  $('panel').hidden = false;
  $('title').textContent = title;
  $('text').textContent = text;
  $('sub').textContent = sub;
  $('buttons').hidden = !buttons;
}
const home = (title, sub) => show(title, 'ठीक करके फिर से चीखो।', sub, true);

async function start(keys) {
  $('buttons').hidden = true;
  useKeys = keys;
  try {
    if (!keys) {
      voice ??= await openMic();
      calibration ??= await calibrate();
    }
  } catch (e) {
    console.error(e);
    return home('🎤 माइक नहीं मिला', 'Allow the microphone for this site in your browser, then try again.');
  }
  keyLevel = 0;
  held = false;
  toast = { text: '', until: 0 };
  game = newGame();
  playing = true;
  $('panel').hidden = true;
  document.activeElement?.blur();
}

async function finish() {
  playing = false;
  const { score, bestScream } = game;
  const bird = birdFor(score);
  show(
    `तुम हो: ${bird.name}!`,
    `स्कोर ${score} · सबसे लंबी चीख ${bestScream.toFixed(1)} सेकंड`,
    useKeys ? `${bird.en}. Practice runs are not on the leaderboard.` : `You are a ${bird.en}. Shout again to become a better bird!`,
    true,
  );
  $('mic').textContent = '🎤 फिर से चीखो';
  if (!useKeys) await loadScores({ score, screamMs: Math.min(120_000, Math.round(bestScream * 1000)) });
}

async function loadScores(result) {
  try {
    const reply = await fetch('/api/scores', result && {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(result),
    });
    if (reply.status === 401) throw new Error('You are signed out. Reload the page to sign in.');
    if (!reply.ok) throw new Error(result ? 'Your score was not saved.' : 'The leaderboard did not load.');
    const rows = await reply.json();
    $('scores').replaceChildren(...rows.map((row) => {
      const li = document.createElement('li');
      li.className = row.me ? 'me' : '';
      for (const [tag, text] of [
        ['span', row.name],
        ['b', row.score],
        ['small', `📢 ${(row.screamMs / 1000).toFixed(1)}s`],
      ]) li.appendChild(document.createElement(tag)).textContent = text;
      return li;
    }));
    $('boardnote').textContent = rows.length ? '' : 'अभी कोई नहीं। पहली चीख तुम्हारी!';
  } catch (e) {
    $('boardnote').textContent = e.message;
  }
}

// ---------- drawing ----------

function text(value, x, y, size, color = '#fff', align = 'left', maxWidth = Infinity) {
  ctx.font = `800 ${size}px ${FONT}`;
  const width = ctx.measureText(value).width;
  if (width > maxWidth) ctx.font = `800 ${(size * maxWidth) / width}px ${FONT}`;
  ctx.textAlign = align;
  ctx.lineJoin = 'round';
  ctx.lineWidth = Math.max(4, size / 6);
  ctx.strokeStyle = '#3b2314';
  ctx.strokeText(value, x, y);
  ctx.fillStyle = color;
  ctx.fillText(value, x, y);
}
function box(x, y, w, h, fill, r = 0) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);
  ctx.fillStyle = fill;
  ctx.fill();
}
function outlined(x, y, w, h, fill, r = 0) {
  box(x, y, w, h, fill, r);
  ctx.lineWidth = 4;
  ctx.strokeStyle = '#3b2314';
  ctx.stroke();
}
function oval(x, y, rx, ry, fill, line = false) {
  ctx.beginPath();
  ctx.ellipse(x, y, rx, ry, 0, 0, Math.PI * 2);
  ctx.fillStyle = fill;
  ctx.fill();
  if (line) {
    ctx.lineWidth = 4;
    ctx.strokeStyle = '#3b2314';
    ctx.stroke();
  }
}
function triangle(points, fill) {
  ctx.beginPath();
  for (const [x, y] of points) ctx.lineTo(x, y);
  ctx.closePath();
  ctx.fillStyle = fill;
  ctx.fill();
  ctx.lineWidth = 3;
  ctx.strokeStyle = '#3b2314';
  ctx.stroke();
}

function drawWorld(t, moved) {
  const sky = ctx.createLinearGradient(0, 0, 0, GROUND);
  sky.addColorStop(0, '#5cc0ea');
  sky.addColorStop(1, '#fff0c2');
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, W, H);
  oval(820, 90, 44, 44, '#ffd23f');
  for (let i = 0; i < 4; i++) {
    const x = ((i * 320 - moved * 0.15) % 1280 + 1280) % 1280 - 150;
    oval(x, 90 + (i % 2) * 60, 55, 20, '#ffffffcc');
    oval(x + 25, 76 + (i % 2) * 60, 32, 22, '#ffffffcc');
  }
  for (let i = 0; i < 5; i++) {
    const x = ((i * 300 - moved * 0.35) % 1500 + 1500) % 1500 - 250;
    oval(x, GROUND + 30, 210, 130, i % 2 ? '#8ccf6b' : '#74bd58');
  }
  box(0, GROUND, W, H - GROUND, '#c98d4e');
  box(0, GROUND, W, 14, '#5fa845');
  for (let i = 0; i < 14; i++) {
    const x = ((i * 80 - moved) % 1120 + 1120) % 1120 - 80;
    box(x, GROUND + 42 + (i % 3) * 16, 34, 6, '#a9713a', 3);
  }
}

function drawObstacle(o, t) {
  const { x, w, h } = o;
  const top = GROUND - h;
  if (o.kind === 'small') {
    oval(x + w / 2, GROUND - 28, w / 2 + 8, 30, '#d2622a', true);
    outlined(x + w / 2 - 15, top, 30, 14, '#e8843f', 5);
  } else if (o.kind === 'long') {
    box(x, GROUND - 4, w, 64, '#2f9fd0', 12);
    for (let i = 20; i < w - 20; i += 70) {
      const bite = Math.abs(Math.sin(t * 5 + i)) * 14;
      triangle([[x + i, GROUND - 4], [x + i + 44, GROUND - 14], [x + i + 44, GROUND - 2]], '#3f8f3a');
      triangle([[x + i, GROUND - 14 - bite], [x + i + 44, GROUND - 32], [x + i + 44, GROUND - 16]], '#4fae48');
      oval(x + i + 38, GROUND - 34, 5, 5, '#fff', true);
    }
  } else if (o.kind === 'tall') {
    outlined(x, top, w, h, '#c4492d', 4);
    for (let y = top + 22; y < GROUND; y += 22) box(x + 2, y, w - 4, 3, '#f0c7a0');
    for (let y = top, i = 0; y < GROUND - 10; y += 22, i++) box(x + w * (i % 2 ? 0.3 : 0.65), y + 2, 3, 20, '#f0c7a0');
  } else {
    // A truck, naturally.
    outlined(x, top, w * 0.72, h - 26, '#e8a317', 8);
    outlined(x + w * 0.04, top + 14, w * 0.64, h * 0.36, '#1c7c54', 6);
    text('HORN OK', x + w * 0.36, top + 14 + h * 0.17, Math.min(28, w * 0.1), '#ffe08a', 'center');
    text('PLEASE', x + w * 0.36, top + 14 + h * 0.32, Math.min(28, w * 0.1), '#ffe08a', 'center');
    outlined(x + w * 0.72, top + h * 0.12, w * 0.28, h * 0.88 - 26, '#d1335b', 10);
    outlined(x + w * 0.77, top + h * 0.22, w * 0.19, h * 0.24, '#bfe9f7', 6);
    for (const at of [0.16, 0.5, 0.86]) {
      oval(x + w * at, GROUND - 22, 24, 24, '#2b2b2b', true);
      oval(x + w * at, GROUND - 22, 9, 9, '#ddd');
    }
  }
}

function drawBird(g) {
  if (playing && g.t < g.hurtUntil && Math.floor(g.t * 12) % 2) return;
  const bird = birdFor(g.score);
  const loud = Math.min(1, g.level);
  const shake = loud > 0.6 ? (Math.random() - 0.5) * 6 * loud : 0;
  const flying = g.alt > 6;
  ctx.save();
  ctx.translate(CHICKEN.x + CHICKEN.w / 2 + shake, GROUND - g.alt - 32);
  ctx.rotate(-0.25 * loud);
  // legs
  ctx.strokeStyle = '#e58a1f';
  ctx.lineWidth = 5;
  for (const side of [-1, 1]) {
    const swing = flying ? -8 : Math.sin(g.t * 16) * 10 * side;
    ctx.beginPath();
    ctx.moveTo(side * 7, 20);
    ctx.lineTo(side * 7 + swing, 34);
    ctx.stroke();
  }
  triangle([[-22, 0], [-48, -20], [-42, 10]], bird.wing);
  oval(0, 0, 30, 26, bird.body, true);
  oval(18, -24, 18, 17, bird.body, true);
  for (const x of [10, 18, 26]) oval(x, -43, 5, 7, '#e02f2f');
  // the beak opens with your voice
  const open = 3 + loud * 17;
  triangle([[33, -27], [56 + loud * 6, -24 - open], [35, -18]], '#f6a21a');
  triangle([[33, -20], [52 + loud * 6, -16 + open], [31, -12]], '#e58a1f');
  oval(23, -28, 6 + loud * 3, 6 + loud * 3, '#fff', true);
  oval(25, -28, 3, 3, '#111');
  // wing
  ctx.rotate(flying ? Math.sin(g.t * 28) * 0.7 : 0.1);
  oval(-8, 2, 17, 11, bird.wing, true);
  ctx.restore();
}

function drawHud(g) {
  text(`${g.score}`, 24, 52, 40);
  text('❤️'.repeat(g.lives), 24, 92, 24);
  text(birdFor(g.score).name, W - 24, 50, 30, '#ffe08a', 'right');

  // loudness meter, with a mark at what the next obstacle needs
  const [mx, my, mh] = [W - 54, 90, 300];
  const next = nextObstacle(g);
  const enough = next && g.level >= next.need;
  outlined(mx, my, 28, mh, '#fffaf0', 14);
  const fill = Math.min(1, g.level) * (mh - 8);
  if (fill > 2) box(mx + 4, my + mh - 4 - fill, 20, fill, enough ? '#2fa84f' : '#f08a24', 10);
  if (next) {
    const y = my + mh - 4 - next.need * (mh - 8);
    box(mx - 12, y - 3, 52, 6, '#c93c1d', 3);
    text('यहाँ तक', mx - 18, y + 7, 18, '#fff', 'right');
  }

  if (next) {
    const big = next.kind === 'boss';
    const beat = big ? 1 + Math.sin(g.t * 12) * 0.06 : 1;
    const inside = next.x < CHICKEN.x + CHICKEN.w + 130;
    const word = `${stretch(next.word, inside ? Math.max(0.4, g.scream) : { small: 0, long: 1.4, tall: 0.8, boss: 1.4 }[next.kind])}!`;
    text(word, 560, 84, (big ? 68 : 54) * beat, big ? '#ff5a36' : '#fff', 'center', 560 * beat);
    text(`${next.roman} · ${KINDS[next.kind].tip}`, 560, 124, 22, '#ffe08a', 'center');
  }
  if (g.t < toast.until) text(toast.text, CHICKEN.x + 60, Math.max(170, GROUND - g.alt - 110), 28, '#fff');
}

let before = performance.now();
let idle = 0;
let moved = 0;
function frame(now) {
  const dt = Math.min(0.05, (now - before) / 1000);
  before = now;
  if (playing) {
    step(game, currentLevel(dt), dt);
    moved += game.speed * dt;
    for (const event of game.events.splice(0)) {
      if (event === 'over') finish();
      else {
        toast = { text: pick(event === 'hit' ? TEASE : PRAISE), until: game.t + 1.3 };
        if (event === 'hit') squawk();
      }
    }
  } else {
    idle += dt;
  }
  const ratio = Math.min(2, devicePixelRatio || 1);
  if (canvas.width !== W * ratio) {
    canvas.width = W * ratio;
    canvas.height = H * ratio;
  }
  ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
  drawWorld(game.t + idle, moved);
  for (const o of game.obstacles) drawObstacle(o, game.t + idle);
  drawBird(game);
  if (playing) drawHud(game);
  requestAnimationFrame(frame);
}

// ---------- input ----------

$('mic').onclick = () => start(false);
$('keys').onclick = () => start(true);
addEventListener('keydown', (e) => {
  if (e.code === 'Space' && playing) {
    e.preventDefault();
    held = true;
  }
});
addEventListener('keyup', (e) => { if (e.code === 'Space') held = false; });
canvas.addEventListener('pointerdown', () => { held = true; });
for (const type of ['pointerup', 'pointercancel']) addEventListener(type, () => { held = false; });
addEventListener('blur', () => { held = false; });

fetch('/api/me').then((r) => r.json()).then((me) => { $('me').textContent = me.name ?? ''; }).catch(() => {});
loadScores();
requestAnimationFrame(frame);
