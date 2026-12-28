import { createHash, randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import http from 'node:http';
import { createRemoteJWKSet, jwtVerify, SignJWT } from 'jose';
import pg from 'pg';

const env = process.env;
const PORT = Number(env.PORT || 3000);
const BASE = env.LAB_URL || `http://localhost:${PORT}`;
const ISSUER = env.POTATO_ISSUER || 'https://potato.coditas.org';
const DEV_USER = env.LAB_ENV || env.LAB_URL ? undefined : env.DEV_USER_EMAIL;
const SECURE = BASE.startsWith('https:') ? '; Secure' : '';

if ((env.SESSION_SECRET || '').length < 32) throw new Error('SESSION_SECRET must be at least 32 characters');
const KEY = new TextEncoder().encode(env.SESSION_SECRET);
const JWKS = createRemoteJWKSet(new URL(`${ISSUER}/.well-known/jwks.json`));

const db = new pg.Pool({ connectionString: env.DATABASE_URL, max: 5 });
db.on('error', (e) => console.error('database connection lost:', e.message));
await db.query(`create table if not exists scores (
  email text primary key,
  name text not null,
  score integer not null,
  scream_ms integer not null,
  updated_at timestamptz not null default now()
)`);

// The audience keeps a login-in-progress cookie from being used as a session.
const sign = (data, aud, ttl) =>
  new SignJWT(data).setProtectedHeader({ alg: 'HS256' }).setAudience(aud).setExpirationTime(ttl).sign(KEY);
const open = async (token, aud) => {
  try {
    return (await jwtVerify(token, KEY, { audience: aud, algorithms: ['HS256'] })).payload;
  } catch {
    return undefined;
  }
};
const cookie = (name, value, maxAge) =>
  `${name}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${SECURE}`;
const cookies = (req) =>
  Object.fromEntries((req.headers.cookie || '').split(/; */).map((c) => c.split(/=(.*)/s).slice(0, 2)));

async function currentUser(req) {
  if (DEV_USER) return { email: DEV_USER, name: DEV_USER.split('@')[0] };
  const token = cookies(req).session;
  return token && open(token, 'session');
}

const b64 = () => randomBytes(32).toString('base64url');

async function login(_req, res) {
  const tx = { state: b64(), nonce: b64(), verifier: b64() };
  const query = new URLSearchParams({
    response_type: 'code',
    client_id: env.POTATO_CLIENT_ID,
    redirect_uri: `${BASE}/auth/callback`,
    scope: 'openid profile email',
    state: tx.state,
    nonce: tx.nonce,
    code_challenge: createHash('sha256').update(tx.verifier).digest('base64url'),
    code_challenge_method: 'S256',
  });
  res.writeHead(302, {
    'set-cookie': cookie('login', await sign(tx, 'login', '10m'), 600),
    location: `${ISSUER}/auth?${query}`,
  });
  res.end();
}

async function callback(req, res, url) {
  const tx = await open(cookies(req).login || '', 'login');
  const code = url.searchParams.get('code');
  if (!tx || !code || url.searchParams.get('state') !== tx.state)
    return page(res, 400, 'Login did not finish. Please try again.');

  const reply = await fetch(`${ISSUER}/auth/token`, {
    method: 'POST',
    signal: AbortSignal.timeout(10_000),
    body: new URLSearchParams({
      grant_type: 'authorization_code',
      code,
      redirect_uri: `${BASE}/auth/callback`,
      client_id: env.POTATO_CLIENT_ID,
      client_secret: env.POTATO_CLIENT_SECRET,
      code_verifier: tx.verifier,
    }),
  });
  if (!reply.ok) {
    console.error('Potato token request failed:', reply.status);
    return page(res, 502, 'Potato did not accept the login. Please try again.');
  }
  const { payload } = await jwtVerify((await reply.json()).id_token, JWKS, {
    issuer: ISSUER,
    audience: env.POTATO_CLIENT_ID,
    algorithms: ['RS256'],
  });
  const email = String(payload.email || '').toLowerCase();
  if (payload.nonce !== tx.nonce) return page(res, 400, 'Login did not finish. Please try again.');
  if (!email.endsWith('@coditas.com') || payload.email_verified === false)
    return page(res, 403, 'Only Coditas accounts can play.');

  const name = String(payload.name || email.split('@')[0]).slice(0, 60);
  res.writeHead(302, {
    'set-cookie': [cookie('session', await sign({ email, name }, 'session', '7d'), 7 * 86400), cookie('login', '', 0)],
    location: '/',
  });
  res.end();
}

const LOGIN_PAGE = await readFile(new URL('public/login.html', import.meta.url), 'utf8');

// `message` goes in as HTML: pass fixed text only.
function page(res, status, message, headers = {}) {
  const notice = message && `<p class="notice${status >= 400 ? ' bad' : ''}" role="status">${message}</p>`;
  res.writeHead(status, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', ...headers });
  res.end(LOGIN_PAGE.replace('<!--notice-->', notice));
}

function json(res, status, data) {
  res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' });
  res.end(JSON.stringify(data));
}

async function readJson(req) {
  let body = '';
  for await (const chunk of req) {
    body += chunk;
    if (body.length > 1000) return undefined;
  }
  try {
    return JSON.parse(body);
  } catch {
    return undefined;
  }
}

async function leaderboard(user) {
  const { rows } = await db.query(
    `select name, score, scream_ms as "screamMs", email = $1 as me
     from scores order by score desc, scream_ms desc, updated_at limit 10`,
    [user.email],
  );
  return rows;
}

const intUpTo = (v, max) => Number.isInteger(v) && v >= 0 && v <= max;

// ponytail: the browser reports its own score, so a determined colleague can cheat.
// Replay the run on the server if the leaderboard ever carries prizes.
async function saveScore(req, res, user) {
  if (!(req.headers['content-type'] || '').startsWith('application/json')) return json(res, 415, { error: 'Send JSON' });
  const body = await readJson(req);
  if (!intUpTo(body?.score, 100_000) || !intUpTo(body?.screamMs, 120_000)) return json(res, 400, { error: 'Bad score' });
  await db.query(
    `insert into scores (email, name, score, scream_ms) values ($1, $2, $3, $4)
     on conflict (email) do update set name = excluded.name,
       score = greatest(scores.score, excluded.score),
       scream_ms = greatest(scores.scream_ms, excluded.scream_ms),
       updated_at = case when excluded.score > scores.score then now() else scores.updated_at end`,
    [user.email, user.name, body.score, body.screamMs],
  );
  json(res, 200, await leaderboard(user));
}

const FILES = {
  '/': ['index.html', 'text/html; charset=utf-8'],
  '/style.css': ['style.css', 'text/css; charset=utf-8'],
  '/main.js': ['main.js', 'text/javascript; charset=utf-8'],
  '/game.js': ['game.js', 'text/javascript; charset=utf-8'],
  '/scene.js': ['scene.js', 'text/javascript; charset=utf-8'],
  '/hen.wav': ['hen.wav', 'audio/wav', 'private, max-age=86400'],
  '/three.module.js': ['../node_modules/three/build/three.module.js', 'text/javascript; charset=utf-8', 'private, max-age=86400'],
  '/three.core.js': ['../node_modules/three/build/three.core.js', 'text/javascript; charset=utf-8', 'private, max-age=86400'],
};

async function sendFile(res, [path, type, cache = 'no-cache']) {
  const body = await readFile(new URL(`public/${path}`, import.meta.url));
  res.writeHead(200, { 'content-type': type, 'cache-control': cache });
  res.end(body);
}

async function handle(req, res) {
  const url = new URL(req.url, BASE);
  const route = `${req.method} ${url.pathname}`;
  res.setHeader('content-security-policy', "default-src 'self'; img-src 'self' data:; frame-ancestors 'none'");
  res.setHeader('permissions-policy', 'microphone=(self)');
  res.setHeader('x-content-type-options', 'nosniff');

  if (route === 'GET /health') {
    await db.query('select 1');
    return json(res, 200, { ok: true });
  }
  if (route === 'GET /auth/login') return login(req, res);
  if (route === 'GET /auth/callback')
    return callback(req, res, url).catch((e) => {
      console.error('Login failed:', e.message);
      page(res, 502, 'We could not reach Potato to sign you in. Please try again.');
    });
  if (route === 'GET /auth/logout') return page(res, 200, 'You are signed out.', { 'set-cookie': cookie('session', '', 0) });

  if (route === 'GET /login.css') return sendFile(res, ['login.css', 'text/css; charset=utf-8']);

  const user = await currentUser(req);
  if (!user) {
    if (url.pathname.startsWith('/api/')) return json(res, 401, { error: 'Sign in first' });
    if (route === 'GET /') return page(res, 200, '');
    res.writeHead(302, { location: '/' });
    return res.end();
  }
  if (route === 'GET /api/me') return json(res, 200, { name: user.name });
  if (route === 'GET /api/scores') return json(res, 200, await leaderboard(user));
  if (route === 'POST /api/scores') return saveScore(req, res, user);

  const file = req.method === 'GET' && Object.hasOwn(FILES, url.pathname) && FILES[url.pathname];
  if (!file) return json(res, 404, { error: 'Not found' });
  return sendFile(res, file);
}

http
  .createServer((req, res) => {
    handle(req, res).catch((e) => {
      console.error(req.method, req.url.split('?')[0], e.message);
      if (res.headersSent) res.end();
      else json(res, 500, { error: 'Something broke' });
    });
  })
  .listen(PORT, '0.0.0.0', () => console.log(`Shout Hop on ${BASE}`));
