// Everything you see in 3D. It reads the game state and never changes it.
import * as THREE from '/three.module.js';
import { birdFor, CHICKEN, W } from './game.js';

const PX = 1 / 50; // game pixels to world units
const TILE = 40; // the scenery repeats every 40 units
const toX = (x) => (x - CHICKEN.x - CHICKEN.w / 2) * PX;
const V = (x, y, z) => new THREE.Vector3(x, y, z);
const calm = matchMedia('(prefers-reduced-motion: reduce)');

// Same scenery on every visit.
let seed = 7;
const rnd = (a = 0, b = 1) => a + (b - a) * ((seed = (seed * 16807) % 2147483647) / 2147483647);

const mat = (color, roughness = 0.7, more = {}) => new THREE.MeshPhysicalMaterial({ color, roughness, ...more });
const gloss = (color, more = {}) => mat(color, 0.35, { clearcoat: 1, clearcoatRoughness: 0.15, ...more });

function add(parent, geometry, material, x = 0, y = 0, z = 0) {
  const m = new THREE.Mesh(geometry, material);
  m.position.set(x, y, z);
  m.castShadow = m.receiveShadow = true;
  parent.add(m);
  return m;
}
const ball = (rx, ry = rx, rz = rx, detail = 28) => new THREE.SphereGeometry(1, detail, Math.ceil(detail * 0.7)).scale(rx, ry, rz);

// A box with soft edges, centred on the origin.
function slab(w, h, d, r = 0.07) {
  const [x, y] = [w / 2 - r, h / 2 - r];
  const shape = new THREE.Shape([[-x, -y], [x, -y], [x, y], [-x, y]].map((p) => new THREE.Vector2(...p)));
  return new THREE.ExtrudeGeometry(shape, { depth: d - 2 * r, bevelThickness: r, bevelSize: r, bevelSegments: 3 })
    .translate(0, 0, r - d / 2);
}

function paint(w, h, draw, repeat) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  if (repeat) {
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.repeat.set(...repeat);
  }
  return t;
}
const speckle = (base, colors, count, size) => (c, w, h) => {
  c.fillStyle = base;
  c.fillRect(0, 0, w, h);
  for (let i = 0; i < count; i++) {
    c.globalAlpha = rnd(0.1, 0.5);
    c.fillStyle = colors[Math.floor(rnd(0, colors.length))];
    c.fillRect(rnd(0, w), rnd(0, h), rnd(1, size), rnd(1, size));
  }
  c.globalAlpha = 1;
};

// Many leaves or feathers in one draw call. Each one is { at, dir, up, l, w, shade }.
const FEATHER = ball(0.5, 0.05, 0.5, 10).translate(0.42, 0, 0);
const LEAF = new THREE.CircleGeometry(0.5, 6).rotateX(-Math.PI / 2).translate(0.5, 0, 0);
function scatter(geometry, material, items) {
  const mesh = new THREE.InstancedMesh(geometry, material, items.length);
  const m = new THREE.Matrix4();
  const color = new THREE.Color();
  items.forEach(({ at, dir, up, l, w, shade }, i) => {
    const x = dir.clone().normalize();
    const z = x.clone().cross(up).normalize();
    m.makeBasis(x, z.clone().cross(x), z).scale(V(l, l, w)).setPosition(at);
    mesh.setMatrixAt(i, m);
    mesh.setColorAt(i, color.setScalar(shade));
  });
  mesh.castShadow = mesh.receiveShadow = true;
  mesh.frustumCulled = false;
  return mesh;
}
// Evenly spread directions.
function* directions(count) {
  for (let i = 0; i < count; i++) {
    const y = 1 - (2 * i + 1) / count;
    const a = i * 2.39996;
    yield V(Math.cos(a) * Math.sqrt(1 - y * y), y, Math.sin(a) * Math.sqrt(1 - y * y));
  }
}

// ---------- the bird ----------

function makeBird() {
  const bird = new THREE.Group();
  const body = mat('#fff', 0.75, { sheen: 0.6, sheenRoughness: 0.5 });
  const wing = mat('#fff', 0.65, { sheen: 0.6, sheenRoughness: 0.5 });
  const red = gloss('#d3161c');
  const horn = gloss('#f59a14');
  const black = gloss('#0b0b0d');

  const parts = [
    { c: V(0, 0, 0), r: V(0.62, 0.5, 0.47), n: 420, size: 0.25 },
    { c: V(0.4, 0.38, 0), r: V(0.28, 0.42, 0.27), n: 230, size: 0.2 },
    { c: V(0.53, 0.76, 0), r: V(0.27, 0.27, 0.25), n: 220, size: 0.12 },
  ];
  const plumage = [];
  for (const p of parts) {
    add(bird, ball(p.r.x, p.r.y, p.r.z), body, ...p.c);
    for (const d of directions(p.n)) {
      const at = d.clone().multiply(p.r).add(p.c);
      const hidden = parts.some((q) => q !== p && at.clone().sub(q.c).divide(q.r).lengthSq() < 0.8);
      if (hidden || (p === parts[2] && d.x > 0.45)) continue;
      const up = d.clone().divide(p.r).normalize();
      const back = (p === parts[0] ? V(-1, 0.1, 0) : V(-0.5, -1, 0));
      const dir = back.addScaledVector(up, -back.dot(up)).normalize().addScaledVector(up, 0.16);
      plumage.push({ at, dir, up, l: p.size, w: p.size * 0.62, shade: rnd(0.8, 1.05) });
    }
  }
  bird.add(scatter(FEATHER, body, plumage));

  const tail = new THREE.Group();
  tail.position.set(-0.5, 0.14, 0);
  const plumes = [];
  for (let i = 0; i < 15; i++) {
    const side = (i % 5) - 2;
    const lift = 0.5 + Math.floor(i / 5) * 0.4;
    plumes.push({ at: V(0, 0, side * 0.05), dir: V(-1, lift, side * 0.24), up: V(0.6, 1, 0), l: rnd(0.62, 0.78), w: 0.22, shade: rnd(0.75, 1.1) });
  }
  tail.add(scatter(FEATHER, wing, plumes));
  bird.add(tail);

  const wings = [1, -1].map((side) => {
    const g = new THREE.Group();
    g.position.set(0.16, 0.2, side * 0.41);
    const items = [];
    for (const [row, length] of [0.62, 0.45, 0.3].entries())
      for (let i = 0; i < 9; i++) {
        const a = i / 8;
        items.push({
          at: V(0.12 - a * 0.36, 0.04 - row * 0.015, side * (0.02 + row * 0.03)), dir: V(-0.35 - a * 1.5, -1 + a * 0.65, 0),
          up: V(0, 0, side), l: length * (0.85 + a * 0.3), w: 0.2, shade: 0.78 + row * 0.12 + rnd(0, 0.06),
        });
      }
    g.add(scatter(FEATHER, wing, items));
    bird.add(g);
    return g;
  });

  for (const [i, h] of [0.1, 0.14, 0.13, 0.09].entries()) add(bird, ball(0.075, h, 0.04), red, 0.72 - i * 0.12, 1.05 - (i === 3 ? 0.04 : 0), 0);
  for (const side of [1, -1]) add(bird, ball(0.05, 0.11, 0.035), red, 0.74, 0.5, side * 0.06);

  const eyes = [1, -1].map((side) => {
    const g = new THREE.Group();
    g.position.set(0.68, 0.84, side * 0.16);
    add(g, ball(0.1), gloss('#fffdf5'));
    add(g, ball(0.055), black, 0.05, 0.005, side * 0.035);
    add(g, ball(0.015, 0.015, 0.015, 8), new THREE.MeshBasicMaterial({ color: '#fff' }), 0.09, 0.035, side * 0.06);
    bird.add(g);
    return g;
  });

  add(bird, ball(0.09, 0.07, 0.09), mat('#5e0c10', 0.9), 0.75, 0.72, 0);
  const beak = [1, -1].map((side) => {
    const g = new THREE.Group();
    g.position.set(0.74, 0.72, 0);
    add(g, new THREE.ConeGeometry(0.105, side > 0 ? 0.32 : 0.26, 24).rotateZ(-Math.PI / 2).scale(1, 0.55, 1), horn, 0.14, side * 0.03, 0);
    bird.add(g);
    return g;
  });

  const legs = [1, -1].map((side) => {
    const g = new THREE.Group();
    g.position.set(-0.02, -0.36, side * 0.17);
    add(g, ball(0.13, 0.17, 0.12), body, 0, -0.02, 0);
    add(g, new THREE.CylinderGeometry(0.028, 0.032, 0.34, 10), horn, 0, -0.24, 0);
    for (const a of [-0.5, 0, 0.5, Math.PI])
      add(g, new THREE.CapsuleGeometry(0.022, 0.15, 4, 8).rotateZ(Math.PI / 2).translate(0.08, 0, 0), horn, 0, -0.41, 0).rotation.y = a;
    bird.add(g);
    return g;
  });

  return {
    group: bird,
    dress(kind) {
      body.color.set(kind.body);
      wing.color.set(kind.wing);
      tail.scale.setScalar({ Chick: 0.55, Hen: 1, Rooster: 1.45, Peacock: 2, Falcon: 1.2 }[kind.en] ?? 1);
    },
    pose(t, loud, flying, running, hurt) {
      const swing = running ? Math.sin(t * 16) * 0.75 : 0;
      legs.forEach((leg, i) => { leg.rotation.z = flying ? -0.9 : i ? swing : -swing; });
      const flap = flying ? 1.75 + Math.sin(t * 24) * 0.95 : 0.1 + loud * 0.5;
      wings[0].rotation.x = -flap;
      wings[1].rotation.x = flap;
      beak[0].rotation.z = 0.06 + loud * 0.45;
      beak[1].rotation.z = -0.06 - loud * 0.6;
      for (const eye of eyes) eye.scale.setScalar(1 + loud * 0.35);
      tail.rotation.z = Math.sin(t * 3) * 0.06;
      for (const m of [body, wing]) m.emissive.set(hurt ? '#a01808' : '#000');
    },
  };
}

// ---------- obstacles ----------

function makeObstacles() {
  const clay = mat('#b9542a', 0.8);
  const chalk = mat('#f6ead2', 0.85);
  const stone = mat('#cbbfae', 0.9);
  const water = mat('#0d6f86', 0.06, { metalness: 0.1, clearcoat: 1 });
  const hide = mat('#48692f', 0.55, { clearcoat: 0.5, clearcoatRoughness: 0.4 });
  const belly = mat('#a9a45e', 0.7);
  const ivory = gloss('#fff8e2');
  const amber = gloss('#ffc21a');
  const dark = mat('#17181b', 0.75);
  const steel = mat('#d9dde2', 0.25, { metalness: 0.95 });
  const pupil = gloss('#0a0a0a');
  const marigold = mat('#ff9a0d', 0.7);
  const cabin = gloss('#c41f45');
  const glass = mat('#16323f', 0.05, { clearcoat: 1 });
  const lamp = mat('#ff2a18', 0.3, { emissive: '#ff1500', emissiveIntensity: 1.2 });

  const bricks = (forBump) => (c, w, h) => {
    c.fillStyle = forBump ? '#222' : '#b8a892';
    c.fillRect(0, 0, w, h);
    for (let row = 0; row < 8; row++)
      for (let i = -1; i < 4; i++) {
        c.fillStyle = forBump ? '#ddd' : `hsl(${rnd(9, 17)} ${rnd(48, 62)}% ${rnd(33, 45)}%)`;
        c.fillRect((i + (row % 2) / 2) * (w / 4) + 3, row * (h / 8) + 3, w / 4 - 6, h / 8 - 6);
      }
  };
  const brick = mat('#fff', 0.9, {
    map: paint(512, 512, bricks(false), [0.5, 0.5]), bumpMap: paint(512, 512, bricks(true), [0.5, 0.5]), bumpScale: 3,
  });

  const flower = (c, x, y, r) => {
    for (const [scale, color] of [[1, '#ff5d8f'], [0.7, '#ffd23f'], [0.35, '#d1335b']]) {
      c.fillStyle = color;
      for (let i = 0; i < 8; i++) {
        c.beginPath();
        c.ellipse(x, y, r * scale, r * scale * 0.3, (i * Math.PI) / 4, 0, Math.PI * 2);
        c.fill();
      }
    }
  };
  const frame = (c, w, h, base) => {
    c.fillStyle = base;
    c.fillRect(0, 0, w, h);
    for (const [inset, color, width] of [[14, '#ffd23f', 18], [38, '#d1335b', 12], [58, '#fff3d0', 6]]) {
      c.strokeStyle = color;
      c.lineWidth = width;
      c.strokeRect(inset, inset, w - inset * 2, h - inset * 2);
    }
  };
  const word = (c, value, x, y, size, color, width) => {
    c.font = `900 ${size}px "Baloo 2", "Nirmala UI", "Noto Sans Devanagari", sans-serif`;
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.lineWidth = size / 7;
    c.lineJoin = 'round';
    c.strokeStyle = '#2a120a';
    c.strokeText(value, x, y, width);
    c.fillStyle = color;
    c.fillText(value, x, y, width);
  };
  const side = gloss('#fff', {
    map: paint(1024, 512, (c, w, h) => {
      frame(c, w, h, '#0f7a5a');
      for (const x of [150, w - 150]) flower(c, x, h / 2, 82);
      word(c, 'चीखो और उड़ो', w / 2, h * 0.4, 100, '#ffe08a', 500);
      word(c, 'SHOUT HOP TRANSPORT', w / 2, h * 0.66, 44, '#fff', 500);
    }),
  });
  const back = gloss('#fff', {
    map: paint(512, 640, (c, w, h) => {
      frame(c, w, h, '#1c57a5');
      flower(c, w / 2, 150, 66);
      word(c, 'HORN OK', w / 2, 300, 92, '#ffe08a', 380);
      word(c, 'PLEASE', w / 2, 400, 92, '#ffe08a', 380);
      word(c, 'फिर मिलेंगे', w / 2, 505, 46, '#fff', 380);
    }),
  });

  const potShape = new THREE.LatheGeometry(
    [[0, 0], [0.45, 0], [0.8, 0.16], [1, 0.45], [0.93, 0.72], [0.62, 0.95], [0.5, 1.05], [0.52, 1.18], [0.68, 1.3], [0.62, 1.33], [0.42, 1.16], [0.4, 1]]
      .map((p) => new THREE.Vector2(...p)), 48);

  function croc(parent, x, z) {
    const g = new THREE.Group();
    g.position.set(x, 0.12, z);
    add(g, ball(0.95, 0.24, 0.36), hide, 0.45, 0.06, 0);
    for (let i = 0; i < 9; i++)
      for (const s of [1, -1]) add(g, new THREE.ConeGeometry(0.06, 0.15, 5), hide, -0.15 + i * 0.15, 0.3 - Math.abs(i - 3) * 0.022, s * 0.12);
    const jaw = (upper) => {
      const j = new THREE.Group();
      j.position.set(-0.32, 0.12, 0);
      add(j, ball(0.62, 0.1, 0.23), upper ? hide : belly, -0.42, upper ? 0.05 : -0.03, 0);
      for (let i = 0; i < 6; i++)
        for (const s of [1, -1])
          add(j, new THREE.ConeGeometry(0.028, 0.12, 8).rotateX(upper ? Math.PI : 0), ivory, -0.2 - i * 0.13, upper ? 0 : 0.05, s * (0.19 - i * 0.018));
      g.add(j);
      return j;
    };
    jaw(false);
    const top = jaw(true);
    for (const s of [1, -1]) {
      add(top, ball(0.1), hide, 0, 0.14, s * 0.15);
      add(top, ball(0.07), amber, -0.05, 0.17, s * 0.17);
      add(top, ball(0.02, 0.05, 0.03), pupil, -0.11, 0.18, s * 0.18);
    }
    parent.add(g);
    return (t) => {
      top.rotation.z = -0.12 - Math.abs(Math.sin(t * 4 + x)) * 0.5;
      g.position.y = 0.12 + Math.sin(t * 2 + x) * 0.03;
    };
  }

  const build = {
    small(g, w, h) {
      for (const z of [-1.35, 0, 1.35]) {
        const pot = add(g, potShape, clay, w / 2, 0, z);
        pot.scale.set(0.62, h / 1.33, 0.62);
        const band = add(g, new THREE.TorusGeometry(0.6, 0.035, 10, 48).rotateX(Math.PI / 2), chalk, w / 2, h * 0.42, z);
        band.scale.y = 1.6;
      }
    },
    long(g, w) {
      add(g, slab(w + 0.5, 0.16, 4.9, 0.07), stone, w / 2, 0.02, 0);
      add(g, new THREE.BoxGeometry(w, 0.1, 4.4), water, w / 2, 0.08, 0);
      const moves = [];
      const n = Math.max(2, Math.round(w / 2.7));
      for (let i = 0; i < n; i++) moves.push(croc(g, ((i + 0.55) * w) / n, i % 2 ? 0.95 : -0.55));
      return (t) => moves.forEach((move) => move(t));
    },
    tall(g, w, h) {
      const wall = new THREE.BoxGeometry(w, h - 0.2, 4.6);
      const { position: p, normal: n, uv } = wall.attributes;
      for (let i = 0; i < uv.count; i++) uv.setXY(i, Math.abs(n.getX(i)) > 0.5 ? p.getZ(i) : p.getX(i), p.getY(i));
      add(g, wall, brick, w / 2, (h - 0.2) / 2, 0);
      add(g, slab(w + 0.22, 0.22, 4.85), stone, w / 2, h - 0.11, 0);
    },
    boss(g, w, h) {
      const box = w * 0.74;
      const tall = h - 0.95;
      const mid = 0.95 + tall / 2;
      add(g, slab(w * 0.98, 0.25, 2.3), dark, w / 2, 0.8, 0);
      add(g, slab(box, tall, 3), gloss('#e8a317'), box / 2, mid, 0);
      for (const s of [1, -1]) {
        const panel = add(g, new THREE.PlaneGeometry(box * 0.95, tall * 0.88), side, box / 2, mid, s * 1.512);
        if (s < 0) panel.rotation.y = Math.PI;
      }
      add(g, new THREE.PlaneGeometry(2.8, tall * 0.94), back, -0.012, mid, 0).rotation.y = -Math.PI / 2;
      // marigold garland
      const beads = Math.floor(box / 0.2);
      for (const s of [1, -1]) {
        const m = new THREE.InstancedMesh(ball(0.11, 0.11, 0.11, 10), marigold, beads);
        const at = new THREE.Matrix4();
        for (let i = 0; i < beads; i++) m.setMatrixAt(i, at.makeTranslation(i * 0.2 + 0.1, h - 0.12 - Math.abs(Math.sin(i * 0.33)) * 0.24, s * 1.58));
        g.add(m);
      }
      const cab = w - box - 0.12;
      const cx = box + 0.12 + cab / 2;
      add(g, slab(cab, tall * 0.86, 2.8, 0.16), cabin, cx, 0.95 + tall * 0.43, 0);
      for (const s of [1, -1]) add(g, slab(cab * 0.6, tall * 0.3, 0.06, 0.025), glass, cx, 0.95 + tall * 0.58, s * 1.4);
      for (const s of [1, -1]) add(g, ball(0.06, 0.13, 0.2), lamp, -0.05, 0.85, s * 1.15);
      add(g, slab(0.2, 0.26, 3), cabin, 0.06, 0.58, 0);
      for (const at of [0.13, 0.3, 0.87])
        for (const s of [1, -1]) {
          add(g, new THREE.TorusGeometry(0.37, 0.17, 16, 36), dark, w * at, 0.54, s * 1.3);
          add(g, new THREE.CylinderGeometry(0.29, 0.29, 0.2, 28).rotateX(Math.PI / 2), steel, w * at, 0.54, s * 1.34);
          add(g, ball(0.1), cabin, w * at, 0.54, s * 1.46);
        }
    },
  };
  return (o) => {
    const group = new THREE.Group();
    const move = build[o.kind](group, o.w * PX, o.h * PX);
    return { group, move, x: toX(o.x), w: o.w * PX, age: 0 };
  };
}

// ---------- the village ----------

function makeTile() {
  const tile = new THREE.Group();
  const flat = (w, d, map, y, z) => {
    const m = add(tile, new THREE.PlaneGeometry(w, d).rotateX(-Math.PI / 2), mat('#fff', 0.95, { map, bumpMap: map, bumpScale: 1.5 }), TILE / 2, y, z);
    m.castShadow = false;
  };
  flat(TILE, 160, paint(512, 512, speckle('#648b34', ['#4f7527', '#7fa544', '#93b355', '#3f631f'], 9000, 5), [10, 40]), 0, 0);
  flat(TILE, 5.4, paint(512, 512, speckle('#b98a5a', ['#a27547', '#d0a474', '#8d6338', '#dcb88c'], 7000, 6), [8, 1]), 0.012, 0);

  const wood = mat('#6e4a2c', 0.9);
  const leafy = (color) => mat(color, 0.7, { side: THREE.DoubleSide });
  const up = V(0, 1, 0);

  const pebbles = [];
  const grass = [];
  const petals = [];
  for (let i = 0; i < 170; i++)
    pebbles.push({ at: V(rnd(0, TILE), 0.02, (rnd() < 0.5 ? 1 : -1) * rnd(2.45, 2.95)), dir: V(rnd(-1, 1), 0, rnd(-1, 1) + 0.01), up, l: rnd(0.1, 0.3), w: rnd(0.1, 0.26), shade: rnd(0.7, 1.1) });
  for (let i = 0; i < 2600; i++) {
    const z = i % 3 ? -rnd(2.9, 16) : rnd(2.9, 8);
    grass.push({ at: V(rnd(0, TILE), 0, z), dir: V(rnd(-0.5, 0.5), 1, rnd(-0.5, 0.5)), up: V(rnd(-1, 1), 0, 1), l: rnd(0.15, 0.42), w: 0.07, shade: rnd(0.7, 1.25) });
  }
  for (let i = 0; i < 260; i++)
    petals.push({ at: V(rnd(0, TILE), rnd(0.15, 0.32), i % 2 ? -rnd(3, 7) : rnd(3, 5.5)), dir: V(1, 0.1, rnd(-1, 1)), up, l: 0.17, w: 0.17, shade: rnd(0.8, 1.1) });
  tile.add(
    scatter(ball(0.5, 0.35, 0.5, 8), mat('#b5a48e', 0.95), pebbles),
    scatter(LEAF, leafy('#6d9a35'), grass),
    scatter(ball(0.5, 0.4, 0.5, 8), mat('#ff9a14', 0.7), petals),
  );

  const leaves = [];
  for (const [x, z, s] of [[3, -9, 1.1], [15, -13, 1.5], [22, -7.5, 0.9], [33, -12, 1.4], [38, -20, 1.7], [9, -22, 1.8], [27, -24, 1.9]]) {
    add(tile, new THREE.CylinderGeometry(0.16 * s, 0.32 * s, 2.6 * s, 12), wood, x, 1.3 * s, z);
    for (const [dx, dy, dz, r] of [[0, 3.3, 0, 1.35], [-0.95, 2.8, 0.3, 0.95], [1, 2.9, 0.2, 1], [0.2, 4.1, -0.2, 0.95]]) {
      const c = V(x + dx * s, dy * s, z + dz * s);
      add(tile, ball(r * s * 0.86, r * s * 0.8, r * s * 0.86, 14), mat('#36591f', 1), ...c);
      for (const d of directions(240)) {
        const dir = V(rnd(-1, 1), rnd(-1, 0.4), rnd(-1, 1));
        leaves.push({ at: c.clone().addScaledVector(d, r * s * rnd(0.82, 1.05)), dir, up: d.clone().add(V(0.01, 0.2, 0)), l: 0.46 * s, w: 0.3 * s, shade: rnd(0.6, 1.25) });
      }
    }
  }
  tile.add(scatter(LEAF, leafy('#5d8f2c'), leaves));

  const fronds = [];
  for (const [x, z, h] of [[7, -6.5, 6], [19, -10, 7.4], [29.5, -6.8, 6.4]]) {
    const curve = new THREE.CatmullRomCurve3([V(x, 0, z), V(x + 0.3, h * 0.5, z), V(x + 1, h, z)]);
    add(tile, new THREE.TubeGeometry(curve, 20, 0.15, 10), mat('#8a6b4a', 0.95));
    for (let i = 0; i < 4; i++) add(tile, ball(0.17, 0.2, 0.17, 12), mat('#5b7a26', 0.6), x + 1 + Math.cos(i * 1.6) * 0.24, h - 0.2, z + Math.sin(i * 1.6) * 0.24);
    for (let f = 0; f < 11; f++) {
      const out = V(Math.cos(f * 0.571), 0, Math.sin(f * 0.571));
      const across = V(-out.z, 0, out.x);
      for (let k = 1; k <= 22; k++) {
        const a = k / 22;
        const at = V(x + 1, h + Math.sin(a * 2.5) * 0.75 - a * a * 1.7, z).addScaledVector(out, a * 2.7);
        for (const s of [1, -1])
          fronds.push({ at, dir: across.clone().multiplyScalar(s).addScaledVector(out, 0.7).add(V(0, -0.45, 0)), up, l: 0.85 * Math.sin(0.35 + a * 2.5), w: 0.13, shade: rnd(0.75, 1.2) });
      }
    }
  }
  tile.add(scatter(LEAF, leafy('#6b9a30'), fronds));

  const tiles = mat('#fff', 0.85, {
    map: paint(256, 256, (c, w, h) => {
      for (let r = 0; r < 8; r++) for (let i = 0; i < 8; i++) {
        c.fillStyle = `hsl(${rnd(10, 18)} 58% ${rnd(34, 46)}%)`;
        c.fillRect(i * 32, r * 32, 32, 32);
        c.fillStyle = '#0005';
        c.fillRect(i * 32, r * 32 + 26, 32, 6);
        c.fillRect(i * 32, r * 32, 3, 32);
      }
    }, [1, 1]),
  });
  for (const [x, z, color, door] of [[12, -8.5, '#e9b949', '#1f6f78'], [25.5, -12, '#5fa8a0', '#8b2f3c'], [35.5, -7.5, '#e08a6c', '#23527c']]) {
    const house = new THREE.Group();
    house.position.set(x, 0, z);
    add(house, slab(3.6, 2.3, 2.8, 0.05), mat(color, 0.9), 0, 1.15, 0);
    add(house, slab(3.9, 0.22, 3.2), mat('#b7a692', 0.9), 0, 0.1, 0);
    for (const s of [1, -1]) add(house, slab(4.3, 0.12, 2.15, 0.04), tiles, 0, 2.75, s * 0.88).rotation.x = s * 0.55;
    add(house, slab(0.8, 1.5, 0.1, 0.03), gloss(door), -0.7, 0.96, 1.4);
    add(house, slab(0.95, 0.8, 0.1, 0.03), gloss(door), 0.85, 1.35, 1.4);
    add(house, slab(0.75, 0.6, 0.1, 0.02), mat('#2c2118', 0.4), 0.85, 1.35, 1.43);
    tile.add(house);
  }
  for (let x = 1; x < TILE; x += 2) add(tile, slab(0.13, 0.95, 0.13, 0.03), wood, x, 0.45, -3.7);
  for (const y of [0.42, 0.75]) add(tile, new THREE.BoxGeometry(TILE, 0.08, 0.06), wood, TILE / 2, y, -3.65).castShadow = false;
  return tile;
}

// ---------- putting it together ----------

export function createScene(canvas) {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.15;
  renderer.shadowMap.enabled = true;
  const scene = new THREE.Scene();
  scene.fog = new THREE.Fog('#e6e6d8', 30, 85);
  const camera = new THREE.PerspectiveCamera(40, 16 / 9, 0.1, 300);

  const dome = new THREE.Mesh(new THREE.SphereGeometry(150, 32, 24), new THREE.MeshBasicMaterial({
    side: THREE.BackSide, fog: false, toneMapped: false,
    map: paint(16, 512, (c, w, h) => {
      const g = c.createLinearGradient(0, 0, 0, h);
      for (const [at, color] of [[0, '#1f6fc0'], [0.36, '#58a9e2'], [0.44, '#9dcfee'], [0.485, '#dfe9e6'], [0.5, '#e6e6d8'], [0.52, '#8a8a55'], [1, '#5d6f35']]) g.addColorStop(at, color);
      c.fillStyle = g;
      c.fillRect(0, 0, w, h);
    }),
  }));

  // Reflections and soft light come from the same sky, plus a bright sun.
  const studio = new THREE.Scene();
  studio.add(dome);
  const glow = new THREE.Mesh(ball(14), new THREE.MeshBasicMaterial({ color: new THREE.Color('#ffe2b0').multiplyScalar(25) }));
  glow.position.set(-50, 80, 60);
  studio.add(glow);
  const pmrem = new THREE.PMREMGenerator(renderer);
  scene.environment = pmrem.fromScene(studio, 0, 0.1, 400).texture;
  scene.environmentIntensity = 0.7;
  pmrem.dispose();
  scene.add(dome);

  const sun = new THREE.DirectionalLight('#ffe7c2', 3);
  sun.position.set(-4, 19, 12);
  sun.target.position.set(6, 0, -2);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  Object.assign(sun.shadow.camera, { left: -22, right: 22, top: 16, bottom: -16, near: 1, far: 60 });
  sun.shadow.normalBias = 0.04;
  scene.add(sun, sun.target);

  const first = makeTile();
  const tiles = [first, first.clone(), first.clone(), first.clone()];
  scene.add(...tiles);

  const far = new THREE.Group();
  for (let i = 0; i < 9; i++) add(far, ball(rnd(13, 22), rnd(5, 11), 10), mat(i % 2 ? '#7f9a55' : '#6c8b4d', 1), i * 22 - 60, -1, -52).castShadow = false;
  const puff = new THREE.MeshStandardMaterial({ color: '#fff', roughness: 1, fog: false, emissive: '#cfc4b8', emissiveIntensity: 0.5 });
  const clouds = new THREE.Group();
  for (let i = 0; i < 7; i++)
    for (let k = 0; k < 6; k++) add(clouds, ball(rnd(2, 4.2), rnd(1.1, 2.1), 2), puff, i * 24 - 50 + k * 2.4, 24 + (i % 3) * 5 + rnd(-0.6, 0.8), -75).castShadow = false;
  scene.add(far, clouds);

  const bird = makeBird();
  scene.add(bird.group);

  // rings of sound from the beak
  const rings = [0, 1, 2].map((i) => {
    const m = new THREE.Mesh(new THREE.TorusGeometry(0.3, 0.022, 10, 40).rotateY(Math.PI / 2), new THREE.MeshBasicMaterial({ color: '#fff6d8', transparent: true, depthWrite: false }));
    m.userData.at = i / 3;
    scene.add(m);
    return m;
  });

  // feathers that fly off after a hit
  const fluff = Array.from({ length: 26 }, () => {
    const m = new THREE.Mesh(FEATHER, mat('#fff', 0.8));
    m.scale.set(0.3, 0.3, 0.16);
    m.visible = false;
    m.userData.v = V(0, 0, 0);
    scene.add(m);
    return m;
  });
  let fluffAge = 9;

  const makeObstacle = makeObstacles();
  const live = new Map();
  const lane = new THREE.Group();
  scene.add(lane);
  const drop = (o, item) => {
    lane.remove(item.group);
    item.group.traverse((m) => { m.geometry?.dispose(); if (m.isInstancedMesh) m.dispose(); });
    live.delete(o);
  };

  // Build one of each now, so the first truck does not stutter.
  for (const kind of ['small', 'long', 'tall', 'boss']) {
    const o = { kind, x: W, w: 200, h: 150 };
    const item = makeObstacle(o);
    lane.add(item.group);
    live.set(o, item);
  }
  renderer.compile(scene, camera);
  for (const [o, item] of live) drop(o, item);

  const eye = V(3.4, 1.7, 6);
  const look = V(0, 0.8, 0);
  let alt = 0;
  let shake = 0;
  let dressed;
  let ratio = Math.min(2, devicePixelRatio || 1);
  let slow = 0;
  let size = '';

  return {
    hit() {
      shake = 1;
      fluffAge = 0;
      for (const m of fluff) {
        m.visible = true;
        m.position.set(0, alt + 0.7, 0);
        m.material.color.set(dressed.body);
        m.userData.v.set(Math.random() * 6 - 4, Math.random() * 5, Math.random() * 5 - 2);
      }
    },

    draw(g, playing, t, moved, dt) {
      // A slow graphics chip gets fewer pixels, not a slower game.
      slow = dt > 0.028 ? slow + 1 : Math.max(0, slow - 1);
      if (slow > 40 && ratio > 0.75) {
        ratio = Math.max(0.75, ratio * 0.75);
        slow = 0;
      }
      const [w, h] = [canvas.clientWidth || 1, canvas.clientHeight || 1];
      if (size !== `${w} ${h} ${ratio}`) {
        size = `${w} ${h} ${ratio}`;
        renderer.setPixelRatio(ratio);
        renderer.setSize(w, h, false);
        camera.aspect = w / h;
        camera.updateProjectionMatrix();
      }

      const offset = moved * PX;
      tiles.forEach((tile, i) => { tile.position.x = (i - 1) * TILE - (offset % TILE); });
      far.position.x = -((offset * 0.12) % 44);
      clouds.position.x = -((offset * 0.05 + t * 0.15) % 24);

      const kind = birdFor(g.score);
      if (kind !== dressed) bird.dress(dressed = kind);
      const loud = playing ? Math.min(1, g.level) : 0;
      const hurt = playing && g.t < g.hurtUntil;
      alt = playing ? g.alt * PX : alt * Math.exp(-6 * dt);
      const flying = alt > 0.12;
      bird.group.position.set(0, alt + 0.78 + (flying ? 0 : Math.abs(Math.sin(t * (playing ? 16 : 2.5))) * 0.05), 0);
      bird.group.rotation.z = loud * 0.3 + (hurt ? Math.sin(g.t * 22) * 0.2 : 0);
      bird.pose(t, loud, flying, playing, hurt);

      for (const ring of rings) {
        ring.userData.at = (ring.userData.at + dt * 1.6) % 1;
        const a = ring.userData.at;
        ring.visible = loud > 0.12;
        ring.position.set(1.1 + a * 1.9, alt + 1.6 + a * 0.5, 0);
        ring.scale.setScalar(0.4 + a * 2.2 * loud);
        ring.material.opacity = (1 - a) * loud * 0.8;
      }

      fluffAge += dt;
      for (const m of fluff) {
        if (!m.visible) continue;
        const { v } = m.userData;
        v.y -= 5 * dt;
        v.multiplyScalar(Math.exp(-1.6 * dt));
        m.position.addScaledVector(v, dt);
        m.rotation.x += v.z * dt * 2;
        m.rotation.z += v.x * dt * 2;
        m.visible = fluffAge < 1.8;
      }

      lane.visible = playing;
      for (const o of g.obstacles)
        if (playing && !live.has(o)) {
          const item = makeObstacle(o);
          lane.add(item.group);
          live.set(o, item);
        }
      for (const [o, item] of live) {
        // The game forgets an obstacle just behind the bird. Let it roll out of view first.
        item.x = g.obstacles.includes(o) ? toX(o.x) : item.x - g.speed * PX * dt;
        item.group.position.x = item.x;
        item.move?.(t);
        if (!playing || item.x + item.w < -14) drop(o, item);
      }

      // Behind and beside the bird while playing, close up on the menu. Narrow screens step back.
      const aspect = w / h;
      const back = Math.min(2.8, Math.max(1, 1.55 / aspect));
      const tall = aspect < 1;
      const [toEye, toLook] = playing
        ? [V(-5.6 * Math.min(back, 1.5), 4.9 + back, 13.2 * back), V(tall ? 2.6 : 4.6, tall ? 2.2 : 3.5, 0)]
        : [V(tall ? 3.6 : 3, 1.9, tall ? 9 : 6.4), V(0, tall ? -1.3 : 1, 0)];
      const ease = calm.matches ? 1 : 1 - Math.exp(-3 * dt);
      eye.lerp(toEye, ease);
      look.lerp(toLook, ease);
      shake = Math.max(0, shake - dt * 2.5);
      camera.position.copy(eye);
      if (!calm.matches) camera.position.y += Math.sin(t * 60) * shake * 0.16;
      camera.lookAt(look);
      scene.fog.near = eye.z + 17;
      scene.fog.far = eye.z + 72;
      renderer.render(scene, camera);
    },
  };
}
