import { birdFor, CHICKEN, KINDS, newGame, nextObstacle, step, stretch, toLevel } from './game.js';
import { createScene } from './scene.js';

const $ = (id) => document.getElementById(id);
const canvas = $('c');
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
  $('title').textContent = title;
  $('text').textContent = text;
  $('sub').textContent = sub;
  $('buttons').hidden = $('how').hidden = $('board').hidden = !buttons;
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
  $('micword').textContent = '🎤 फिर से चीखो';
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

let scene;
try {
  scene = createScene(canvas);
} catch (e) {
  console.error(e);
  show('3D नहीं चल रहा', 'यह गेम 3D में चलता है।', 'This browser could not start 3D graphics. Turn on hardware acceleration, or try another browser.');
}

const set = (id, value) => { if ($(id).textContent !== value) $(id).textContent = value; };

function drawHud(g) {
  set('score', String(g.score));
  set('lives', '❤️'.repeat(g.lives) + '🖤'.repeat(3 - g.lives));
  set('bird', birdFor(g.score).name);
  set('toast', g.t < toast.until ? toast.text : '');

  // loudness meter, with a mark at what the next obstacle needs
  const next = nextObstacle(g);
  $('fill').style.clipPath = `inset(${100 - Math.min(1, g.level) * 100}% 0 0 0 round 99px)`;
  $('meter').classList.toggle('enough', !!next && g.level >= next.need);
  $('need').hidden = !next;
  $('call').hidden = !next;
  if (!next) return;
  $('need').style.bottom = `${next.need * 100}%`;
  const inside = next.x < CHICKEN.x + CHICKEN.w + 130;
  set('word', `${stretch(next.word, inside ? Math.max(0.4, g.scream) : { small: 0, long: 1.4, tall: 0.8, boss: 1.4 }[next.kind])}!`);
  $('word').className = next.kind;
  set('hint', `${next.roman} · ${KINDS[next.kind].tip}`);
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
        if (event === 'hit') {
          squawk();
          scene.hit();
        }
      }
    }
  } else {
    idle += dt;
  }
  document.body.classList.toggle('playing', playing);
  if (playing) drawHud(game);
  scene.draw(game, playing, game.t + idle, moved, dt);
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
if (scene) requestAnimationFrame(frame);
