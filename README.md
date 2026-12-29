# Shout Hop 🐔

Shout to make the chicken fly. Louder is higher, longer stays up. Coditas login only.
Audio is measured in the browser and never leaves it.

## Run locally

```sh
docker run -d --name shout-hop-db -e POSTGRES_PASSWORD=dev -p 5433:5432 postgres:16-alpine
cp .env.example .env
npm install
npm run dev                # http://localhost:3000
```

Tests: `npm test`. Set `DATABASE_URL` to include the login and leaderboard test.

## Deploy on Coditas Lab

`lab.yml` describes the app. Set these in the lab UI:

- `POTATO_CLIENT_ID`, `POTATO_CLIENT_SECRET`: a Potato client with redirect address `https://shout-hop.coditas.net/auth/callback`
- `SESSION_SECRET`: 32 or more random characters

## Rules

Reach 900 points to become the Falcon and win. Each heart left adds 100 points. Three hits lose the game.

## Tuning

The 3D scene is in `public/scene.js`, drawn with Three.js. Obstacle heights, hold times, gaps and speed are in `spawn()` and `step()` in `public/game.js`.

## Credits

`public/hen.wav` is from "Hen announcing she's lain an egg" by alys (PDSounds), public domain, via
[Wikimedia Commons](https://commons.wikimedia.org/wiki/File:Hen_announcing_shes_lain_an_egg.ogg).
