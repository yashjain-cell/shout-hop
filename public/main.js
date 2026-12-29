import { birdFor, CHICKEN, GOAL, KINDS, newGame, nextBird, nextObstacle, step, stretch, toLevel } from './game.js';
import { createScene } from './scene.js';

const $ = (id) => document.getElementById(id);
const canvas = $('c');
const pick = (list) => list[Math.floor(Math.random() * list.length)];
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

const PRAISE = ['शाबाश!', 'वाह!', 'क्या चीख है!', 'पड़ोसी जाग गए!', 'एकदम झकास!', 'गला है या लाउडस्पीकर?'];
const TEASE = ['अरे मुर्गी!', 'नाश्ता नहीं किया क्या?', 'इतना धीरे? मच्छर हो क्या?', 'ज़ोर से बोलो ना!', 'आवाज़ कहाँ गई?'];

let game = newGame();
let playing = false;
let voice; // { read, context, label, close } once the microphone is on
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
  const close = () => {
    for (const track of stream.getTracks()) track.stop();
    context.close();
  };
  return { read, context, label: stream.getAudioTracks()[0].label, close };
}

const at = (heard, share) => heard.sort((a, b) => a - b)[Math.floor(heard.length * share)];

// Listens for up to `ms`, moving the bar on the panel. Stops early once `enough` says so.
async function listen(ms, enough = () => false) {
  const heard = [];
  $('heard').hidden = false;
  for (const end = performance.now() + ms; performance.now() < end && !enough(heard); await sleep(30)) {
    if (!voice) throw new Error('Microphone lost');
    const db = voice.read();
    heard.push(db);
    $('heardbar').style.transform = `scaleX(${Math.min(1, Math.max(0, (db + 75) / 65))})`;
  }
  return heard;
}

// Learns this room's quiet and this player's voice. Normal speech is enough to start.
async function calibrate() {
  show('🤫 चुप रहो…', 'दो सेकंड बिल्कुल शांत।', 'Stay quiet for two seconds.');
  await sleep(400);
  // A low share, so talking a little here does no harm. Some microphones send pure silence when it
  // is quiet, so the floor has a minimum: without it, room noise would count as a voice.
  const floor = Math.max(-62, at(await listen(1600), 0.3));
  show('📢 अब चीखो: हाऽऽऽऽऽ!', 'पूरी ताक़त से, रुकना मत!', 'Shout HAAAAA as loud as you will in the game. The bar shows what the microphone hears.');
  const loud = (heard) => heard.filter((db) => db > floor + 9);
  const heard = await listen(10_000, (all) => loud(all).length >= 30); // about a second of voice
  if (loud(heard).length >= 10) return { floor, max: Math.max(floor + 14, at(loud(heard), 0.7)) };
  const label = voice.label;
  voice.close();
  voice = undefined; // so the next try can use another microphone
  home('😴 आवाज़ नहीं आई', `No voice heard from "${label}". Check that it is not muted and is the right microphone for this site, then try again.`);
}

// ---------- the hen's voice ----------

// Parts of hen.wav, a recording of a real hen, as [start, end] in seconds.
const CLUCKS = [[0.38, 0.95], [0.98, 1.62], [1.78, 2.4], [4.38, 4.98]];
const SQUAWK = [4.38, 5.6];
const PITCH = { Chick: 1.3, Hen: 1, Rooster: 0.88, Peacock: 0.94, Falcon: 0.8 };
let sound; // { context, hen } after the first click
let quietUntil = 0;

function openSound() {
  if (sound) return sound.context.resume();
  sound = { context: new AudioContext() };
  fetch('/hen.wav')
    .then((r) => (r.ok ? r.arrayBuffer() : Promise.reject(new Error(`hen.wav: ${r.status}`))))
    .then((data) => sound.context.decodeAudioData(data))
    .then((hen) => { sound.hen = hen; })
    .catch((e) => console.error('The game plays without the hen:', e));
}

function sing([from, to], volume) {
  if (!sound?.hen) return;
  const { context, hen } = sound;
  const now = context.currentTime;
  const source = context.createBufferSource();
  const gain = context.createGain();
  const pitch = PITCH[birdFor(game.score).en] * (0.95 + Math.random() * 0.1);
  const end = now + (to - from) / pitch;
  source.buffer = hen;
  source.playbackRate.value = pitch;
  gain.gain.setValueAtTime(0, now);
  gain.gain.linearRampToValueAtTime(volume, now + 0.01);
  gain.gain.setValueAtTime(volume, end - 0.03);
  gain.gain.linearRampToValueAtTime(0, end);
  source.connect(gain).connect(context.destination);
  source.start(now, from, to - from);
  // The microphone hears the speakers too. After this gap only the player's own voice is left,
  // so the hen can never keep herself in the air.
  quietUntil = end + 0.35;
}

function cluckInFlight() {
  if (sound && game.level > 0.12 && game.alt > 15 && sound.context.currentTime > quietUntil) sing(pick(CLUCKS), 0.55);
}

function currentLevel(dt) {
  if (!useKeys) return voice ? toLevel(voice.read(), calibration.floor, calibration.max) : 0;
  keyLevel = Math.min(1, Math.max(0, keyLevel + (held ? 1.8 : -4) * dt));
  return keyLevel;
}

// ---------- screens ----------

function show(title, text, sub, buttons = false) {
  $('heard').hidden = true;
  $('title').textContent = title;
  $('text').textContent = text;
  $('sub').textContent = sub;
  $('buttons').hidden = $('how').hidden = $('goal').hidden = $('board').hidden = !buttons;
}
const home = (title, sub) => show(title, 'ठीक करके फिर से चीखो।', sub, true);

async function start(keys) {
  $('buttons').hidden = true;
  useKeys = keys;
  openSound();
  try {
    if (!keys) {
      if (!voice) show('🎤 माइक चालू करो', 'ब्राउज़र पूछे तो "Allow" दबाओ।', 'Allow the microphone when your browser asks.');
      voice ??= await openMic();
      calibration ??= await calibrate();
      if (!calibration) return;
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
  const { score, bestScream, won, bonus } = game;
  const bird = birdFor(score);
  if (!useKeys && !score) calibration = undefined; // it may have measured wrong, so measure again
  show(
    won ? '🏆 जीत गए!' : `तुम हो: ${bird.name}!`,
    `स्कोर ${score}${won ? ` (❤️ बोनस +${bonus})` : ''} · सबसे लंबी चीख ${bestScream.toFixed(1)} सेकंड`,
    (won ? `You won! You became the ${bird.en}. Keep more hearts for a bigger score.` : `You hit 3 obstacles. ${GOAL - score} more points to win.`)
      + (useKeys ? ' Practice runs are not on the leaderboard.' : ''),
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
  const bird = birdFor(g.score);
  const better = nextBird(g.score);
  set('birdname', bird.name);
  if (better) {
    $('progress').value = (g.score - bird.min) / (better.min - bird.min);
    set('togo', `${better.min === GOAL ? '🏆 ' : ''}${better.name}: ${better.min - g.score} to go`);
  }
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
    cluckInFlight();
    for (const event of game.events.splice(0)) {
      if (event === 'over') {
        if (game.won) scene.cheer(true);
        finish();
      } else if (event === 'hit') {
        toast = { text: `💔 ${game.lives} ${game.lives === 1 ? 'heart' : 'hearts'} left · ${pick(TEASE)}`, until: game.t + 1.8 };
        sing(SQUAWK, 0.8);
        scene.hit();
      } else { // cleared: the event is the points, such as "+10"
        toast = { text: `${event} ${pick(PRAISE)}`, until: game.t + 1.3 };
        scene.cheer();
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
