import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import http from 'node:http';
import test from 'node:test';
import { exportJWK, generateKeyPair, SignJWT } from 'jose';
import { CHICKEN, FLY, GOAL, LOOKS, newGame, nextObstacle, OPENING, step, stretch, toLevel } from './public/game.js';

const play = (levelFor, seconds, rand) => {
  const g = newGame(rand);
  while (g.t < seconds && !g.over) step(g, levelFor(g), 1 / 60);
  return g;
};
const seeded = (s) => () => (s = (s * 16807) % 2147483647) / 2147483647;

test('a player who shouts at the meter mark, half a second early, is never hit and wins', () => {
  for (let seed = 1; seed <= 20; seed++) {
    const g = play((g) => {
      const o = nextObstacle(g);
      return o && o.x - CHICKEN.x - CHICKEN.w < g.speed * 0.5 ? o.need : 0;
    }, 300, seeded(seed));
    assert.equal(g.lives, 3, `seed ${seed}`);
    assert.ok(g.won && g.over && g.t < 240, `seed ${seed} took ${g.t}s`);
    assert.equal(g.bonus, 300);
    assert.ok(g.score >= GOAL + 300 && g.score < GOAL + 350);
  }
});

test('the opening shows every new obstacle once, then all of them are mixed', () => {
  const seen = [];
  for (let seed = 1; seed <= 20; seed++) {
    const mine = [];
    play((g) => {
      const o = g.obstacles.at(-1);
      if (o && !mine.includes(o)) mine.push(o);
      return 1;
    }, 90, seeded(seed));
    assert.deepEqual(mine.slice(0, 5).map((o) => o.look), OPENING);
    for (const o of mine) assert.equal(o.kind, LOOKS[o.look].kind);
    seen.push(...mine.slice(5).map((o) => o.look));
  }
  assert.deepEqual([...new Set(seen)].sort(), Object.keys(LOOKS).sort());
});

test('silence loses, and a half-hearted shout cannot pass a big obstacle', () => {
  assert.equal(play(() => 0, 60).score, 0);
  assert.ok(play(() => 0, 60).over && !play(() => 0, 60).won);
  assert.ok(play(() => 0.4, 120).over);
});

test('loudness is measured against the player', () => {
  assert.equal(toLevel(-60, -60, -20), 0);
  assert.equal(toLevel(-20, -60, -20), 1);
  assert.ok(toLevel(0, -60, -20) * FLY < 400);
  assert.equal(stretch('हा', 0.6), 'हाऽऽऽ');
});

test('login and leaderboard', { skip: !process.env.DATABASE_URL && 'needs DATABASE_URL' }, async (t) => {
  const { publicKey, privateKey } = await generateKeyPair('RS256');
  const jwk = { ...(await exportJWK(publicKey)), kid: 'k', alg: 'RS256' };
  let claims;
  let asked;
  let badReply; // what Potato answers instead of a token
  const potato = http.createServer(async (req, res) => {
    res.setHeader('content-type', 'application/json');
    if (req.url.endsWith('jwks.json')) return res.end(JSON.stringify({ keys: [jwk] }));
    let body = '';
    for await (const chunk of req) body += chunk;
    asked = new URLSearchParams(body);
    if (badReply) {
      res.statusCode = badReply.status;
      return res.end(badReply.body);
    }
    const id_token = await new SignJWT(claims).setProtectedHeader({ alg: 'RS256', kid: 'k' })
      .setIssuer(issuer).setAudience(claims.aud ?? 'client').setExpirationTime('5m').sign(privateKey);
    res.end(JSON.stringify({ id_token }));
  });
  await new Promise((ok) => potato.listen(0, ok));
  const issuer = `http://localhost:${potato.address().port}`;
  const base = 'http://localhost:3999';
  const app = spawn(process.execPath, ['server.js'], {
    env: {
      ...process.env, PORT: '3999', LAB_URL: base, POTATO_ISSUER: issuer, POTATO_CLIENT_ID: 'client',
      POTATO_CLIENT_SECRET: 's', SESSION_SECRET: 'x'.repeat(32), DEV_USER_EMAIL: 'ignored@coditas.com',
    },
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  t.after(() => { app.kill(); potato.close(); });
  await new Promise((ok, no) => { app.stdout.once('data', ok); app.once('exit', () => no(new Error('server exited'))); });

  const get = (path, cookie = '') => fetch(base + path, { redirect: 'manual', headers: { cookie } });
  const signIn = async (email, { nonce, state, ...extra } = {}) => {
    const begin = await get('/auth/login');
    const q = new URL(begin.headers.get('location')).searchParams;
    const tx = begin.headers.getSetCookie()[0].split(';')[0];
    claims = { sub: email, email, name: email.split('@')[0], nonce: nonce ?? q.get('nonce'), ...extra };
    const end = await get(`/auth/callback?code=c&state=${state ?? q.get('state')}`, tx);
    return { status: end.status, tx, q, html: await end.text(), location: end.headers.get('location'), session: end.headers.getSetCookie()[0]?.split(';')[0] };
  };

  assert.equal((await get('/health')).status, 200);
  const welcome = await get('/');
  assert.equal(welcome.status, 200);
  assert.match(await welcome.text(), /href="\/auth\/login"/);
  assert.equal((await get('/login.css')).status, 200, 'the login page is styled before sign-in');
  assert.equal((await get('/main.js')).headers.get('location'), '/', 'the game itself needs a login');
  assert.equal((await get('/api/scores')).status, 401);
  assert.equal((await signIn('a@evil.com')).status, 403);
  assert.equal((await signIn('a@evilcoditas.com')).status, 403);
  assert.equal((await signIn('a@coditas.com', { nonce: 'wrong' })).status, 400);
  assert.equal((await signIn('a@coditas.com', { state: 'wrong' })).status, 400);

  assert.equal((await signIn('a@coditas.com', { email_verified: false })).status, 403);
  assert.equal((await signIn('a@coditas.com', { aud: 'another-app' })).status, 502);
  assert.equal((await get('/auth/callback?error=access_denied')).status, 400);
  assert.equal((await get('/auth/callback?code=c&state=s')).status, 400, 'no login cookie');
  for (badReply of [{ status: 401, body: '{}' }, { status: 200, body: 'not json' }, { status: 200, body: '{}' }]) {
    const failed = await signIn('a@coditas.com');
    assert.equal(failed.status, 502);
    assert.match(failed.html, /class="notice bad"/);
    assert.equal(failed.session, undefined);
  }
  badReply = undefined;
  assert.equal((await get('/api/me', 'session=forged')).status, 401);

  const email = `test-${Date.now()}@coditas.com`;
  const { status, session, tx, q, location } = await signIn(email);
  assert.equal(status, 302);
  assert.equal(location, '/');
  assert.equal(q.get('redirect_uri'), `${base}/auth/callback`);
  assert.equal(asked.get('redirect_uri'), q.get('redirect_uri'));
  assert.equal(createHash('sha256').update(asked.get('code_verifier')).digest('base64url'), q.get('code_challenge'));
  assert.equal((await (await get('/api/me', session)).json()).name, email.split('@')[0]);
  const out = await get('/auth/logout', session);
  assert.match(out.headers.getSetCookie()[0], /^session=;.*Max-Age=0/);
  assert.match(await out.text(), /signed out/);
  for (const path of ['/', '/main.js', '/scene.js', '/hen.wav', '/three.module.js', '/three.core.js'])
    assert.equal((await get(path, session)).status, 200, path);
  assert.equal((await get('/api/me', tx.replace('login=', 'session='))).status, 401, 'login cookie is not a session');

  const save = (body) => fetch(`${base}/api/scores`, {
    method: 'POST', headers: { cookie: session, 'content-type': 'application/json' }, body: JSON.stringify(body),
  });
  assert.equal((await save({ score: -1, screamMs: 1 })).status, 400);
  assert.equal((await save({ score: 1e9, screamMs: 1 })).status, 400);
  await save({ score: 99_999, screamMs: 100 });
  const rows = await (await save({ score: 5, screamMs: 900 })).json();
  const mine = rows.find((r) => r.me);
  assert.deepEqual([mine.score, mine.screamMs], [99_999, 900], 'bests are kept separately');
  assert.ok(!('email' in mine));
});
