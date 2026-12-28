import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import http from 'node:http';
import test from 'node:test';
import { exportJWK, generateKeyPair, SignJWT } from 'jose';
import { CHICKEN, FLY, newGame, nextObstacle, step, stretch, toLevel } from './public/game.js';

const play = (levelFor, seconds, rand) => {
  const g = newGame(rand);
  while (g.t < seconds && !g.over) step(g, levelFor(g), 1 / 60);
  return g;
};
const seeded = (s) => () => (s = (s * 16807) % 2147483647) / 2147483647;

test('a player who shouts at the meter mark, half a second early, is never hit', () => {
  for (let seed = 1; seed <= 20; seed++) {
    const g = play((g) => {
      const o = nextObstacle(g);
      return o && o.x - CHICKEN.x - CHICKEN.w < g.speed * 0.5 ? o.need : 0;
    }, 300, seeded(seed));
    assert.equal(g.lives, 3, `seed ${seed}`);
    assert.ok(g.count > 60 && g.score > 900);
  }
});

test('silence loses, and a half-hearted shout cannot pass a big obstacle', () => {
  assert.equal(play(() => 0, 60).score, 0);
  assert.ok(play(() => 0, 60).over);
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
  const potato = http.createServer(async (req, res) => {
    res.setHeader('content-type', 'application/json');
    if (req.url.endsWith('jwks.json')) return res.end(JSON.stringify({ keys: [jwk] }));
    const id_token = await new SignJWT(claims).setProtectedHeader({ alg: 'RS256', kid: 'k' })
      .setIssuer(issuer).setAudience('client').setExpirationTime('5m').sign(privateKey);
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
  const signIn = async (email, { nonce, state } = {}) => {
    const begin = await get('/auth/login');
    const q = new URL(begin.headers.get('location')).searchParams;
    const tx = begin.headers.getSetCookie()[0].split(';')[0];
    claims = { sub: email, email, name: email.split('@')[0], nonce: nonce ?? q.get('nonce') };
    const end = await get(`/auth/callback?code=c&state=${state ?? q.get('state')}`, tx);
    return { status: end.status, tx, session: end.headers.getSetCookie()[0]?.split(';')[0] };
  };

  assert.equal((await get('/health')).status, 200);
  assert.equal((await get('/')).headers.get('location'), '/auth/login');
  assert.equal((await get('/api/scores')).status, 401);
  assert.equal((await signIn('a@evil.com')).status, 403);
  assert.equal((await signIn('a@evilcoditas.com')).status, 403);
  assert.equal((await signIn('a@coditas.com', { nonce: 'wrong' })).status, 400);
  assert.equal((await signIn('a@coditas.com', { state: 'wrong' })).status, 400);

  const email = `test-${Date.now()}@coditas.com`;
  const { status, session, tx } = await signIn(email);
  assert.equal(status, 302);
  for (const path of ['/', '/main.js', '/scene.js', '/three.module.js', '/three.core.js'])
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
