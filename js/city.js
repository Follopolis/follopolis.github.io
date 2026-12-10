import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';

const CFG = window.CITY_CONFIG;
const DATA = window.CITY_DATA;
const citizens = DATA.citizens;
const $ = s => document.querySelector(s);

// ---------- helpers ----------
function hash(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
}
function rng(seed) {
  return () => {
    seed = (seed + 0x6D2B79F5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const pickFrom = (arr, r) => arr[Math.floor(r() * arr.length)];
// only plain web links reach the page
const safeLink = url => (typeof url === 'string' && /^https?:\/\/[^\s"'<>]+$/i.test(url) ? url : '');
const icon = n => `<svg class="i"><use href="#i-${n}"/></svg>`;
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const LEVELS = ['', 'Hut', 'House', 'Villa', 'Mansion'];
// "level": 1-4 in data.js gives a house that size straight away (a gift); otherwise comments decide
const levelOf = c => { if (c.level >= 1 && c.level <= 4) return Math.floor(c.level); const n = c.comments || 0; return n >= 10 ? 4 : n >= 5 ? 3 : n >= 2 ? 2 : 1; };
const WALLS = ['#f4e9d8', '#fbf6ee', '#f6d7b8', '#cfe3ea', '#d9e6c8', '#f3cfd3', '#e9dcc0', '#d8d0ea'];
const ROOFS = ['#c4553a', '#8a4b3a', '#4d6a8f', '#3f6b4f', '#a8373c', '#6b4a7a', '#b8763c', '#5b5f6b'];
const PEOPLE = ['#ff6f91', '#ffb547', '#4fc1e9', '#8cd17d', '#b48ef0', '#f2f2f2', '#ff8a5b', '#5bd1b5'];

// ---------- renderer, scene, camera ----------
const canvas = $('#scene');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, preserveDrawingBuffer: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping;

const scene = new THREE.Scene();
const DAY_SKY = new THREE.Color('#9fd6f2'), NIGHT_SKY = new THREE.Color('#0d1430');
scene.background = DAY_SKY.clone();
scene.fog = new THREE.Fog(scene.background, 120, 420);

const camera = new THREE.PerspectiveCamera(42, 1, 0.5, 3000);
const controls = new OrbitControls(camera, canvas);
controls.enableDamping = true;
controls.maxPolarAngle = 1.3;
controls.minDistance = 7;
controls.screenSpacePanning = false;
controls.autoRotateSpeed = 0.5;

const hemi = new THREE.HemisphereLight(0xdcefff, 0x5f7f3c, 1.5);
const sun = new THREE.DirectionalLight(0xfff0d0, 2.6);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
sun.shadow.bias = -0.0005;
scene.add(hemi, sun, sun.target);

// ---------- shared geometry and materials ----------
const prismR = 1 / 1.5;
const G = {
  box: new THREE.BoxGeometry(1, 1, 1).translate(0, 0.5, 0),
  cyl: new THREE.CylinderGeometry(0.5, 0.5, 1, 12).translate(0, 0.5, 0),
  cone: new THREE.ConeGeometry(0.5, 1, 12).translate(0, 0.5, 0),
  pyramid: new THREE.ConeGeometry(0.75, 1, 4).rotateY(Math.PI / 4).translate(0, 0.5, 0),
  // triangular prism: ridge runs along x, 1 tall, ~1.15 wide
  prism: new THREE.CylinderGeometry(prismR, prismR, 1, 3).rotateZ(Math.PI / 2).rotateX(-Math.PI / 2).translate(0, prismR * 0.5, 0),
  ball: new THREE.IcosahedronGeometry(0.5, 1),
};
const matCache = {};
function mat(color, extra) {
  const key = color + (extra ? JSON.stringify(extra) : '');
  return matCache[key] ||= new THREE.MeshStandardMaterial({ color, roughness: 0.85, flatShading: true, ...extra });
}
// glowing things (windows, lamps) brighten at night
const glowMats = [];
function glow(color, nightColor = '#ffcf70') {
  const m = new THREE.MeshStandardMaterial({ color, emissive: nightColor, emissiveIntensity: 0, roughness: 0.6 });
  glowMats.push(m);
  return m;
}
function part(group, geo, color, x, y, z, sx, sy, sz, opt = {}) {
  const m = new THREE.Mesh(geo, opt.mat || mat(color));
  m.position.set(x, y, z);
  m.scale.set(sx, sy, sz);
  if (opt.ry) m.rotation.y = opt.ry;
  if (opt.rz) m.rotation.z = opt.rz;
  if (opt.rx) m.rotation.x = opt.rx;
  m.castShadow = true;
  m.receiveShadow = true;
  group.add(m);
  return m;
}
const animations = [];   // functions called every frame with (time, dt, night)
const signTextures = [];  // sign drawings, redrawn once the font loads

// ---------- layout ----------
// The city is a grid of square blocks with streets between them. The middle block is the town square: the fountain,
// with shops all round it, facing in. The blocks around it are districts, and every kind of workplace has a block of
// its own (a little park until somebody works there). Homes fill neighbourhood blocks, twelve to a block along its
// streets: the four corners of the centre first, then ring after ring outward. The Air Base and the Farm stand
// out in the countryside, just south of the last ring of streets.
const BLOCK = 24, STREET = 6, PITCH = BLOCK + STREET, CORE = 2;
const DISTRICTS = {
  // north of the square: the civic district (and the odd magical neighbour)
  tower: [-1, -2], school: [0, -2], haunted: [1, -2],
  dragon: [-2, -1], townhall: [-1, -1], castle: [0, -1], police: [1, -1], fire: [2, -1],
  // west: work and tech. east: sports
  workshop: [-2, 0], tech: [-1, 0], stadium: [1, 0], rink: [2, 0],
  // south: space, food, health, news and fun
  rocket: [-2, 1], restaurant: [-1, 1], hospital: [0, 1], press: [1, 1], carmeet: [2, 1],
  bakery: [-1, 2], harbour: [0, 2], stage: [1, 2],
};
const OUTSKIRTS = { farm: -2, laserbase: 1, airbase: 2 };    // the column each stands in, out in the countryside
const HOME_XS = [-2, 2, -6, 6, -10, 10];       // where the six houses along one side of a block stand
function makeLots(n) {
  const taken = new Set(['0,0', ...Object.values(DISTRICTS).map(b => b.join())]);
  const lots = [];
  // a whole ring is listed at once and always in the same order, so a home number always means the same lot
  for (let ring = 1; ring <= CORE || lots.length < n; ring++) {
    const blocks = [];
    for (let i = -ring; i <= ring; i++) for (let j = -ring; j <= ring; j++)
      if (Math.max(Math.abs(i), Math.abs(j)) === ring && !taken.has(i + ',' + j)) blocks.push([i, j]);
    blocks.sort((a, b) => Math.hypot(...a) - Math.hypot(...b) || Math.atan2(a[1], a[0]) - Math.atan2(b[1], b[0]));
    // new neighbours are shared out between the blocks of a ring, so every neighbourhood grows together
    for (const x of HOME_XS) for (const side of [1, -1]) for (const [i, j] of blocks)
      lots.push({ x: i * PITCH + x, z: j * PITCH + side * 9.2, rot: side > 0 ? 0 : Math.PI, block: i + ',' + j, ring });
  }
  return lots;
}
const N = citizens.length;
assignPlots(citizens);               // fills in anything data.js doesn't have yet
const homes = citizens.reduce((m, c) => Math.max(m, c.home + 1), 0);
const lots = makeLots(homes);
const usedBlocks = new Set(lots.slice(0, homes).map(l => l.block));
const RINGS = Math.max(CORE, homes ? lots[homes - 1].ring : CORE);     // the streets reach this ring
const gridHalf = (RINGS + 0.5) * PITCH;                                   // from the fountain to the outer street
const cityR = (RINGS + 1.5) * PITCH;                                      // the countryside places included
const blockAt = (i, j) => new THREE.Vector3(i * PITCH, 0, j * PITCH);
// which way a block faces: towards the town square, along whichever street leads there
const facing = (i, j) => Math.abs(i) > Math.abs(j) ? new THREE.Vector3(-Math.sign(i), 0, 0) : new THREE.Vector3(0, 0, -Math.sign(j) || -1);
const outskirt = id => ({ i: OUTSKIRTS[id], j: RINGS + 1 });

// ---------- which workplaces stand ----------
const workType = c => (c.business ? null : jobType(c.job));
const jobCount = {};
for (const c of citizens) { const t = workType(c); if (t) jobCount[t.id] = (jobCount[t.id] || 0) + 1; }
// a building someone asked for, without working there ("opens": "hospital" in data.js), stands even with nobody on staff
const openedBy = {};
for (const c of citizens) if (c.opens && !openedBy[c.opens]) openedBy[c.opens] = c;
const activeTypes = JOB_TYPES.filter(t => jobCount[t.id] || openedBy[t.id]);
const isActive = id => !!(jobCount[id] || openedBy[id]);

// ---------- ground, streets and blocks ----------
const ground = new THREE.Mesh(new THREE.CircleGeometry(1400, 64).rotateX(-Math.PI / 2), mat('#7fae4f'));
ground.receiveShadow = true;
scene.add(ground);
const meadow = new THREE.Mesh(new THREE.CircleGeometry(cityR * 1.25 + 20, 64).rotateX(-Math.PI / 2), mat('#8bbb58'));
meadow.position.y = 0.01;
meadow.receiveShadow = true;
scene.add(meadow);
const cityG = new THREE.Group();
scene.add(cityG);
{
  // one sheet of asphalt under the whole grid; the blocks sit on it as raised pavements, and the gaps are the streets
  const span = gridHalf * 2 + STREET;
  part(cityG, G.box, '#8e9198', 0, 0, 0, span, 0.03, span).receiveShadow = true;
  // the road out to the countryside places
  for (const id of Object.keys(OUTSKIRTS)) if (isActive(id)) {
    const { i, j } = outskirt(id), x = i * PITCH + Math.sign(i) * (BLOCK / 2 + STREET / 2);
    part(cityG, G.box, '#8e9198', x, 0, j * PITCH - 1, STREET, 0.03, PITCH + 2).receiveShadow = true;
  }
  // white dashes down the middle of every street, and lamps on every corner
  const lines = [];
  for (let k = -RINGS - 1; k <= RINGS; k++) lines.push((k + 0.5) * PITCH);
  const dashes = [], lampsAt = [];
  for (const L of lines) for (let b = -RINGS; b <= RINGS; b++) for (let d = 0; d < 4; d++) {
    const along = b * PITCH - 9 + d * 6;
    dashes.push([L, along, 0], [along, L, 1]);
  }
  for (let i = -RINGS; i <= RINGS; i++) for (let j = -RINGS; j <= RINGS; j++)
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) lampsAt.push([i * PITCH + sx * (BLOCK / 2 - 0.5), j * PITCH + sz * (BLOCK / 2 - 0.5)]);
  const M = new THREE.Matrix4(), q = new THREE.Quaternion(), v = new THREE.Vector3(), sc = new THREE.Vector3();
  const dashM = new THREE.InstancedMesh(G.box, mat('#f4f1e6'), dashes.length);
  dashes.forEach(([x, z, horiz], n) => { M.compose(v.set(x, 0.03, z), q.identity(), sc.set(horiz ? 2.4 : 0.22, 0.01, horiz ? 0.22 : 2.4)); dashM.setMatrixAt(n, M); });
  const post = new THREE.InstancedMesh(G.cyl, mat('#3b3b46'), lampsAt.length);
  const bulb = new THREE.InstancedMesh(G.ball, glow('#fff6dc', '#ffd27a'), lampsAt.length);
  lampsAt.forEach(([x, z], n) => {
    M.compose(v.set(x, 0.12, z), q.identity(), sc.set(0.16, 2.5, 0.16)); post.setMatrixAt(n, M);
    M.compose(v.set(x, 2.7, z), q.identity(), sc.set(0.5, 0.5, 0.5)); bulb.setMatrixAt(n, M);
  });
  post.castShadow = true;
  cityG.add(dashM, post, bulb);
  // zebra crossings on the four streets into the town square
  for (const [nx, nz] of [[0, 1], [0, -1], [1, 0], [-1, 0]]) for (let k = -2; k <= 2; k++) {
    const c = BLOCK / 2 + STREET / 2;
    part(cityG, G.box, '#f4f1e6', nx * c + nz * k * 0.75, 0.03, nz * c + nx * k * 0.75, nz ? 0.4 : 4.6, 0.01, nz ? 4.6 : 0.4);
  }
}
// the blocks: a pavement round each, and inside it paving, a lawn, or a little park
const BLOCK_KIND = {};
for (let i = -RINGS; i <= RINGS; i++) for (let j = -RINGS; j <= RINGS; j++) {
  const key = i + ',' + j, d = Object.keys(DISTRICTS).find(id => DISTRICTS[id].join() === key);
  BLOCK_KIND[key] = key === '0,0' ? 'square' : d ? (isActive(d) ? 'work' : 'park:' + d) : usedBlocks.has(key) ? 'homes' : 'empty';
}
for (const id of Object.keys(OUTSKIRTS)) if (isActive(id)) { const { i, j } = outskirt(id); BLOCK_KIND[i + ',' + j] = 'work'; }
for (const [key, kind] of Object.entries(BLOCK_KIND)) {
  const [i, j] = key.split(',').map(Number), x = i * PITCH, z = j * PITCH, out = j > RINGS;
  if (!out) part(cityG, G.box, '#d3cdbf', x, 0, z, BLOCK, 0.12, BLOCK).receiveShadow = true;
  if (kind === 'square') {
    part(cityG, G.box, '#e2d6bd', x, 0, z, BLOCK - 1.4, 0.125, BLOCK - 1.4).receiveShadow = true;
    continue;
  }
  if (kind === 'work') {
    // a lawn with the building in the middle, a paved forecourt along the street it faces, and trees in the back corners
    const f = out ? new THREE.Vector3(0, 0, -1) : facing(i, j), wg = new THREE.Group();
    wg.position.set(x, 0, z);
    wg.rotation.y = Math.atan2(f.x, f.z);
    cityG.add(wg);
    part(wg, G.box, '#93c462', 0, 0, 0, BLOCK - 1.4, 0.125, BLOCK - 1.4).receiveShadow = true;
    part(wg, G.box, '#e2d6bd', 0, 0, 9.3, BLOCK - 1.4, 0.128, 4).receiveShadow = true;
    for (const [tx, tz] of [[-10, -10], [10, -10], [-10, -6.5], [10, -6.5]]) {
      part(wg, G.cyl, '#7a5638', tx, 0.12, tz, 0.3, 1.1, 0.3);
      part(wg, G.ball, '#4f9a45', tx, 1.7, tz, 2.1, 2.0, 2.1);
    }
    continue;
  }
  part(cityG, G.box, kind === 'empty' ? '#8bbb58' : '#93c462', x, 0, z, BLOCK - 1.4, 0.125, BLOCK - 1.4).receiveShadow = true;
  if (kind === 'homes') {
    // a hedge down the middle, between the back gardens
    part(cityG, G.box, '#4f8a3f', x, 0.12, z, BLOCK - 3, 0.55, 0.5);
  } else if (kind.startsWith('park:')) {
    // a park until someone takes the job: paths, trees, benches, flowers, and a sign saying what will be built here
    const type = JOB_TYPES.find(t => t.id === kind.slice(5)), f = facing(i, j);
    const pg = new THREE.Group();
    pg.position.set(x, 0, z);
    pg.rotation.y = Math.atan2(f.x, f.z);
    cityG.add(pg);
    part(pg, G.box, '#e4d3a6', 0, 0.125, 0, 2, 0.02, BLOCK - 1.4);
    part(pg, G.box, '#e4d3a6', 0, 0.125, 0, BLOCK - 1.4, 0.02, 2);
    part(pg, G.cyl, '#e4d3a6', 0, 0.125, 0, 5, 0.02, 5);
    part(pg, G.cyl, '#7a5638', 0, 0.14, 0, 3.2, 0.25, 3.2);
    part(pg, G.ball, ['#ff8fb8', '#ffd34f', '#b48ef0'][Math.abs(i * 3 + j) % 3], 0, 0.35, 0, 2.8, 0.6, 2.8);
    for (const [tx, tz] of [[-6, -6], [6, -6], [-6, 6], [6, 6], [-9.5, 0], [9.5, 0]]) {
      part(pg, G.cyl, '#7a5638', tx, 0.12, tz, 0.35, 1.3, 0.35);
      part(pg, G.ball, '#4f9a45', tx, 2.0, tz, 2.6, 2.3, 2.6);
    }
    for (const s of [-1, 1]) {
      part(pg, G.box, '#7a5638', s * 3.2, 0.12, 4.2, 1.6, 0.35, 0.5);
      part(pg, G.box, '#7a5638', s * 3.2, 0.45, 4.42, 1.6, 0.4, 0.08);
    }
    part(pg, G.box, '#7a5638', 3.4, 0.12, 9.6, 0.14, 1.0, 0.14);
    board(pg, signTexture([type.label.toUpperCase(), 'COMING SOON'], '#fff8ee', '#26305c'), 3.4, 1.05, 9.6, 2.4, 0.8, '#7a5638');
  } else {
    // an empty block, waiting for the next neighbourhood
    for (const [tx, tz] of [[-5, -4], [4, 5], [7, -6]]) {
      part(cityG, G.cyl, '#7a5638', x + tx, 0.12, z + tz, 0.35, 1.3, 0.35);
      part(cityG, G.ball, '#4f9a45', x + tx, 2.0, z + tz, 2.6, 2.3, 2.6);
    }
  }
}

// the town square: the fountain in the middle, lamps, planters and benches, and the shops round the edge
{
  const f = new THREE.Group();
  part(f, G.cyl, '#bfb6a6', 0, 0, 0, 7, 0.8, 7);
  const water = part(f, G.cyl, '#5fb8e6', 0, 0.8, 0, 6.2, 0.05, 6.2, { mat: mat('#5fb8e6', { roughness: 0.2, metalness: 0.1 }) });
  part(f, G.cyl, '#bfb6a6', 0, 0, 0, 1, 2.6, 1);
  part(f, G.cyl, '#bfb6a6', 0, 2.6, 0, 3, 0.35, 3);
  const jet = part(f, G.ball, '#bfe7fb', 0, 3.3, 0, 1, 1.2, 1, { mat: mat('#bfe7fb', { transparent: true, opacity: 0.8 }) });
  animations.push(t => { jet.scale.y = 1.1 + Math.sin(t * 4) * 0.25; water.position.y = 0.8 + Math.sin(t * 2) * 0.02; });
  scene.add(f);
  part(cityG, new THREE.RingGeometry(4.2, 5.0, 40).rotateX(-Math.PI / 2), '#cbbd9f', 0, 0.13, 0, 1, 1, 1);
  for (const [x, z] of [[-6.6, -6.6], [6.6, -6.6], [-6.6, 6.6], [6.6, 6.6]]) {
    part(cityG, G.cyl, '#3b3b46', x, 0.12, z, 0.18, 2.6, 0.18);
    part(cityG, G.ball, '#fff', x, 2.85, z, 0.55, 0.55, 0.55, { mat: glow('#fff6dc', '#ffd27a') });
  }
  for (const [x, z] of [[-4.9, -4.9], [4.9, -4.9], [-4.9, 4.9], [4.9, 4.9]]) {
    part(cityG, G.cyl, '#b5562f', x, 0.12, z, 1.3, 0.5, 1.3);
    part(cityG, G.ball, '#4f9a45', x, 0.9, z, 1.6, 1.3, 1.6);
  }
}

// ---------- job buildings ----------

function roofHouse(g, wall, roof, w, h, d, x = 0, z = 0) {
  part(g, G.box, wall, x, 0, z, w, h, d);
  part(g, G.prism, roof, x, h, z, w * 1.08, h * 0.55, d / 1.15 * 1.1);
}
// a little person: body, head and hair. Nose along +z, so a wave arm can be added at x 0.22
function figure(shirt, skin = '#f2c9a0', hair = '#2a1a10') {
  const p = new THREE.Group();
  part(p, G.cyl, shirt, 0, 0, 0, 0.36, 0.6, 0.36);
  part(p, G.ball, skin, 0, 0.78, 0, 0.32, 0.32, 0.32);
  if (hair) part(p, G.ball, hair, 0, 0.87, -0.03, 0.34, 0.18, 0.34);
  return p;
}
// an arm that can wave or salute (set its rotation.z), added to a figure
function arm(p, color, x = 0.2) {
  const a = new THREE.Group();
  part(a, G.box, color, 0, 0, 0, 0.08, 0.42, 0.08);
  a.position.set(x, 0.52, 0);
  p.add(a);
  return a;
}
// a car, nose along +z. "e30" is a boxy 1980s sedan with four round headlights and chrome bumpers
// a thin wire through points (for string lights)
function wire(group, pts) {
  const l = new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts.map(p => new THREE.Vector3(...p))), new THREE.LineBasicMaterial({ color: '#2a2a30' }));
  group.add(l);
  return l;
}
function car(color, kind) {
  const c = new THREE.Group(), e30 = kind === 'e30';
  part(c, G.box, color, 0, 0.16, 0, 1.0, e30 ? 0.42 : 0.38, 2.2);
  part(c, G.box, '#26313c', 0, e30 ? 0.58 : 0.54, e30 ? -0.12 : -0.08, 0.88, e30 ? 0.34 : 0.3, e30 ? 1.1 : 1.15, { mat: mat('#26313c', { roughness: 0.2, metalness: 0.3 }) });
  part(c, G.box, color, 0, e30 ? 0.92 : 0.84, e30 ? -0.12 : -0.08, 0.9, 0.06, e30 ? 1.0 : 1.05);
  for (const sx of [-1, 1]) for (const z of [-0.7, 0.7]) part(c, G.cyl, '#1a1a1a', sx > 0 ? 0.56 : -0.36, 0.2, z, 0.42, 0.2, 0.42, { rz: Math.PI / 2 });
  if (e30) {
    for (const z of [-1.12, 1.12]) part(c, G.box, '#c9cdd2', 0, 0.12, z, 1.04, 0.1, 0.08, { mat: mat('#c9cdd2', { metalness: 0.7, roughness: 0.3 }) });
    for (const x of [-0.36, -0.2, 0.2, 0.36]) part(c, G.ball, '#fff', x, 0.38, 1.1, 0.14, 0.14, 0.06, { mat: glow('#fff6dc', '#fff2c0') });
  } else {
    for (const x of [-0.32, 0.32]) part(c, G.box, '#fff', x, 0.34, 1.1, 0.24, 0.1, 0.03, { mat: glow('#fff6dc', '#fff2c0') });
  }
  for (const x of [-0.34, 0.34]) part(c, G.box, '#f00', x, 0.34, -1.1, 0.22, 0.1, 0.03, { mat: glow('#d82020', '#ff2020') });
  // wheel rims (gold mesh rims on the e30), side mirrors, number plates
  const rim = e30 ? mat('#c9a94a', { metalness: 0.8, roughness: 0.3 }) : mat('#c9cdd2', { metalness: 0.7, roughness: 0.3 });
  for (const sx of [-1, 1]) for (const z of [-0.7, 0.7]) part(c, G.cyl, '#ccc', sx > 0 ? 0.58 : -0.56, 0.2, z, 0.26, 0.02, 0.26, { rz: Math.PI / 2, mat: rim });
  for (const sx of [-1, 1]) part(c, G.box, color, sx * 0.53, 0.6, 0.42, 0.1, 0.07, 0.12);
  for (const z of [-1.12, 1.12]) part(c, G.box, '#fbfbf6', 0, e30 ? 0.24 : 0.2, z, 0.3, 0.08, 0.02);
  if (e30) {
    // kidney grille, amber corner lights, black trim between the tail lights
    for (const x of [-0.07, 0.07]) part(c, G.box, '#111', x, 0.3, 1.11, 0.1, 0.13, 0.03);
    for (const x of [-0.47, 0.47]) part(c, G.box, '#fff', x, 0.3, 1.1, 0.06, 0.08, 0.03, { mat: glow('#ffb547', '#ff9a00') });
    part(c, G.box, '#111', 0, 0.32, -1.11, 0.44, 0.12, 0.02);
  }
  return c;
}
// a patrol car: white with a blue stripe and a light bar (its lights are in userData.lights, for flashing)
function policeCar() {
  const c = car('#f4f6fa');
  for (const s of [-1, 1]) part(c, G.box, '#24407a', s * 0.505, 0.28, 0, 0.02, 0.16, 1.9);
  part(c, G.box, '#24407a', 0, 0.16, 1.06, 1.02, 0.12, 0.12);
  part(c, G.box, '#222', 0, 0.9, -0.05, 0.72, 0.06, 0.22);
  const light = (x, color, emissive) => part(c, G.box, color, x, 0.96, -0.05, 0.32, 0.12, 0.2,
    { mat: new THREE.MeshStandardMaterial({ color, emissive, emissiveIntensity: 0 }) });
  c.userData.lights = [light(-0.18, '#ff3030', '#ff0000'), light(0.18, '#3060ff', '#2050ff')];
  return c;
}
// a police officer: navy uniform, a peaked cap and a gold badge
function officer(shirt = '#24407a') {
  const p = figure(shirt, '#e0b48c', '#2a1a10');
  part(p, G.cyl, '#1b2c55', 0, 0.9, 0, 0.36, 0.14, 0.36);
  part(p, G.box, '#111', 0, 0.9, 0.17, 0.26, 0.03, 0.14);
  part(p, G.box, '#d9b23a', 0, 0.97, 0.18, 0.08, 0.07, 0.02);
  part(p, G.box, '#d9b23a', -0.1, 0.42, 0.18, 0.07, 0.07, 0.02);
  return p;
}
// carbon fibre: a fine woven pattern, used on the Mustang
const carbonMat = (() => {
  const cv = document.createElement('canvas');
  cv.width = cv.height = 32;
  const x = cv.getContext('2d');
  x.fillStyle = '#1c1d21'; x.fillRect(0, 0, 32, 32);
  for (let i = 0; i < 8; i++) for (let j = 0; j < 8; j++) {
    x.fillStyle = (i + j) % 2 ? '#45484f' : '#373a40';
    if ((i + j) % 2) x.fillRect(i * 4, j * 4 + 1, 4, 2); else x.fillRect(i * 4 + 1, j * 4, 2, 4);
  }
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(5, 5);
  tex.magFilter = THREE.NearestFilter;
  return new THREE.MeshStandardMaterial({ map: tex, metalness: 0.15, roughness: 0.3 });
})();
// a Mustang Shelby in full carbon fibre, nose along +z: long hood with a power dome and vents, a fastback roof, a rear wing,
// gloss black stripes, red brake calipers and three-bar tail lights that light up in sequence (userData.tail)
function mustang() {
  const c = new THREE.Group(), cf = { mat: carbonMat };
  const glass = mat('#2a3445', { roughness: 0.1, metalness: 0.2 }), gloss = mat('#0d0e10', { metalness: 0.2, roughness: 0.12 });
  const chrome = mat('#e2e6eb', { metalness: 0.35, roughness: 0.2 });
  part(c, G.box, '#111', 0, 0.14, 0, 1.14, 0.3, 2.5, cf);                                    // body
  part(c, G.box, '#111', 0, 0.1, 1.22, 1.16, 0.05, 0.16, cf);                                // front splitter
  part(c, G.box, '#111', 0, 0.44, 0.62, 1.08, 0.05, 1.25, cf);                               // long hood
  part(c, G.box, '#111', 0, 0.47, 0.6, 0.44, 0.07, 0.8, cf);                                 // power dome
  for (const s of [-1, 1]) part(c, G.box, '#000', s * 0.36, 0.49, 0.78, 0.16, 0.01, 0.3, { mat: gloss });
  part(c, G.box, '#000', 0, 0.47, 0.09, 0.94, 0.03, 0.5, { rx: 0.57, mat: glass });           // raked windshield
  part(c, G.box, '#000', 0, 0.44, -0.42, 0.92, 0.27, 0.62, { mat: glass });                  // side glass
  part(c, G.box, '#111', 0, 0.71, -0.42, 0.9, 0.05, 0.62, cf);                               // roof
  part(c, G.box, '#000', 0, 0.6, -0.97, 0.9, 0.03, 0.55, { rx: -0.55, mat: glass });         // fastback
  for (const s of [-1, 1]) part(c, G.box, '#111', s * 0.46, 0.44, -0.95, 0.04, 0.18, 0.5, cf);
  part(c, G.box, '#111', 0, 0.44, -1.13, 1.1, 0.05, 0.25, cf);                               // trunk lip
  // rear wing on two posts
  for (const s of [-1, 1]) part(c, G.box, '#111', s * 0.32, 0.46, -1.12, 0.05, 0.2, 0.08, cf);
  part(c, G.box, '#111', 0, 0.66, -1.14, 1.08, 0.04, 0.24, cf);
  // gloss black stripes over the hood, roof and trunk, and a thin red line down each side
  for (const s of [-1, 1]) {
    part(c, G.box, '#000', s * 0.1, 0.541, 0.6, 0.1, 0.005, 0.8, { mat: gloss });
    part(c, G.box, '#000', s * 0.1, 0.761, -0.42, 0.1, 0.005, 0.62, { mat: gloss });
    part(c, G.box, '#000', s * 0.1, 0.491, -1.13, 0.1, 0.005, 0.25, { mat: gloss });
    part(c, G.box, '#d81e1e', s * 0.572, 0.3, 0, 0.01, 0.035, 2.2);
  }
  // the face: a wide black grille, slim headlights
  part(c, G.box, '#000', 0, 0.18, 1.25, 0.86, 0.18, 0.03, { mat: gloss });
  for (let k = 0; k < 3; k++) part(c, G.box, '#333', 0, 0.22 + k * 0.045, 1.265, 0.8, 0.01, 0.01);
  for (const s of [-1, 1]) part(c, G.box, '#fff', s * 0.4, 0.36, 1.24, 0.26, 0.05, 0.03, { mat: glow('#eef6ff', '#ffffff') });
  // three-bar tail lights each side, quad exhausts, plate
  const tail = [];
  for (const s of [-1, 1]) for (let k = 0; k < 3; k++) {
    const m = new THREE.MeshStandardMaterial({ color: '#7a0d0d', emissive: '#ff1a1a', emissiveIntensity: 0.3 });
    part(c, G.box, '#f00', s * (0.17 + k * 0.1), 0.28, -1.255, 0.06, 0.14, 0.02, { mat: m });
    tail.push(m);
  }
  for (const x of [-0.42, -0.3, 0.3, 0.42]) part(c, G.cyl, '#ccc', x, 0.16, -1.25, 0.08, 0.1, 0.08, { rx: Math.PI / 2, mat: chrome });
  part(c, G.box, '#fbfbf6', 0, 0.2, -1.255, 0.3, 0.09, 0.02);
  // wide wheels with dark rims and red calipers, side mirrors
  for (const sx of [-1, 1]) for (const z of [-0.8, 0.82]) {
    part(c, G.cyl, '#141414', sx > 0 ? 0.7 : -0.46, 0.24, z, 0.5, 0.24, 0.5, { rz: Math.PI / 2 });
    part(c, G.cyl, '#3a3d44', sx > 0 ? 0.715 : -0.695, 0.24, z, 0.34, 0.02, 0.34, { rz: Math.PI / 2, mat: mat('#3a3d44', { metalness: 0.8, roughness: 0.3 }) });
    part(c, G.box, '#d81e1e', sx * 0.725, 0.3, z + 0.06, 0.03, 0.1, 0.12);
  }
  for (const s of [-1, 1]) part(c, G.box, '#111', s * 0.56, 0.55, 0.15, 0.12, 0.07, 0.12, cf);
  c.userData.tail = tail;
  return c;
}
// smoke from a chimney: puffs that rise, grow and fade, one after another
function chimneySmoke(g, x, y, z, color = '#d9d9d9', n = 6) {
  const puffs = [];
  for (let k = 0; k < n; k++) {
    const m = new THREE.Mesh(G.ball, new THREE.MeshStandardMaterial({ color, transparent: true, opacity: 0.6, roughness: 1, flatShading: true }));
    g.add(m);
    puffs.push(m);
  }
  animations.push(t => puffs.forEach((m, k) => {
    const p = (t * 0.25 + k / n) % 1;
    m.position.set(x + Math.sin(k * 2.1 + t * 0.3) * 0.3 + p * 0.8, y + p * 3.2, z);
    m.scale.setScalar(0.4 + p * 1.1);
    m.material.opacity = 0.6 * (1 - p);
  }));
}
// the King's palace: a long pale-stone front with a columned centre and a balcony where the King waves,
// the royal flag on the roof, black and gold railings, sentry boxes, guards in red coats and tall black hats, and a gold statue outside
function palace(g) {
  const stone = '#ebe3cf', trim = '#d6ccb4', gold = '#d4af37', goldM = mat(gold, { metalness: 0.7, roughness: 0.3 });
  part(g, G.box, '#e3d9bf', 0, 0, 2.4, 11, 0.16, 3.4);                                 // the forecourt
  part(g, G.box, stone, 0, 0, -0.9, 9, 3.5, 3.4);                                     // main block
  for (const s of [-1, 1]) part(g, G.box, stone, s * 4.0, 0, -0.6, 1.8, 3.8, 3.6);     // end pavilions
  part(g, G.box, stone, 0, 0, -0.4, 3.0, 3.9, 3.0);                                   // centre
  for (const [w, y, z] of [[9.1, 3.5, -0.9], [3.1, 3.9, -0.4]]) part(g, G.box, trim, 0, y, z, w, 0.12, z < -0.5 ? 3.5 : 3.1);
  for (const s of [-1, 1]) part(g, G.box, trim, s * 4.0, 3.8, -0.6, 1.9, 0.12, 3.7);
  // a stone balustrade along the roof
  for (let x = -4.4; x <= 4.41; x += 0.4) if (Math.abs(x) > 1.6) part(g, G.box, trim, x, Math.abs(x) > 3.1 ? 3.92 : 3.62, Math.abs(x) > 3.1 ? 1.1 : 0.72, 0.1, 0.25, 0.1);
  part(g, G.box, trim, 0, 4.02, 1.02, 3.0, 0.08, 0.1);
  // windows on three floors, warm at night
  const winM = glow('#7f93a8', '#ffe2a8');
  for (const y of [0.35, 1.5, 2.6]) {
    for (let x = -2.9; x <= 2.91; x += 0.58) if (Math.abs(x) > 1.6) part(g, G.box, '#000', x, y, 0.81, 0.32, y < 1 ? 0.62 : 0.55, 0.04, { mat: winM });
    for (const s of [-1, 1]) for (const dx of [-0.45, 0.45]) part(g, G.box, '#000', s * 4.0 + dx, y, 1.21, 0.32, 0.55, 0.04, { mat: winM });
    for (const x of [-0.95, 0.95]) part(g, G.box, '#000', x, y, 1.11, 0.32, 0.55, 0.04, { mat: winM });
  }
  part(g, G.box, '#3a2a20', 0, 0, 1.11, 0.7, 1.1, 0.04);
  // the columned centre: a balcony on four columns, more columns above it, and a pediment with a gold crest
  part(g, G.box, trim, 0, 1.25, 1.5, 2.6, 0.14, 0.9);
  for (let x = -1.15; x <= 1.16; x += 0.25) part(g, G.box, '#f4efe2', x, 1.39, 1.92, 0.06, 0.3, 0.06);
  part(g, G.box, trim, 0, 1.69, 1.92, 2.6, 0.05, 0.08);
  part(g, G.box, '#b3121f', 0, 1.39, 1.5, 2.2, 0.01, 0.7);
  for (const x of [-1.1, -0.37, 0.37, 1.1]) {
    part(g, G.cyl, '#f4efe2', x, 0, 1.85, 0.2, 1.25, 0.2);
    part(g, G.cyl, '#f4efe2', x, 1.4, 1.2, 0.2, 2.5, 0.2);
  }
  part(g, G.box, trim, 0, 3.9, 1.2, 3.0, 0.15, 0.4);
  part(g, G.prism, stone, 0, 4.05, 1.2, 0.4, 0.75, 3.0, { ry: Math.PI / 2 });
  part(g, G.ball, gold, 0, 4.3, 1.42, 0.3, 0.3, 0.08, { mat: goldM });
  // the royal flag on the roof
  part(g, G.cyl, '#d8dde3', 0, 3.9, -0.6, 0.08, 2.6, 0.08);
  part(g, G.ball, gold, 0, 6.5, -0.6, 0.16, 0.16, 0.16, { mat: goldM });
  const flag = new THREE.Group();
  [['#b3121f', 0.35, 0.2], ['#ffd34f', 1.05, 0.2], ['#1d4e89', 0.35, -0.2], ['#b3121f', 1.05, -0.2]].forEach(([c, x, y]) => part(flag, G.box, c, x, y, 0, 0.7, 0.4, 0.04));
  flag.position.set(0, 6.0, -0.6);
  g.add(flag);
  // the King on his balcony: a gold crown, a red robe with a white fur collar, waving
  const king = citizens.find(c => workType(c)?.id === 'castle' && /\bking\b/i.test(c.job));
  const k = figure('#b3121f', '#c98c5a', '#2a1a10');
  part(k, G.cyl, '#f4f4f2', 0, 0.62, 0, 0.44, 0.1, 0.44);
  part(k, G.cyl, '#8a0e18', 0, 0, -0.05, 0.46, 0.62, 0.4);
  part(k, G.cyl, gold, 0, 0.98, 0, 0.3, 0.14, 0.3, { mat: goldM });
  for (let i = 0; i < 5; i++) part(k, G.cone, gold, Math.cos(i * 1.257) * 0.13, 1.1, Math.sin(i * 1.257) * 0.13, 0.07, 0.12, 0.07, { mat: goldM });
  part(k, G.ball, '#c8102e', 0, 1.12, 0.14, 0.06, 0.06, 0.06);
  const kArm = arm(k, '#b3121f');
  k.scale.setScalar(1.25);
  k.position.set(0, 1.4, 1.55);
  g.add(k);
  g.userData.king = k;
  if (king) board(g, signTexture(['THE KING\'S PALACE'], '#1c2747', '#ffd34f'), 0, 1.62, 4.16, 1.8, 0.36, gold);
  // black railings with gold tips, gold gate posts, and the gates
  for (let x = -5.4; x <= 5.41; x += 0.3) if (Math.abs(x) > 0.95) {
    part(g, G.box, '#16161a', x, 0, 4.1, 0.05, 1.05, 0.05);
    part(g, G.cone, gold, x, 1.05, 4.1, 0.08, 0.14, 0.08, { mat: goldM });
  }
  for (const s of [-1, 1]) {
    part(g, G.box, '#16161a', s * 3.2, 0.95, 4.1, 4.5, 0.05, 0.05);
    part(g, G.box, '#16161a', s * 3.2, 0.25, 4.1, 4.5, 0.05, 0.05);
    part(g, G.box, stone, s * 0.95, 0, 4.1, 0.4, 1.9, 0.4);
    part(g, G.ball, gold, s * 0.95, 2.05, 4.1, 0.32, 0.32, 0.32, { mat: goldM });
    for (let i = 0; i < 4; i++) part(g, G.box, '#16161a', s * (0.2 + i * 0.2), 0, 4.1, 0.04, 1.6, 0.04);
    part(g, G.box, '#16161a', s * 0.45, 1.55, 4.1, 0.7, 0.05, 0.05);
    part(g, G.ball, gold, s * 0.45, 0.85, 4.12, 0.28, 0.28, 0.05, { mat: goldM });
  }
  part(g, G.box, '#16161a', 0, 2.05, 4.1, 2.3, 0.06, 0.06);
  // sentry boxes with a guard standing still in front of each, and two more marching
  const guard = () => {
    const p = figure('#c8102e', '#f2c9a0', null);
    part(p, G.box, '#16161a', 0, 0, 0, 0.4, 0.34, 0.4);
    part(p, G.box, '#f4f4f2', 0, 0.52, 0, 0.4, 0.05, 0.4);
    part(p, G.cyl, '#16161a', 0, 0.9, 0, 0.42, 0.6, 0.42);
    part(p, G.box, '#16161a', 0.24, 0.3, 0.12, 0.04, 0.7, 0.04, { rz: -0.15 });
    p.scale.setScalar(1.1);
    g.add(p);
    return p;
  };
  for (const s of [-1, 1]) {
    part(g, G.box, '#2b3a2e', s * 2.4, 0.15, 2.6, 0.8, 1.6, 0.8);
    part(g, G.box, '#1a1a1a', s * 2.4, 0.15, 2.95, 0.55, 1.3, 0.1);
    part(g, G.pyramid, '#2b3a2e', s * 2.4, 1.75, 2.6, 1.0, 0.45, 1.0);
    guard().position.set(s * 2.4, 0.15, 3.3);
  }
  const marchers = [guard(), guard()];
  // a white marble statue in front with a gold figure on top
  for (const [r, y, h] of [[1.7, 0, 0.25], [1.0, 0.25, 0.35], [0.55, 0.6, 0.55]]) part(g, G.cyl, '#f4f1ea', 0, y, 7.0, r, h, r);
  part(g, G.cyl, '#5fb4e0', 0, 0.25, 7.0, 1.55, 0.02, 1.55, { mat: mat('#5fb4e0', { roughness: 0.15 }) });
  const angel = new THREE.Group();
  part(angel, G.cone, gold, 0, 0, 0, 0.4, 0.7, 0.4, { mat: goldM });
  part(angel, G.ball, gold, 0, 0.75, 0, 0.22, 0.22, 0.22, { mat: goldM });
  for (const s of [-1, 1]) part(angel, G.box, gold, s * 0.25, 0.55, -0.05, 0.4, 0.5, 0.04, { rz: s * 0.5, mat: goldM });
  angel.position.set(0, 1.15, 7.0);
  angel.scale.setScalar(0.75);
  g.add(angel);
  animations.push(t => {
    flag.rotation.y = Math.sin(t * 2.2) * 0.25;
    kArm.rotation.z = 2.4 + Math.sin(t * 4) * 0.45;
    angel.rotation.y = t * 0.2;
    marchers.forEach((m, i) => {
      const s = i ? -1 : 1, ph = (t * 0.12) % 2, x = s * (1.4 + (ph < 1 ? ph : 2 - ph) * 3.3);
      m.position.set(x, 0.15 + Math.abs(Math.sin(t * 5 + i)) * 0.04, 3.75);
      m.rotation.y = (ph < 1 ? 1 : -1) * s * Math.PI / 2;
    });
  });
}
const BUILDERS = {
  stadium(g) {
    // a football field in black and gold, a crowd doing the wave, floodlights, and a pass that is always being thrown
    const gold = '#ffb612', black = '#16161a';
    part(g, G.box, '#3f8f3a', 0, 0, 0.8, 9.6, 0.2, 5.2);
    for (const [x, c] of [[-4.3, gold], [4.3, black]]) part(g, G.box, c, x, 0.2, 0.8, 0.9, 0.02, 5.2);
    for (let i = -4; i <= 4; i++) part(g, G.box, '#f4f4ee', i * 0.85, 0.21, 0.8, 0.06, 0.02, 5.2);
    for (const s of [-1, 1]) {
      part(g, G.cyl, gold, s * 4.95, 0, 0.8, 0.12, 1.2, 0.12);
      part(g, G.box, gold, s * 4.95, 1.15, 0.8, 0.1, 0.1, 1.7);
      for (const z of [-0.05, 1.65]) part(g, G.cyl, gold, s * 4.95, 1.15, z, 0.08, 1.5, 0.08);
    }
    // stands behind the field, black and gold rows, full of fans
    const fans = [];
    for (let k = 0; k < 3; k++) {
      const h = 0.5 + k * 0.5, z = -2.2 - k * 0.7;
      part(g, G.box, k % 2 ? gold : black, 0, 0, z, 9.8, h, 0.7);
      for (let i = 0; i < 13; i++) {
        const f = part(g, G.ball, [gold, black, '#f4f4ee'][(i + k) % 3], -4.5 + i * 0.75, h + 0.05, z, 0.34, 0.42, 0.34);
        fans.push({ f, x: -4.5 + i * 0.75, h });
      }
    }
    for (const x of [-2.2, 2.2]) part(g, G.cyl, '#3a3a40', x, 0, -4.35, 0.14, 1.9, 0.14);
    board(g, signTexture(['STEELERS'], black, gold), 0, 1.75, -4.35, 4.4, 1.2, gold);
    for (const s of [-1, 1]) {
      part(g, G.cyl, '#5b5f6b', s * 5.3, 0, -3.6, 0.2, 5.4, 0.2);
      part(g, G.box, '#fff', s * 5.3, 5.3, -3.5, 1.4, 0.7, 0.25, { mat: glow('#f4f4f0', '#fffbe6'), rx: -0.5 });
    }
    // the game: a quarterback throws to a receiver running for the end zone, two defenders chase
    const qb = figure(black, '#c98c5a', gold), wr = figure(black, '#f2c9a0', gold);
    const dl = [figure('#f4f4ee', '#8a5a3a', '#c4553a'), figure('#f4f4ee', '#f2c9a0', '#c4553a')];
    [qb, wr, ...dl].forEach(p => { p.scale.setScalar(1.1); g.add(p); });
    qb.position.set(-2.4, 0.2, 0.8);
    const qbArm = arm(qb, black);
    const ball = part(g, G.ball, '#7a3e1f', 0, 0, 0, 0.32, 0.2, 0.2);
    const from = new THREE.Vector3(), to = new THREE.Vector3();
    animations.push(t => {
      const p = (t % 4) / 4;
      wr.position.set(-1.6 + p * 5.4, 0.2 + Math.abs(Math.sin(t * 9)) * 0.08, 2.4);
      dl.forEach((d, i) => d.position.set(wr.position.x - 1.1 - i * 0.6, 0.2 + Math.abs(Math.sin(t * 9 + i)) * 0.08, 1.7 + i * 1.2));
      qbArm.rotation.z = p < 0.25 ? 2.6 : 2.6 - Math.min(1, (p - 0.25) * 8) * 1.8;
      if (p < 0.25) ball.position.set(-2.2, 0.95, 0.8);
      else if (p < 0.7) {
        const f = (p - 0.25) / 0.45;
        from.set(-2.2, 0.95, 0.8); to.set(-1.6 + 0.7 * 5.4, 0.8, 2.4);
        ball.position.lerpVectors(from, to, f).y += Math.sin(f * Math.PI) * 2.6;
      } else ball.position.set(wr.position.x + 0.15, 0.8, 2.5);
      ball.rotation.y = Math.atan2(4, 1.6);
      ball.rotation.x = t * 12;
      fans.forEach(({ f, x, h }) => { f.position.y = h + 0.05 + Math.max(0, Math.sin(t * 3 - x * 0.7)) * 0.3; });
    });

    // midfield logo, pennants along the top row, and a scoreboard on the corner
    part(g, G.cyl, gold, 0, 0.21, 0.8, 1.3, 0.02, 1.3);
    part(g, G.cyl, black, 0, 0.22, 0.8, 0.9, 0.02, 0.9);
    part(g, G.cyl, gold, 0, 0.23, 0.8, 0.4, 0.02, 0.4);
    const pennants = [];
    for (let i = 0; i < 7; i++) {
      part(g, G.cyl, '#d8dde3', -4.5 + i * 1.5, 2.0, -3.85, 0.05, 1.0, 0.05);
      pennants.push(part(g, G.pyramid, i % 2 ? black : gold, -4.25 + i * 1.5, 2.65, -3.85, 0.5, 0.36, 0.04, { rz: -Math.PI / 2 }));
    }
    part(g, G.cyl, '#3a3a40', 5.9, 0, 3.6, 0.14, 1.7, 0.14);
    board(g, signTexture(['HOME 21', 'AWAY 14'], black, gold), 5.9, 1.6, 3.6, 1.7, 0.9, gold);
    // the home bench on the sideline: players sitting, a water cooler, and the coach pacing with a headset
    part(g, G.box, '#5b5f6b', -1.2, 0, 3.75, 3.4, 0.3, 0.4);
    for (let i = 0; i < 4; i++) {
      const p = figure(black, ['#c98c5a', '#f2c9a0', '#8a5a3a', '#f7dcc0'][i], null);
      part(p, G.ball, gold, 0, 0.86, 0, 0.36, 0.26, 0.36);
      p.position.set(-2.5 + i * 0.85, 0.15, 3.75);
      g.add(p);
    }
    part(g, G.cyl, '#ff7a1a', 0.9, 0, 3.75, 0.45, 0.6, 0.45);
    part(g, G.cyl, '#f4f4ee', 0.9, 0.6, 3.75, 0.48, 0.1, 0.48);
    const coach = figure('#f4f4ee', '#f2c9a0', '#8a8a8a');
    part(coach, G.box, '#111', 0, 0.82, 0, 0.4, 0.06, 0.08);
    part(coach, G.ball, '#111', 0.19, 0.78, 0, 0.1, 0.12, 0.12);
    g.add(coach);
    // cheerleaders with gold pom-poms on both corners
    const cheer = [-1, 1].map(s => {
      const p = figure(gold, s > 0 ? '#8a5a3a' : '#f2c9a0', s > 0 ? '#111' : '#e8c070');
      const arms = [-1, 1].map(k => {
        const a = arm(p, gold, k * 0.2);
        part(a, G.ball, gold, 0, 0.45, 0, 0.3, 0.3, 0.3);
        return a;
      });
      p.position.set(s * 4.4, 0, 3.75);
      g.add(p);
      return { p, arms, s };
    });
    // the referee: black and white stripes, arms up for every touchdown
    const ref = figure('#f4f4ee', '#c98c5a', null);
    for (let k = 0; k < 3; k++) part(ref, G.box, '#111', 0, 0.12 + k * 0.17, 0, 0.37, 0.07, 0.37);
    part(ref, G.cyl, '#111', 0, 0.88, 0, 0.36, 0.1, 0.36);
    const refArms = [-1, 1].map(k => arm(ref, '#f4f4ee', k * 0.2));
    ref.position.set(2.2, 0.2, -0.6);
    g.add(ref);
    // the lines: three linemen each side, crouched at the line of scrimmage
    const linemen = [];
    for (let i = 0; i < 6; i++) {
      const home = i < 3, p = figure(home ? black : '#f4f4ee', ['#c98c5a', '#8a5a3a', '#f2c9a0'][i % 3], null);
      part(p, G.ball, home ? gold : '#c4553a', 0, 0.86, 0, 0.36, 0.26, 0.36);
      p.scale.set(1.25, 0.95, 1.25);
      p.position.set(home ? -1.55 : -0.95, 0.2, 0.15 + (i % 3) * 0.6);
      g.add(p);
      linemen.push({ p, home, i });
    }
    animations.push(t => {
      const p = (t % 4) / 4;
      pennants.forEach((m, i) => { m.rotation.y = Math.sin(t * 4 + i) * 0.3; });
      coach.position.set(-1.2 + Math.sin(t * 0.6) * 1.6, 0, 4.35);
      coach.rotation.y = Math.cos(t * 0.6) > 0 ? Math.PI / 2 : -Math.PI / 2;
      cheer.forEach(({ p: c, arms, s }, i) => {
        c.position.y = Math.abs(Math.sin(t * 4 + i)) * 0.3;
        arms.forEach((a, k) => { a.rotation.z = (k ? 1 : -1) * (2.4 + Math.sin(t * 8 + k + i) * 0.5); });
      });
      const td = p > 0.82;
      refArms.forEach((a, k) => { a.rotation.z = (k ? 1 : -1) * (td ? 3.0 : 0.2); });
      linemen.forEach(({ p: m, home, i }) => { m.position.x = (home ? -1.55 : -0.95) + (p > 0.2 && p < 0.5 ? (home ? 0.2 : -0.1) * Math.sin((p - 0.2) * 10 + i) : 0); });
    });
    // the league's best soccer player, if someone asked for it: juggling a ball next to a gold trophy
    if (citizens.some(c => workType(c)?.id === 'stadium' && /soccer/i.test(c.job))) {
      const star = figure('#1d4e89', '#8a5a3a', '#111');
      part(star, G.box, '#f4f4f2', 0, 0.02, 0, 0.38, 0.18, 0.38);
      for (const x of [-0.1, 0.1]) part(star, G.box, '#f4f4f2', x, -0.2, 0, 0.1, 0.22, 0.1);
      part(star, G.box, '#ffd34f', 0, 0.36, -0.185, 0.16, 0.2, 0.02);
      star.scale.setScalar(1.2);
      star.position.set(-6.1, 0.27, 2.9);
      star.rotation.y = Math.PI / 2;
      g.add(star);
      g.userData.soccer = star;
      const sb = new THREE.Group();
      part(sb, G.ball, '#ffffff', 0, 0, 0, 0.3, 0.3, 0.3);
      for (const [x, y, z] of [[0, 0.13, 0], [0.13, 0, 0], [-0.08, -0.08, 0.08], [0, 0, 0.14], [-0.1, 0.05, -0.1]]) part(sb, G.ball, '#111', x, y, z, 0.1, 0.1, 0.1);
      g.add(sb);
      part(g, G.box, '#f4f4ee', -6.1, 0, 1.5, 0.8, 0.9, 0.8);
      part(g, G.cyl, gold, -6.1, 0.9, 1.5, 0.45, 0.12, 0.45, { mat: mat(gold, { metalness: 0.7, roughness: 0.3 }) });
      part(g, G.cyl, gold, -6.1, 1.02, 1.5, 0.12, 0.35, 0.12, { mat: mat(gold, { metalness: 0.7, roughness: 0.3 }) });
      part(g, G.cone, gold, -6.1, 1.95, 1.5, 0.55, 0.6, 0.55, { rx: Math.PI, mat: mat(gold, { metalness: 0.7, roughness: 0.3 }) });
      for (const s of [-1, 1]) part(g, new THREE.TorusGeometry(0.14, 0.035, 6, 12, Math.PI), gold, -6.1 + s * 0.28, 1.7, 1.5, 1, 1, 1, { rz: -s * Math.PI / 2, mat: mat(gold, { metalness: 0.7, roughness: 0.3 }) });
      part(g, G.ball, gold, -6.1, 2.1, 1.5, 0.3, 0.3, 0.3, { mat: mat(gold, { metalness: 0.7, roughness: 0.3 }) });
      board(g, signTexture(['BEST PLAYER'], '#1d4e89', '#ffd34f'), -6.1, 0.25, 1.92, 0.9, 0.3, gold);
      animations.push(t => {
        const k = Math.abs(Math.sin(t * 3.2));
        sb.position.set(-6.1, 0.4 + k * 0.9, 3.25);
        sb.rotation.x = t * 6;
      });
    }
  },
  rink(g) {
    // an outdoor ice rink: boards, two goals, skaters gliding round the edge and a hockey game in the middle
    part(g, G.box, '#cfd6de', 0, 0, 0.6, 9.4, 0.12, 5.6);
    part(g, G.box, '#eaf7fd', 0, 0.12, 0.6, 9.0, 0.03, 5.2, { mat: mat('#eaf7fd', { roughness: 0.1, metalness: 0.1 }) });
    part(g, G.box, '#c8102e', 0, 0.15, 0.6, 0.1, 0.01, 5.2);
    for (const x of [-1.5, 1.5]) part(g, G.box, '#1d4e89', x, 0.15, 0.6, 0.1, 0.01, 5.2);
    for (const x of [-3.7, 3.7]) part(g, G.box, '#c8102e', x, 0.15, 0.6, 0.05, 0.01, 5.2);
    for (const s of [-1, 1]) {
      part(g, G.box, '#ffffff', 0, 0.12, 0.6 + s * 2.65, 9.2, s > 0 ? 0.35 : 0.55, 0.12);
      part(g, G.box, '#ffffff', s * 4.55, 0.12, 0.6, 0.12, 0.55, 5.4);
      part(g, G.box, '#1d4e89', 0, 0.12, 0.6 + s * 2.72, 9.2, 0.1, 0.02);
      // goal: red frame and a white net
      part(g, G.box, '#c8102e', s * 3.95, 0.15, 0.6, 0.06, 0.45, 0.9);
      part(g, G.box, '#c8102e', s * 3.75, 0.58, 0.6, 0.4, 0.05, 0.9);
      part(g, G.box, '#f4f4f4', s * 3.85, 0.15, 0.6, 0.2, 0.42, 0.85, { mat: mat('#ffffff', { transparent: true, opacity: 0.55 }) });
    }
    for (const x of [-1.8, 1.8]) part(g, G.cyl, '#3a3a40', x, 0, -2.3, 0.12, 1.2, 0.12);
    board(g, signTexture(['ICE RINK'], '#1d4e89', '#ffffff'), 0, 1.1, -2.3, 3.8, 1.0, '#c8102e');
    // skaters going round, leaning into the curve
    const skaters = [];
    for (let i = 0; i < 4; i++) {
      const p = figure(PEOPLE[(i * 2 + 1) % PEOPLE.length], ['#f2c9a0', '#8a5a3a', '#f7dcc0', '#c98c5a'][i], ['#e8c070', '#2a1a10', '#7a3b2a', '#2a1a10'][i]);
      part(p, G.box, '#c8102e', 0, 0.52, 0, 0.38, 0.08, 0.38);   // scarf
      g.add(p);
      skaters.push({ p, ph: i / 4 * Math.PI * 2 });
    }
    // hockey: two players with sticks chase the puck
    const puck = part(g, G.cyl, '#111', 0, 0.15, 0, 0.22, 0.06, 0.22);
    const players = ['#c8102e', '#1d4e89'].map((jersey, i) => {
      const p = figure(jersey, '#f2c9a0', null);
      part(p, G.ball, '#222', 0, 0.86, 0, 0.36, 0.24, 0.36);   // helmet
      part(p, G.box, '#7a5638', 0.25, 0, 0.35, 0.05, 0.05, 0.9, { rx: 0.5 });   // stick
      g.add(p);
      return p;
    });
    animations.push(t => {
      skaters.forEach(({ p, ph }) => {
        const a = t * 0.6 + ph;
        p.position.set(Math.cos(a) * 3.6, 0.15, 0.6 + Math.sin(a) * 1.9);
        p.rotation.y = -a;
        p.rotation.z = 0.18;
      });
      const px = Math.sin(t * 1.3) * 2.2, pz = 0.6 + Math.sin(t * 2.1) * 0.9;
      puck.position.set(px, 0.15, pz);
      players.forEach((p, i) => {
        const lag = 0.35 + i * 0.25, x = Math.sin((t - lag) * 1.3) * 2.2, z = 0.6 + Math.sin((t - lag) * 2.1) * 0.9;
        p.position.set(x - (i ? 0.4 : -0.4), 0.15, z);
        p.rotation.y = Math.atan2(px - p.position.x, pz - p.position.z);
      });
    });

    // face-off circles painted on the ice
    const ring = (r, c, x, z) => part(g, new THREE.RingGeometry(r - 0.07, r, 28).rotateX(-Math.PI / 2), c, x, 0.156, z, 1, 1, 1, { mat: mat(c, { side: THREE.DoubleSide }) });
    ring(0.6, '#1d4e89', 0, 0.6);
    for (const x of [-2.6, 2.6]) for (const dz of [-1.3, 1.3]) { ring(0.48, '#c8102e', x, 0.6 + dz); part(g, G.cyl, '#c8102e', x, 0.155, 0.6 + dz, 0.12, 0.01, 0.12); }
    // goalies with big pads, sliding to follow the puck
    const goalies = [-1, 1].map(s => {
      const p = figure(s < 0 ? '#c8102e' : '#1d4e89', '#f2c9a0', null);
      part(p, G.ball, '#f4f4f4', 0, 0.86, 0, 0.38, 0.3, 0.38);
      for (const x of [-0.14, 0.14]) part(p, G.box, '#f4f4f4', x, 0, 0.08, 0.2, 0.45, 0.22);
      part(p, G.box, '#f4f4f4', -0.25, 0.35, 0.1, 0.08, 0.3, 0.3);
      p.position.set(s * 3.45, 0.15, 0.6);
      p.rotation.y = s < 0 ? Math.PI / 2 : -Math.PI / 2;
      g.add(p);
      return p;
    });
    // team benches behind the back boards, players waiting their turn
    for (const s of [-1, 1]) {
      part(g, G.box, '#5b5f6b', s * 3.0, 0, -2.35, 2.2, 0.3, 0.35);
      for (let i = 0; i < 3; i++) {
        const p = figure(s < 0 ? '#c8102e' : '#1d4e89', ['#c98c5a', '#f2c9a0', '#8a5a3a'][i], null);
        part(p, G.ball, '#222', 0, 0.86, 0, 0.36, 0.24, 0.36);
        p.position.set(s * 3.0 + (i - 1) * 0.65, 0.15, -2.35);
        g.add(p);
      }
    }
    // string lights over the rink on four poles
    const bulbs = [];
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) part(g, G.cyl, '#3a3a40', sx * 4.8, 0, 0.6 + sz * 2.9, 0.1, 2.6, 0.1);
    for (const sz of [-1, 1]) wire(g, [...Array(13)].map((_, i) => [-4.8 + i * 0.8, 2.6 - Math.sin(i / 12 * Math.PI) * 0.45 + 0.1, 0.6 + sz * 2.9]));
    for (const sz of [-1, 1]) for (let i = 0; i <= 12; i++) {
      const x = -4.8 + i * 0.8, sag = Math.sin(i / 12 * Math.PI) * 0.45;
      const m = glow(['#ffe2a8', '#bfe7fb', '#ffb3c8'][i % 3], ['#ffcc66', '#7fd4f5', '#ff7aa8'][i % 3]);
      part(g, G.ball, '#fff', x, 2.55 - sag, 0.6 + sz * 2.9, 0.16, 0.2, 0.16, { mat: m });
      bulbs.push(m);
    }
    // a snowman, and a skate rental hut
    const snow = new THREE.Group();
    part(snow, G.ball, '#fbfdff', 0, 0.4, 0, 0.9, 0.85, 0.9);
    part(snow, G.ball, '#fbfdff', 0, 1.05, 0, 0.65, 0.6, 0.65);
    part(snow, G.ball, '#fbfdff', 0, 1.55, 0, 0.46, 0.44, 0.46);
    part(snow, G.cone, '#ff7a1a', 0, 1.55, 0.22, 0.09, 0.3, 0.09, { rx: Math.PI / 2 });
    for (const x of [-0.08, 0.08]) part(snow, G.ball, '#111', x, 1.62, 0.2, 0.06, 0.06, 0.04);
    for (let k = 0; k < 3; k++) part(snow, G.ball, '#111', 0, 0.95 + k * 0.13, 0.31, 0.06, 0.06, 0.04);
    part(snow, G.cyl, '#111', 0, 1.74, 0, 0.36, 0.04, 0.36);
    part(snow, G.cyl, '#111', 0, 1.74, 0, 0.24, 0.3, 0.24);
    part(snow, G.box, '#c8102e', 0, 1.3, 0, 0.5, 0.08, 0.5);
    for (const s of [-1, 1]) part(snow, G.box, '#5a3a22', s * 0.45, 1.15, 0, 0.5, 0.04, 0.04, { rz: s * 0.5 });
    snow.position.set(5.5, 0, 2.6);
    g.add(snow);
    part(g, G.box, '#c4553a', -5.8, 0, 1.6, 1.3, 1.4, 1.3);
    part(g, G.prism, '#fbfdff', -5.8, 1.4, 1.6, 1.5, 0.6, 1.4);
    part(g, G.box, '#000', -5.8, 0.55, 2.26, 0.9, 0.5, 0.04, { mat: glow('#ffe8b0') });
    board(g, signTexture(['SKATES'], '#1d4e89', '#ffffff'), -5.8, 1.05, 2.3, 1.1, 0.32, '#ffffff');
    for (let i = 0; i < 3; i++) part(g, G.box, ['#f4f4f4', '#111', '#c8102e'][i], -6.15 + i * 0.35, 0.42, 2.3, 0.18, 0.14, 0.12);
    animations.push(t => {
      const pz = 0.6 + Math.sin(t * 2.1) * 0.9;
      goalies.forEach(p => { p.position.z += (Math.max(0.1, Math.min(1.1, pz)) - p.position.z) * 0.08; });
      bulbs.forEach((m, i) => { m.emissiveIntensity = Math.max(m.emissiveIntensity, 0.3 + 0.3 * Math.sin(t * 2 + i)); });
    });
  },
  carmeet(g) {
    // a car meet every day: a lot full of cars, people hanging out, and the host's car on a spinning turntable
    part(g, G.box, '#3c3f45', 0, 0, 0, 10, 0.2, 7.6);
    for (let i = 0; i <= 6; i++) part(g, G.box, '#f2efe8', -4.8 + i * 1.6, 0.2, -2.4, 0.06, 0.01, 2.2);
    ['#2f6fd6', '#f2f2f2', '#ffcc00', '#1d1d1f', '#2fa35a', '#ff7a1a'].forEach((c, i) => {
      const k = car(c);
      k.position.set(-4 + i * 1.6, 0.2, -2.4);
      g.add(k);
    });
    for (const s of [-1, 1]) {
      const k = car(s > 0 ? '#7a2fd6' : '#d6d9de');
      k.position.set(s * 3.9, 0.2, 1.4);
      k.rotation.y = -s * 0.7;
      g.add(k);
    }
    // the host's car on a turntable, ringed with lights
    const host = citizens.find(c => c.car);
    const spin = new THREE.Group();
    part(spin, G.cyl, '#9aa0a8', 0, 0, 0, 3.2, 0.14, 3.2, { mat: mat('#9aa0a8', { metalness: 0.6, roughness: 0.35 }) });
    const hero = car(host ? '#b3121f' : '#f2f2f2', host ? host.car : null);
    hero.scale.setScalar(1.25);
    hero.position.y = 0.14;
    spin.add(hero);
    spin.position.set(0, 0.2, 1.4);
    g.add(spin);
    for (let i = 0; i < 12; i++) {
      const a = i / 12 * Math.PI * 2;
      part(g, G.ball, '#fff', Math.cos(a) * 1.75, 0.22, 1.4 + Math.sin(a) * 1.75, 0.16, 0.16, 0.16, { mat: glow('#ffe2a8', '#ffcc66') });
    }
    if (host) board(g, signTexture([host.car === 'e30' ? 'BMW E30 · 1987' : '@' + host.name], '#16161a', '#ffffff'), 0, 0.2, 3.5, 2.2, 0.5, '#b3121f');
    for (const x of [-2, 2]) part(g, G.cyl, '#3a3a40', x, 0, -3.8, 0.14, 1.6, 0.14);
    board(g, signTexture(['CAR MEET', 'EVERY DAY'], '#16161a', '#ffb547'), 0, 1.5, -3.8, 4.2, 1.3, '#ffb547');
    // people hanging out around the turntable
    const crowd = [];
    for (let i = 0; i < 6; i++) {
      const a = Math.PI * (0.15 + i * 0.14) + (i > 2 ? Math.PI * 0.28 : 0), p = figure(PEOPLE[i % PEOPLE.length], ['#f2c9a0', '#8a5a3a', '#c98c5a'][i % 3]);
      p.position.set(Math.cos(a) * 2.4 * (i > 2 ? -1 : 1), 0.2, 1.4 + Math.sin(a) * 2.2);
      p.rotation.y = Math.atan2(-p.position.x, 1.4 - p.position.z);
      g.add(p);
      crowd.push(p);
    }
    animations.push(t => {
      spin.rotation.y = t * 0.45;
      crowd.forEach((p, i) => { p.position.y = 0.2 + Math.max(0, Math.sin(t * 2.4 + i * 1.7)) * 0.08; });
    });

    // the black car has its hood up, and someone is looking at the engine
    part(g, G.box, '#8a8f99', 0.8, 0.55, -1.75, 0.7, 0.14, 0.55, { mat: mat('#8a8f99', { metalness: 0.6, roughness: 0.4 }) });
    part(g, G.box, '#1d1d1f', 0.8, 0.62, -1.25, 0.95, 0.04, 0.7, { rx: -1.0 });
    const mech = figure('#2f6fd6', '#8a5a3a', '#111');
    mech.position.set(0.8, 0.2, -0.75);
    mech.rotation.y = Math.PI;
    mech.rotation.x = -0.35;
    g.add(mech);
    // underglow under the two angled cars
    const neon = [['#ff4fa3', -1], ['#4fd1ff', 1]].map(([c, s]) => {
      const m = new THREE.MeshBasicMaterial({ color: c, transparent: true, opacity: 0.5, depthWrite: false });
      const p = new THREE.Mesh(new THREE.PlaneGeometry(1.4, 2.6).rotateX(-Math.PI / 2), m);
      p.position.set(s * 3.9, 0.215, 1.4);
      p.rotation.y = -s * 0.7;
      g.add(p);
      return m;
    });
    // a photographer whose flash goes off every few seconds
    const cam = figure('#1d1d1f', '#f2c9a0', '#7a3b2a');
    part(cam, G.box, '#222', 0.05, 0.7, 0.22, 0.24, 0.16, 0.14);
    const flash = part(cam, G.ball, '#fff', 0.05, 0.84, 0.3, 0.14, 0.1, 0.06, { mat: new THREE.MeshStandardMaterial({ color: '#fff', emissive: '#ffffff', emissiveIntensity: 0 }) });
    cam.position.set(2.5, 0.2, 2.9);
    cam.rotation.y = Math.atan2(-2.5, 1.4 - 2.9);
    g.add(cam);
    // traffic cones at the entrance, and string lights over the lot
    for (const x of [-4.6, -3.9, 3.9, 4.6]) {
      part(g, G.cone, '#ff7a1a', x, 0.2, 3.5, 0.32, 0.5, 0.32);
      part(g, G.cyl, '#fbfbf6', x, 0.38, 3.5, 0.2, 0.07, 0.2);
    }
    const bulbs = [];
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) part(g, G.cyl, '#3a3a40', sx * 4.9, 0.2, sz * 3.7, 0.1, 2.6, 0.1);
    for (const sx of [-1, 1]) wire(g, [...Array(10)].map((_, i) => [sx * 4.9, 2.8 - Math.sin(i / 9 * Math.PI) * 0.4 + 0.1, -3.7 + i * 7.4 / 9]));
    for (const sx of [-1, 1]) for (let i = 0; i <= 9; i++) {
      const z = -3.7 + i * 7.4 / 9, sag = Math.sin(i / 9 * Math.PI) * 0.4;
      const m = glow(['#ffd34f', '#ff6f91', '#4fd1ff'][i % 3], ['#ffcc33', '#ff3d77', '#2fc8ff'][i % 3]);
      part(g, G.ball, '#fff', sx * 4.9, 2.75 - sag, z, 0.17, 0.2, 0.17, { mat: m });
      bulbs.push(m);
    }
    // a burger truck parked by the lot
    const truck = new THREE.Group();
    part(truck, G.box, '#ffcc00', 0, 0.3, 0, 1.3, 1.3, 2.6);
    part(truck, G.box, '#ffcc00', 0, 0.3, 1.55, 1.2, 0.85, 0.6);
    part(truck, G.box, '#26313c', 0, 0.75, 1.86, 1.0, 0.35, 0.02);
    part(truck, G.box, '#000', 0.66, 0.85, -0.2, 0.02, 0.55, 1.5, { mat: glow('#ffe8b0', '#ffd27a') });
    for (let i = 0; i < 5; i++) part(truck, G.box, i % 2 ? '#fff' : '#e85d5d', 0.82, 1.48, -0.85 + i * 0.33, 0.4, 0.05, 0.33, { rz: -0.35 });
    for (const x of [-0.56, 0.56]) for (const z of [-0.8, 1.2]) part(truck, G.cyl, '#1a1a1a', x > 0 ? 0.66 : -0.46, 0.25, z, 0.5, 0.2, 0.5, { rz: Math.PI / 2 });
    part(truck, G.ball, '#c4853a', 0, 1.75, -0.2, 0.7, 0.35, 0.7);
    part(truck, G.box, '#3f8f3a', 0, 1.82, -0.2, 0.74, 0.06, 0.74);
    part(truck, G.ball, '#8a3a1a', 0, 1.9, -0.2, 0.7, 0.16, 0.7);
    part(truck, G.ball, '#d8954a', 0, 2.04, -0.2, 0.72, 0.36, 0.72);
    truck.position.set(-6.3, 0, 0.4);
    g.add(truck);
    const buyer = figure('#ff8a5b', '#c98c5a', '#2a1a10');
    buyer.position.set(-5.2, 0, 0.1);
    buyer.rotation.y = -Math.PI / 2;
    g.add(buyer);
    animations.push((t, dt, night) => {
      const f = (t % 3.1) < 0.08;
      flash.material.emissiveIntensity = f ? 4 : 0;
      neon.forEach((m, i) => { m.opacity = 0.25 + night * 0.45 + Math.sin(t * 3 + i) * 0.05; });
      bulbs.forEach((m, i) => { m.emissiveIntensity = Math.max(m.emissiveIntensity, 0.3 + 0.3 * Math.sin(t * 2.5 + i)); });
    });

    // the city's biggest mechanic shop, if someone owns one: an open garage behind the lot with a car up on a lift,
    // a welder throwing sparks, a roller door, a giant chrome wrench on the roof, and the owner's carbon-fibre Mustang Shelby out front
    const owner = citizens.find(c => workType(c)?.id === 'carmeet' && /mechanic/i.test(c.job));
    if (owner) {
      const wall = '#e9ecef', blue = '#2b4c7e', trim = '#3a3f47', chrome = mat('#e2e6eb', { metalness: 0.35, roughness: 0.2 });
      const Z0 = -6.4, Z1 = -10, D = Z0 - Z1, ZC = (Z0 + Z1) / 2, H = 3.2;
      part(g, G.box, '#5a5d63', 0, 0, (Z0 - 3.8) / 2, 10.4, 0.2, -3.8 - Z0);   // the apron between lot and garage
      part(g, G.box, '#4a4d53', 0, 0, ZC, 10.4, 0.22, D);                         // the floor inside
      part(g, G.box, wall, 0, 0.2, Z1 + 0.1, 10.4, H, 0.2);                       // back wall
      for (const s of [-1, 1]) part(g, G.box, wall, s * 5.1, 0.2, ZC, 0.2, H, D);
      part(g, G.box, wall, 0, 0.2 + H, ZC, 10.6, 0.2, D + 0.2);                  // roof
      part(g, G.box, trim, 0, 0.4 + H, ZC, 10.7, 0.18, D + 0.3);
      part(g, G.box, wall, 0, 2.5, Z0 - 0.1, 10.4, H + 0.2 - 2.3, 0.2);           // the header over the bays
      part(g, G.box, blue, 0, 2.7, Z0 + 0.01, 10.42, 0.45, 0.04);
      for (const x of [-1.7, 1.7]) part(g, G.box, wall, x, 0.2, Z0 - 0.1, 0.8, 2.3, 0.2);
      for (const s of [-1, 1]) part(g, G.box, blue, s * 5.21, 2.7, ZC, 0.04, 0.45, D);
      // lights under the roof in each bay
      for (const x of [-3.4, 0, 3.4]) part(g, G.box, '#fff', x, 3.32, ZC, 1.8, 0.06, 0.5, { mat: glow('#f4f8ff', '#ffffff') });
      // left bay: a car up on a two-post lift, a mechanic underneath looking up
      for (const x of [-4.55, -2.25]) {
        part(g, G.box, '#c8102e', x, 0.2, ZC, 0.22, 2.4, 0.22);
        part(g, G.box, '#888', x + (x < -3.4 ? 0.5 : -0.5), 1.15, ZC, 1.0, 0.08, 0.14, { mat: chrome });
      }
      const lifted = car('#2f6fd6');
      lifted.position.set(-3.4, 1.15, ZC);
      g.add(lifted);
      const under = figure('#24407a', '#c98c5a', '#111');
      under.position.set(-3.1, 0.2, ZC + 0.6);
      under.rotation.x = -0.4;
      g.add(under);
      // middle bay: an orange car with its hood up, and a welder throwing sparks at the front
      const fixing = car('#ff7a1a');
      fixing.position.set(0, 0.2, ZC - 0.2);
      g.add(fixing);
      part(g, G.box, '#ff7a1a', 0, 0.82, ZC + 0.75, 0.95, 0.04, 0.6, { rx: -1.1 });
      const welder = figure('#3a3f47', '#f2c9a0', null);
      part(welder, G.box, '#2a2a2a', 0, 0.68, 0.16, 0.34, 0.3, 0.06);
      welder.position.set(0.55, 0.2, ZC + 1.35);
      welder.rotation.y = -2.4;
      welder.scale.set(1, 0.85, 1);
      g.add(welder);
      const SPK = 30, spos = new Float32Array(SPK * 3), svel = [];
      for (let k = 0; k < SPK; k++) svel.push([0, 0, 0, 9]);
      const sgeo = new THREE.BufferGeometry();
      sgeo.setAttribute('position', new THREE.BufferAttribute(spos, 3));
      const sparks = new THREE.Points(sgeo, new THREE.PointsMaterial({ color: '#ffcf5a', size: 0.12, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false }));
      sparks.frustumCulled = false;
      g.add(sparks);
      const weldAt = [0.3, 0.55, ZC + 1.05];
      const weldLight = part(g, G.ball, '#fff', ...weldAt, 0.14, 0.14, 0.14, { mat: new THREE.MeshBasicMaterial({ color: '#cfe8ff' }) });
      // right bay: a ribbed roller door, half way down
      part(g, G.box, '#b9c0c9', 3.4, 1.1, Z0 - 0.05, 2.6, 1.4, 0.08, { mat: mat('#b9c0c9', { metalness: 0.5, roughness: 0.4 }) });
      for (let k = 0; k < 7; k++) part(g, G.box, '#8f98a3', 3.4, 1.15 + k * 0.2, Z0 + 0.0, 2.6, 0.03, 0.03);
      // a red tool chest and a tyre rack along the back wall
      part(g, G.box, '#c8102e', 1.6, 0.2, Z1 + 0.5, 1.1, 1.0, 0.55);
      for (let k = 0; k < 4; k++) part(g, G.box, '#888', 1.6, 0.35 + k * 0.22, Z1 + 0.78, 1.0, 0.03, 0.02, { mat: chrome });
      for (let k = 0; k < 4; k++) part(g, G.cyl, '#1a1a1a', 4.6, 0.2 + k * 0.28, Z1 + 0.8, 0.8, 0.26, 0.8);
      // outside: stacked tyres and oil drums
      for (const [x, z, n] of [[-5.9, -6.9, 4], [-6.6, -7.6, 3], [-5.9, -8.4, 2]]) for (let k = 0; k < n; k++) {
        part(g, G.cyl, '#1a1a1a', x, 0.2 + k * 0.28, z, 0.85, 0.26, 0.85);
        part(g, G.cyl, '#555', x, 0.2 + k * 0.28 + 0.27, z, 0.4, 0.01, 0.4);
      }
      for (const [x, z, c] of [[-6.4, -9.2, '#2f6fd6'], [-5.7, -9.4, '#c8102e']]) {
        part(g, G.cyl, c, x, 0.2, z, 0.6, 0.9, 0.6);
        part(g, G.cyl, '#ddd', x, 0.5, z, 0.62, 0.04, 0.62);
      }
      // the sign and a giant chrome wrench on the roof
      board(g, signTexture([owner.name.replace(/[._]+$/, '').toUpperCase() + ' GARAGE'], '#16161a', '#ffffff'), -1.4, H + 0.55, Z0 - 0.3, 5.2, 1.1, '#c8102e');
      const wrench = new THREE.Group();
      part(wrench, G.box, '#ccc', 0, 0, 0, 0.36, 2.5, 0.14, { mat: chrome });
      part(wrench, new THREE.TorusGeometry(0.38, 0.14, 6, 14, Math.PI * 1.55), '#ccc', 0, 2.82, 0, 1, 1, 1, { rz: -Math.PI * 0.27, mat: chrome });
      part(wrench, new THREE.TorusGeometry(0.26, 0.11, 6, 14), '#ccc', 0, -0.05, 0, 1, 1, 1, { mat: chrome });
      wrench.position.set(3.4, H + 0.9, Z0 - 0.4);
      wrench.rotation.z = -0.55;
      g.add(wrench);

      // the Mustang Shelby, full carbon fibre, on a lit display plinth beside the garage, angled towards the street
      const SX = 7.0, SZ = -5.4;
      part(g, G.cyl, '#26282d', SX, 0, SZ, 3.9, 0.3, 3.9);
      const ringM = new THREE.MeshBasicMaterial({ color: '#ff3b3b', transparent: true, opacity: 0.8 });
      part(g, new THREE.TorusGeometry(1.93, 0.06, 6, 40).rotateX(Math.PI / 2), '#ff3b3b', SX, 0.3, SZ, 1, 1, 1, { mat: ringM });
      const stang = mustang();
      stang.scale.setScalar(1.2);
      stang.position.set(SX, 0.32, SZ);
      stang.rotation.y = 0.35;
      g.add(stang);
      g.userData.mustang = stang;
      const spot = new THREE.Mesh(new THREE.CircleGeometry(1.8, 24).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: '#fff4d6', transparent: true, opacity: 0.18, blending: THREE.AdditiveBlending, depthWrite: false }));
      spot.position.set(SX, 0.325, SZ);
      g.add(spot);
      // the owner: navy overalls, a red cap, a wrench in the hand he waves
      const boss = figure('#24407a', '#c98c5a', null);
      part(boss, G.cyl, '#c8102e', 0, 0.9, 0, 0.36, 0.13, 0.36);
      part(boss, G.box, '#c8102e', 0, 0.9, 0.17, 0.3, 0.04, 0.18);
      for (const s of [-1, 1]) part(boss, G.box, '#1b2c55', s * 0.09, 0.3, 0.17, 0.05, 0.32, 0.02);
      const bossArm = arm(boss, '#24407a');
      part(bossArm, G.box, '#ccc', 0, 0.42, 0, 0.07, 0.4, 0.05, { mat: chrome });
      part(bossArm, new THREE.TorusGeometry(0.08, 0.03, 4, 10, Math.PI * 1.5), '#ccc', 0, 0.86, 0, 1, 1, 1, { mat: chrome });
      boss.scale.setScalar(1.2);
      boss.position.set(5.55, 0.1, -3.4);
      boss.rotation.y = 0.4;
      g.add(boss);
      g.userData.mechanic = boss;
      board(g, signTexture(['OWNER', '@' + owner.name], '#16161a', '#ffb547'), SX + 0.2, 0.1, -2.75, 1.5, 0.48, '#c8102e');
      animations.push((t, dt, night) => {
        bossArm.rotation.z = 2.3 + Math.sin(t * 3.5) * 0.45;
        spot.material.opacity = 0.1 + night * 0.25;
        // sparks: bursts while welding, which goes on and off
        const on = Math.sin(t * 1.7) > -0.2;
        weldLight.visible = on && Math.random() > 0.3;
        for (let k = 0; k < SPK; k++) {
          const v = svel[k];
          if (v[3] > 0.7) {
            if (!on) { spos[k * 3 + 1] = -5; continue; }
            v[0] = (Math.random() - 0.3) * 2.5; v[1] = Math.random() * 2.2; v[2] = (Math.random() - 0.2) * 2.5; v[3] = Math.random() * 0.3;
            spos[k * 3] = weldAt[0]; spos[k * 3 + 1] = weldAt[1]; spos[k * 3 + 2] = weldAt[2];
          }
          v[3] += dt; v[1] -= 9 * dt;
          spos[k * 3] += v[0] * dt; spos[k * 3 + 1] = Math.max(0.22, spos[k * 3 + 1] + v[1] * dt); spos[k * 3 + 2] += v[2] * dt;
        }
        sgeo.attributes.position.needsUpdate = true;
        stang.userData.tail.forEach((m, i) => { m.emissiveIntensity = ((t * 3) % 1) * 3 > (i % 3) ? 2 : 0.3; });
      });
    }
  },
  press(g) {
    // the Follopolis Times: a brick newspaper office, a printing press out front, and a paper boy on a bike
    part(g, G.box, '#a8503c', -1, 0, -1.2, 5.6, 3.6, 3.4);
    part(g, G.box, '#e9e2d2', -1, 3.6, -1.2, 5.9, 0.3, 3.7);
    for (const y of [0.8, 2.3]) for (const x of [-3, -1.8, -0.2, 1]) {
      if (y < 1 && x === -1.8) continue;
      part(g, G.box, '#000', x, y, 0.51, 0.8, 0.9, 0.05, { mat: glow('#9cc3dd', '#ffe2a8') });
    }
    part(g, G.box, '#3a2a20', -1.8, 0, 0.51, 0.9, 1.7, 0.06);
    board(g, signTexture(['THE FOLLOPOLIS', 'TIMES'], '#fbf6ee', '#1a1a1a'), -1, 3.95, -0.1, 4.6, 1.3, '#1a1a1a');
    // the printing press: a frame, three spinning rollers, and fresh papers dropping onto a pile
    part(g, G.box, '#6f7d92', 3.1, 0, -0.4, 2.2, 1.0, 1.6);
    part(g, G.box, '#c4553a', 3.1, 0.7, 0.41, 2.22, 0.14, 0.02);
    const rollers = [-0.75, -0.2, 0.35].map(z => {
      const r = new THREE.Group();
      part(r, G.cyl, '#dfe3e8', 0.85, 0, 0, 0.5, 1.7, 0.5, { rz: Math.PI / 2, mat: mat('#c9cdd2', { metalness: 0.6, roughness: 0.3 }) });
      r.position.set(3.1, 1.25, z - 0.4);
      g.add(r);
      return r;
    });
    const pile = part(g, G.box, '#f2f0e8', 3.1, 0, 1.4, 0.7, 0.5, 0.5);
    const sheets = [0, 1, 2].map(i => ({ m: part(g, G.box, '#fbfbf6', 0, 0, 0, 0.6, 0.04, 0.42), off: i / 3 }));
    part(g, G.box, '#2a2a2a', 3.1, 0.5, 1.4, 0.72, 0.02, 0.1);
    // paper boy: a bike with a basket of papers, riding laps in front of the office
    const bike = new THREE.Group();
    for (const z of [-0.38, 0.38]) part(bike, G.cyl, '#222', 0.03, 0.28, z, 0.56, 0.06, 0.56, { rz: Math.PI / 2 });
    part(bike, G.box, '#c4553a', 0, 0.3, 0, 0.06, 0.06, 0.8);
    part(bike, G.box, '#c4553a', 0, 0.3, 0.3, 0.06, 0.5, 0.06);
    part(bike, G.box, '#9a7048', 0, 0.62, 0.42, 0.32, 0.2, 0.26);
    part(bike, G.box, '#fbfbf6', 0, 0.78, 0.42, 0.26, 0.08, 0.2);
    const rider = figure('#4fc1e9');
    rider.position.set(0, 0.45, -0.08);
    part(rider, G.cyl, '#ff6f91', 0, 0.98, 0, 0.36, 0.08, 0.36);
    bike.add(rider);
    g.add(bike);
    animations.push(t => {
      rollers.forEach((r, i) => r.rotation.x = t * (i % 2 ? -4 : 4));
      sheets.forEach(({ m, off }) => {
        const f = (t * 0.7 + off) % 1;
        m.position.set(3.1, 1.3 + Math.sin(f * Math.PI) * 0.6 - f * 0.3, 0.35 + f * 1.05);
        m.rotation.x = f * 1.2;
        m.visible = f < 0.95;
      });
      pile.scale.y = 0.5 + ((t * 0.05) % 0.3);
      const a = t * 0.5, x = -1 + Math.cos(a) * 3.0, z = 2.75 + Math.sin(a) * 0.75;
      bike.position.set(x, 0, z);
      bike.rotation.y = Math.atan2(-Math.sin(a) * 3.0, Math.cos(a) * 0.75);
    });

    // window sills, a green awning and two lamps at the door
    for (const y of [0.8, 2.3]) for (const x of [-3, -1.8, -0.2, 1]) if (!(y < 1 && x === -1.8)) part(g, G.box, '#e9e2d2', x, y - 0.1, 0.56, 0.95, 0.1, 0.12);
    part(g, G.box, '#2f6f4f', -1.8, 1.8, 0.85, 1.3, 0.07, 0.7, { rx: 0.25 });
    for (const x of [-2.4, -1.2]) part(g, G.ball, '#fff', x, 1.45, 0.62, 0.2, 0.26, 0.2, { mat: glow('#fff6dc', '#ffd27a') });
    part(g, G.box, '#cbbd9f', -1.8, 0, 0.8, 1.2, 0.12, 0.6);
    // on the roof: a wooden water tank on legs, and a radio mast with a blinking light
    for (const [dx, dz] of [[-0.4, -0.4], [0.4, -0.4], [-0.4, 0.4], [0.4, 0.4]]) part(g, G.box, '#5a3a22', -3 + dx, 3.9, -2.1 + dz, 0.08, 0.8, 0.08);
    part(g, G.cyl, '#8a5a3a', -3, 4.7, -2.1, 1.2, 1.0, 1.2);
    for (const y of [4.9, 5.4]) part(g, G.cyl, '#3a3a40', -3, y, -2.1, 1.23, 0.05, 1.23);
    part(g, G.cone, '#5a3a22', -3, 5.7, -2.1, 1.35, 0.5, 1.35);
    part(g, G.cyl, '#8a94a6', 1.1, 3.9, -2.2, 0.08, 2.4, 0.08);
    for (const y of [4.5, 5.1]) part(g, G.box, '#8a94a6', 1.1, y, -2.2, 0.6, 0.04, 0.04);
    const beacon = part(g, G.ball, '#f00', 1.1, 6.35, -2.2, 0.22, 0.22, 0.22, { mat: glow('#ff4040', '#ff0000') });
    // big paper rolls beside the press
    for (const [z, y] of [[-1.2, 0], [-0.4, 0], [-0.8, 0.62]]) part(g, G.cyl, '#fbfbf6', 5.6, y + 0.35, z, 0.7, 0.9, 0.7, { rz: Math.PI / 2 });
    // a news kiosk with magazines, and its seller
    const kx = -4.9, kz = 1.6;
    part(g, G.box, '#2f6f4f', kx, 0, kz, 1.3, 1.5, 1.0);
    part(g, G.box, '#1f4f37', kx, 1.5, kz, 1.6, 0.1, 1.3);
    part(g, G.box, '#000', kx, 0.75, kz + 0.51, 0.9, 0.5, 0.03, { mat: glow('#ffe8b0') });
    for (let i = 0; i < 6; i++) part(g, G.box, PEOPLE[i % PEOPLE.length], kx - 0.5 + (i % 3) * 0.5, 0.15 + Math.floor(i / 3) * 0.28, kz + 0.52, 0.36, 0.24, 0.04);
    board(g, signTexture(['NEWS'], '#fbf6ee', '#1a1a1a'), kx, 1.62, kz + 0.2, 1.1, 0.34, '#2f6f4f');
    // the editor at the door, holding today's paper
    const editor = citizens.find(c => workType(c)?.id === 'press' && /editor/i.test(c.job));
    let edArm = null;
    if (editor) {
      const p = figure('#26305c', '#8a5a3a', '#111');
      part(p, G.box, '#fbfbf6', 0, 0.38, 0.22, 0.4, 0.5, 0.03);
      for (let k = 0; k < 3; k++) part(p, G.box, '#555', 0, 0.75 - k * 0.11, 0.24, 0.3, 0.03, 0.01);
      edArm = arm(p, '#26305c');
      p.scale.setScalar(1.15);
      p.position.set(-0.7, 0, 1.05);
      g.add(p);
      g.userData.editor = p;
    }
    // someone on a bench reading the paper
    part(g, G.box, '#7a5638', 1.4, 0, 1.15, 1.2, 0.35, 0.4);
    const reader = figure('#8cd17d', '#f2c9a0', '#7a3b2a');
    part(reader, G.box, '#fbfbf6', 0, 0.55, 0.3, 0.6, 0.45, 0.03, { rx: -0.15 });
    reader.position.set(1.4, 0.25, 1.15);
    g.add(reader);
    animations.push(t => {
      beacon.material.emissiveIntensity = Math.sin(t * 2.5) > 0.6 ? 2 : 0.1;
      if (edArm) edArm.rotation.z = 2.4 + Math.sin(t * 4) * 0.4;
    });
  },
  bakery(g) {
    roofHouse(g, '#f6d7b8', '#a8373c', 5, 3, 4);
    part(g, G.box, '#7a5a48', 1.4, 3, -0.6, 0.6, 2.4, 0.6);
    for (let i = 0; i < 5; i++) part(g, G.box, i % 2 ? '#fff' : '#e85d5d', -2 + i, 2.1, 2.2, 1, 0.12, 0.9, { rx: 0.35 });
    part(g, G.box, '#fff', 0, 0, 2.05, 1.2, 1.9, 0.1, { mat: glow('#ffe8b0') });
  },
  fire(g, t) {
    part(g, G.box, '#d9483b', 0, 0, 0, 6, 3.4, 4.5);
    part(g, G.box, '#f2efe8', 0, 3.4, 0, 6.3, 0.3, 4.8);
    part(g, G.box, '#4a4a55', -1.4, 0, 2.27, 2.2, 2.4, 0.05);
    part(g, G.box, '#4a4a55', 1.4, 0, 2.27, 2.2, 2.4, 0.05);
    part(g, G.box, '#d9483b', 2.3, 3.4, -1.3, 1.4, 3, 1.4);
    const siren = part(g, G.ball, '#f00', 2.3, 6.6, -1.3, 0.6, 0.6, 0.6, { mat: glow('#ff3b3b', '#ff2020') });
    animations.push(tt => { siren.material.emissiveIntensity = Math.max(siren.material.emissiveIntensity, (Math.sin(tt * 6) > 0) * 1.5); });
  },
  tower(g) {
    part(g, G.cyl, '#7a68c9', 0, 0, 0, 3.2, 9, 3.2);
    part(g, G.cone, '#3b2b78', 0, 9, 0, 4.2, 4.5, 4.2);
    part(g, G.box, '#000', 0, 5, 1.55, 0.7, 1.2, 0.2, { mat: glow('#c9b8ff', '#a98bff') });
    const star = part(g, G.ball, '#ffe066', 0, 14.2, 0, 0.9, 0.9, 0.9, { mat: glow('#ffe066', '#ffd000') });
    animations.push(t => { star.position.y = 14.2 + Math.sin(t * 2) * 0.3; star.rotation.y = t; });
  },
  harbour(g) {
    part(g, G.cyl, '#4c9fd6', 0, 0, 1, 11, 0.06, 7, { mat: mat('#4c9fd6', { roughness: 0.25 }) });
    part(g, G.box, '#9a7048', 0, 0, -1.5, 3, 0.5, 7);
    const boat = new THREE.Group();
    part(boat, G.box, '#8a4b3a', 0, 0, 0, 1.6, 0.8, 3.6);
    part(boat, G.cyl, '#5a3a2a', 0, 0.8, 0, 0.15, 3.6, 0.15);
    part(boat, G.box, '#fbf6ee', 0, 1.6, 0.25, 0.08, 2.2, 1.5);
    boat.position.set(-3.2, 0, 2.4);
    g.add(boat);
    animations.push(t => { boat.rotation.z = Math.sin(t * 1.4) * 0.06; boat.position.y = Math.sin(t * 1.8) * 0.08; });
    part(g, G.cyl, '#f2efe8', 3.5, 0, -2.5, 1.6, 5.5, 1.6);
    part(g, G.cyl, '#d9483b', 3.5, 1.5, -2.5, 1.65, 1, 1.65);
    part(g, G.cyl, '#d9483b', 3.5, 3.6, -2.5, 1.65, 1, 1.65);
    part(g, G.ball, '#fff', 3.5, 6, -2.5, 1.1, 1.1, 1.1, { mat: glow('#fff6c8', '#ffe27a') });
  },
  farm(g) {
    roofHouse(g, '#b5372f', '#4d3a32', 4, 3, 3.2, -2, -1.2);
    part(g, G.cyl, '#c9c3b6', 1.6, 0, -1.6, 1.8, 5, 1.8);
    part(g, G.cone, '#5b5f6b', 1.6, 5, -1.6, 2, 1.2, 2);
    for (let i = 0; i < 5; i++) part(g, G.box, i % 2 ? '#d9c04a' : '#b99a35', -3.5 + i * 1.6, 0, 3, 1.4, 0.4, 3);
    const mill = new THREE.Group();
    for (let i = 0; i < 4; i++) part(mill, G.box, '#efe6d2', 0, 0, 0, 0.3, 2.6, 0.06, { rz: i * Math.PI / 2 });
    mill.position.set(-2, 4.2, 0.45);
    g.add(mill);
    animations.push((t, dt) => { mill.rotation.z += dt * 1.2; });
    // a horse farm, when someone there works with horses: a white-fenced paddock with three horses walking laps
    if (citizens.some(c => workType(c)?.id === 'farm' && /horse/i.test(c.job))) {
      const cx = 6.2, cz = 0.4, hw = 2.4, hd = 2.8;
      for (let x = -hw; x <= hw + 0.01; x += hw / 3) for (const s of [-1, 1]) part(g, G.box, '#fbf6ee', cx + x, 0, cz + s * hd, 0.12, 0.85, 0.12);
      for (let z = -hd; z <= hd + 0.01; z += hd / 4) for (const s of [-1, 1]) part(g, G.box, '#fbf6ee', cx + s * hw, 0, cz + z, 0.12, 0.85, 0.12);
      for (const y of [0.4, 0.75]) for (const s of [-1, 1]) {
        part(g, G.box, '#fbf6ee', cx, y, cz + s * hd, hw * 2, 0.07, 0.05);
        part(g, G.box, '#fbf6ee', cx + s * hw, y, cz, 0.05, 0.07, hd * 2);
      }
      board(g, signTexture(['HORSE FARM'], '#7a3b2a', '#fff8ee'), cx, 0.95, cz + hd, 1.8, 0.5, '#fbf6ee');
      const horses = [['#7a4a2a', '#2a1a10'], ['#f2efe8', '#bdb6a6'], ['#2a2626', '#111']].map(([coat, mane], i) => {
        const h = new THREE.Group();
        part(h, G.box, coat, 0, 0.55, 0, 0.42, 0.42, 1.05);
        const legs = [];
        for (const x of [-0.14, 0.14]) for (const z of [-0.4, 0.4]) {
          const l = new THREE.Group();
          part(l, G.box, coat, 0, -0.55, 0, 0.1, 0.55, 0.1);
          l.position.set(x, 0.58, z);
          h.add(l);
          legs.push(l);
        }
        part(h, G.box, coat, 0, 0.8, 0.55, 0.22, 0.5, 0.26, { rx: 0.55 });     // neck
        part(h, G.box, coat, 0, 1.08, 0.78, 0.2, 0.22, 0.46);                  // head
        part(h, G.box, mane, 0, 0.95, 0.45, 0.06, 0.4, 0.16, { rx: 0.55 });     // mane
        const tail = new THREE.Group();
        part(tail, G.box, mane, 0, -0.42, 0, 0.09, 0.42, 0.1);
        tail.position.set(0, 0.92, -0.53);
        tail.rotation.x = 0.4;
        h.add(tail);
        for (const x of [-0.06, 0.06]) part(h, G.pyramid, coat, x, 1.28, 0.68, 0.07, 0.14, 0.07);                     // ears
        for (const x of [-0.105, 0.105]) part(h, G.box, '#111', x, 1.17, 0.86, 0.02, 0.05, 0.05);                    // eyes
        part(h, G.box, '#1a1a1a', 0, 1.1, 1.0, 0.21, 0.1, 0.03);                                                    // nose
        legs.forEach(l => part(l, G.box, '#1a1a1a', 0, -0.6, 0, 0.12, 0.08, 0.12));                                 // hooves
        if (i === 0) {
          part(h, G.box, '#fbf6ee', 0, 1.1, 1.0, 0.08, 0.16, 0.02);                                                 // white blaze
          // saddle and rider in a cowboy hat
          part(h, G.box, '#5a3a22', 0, 0.97, -0.05, 0.46, 0.06, 0.45);
          part(h, G.box, '#c4553a', 0, 0.95, -0.05, 0.5, 0.02, 0.55);
          const rider = figure('#ff8a5b', '#f2c9a0', '#7a3b2a');
          for (const s of [-1, 1]) part(rider, G.box, '#3a4a7a', s * 0.22, -0.25, 0.05, 0.1, 0.35, 0.12, { rz: s * 0.3 });
          part(rider, G.cyl, '#8a5a3a', 0, 0.94, 0, 0.6, 0.04, 0.6);
          part(rider, G.cyl, '#8a5a3a', 0, 0.94, 0, 0.32, 0.22, 0.32);
          rider.scale.setScalar(0.75);
          rider.position.set(0, 1.0, -0.05);
          h.add(rider);
        }
        h.scale.setScalar(1.35);
        g.add(h);
        return { h, legs, tail, ph: i / 3 * Math.PI * 2 };
      });
      animations.push(t => horses.forEach(({ h, legs, tail, ph }) => {
        tail.rotation.z = Math.sin(t * 2.5 + ph) * 0.35;
        const a = t * 0.35 + ph;
        h.position.set(cx + Math.cos(a) * 1.45, 0, cz + Math.sin(a) * 1.9);
        h.rotation.y = Math.atan2(-Math.sin(a) * 1.45, Math.cos(a) * 1.9);
        legs.forEach((l, k) => l.rotation.x = Math.sin(t * 6 + k * Math.PI / 2 + (k > 1 ? Math.PI : 0)) * 0.4);
      }));
      // a little stable behind the paddock, hay bales, a water trough
      part(g, G.box, '#8a4b3a', cx, 0, cz - hd - 1.0, 3.0, 1.5, 1.2);
      part(g, G.prism, '#4d3a32', cx, 1.5, cz - hd - 1.0, 3.3, 0.8, 1.5);
      for (const x of [-0.9, 0, 0.9]) {
        part(g, G.box, '#3a2a20', cx + x, 0, cz - hd - 0.39, 0.7, 1.1, 0.03);
        part(g, G.box, '#fbf6ee', cx + x, 0.55, cz - hd - 0.38, 0.72, 0.05, 0.03, { rz: 0.9 });
      }
      for (const [x, y, z] of [[2.6, 0, -0.65], [2.6, 0, -1.35], [2.6, 0.5, -1.0]]) {
        part(g, G.cyl, '#e0c060', cx + x, y + 0.25, cz - hd + z, 0.5, 0.7, 0.5, { rz: Math.PI / 2 });
        part(g, G.cyl, '#c9a040', cx + x + 0.01, y + 0.25, cz - hd + z, 0.42, 0.02, 0.42, { rz: Math.PI / 2 });
      }
      part(g, G.box, '#7a5638', cx + 1.5, 0, cz - 1.9, 1.2, 0.4, 0.45);
      part(g, G.box, '#4c9fd6', cx + 1.5, 0.36, cz - 1.9, 1.05, 0.05, 0.32, { mat: mat('#4c9fd6', { roughness: 0.2 }) });
    }
  },
  hospital(g) {
    part(g, G.box, '#f4f4f2', 0, 0, 0, 5.5, 5, 4);
    part(g, G.box, '#d8dde3', 0, 5, 0, 5.8, 0.3, 4.3);
    part(g, G.box, '#e03a3a', 0, 3.2, 2.02, 0.5, 1.6, 0.06);
    part(g, G.box, '#e03a3a', 0, 3.75, 2.02, 1.6, 0.5, 0.06);
    for (const x of [-1.8, 1.8]) for (const y of [1.2, 3]) part(g, G.box, '#000', x, y, 2.02, 1, 0.8, 0.05, { mat: glow('#8fb6d3') });
    // glass entrance under a canopy
    part(g, G.box, '#000', 0, 0, 2.02, 1.1, 1.5, 0.05, { mat: glow('#bfe7fb', '#e8f6ff') });
    part(g, G.box, '#f4f4f2', 0, 1.65, 2.6, 2.6, 0.14, 1.3);
    for (const x of [-1.15, 1.15]) part(g, G.cyl, '#d8dde3', x, 0, 3.1, 0.12, 1.65, 0.12);
    // a helipad on the roof with a medical helicopter, rotor turning
    part(g, G.cyl, '#3a3f47', 0, 5.3, 0, 3.4, 0.04, 3.4);
    part(g, G.cyl, '#ffd34f', 0, 5.31, 0, 3.0, 0.04, 3.0);
    part(g, G.cyl, '#3a3f47', 0, 5.32, 0, 2.8, 0.04, 2.8);
    for (const x of [-0.45, 0.45]) part(g, G.box, '#fff', x, 5.37, 0, 0.18, 0.01, 1.2);
    part(g, G.box, '#fff', 0, 5.37, 0, 0.8, 0.01, 0.18);
    const heli = new THREE.Group();
    part(heli, G.ball, '#f4f4f2', 0, 0.45, 0, 0.9, 0.75, 1.5);
    part(heli, G.ball, '#7fc7ea', 0, 0.55, 0.45, 0.7, 0.45, 0.6, { mat: mat('#7fc7ea', { roughness: 0.2, metalness: 0.3 }) });
    part(heli, G.box, '#e03a3a', 0, 0.35, 0, 0.92, 0.12, 1.2);
    part(heli, G.box, '#f4f4f2', 0, 0.5, -1.25, 0.14, 0.14, 1.4);
    part(heli, G.box, '#e03a3a', 0, 0.45, -1.9, 0.05, 0.5, 0.3);
    for (const x of [-0.35, 0.35]) part(heli, G.box, '#555', x, 0, 0, 0.05, 0.05, 1.2);
    part(heli, G.cyl, '#555', 0, 0.82, 0, 0.1, 0.18, 0.1);
    const rotor = new THREE.Group();
    for (let k = 0; k < 2; k++) part(rotor, G.box, '#333', 0, 0, 0, 2.8, 0.03, 0.14, { ry: k * Math.PI / 2 });
    rotor.position.y = 1.0;
    heli.add(rotor);
    heli.position.set(0, 5.36, 0);
    heli.rotation.y = 0.6;
    g.add(heli);
    // an ambulance out front with its light bar flashing, and a nurse
    const amb = new THREE.Group();
    part(amb, G.box, '#f4f4f2', 0, 0.2, -0.25, 1.1, 1.1, 1.6);
    part(amb, G.box, '#f4f4f2', 0, 0.2, 0.75, 1.0, 0.7, 0.6);
    part(amb, G.box, '#26313c', 0, 0.55, 1.06, 0.85, 0.3, 0.02);
    part(amb, G.box, '#e03a3a', 0, 0.55, -0.25, 1.12, 0.12, 1.62);
    for (const s of [-1, 1]) {
      part(amb, G.box, '#e03a3a', s * 0.56, 0.85, -0.3, 0.02, 0.35, 0.1);
      part(amb, G.box, '#e03a3a', s * 0.56, 0.85, -0.3, 0.02, 0.1, 0.35);
    }
    for (const x of [-0.56, 0.56]) for (const z of [-0.65, 0.7]) part(amb, G.cyl, '#1a1a1a', x > 0 ? 0.62 : -0.42, 0.2, z, 0.4, 0.2, 0.4, { rz: Math.PI / 2 });
    const red = part(amb, G.box, '#f00', -0.2, 1.3, 0.3, 0.35, 0.12, 0.2, { mat: new THREE.MeshStandardMaterial({ color: '#ff3030', emissive: '#ff0000', emissiveIntensity: 0 }) });
    const blue = part(amb, G.box, '#00f', 0.2, 1.3, 0.3, 0.35, 0.12, 0.2, { mat: new THREE.MeshStandardMaterial({ color: '#3060ff', emissive: '#2050ff', emissiveIntensity: 0 }) });
    amb.position.set(5.2, 0, 3.4);
    amb.rotation.y = 0;
    g.add(amb);
    // two wings: the wards on the left with a red cross on the roof, the emergency department on the right
    for (const s of [-1, 1]) {
      part(g, G.box, '#eceff2', s * 4.9, 0, -0.6, 4.4, 3.6, 3.6);
      part(g, G.box, '#4fb3c9', s * 4.9, 1.65, -0.6, 4.44, 0.18, 3.64);
      part(g, G.box, '#d8dde3', s * 4.9, 3.6, -0.6, 4.6, 0.25, 3.8);
      for (const x of [-1.3, 0, 1.3]) part(g, G.box, '#000', s * 4.9 + x, 2.35, 1.21, 0.9, 0.8, 0.05, { mat: glow('#8fb6d3') });
      for (const z of [-1.6, 0.4]) part(g, G.box, '#000', s * 7.11, 2.35, z, 0.05, 0.8, 0.9, { mat: glow('#8fb6d3') });
    }
    for (const x of [-6.2, -4.9, -3.6]) part(g, G.box, '#000', x, 0.75, 1.21, 0.9, 0.8, 0.05, { mat: glow('#8fb6d3') });
    const crossM = glow('#ff4d4d', '#ff2020');
    part(g, G.box, '#c9cdd2', -4.9, 3.85, 0.2, 0.12, 0.6, 0.12);
    part(g, G.box, '#fff', -4.9, 4.4, 0.2, 0.38, 1.3, 0.14, { mat: crossM });
    part(g, G.box, '#fff', -4.9, 4.86, 0.2, 1.3, 0.38, 0.14, { mat: crossM });
    part(g, G.box, '#000', 5.2, 0, 1.21, 1.8, 1.9, 0.05, { mat: glow('#bfe7fb', '#e8f6ff') });
    part(g, G.box, '#e03a3a', 5.2, 2.1, 2.0, 3.2, 0.2, 1.6);
    for (const x of [3.75, 6.65]) part(g, G.cyl, '#d8dde3', x, 0, 2.65, 0.14, 2.1, 0.14);
    board(g, signTexture(['EMERGENCY'], '#e03a3a', '#ffffff'), 5.2, 2.3, 2.7, 2.6, 0.55, '#b52a2a');
    board(g, signTexture(['HOSPITAL'], '#ffffff', '#e03a3a'), 0, 1.8, 3.27, 2.3, 0.5, '#d8dde3');
    // a garden in front of the wards: flower beds, a bench, and a patient out in a wheelchair with a nurse
    for (const [x, c] of [[-6.2, '#ff8fb8'], [-3.6, '#ffd34f']]) {
      part(g, G.box, '#7a5638', x, 0, 2.2, 1.6, 0.3, 0.8);
      for (const k of [-0.5, 0, 0.5]) part(g, G.ball, c, x + k, 0.3, 2.2, 0.45, 0.35, 0.45);
    }
    part(g, G.box, '#7a5638', -4.9, 0.35, 3.6, 1.4, 0.1, 0.45);
    part(g, G.box, '#7a5638', -4.9, 0.45, 3.82, 1.4, 0.4, 0.06);
    for (const x of [-5.5, -4.3]) part(g, G.box, '#555', x, 0, 3.6, 0.08, 0.35, 0.4);
    const chair = new THREE.Group();
    for (const s of [-1, 1]) part(chair, G.cyl, '#26313c', s > 0 ? 0.32 : -0.24, 0.3, 0, 0.6, 0.06, 0.6, { rz: Math.PI / 2 });
    part(chair, G.box, '#8a94a6', 0, 0.42, 0, 0.5, 0.06, 0.5);
    part(chair, G.box, '#8a94a6', 0, 0.42, -0.24, 0.5, 0.55, 0.06);
    const patient = figure('#9fd0f0', '#f2c9a0', '#8a5a3a');
    patient.scale.setScalar(0.85);
    patient.position.set(0, 0.35, 0.02);
    chair.add(patient);
    chair.position.set(-2.4, 0, 4.4);
    chair.rotation.y = 0.5;
    g.add(chair);
    const nurse2 = figure('#7fc7ea', '#e0b48c', '#2a1a10');
    part(nurse2, G.box, '#fff', 0, 0.98, 0, 0.26, 0.1, 0.12);
    nurse2.position.set(-2.75, 0, 3.8);
    nurse2.rotation.y = 0.5;
    g.add(nurse2);
    const nurse = figure('#7fc7ea', '#c98c5a', '#2a1a10');
    part(nurse, G.box, '#fff', 0, 0.98, 0, 0.26, 0.1, 0.12);
    nurse.position.set(-0.9, 0, 2.9);
    g.add(nurse);
    animations.push(t => {
      rotor.rotation.y = t * 1.5;
      const on = Math.sin(t * 9) > 0;
      red.material.emissiveIntensity = on ? 2.5 : 0;
      blue.material.emissiveIntensity = on ? 0 : 2.5;
    });
  },
  rocket(g) {
    // the launch pad: a rocket beside a red launch tower whose arms swing back before lift-off, fuel tanks,
    // a mission control building with a dome, a big dish that turns, astronauts, and smoke rolling out at launch
    const PX = -1.8, PZ = -0.8;
    part(g, G.cyl, '#8a8f99', PX, 0, PZ, 7, 0.5, 7);
    part(g, G.cyl, '#6d727c', PX, 0.5, PZ, 3.4, 0.06, 3.4);
    for (const a of [0.8, 2.35, 3.9, 5.5]) part(g, G.box, '#3a3d44', PX + Math.cos(a) * 1.4, 0.5, PZ + Math.sin(a) * 1.4, 0.4, 0.5, 0.4, { ry: -a });
    const r = new THREE.Group();
    part(r, G.cyl, '#f2f2f2', 0, 0, 0, 1.6, 6, 1.6);
    part(r, G.cyl, '#26313c', 0, 1.6, 0, 1.62, 0.25, 1.62);
    part(r, G.cyl, '#26313c', 0, 5.2, 0, 1.62, 0.18, 1.62);
    part(r, G.cone, '#e03a3a', 0, 6, 0, 1.6, 2.2, 1.6);
    part(r, G.ball, '#4fc1e9', 0, 4.3, 0.75, 0.6, 0.6, 0.3);
    part(r, G.box, '#e03a3a', 0, 2.3, 0.79, 0.25, 2.2, 0.04);
    for (let i = 0; i < 3; i++) part(r, G.box, '#e03a3a', Math.cos(i * 2.09) * 0.9, 0, Math.sin(i * 2.09) * 0.9, 0.12, 1.6, 0.9, { ry: -i * 2.09 });
    const flame = part(r, G.cone, '#ffb547', 0, -1.2, 0, 1.1, 1.4, 1.1, { mat: glow('#ffb547', '#ff7a00'), rx: Math.PI });
    flame.position.y = 0;
    r.scale.setScalar(1.3);
    r.position.set(PX, 0.56, PZ);
    g.add(r);
    // the launch tower, with two arms that hold the rocket until launch
    const TX = PX + 2.7, tred = '#c8372d';
    for (const dx of [-0.7, 0.7]) for (const dz of [-0.7, 0.7]) part(g, G.box, tred, TX + dx, 0.5, PZ + dz, 0.16, 12, 0.16);
    for (let y = 2; y <= 12; y += 1.5) {
      for (const dz of [-0.7, 0.7]) part(g, G.box, tred, TX, y, PZ + dz, 1.56, 0.1, 0.1);
      for (const dx of [-0.7, 0.7]) part(g, G.box, tred, TX + dx, y, PZ, 0.1, 0.1, 1.56);
      if (y < 12) part(g, G.box, tred, TX - 0.7, y, PZ + 0.72, 0.07, 2.05, 0.07, { rz: -0.75 });
    }
    part(g, G.box, '#555', TX, 12.5, PZ, 2, 0.15, 2);
    part(g, G.cyl, '#999', TX, 12.65, PZ, 0.06, 1.6, 0.06);
    const beacon = part(g, G.ball, '#f00', TX, 14.3, PZ, 0.3, 0.3, 0.3, { mat: glow('#ff5050', '#ff2020') });
    const arms = [6.0, 9.2].map(y => {
      const a = new THREE.Group();
      part(a, G.box, '#8a8f99', -0.5, 0, -0.25, 1.0, 0.3, 0.5);
      a.position.set(TX - 0.7, y, PZ);
      g.add(a);
      return a;
    });
    // two fuel tanks on legs, piped to the pad
    for (const z of [PZ - 1.9, PZ + 1.0]) {
      part(g, G.ball, '#f4f4f4', PX - 5.4, 1.0, z, 2.2, 2.2, 2.2);
      for (const [dx, dz] of [[-0.7, -0.7], [0.7, -0.7], [-0.7, 0.7], [0.7, 0.7]]) part(g, G.cyl, '#8a8f99', PX - 5.4 + dx, 0, z + dz, 0.12, 1.3, 0.12);
    }
    part(g, G.box, '#8a8f99', PX - 3.9, 0.15, PZ - 0.45, 1.8, 0.2, 0.2);
    // mission control, with a dome and a sign, and the big dish
    part(g, G.box, '#f2f2f2', 5.6, 0, -1.6, 4.4, 2.8, 3.6);
    part(g, G.box, '#fff', 5.6, 1.1, 0.21, 4.0, 1.0, 0.06, { mat: glow('#7fd4f5', '#5fe0ff') });
    part(g, G.box, '#26313c', 5.6, 0, 0.21, 1.0, 0.9, 0.05);
    part(g, G.ball, '#e8e8e8', 6.6, 2.6, -2.3, 1.8, 1.8, 1.8);
    board(g, signTexture(['MISSION CONTROL'], '#1c2747', '#ffffff'), 5.0, 2.8, 0.0, 3.2, 0.6, '#1c2747');
    part(g, G.cyl, '#cfd3da', 5.6, 0, 3.4, 0.6, 1.5, 0.6);
    const yoke = new THREE.Group();
    yoke.position.set(5.6, 1.5, 3.4);
    const dish = new THREE.Group();
    part(dish, G.cone, '#f4f4f4', 0, 0.9, 0, 2.6, 0.7, 2.6, { rx: Math.PI });
    part(dish, G.cyl, '#8a8f99', 0, 0.8, 0, 0.06, 1.1, 0.06);
    part(dish, G.ball, '#8a8f99', 0, 1.9, 0, 0.22, 0.22, 0.22);
    dish.rotation.x = 0.55;
    yoke.add(dish);
    g.add(yoke);
    // astronauts walking out to the tower
    const astros = [[2.0, 2.6], [2.8, 3.1]].map(([x, z], k) => {
      const a = figure('#f4f4f4', '#f4f4f4', null);
      part(a, G.ball, '#f4f4f4', 0, 0.78, 0, 0.44, 0.44, 0.44);
      part(a, G.ball, '#d9b23a', 0, 0.8, 0.12, 0.3, 0.22, 0.24, { mat: mat('#d9b23a', { metalness: 0.7, roughness: 0.2 }) });
      part(a, G.box, '#cfd3da', 0, 0.3, -0.22, 0.28, 0.36, 0.14);
      a.position.set(x, 0, z);
      a.rotation.y = -2.4;
      if (k) arm(a, '#f4f4f4').rotation.z = 2.6;
      g.add(a);
      return a;
    });
    board(g, signTexture(['FOLLOPOLIS', 'SPACE CENTER'], '#1c2747', '#ffd34f'), -1.8, 0.9, 4.4, 3.2, 0.9, '#26313c');
    for (const x of [-3.3, -0.3]) part(g, G.box, '#26313c', x, 0, 4.4, 0.12, 0.95, 0.12);
    // smoke that rolls out across the pad at lift-off
    const smoke = [];
    for (let k = 0; k < 14; k++) {
      const m = new THREE.Mesh(G.ball, new THREE.MeshStandardMaterial({ color: '#eeeeee', transparent: true, opacity: 0, roughness: 1, flatShading: true }));
      m.visible = false;
      g.add(m);
      smoke.push(m);
    }
    // the rocket lifts off for a few seconds every minute
    animations.push(t => {
      const p = (t % 60) / 60;
      const lift = p > 0.85 ? Math.pow((p - 0.85) / 0.15, 2) * 60 : 0;
      r.position.y = 0.56 + lift;
      flame.visible = p > 0.82;
      flame.scale.y = 1.4 + Math.sin(t * 30) * 0.3;
      flame.material.emissiveIntensity = 2;
      const swing = p > 0.74 ? Math.min(1, (p - 0.74) / 0.05) : p < 0.05 ? 1 - p / 0.05 : 0;
      arms.forEach(a => { a.rotation.y = -swing * 1.4; });
      beacon.material.emissiveIntensity = Math.sin(t * 3) > 0.6 ? 2.5 : 0.2;
      yoke.rotation.y = t * 0.2;
      const s = ((t % 60) - 49.2 + 60) % 60;
      smoke.forEach((m, k) => {
        m.visible = s < 16;
        if (!m.visible) return;
        const a = k / smoke.length * Math.PI * 2, d = Math.min(5, 1.6 + s * 0.45 * (0.7 + (k % 3) * 0.2));
        m.position.set(PX + Math.cos(a) * d, 0.7 + (k % 3) * 0.4 + s * 0.06, PZ + Math.sin(a) * d);
        m.scale.setScalar(0.8 + Math.min(s, 6) * 0.35);
        m.material.opacity = 0.75 * (1 - s / 16);
      });
      astros.forEach((a, k) => { a.position.y = Math.abs(Math.sin(t * 4 + k)) * 0.05; });
    });
  },
  haunted(g) {
    const h = new THREE.Group();
    part(h, G.box, '#4a3b5c', 0, 0, 0, 4, 4.2, 3.4);
    part(h, G.pyramid, '#241c30', 0, 4.2, 0, 4.4, 3.2, 3.8);
    part(h, G.box, '#4a3b5c', 1.3, 4, 0.6, 1.2, 2.6, 1.2);
    part(h, G.pyramid, '#241c30', 1.3, 6.6, 0.6, 1.6, 1.8, 1.6);
    for (const x of [-1, 1]) part(h, G.box, '#000', x, 2.4, 1.72, 0.7, 0.9, 0.05, { mat: glow('#3a2a50', '#9d5cff') });
    h.rotation.z = 0.05;
    g.add(h);
    const ghost = part(g, G.ball, '#fff', -2.6, 3, 1.5, 1, 1.3, 1, { mat: mat('#ffffff', { transparent: true, opacity: 0.75 }) });
    animations.push(t => { ghost.position.y = 3 + Math.sin(t * 1.5) * 0.6; ghost.position.x = -2.6 + Math.sin(t * 0.7) * 0.8; });
  },
  castle(g) {
    // when the city has a King, the castle is his royal palace instead
    if (citizens.some(c => workType(c)?.id === 'castle' && /\bking\b/i.test(c.job))) return palace(g);
    part(g, G.box, '#b9b3a8', 0, 0, 0, 7, 3.4, 5.5);
    part(g, G.box, '#a8a196', 0, 0, 0, 3.4, 6, 3);
    part(g, G.pyramid, '#3f4a8a', 0, 6, 0, 3.8, 3, 3.4);
    for (const [x, z] of [[-3.5, -2.75], [3.5, -2.75], [-3.5, 2.75], [3.5, 2.75]]) {
      part(g, G.cyl, '#c4bfb4', x, 0, z, 1.8, 5, 1.8);
      part(g, G.cone, '#3f4a8a', x, 5, z, 2.2, 2.4, 2.2);
    }
    part(g, G.box, '#5a3a2a', 0, 0, 2.77, 1.4, 2.2, 0.05);
    part(g, G.cyl, '#5a3a2a', 0, 9, 0, 0.1, 2.4, 0.1);
    const flag = part(g, G.box, '#ffb547', 0.6, 10.6, 0, 1.2, 0.7, 0.05);
    animations.push(t => { flag.rotation.y = Math.sin(t * 3) * 0.25; });
  },
  restaurant(g) {
    roofHouse(g, '#f3cfd3', '#c4553a', 4.5, 2.8, 3.2, 0, -1);
    for (const x of [-2, 0, 2]) {
      part(g, G.cyl, '#fff', x, 0, 2.4, 0.9, 0.8, 0.9);
      part(g, G.cyl, '#555', x, 0.8, 2.4, 0.08, 1.4, 0.08);
      part(g, G.cone, x === 0 ? '#ffb547' : '#e85d5d', x, 2.1, 2.4, 1.9, 0.6, 1.9);
    }
    part(g, G.box, '#000', 0, 0.9, 0.62, 2.4, 1.2, 0.05, { mat: glow('#ffd9a0') });
  },
  school(g) {
    roofHouse(g, '#e6a35a', '#7a3b2a', 7, 3, 3.6);
    part(g, G.box, '#e6a35a', 0, 3, 0, 1.6, 3, 1.6);
    part(g, G.pyramid, '#7a3b2a', 0, 6, 0, 2, 1.8, 2);
    part(g, G.ball, '#ffd36b', 0, 4.4, 0.8, 0.7, 0.7, 0.3);
    for (const x of [-2.6, -1.2, 1.2, 2.6]) part(g, G.box, '#000', x, 1.2, 1.82, 0.8, 0.9, 0.05, { mat: glow('#9cc3dd') });
  },
  police(g) {
    // a two-storey station of pale stone with a blue band, a porch with blue lamps and a POLICE sign, a gold badge,
    // a garage wing, two patrol cars with their lights flashing, officers, a flag and a radio mast on the roof
    const stone = '#ece6da', trim = '#d8d1c2', blue = '#24407a', navy = '#1b2c55', win = glow('#9cc4e4', '#ffe3a0');
    part(g, G.box, '#c9c2b4', 0, 0, -1, 10.4, 0.35, 5.4);
    part(g, G.box, stone, 0, 0.35, -1, 10, 4.6, 5);
    part(g, G.box, blue, 0, 2.5, -1, 10.08, 0.4, 5.08);
    part(g, G.box, trim, 0, 4.95, -1, 10.3, 0.25, 5.3);
    part(g, G.box, stone, 0, 5.2, -1, 10.1, 0.4, 5.1);
    part(g, G.box, '#9a9da3', 0, 5.21, -1, 9.5, 0.41, 4.5);
    for (const x of [-4.1, -2.9, 2.9, 4.1]) for (const y of [1.0, 3.15]) {
      part(g, G.box, '#fff', x, y, 1.51, 0.8, 1.1, 0.06, { mat: win });
      part(g, G.box, trim, x, y - 0.1, 1.56, 0.95, 0.1, 0.14);
    }
    for (const z of [-2.6, -0.4]) for (const y of [1.0, 3.15]) part(g, G.box, '#fff', -5.01, y, z, 0.06, 1.1, 0.8, { mat: win });
    for (const z of [-2.6, -0.4]) part(g, G.box, '#fff', 5.01, 3.15, z, 0.06, 1.1, 0.8, { mat: win });
    // the porch, glass doors, the sign and two blue lamps
    part(g, G.box, stone, 0, 0, 2.15, 3.6, 3.65, 1.3);
    part(g, G.box, trim, 0, 3.65, 2.15, 3.8, 0.2, 1.45);
    part(g, G.box, '#fff', 0, 0.3, 2.81, 1.6, 2.0, 0.05, { mat: glow('#bfe0f5', '#fff2c8') });
    part(g, G.box, navy, 0, 0.3, 2.84, 0.06, 2.0, 0.03);
    board(g, signTexture(['POLICE'], blue, '#ffffff'), 0, 2.5, 2.86, 2.9, 0.7, navy);
    part(g, G.box, '#cfc8ba', 0, 0, 3.05, 3.4, 0.24, 0.5);
    part(g, G.box, '#cfc8ba', 0, 0, 3.5, 3.4, 0.12, 0.4);
    for (const s of [-1, 1]) {
      part(g, G.cyl, navy, s * 1.45, 0, 3.3, 0.1, 2.1, 0.1);
      part(g, G.box, '#fff', s * 1.45, 2.1, 3.3, 0.36, 0.42, 0.36, { mat: glow('#6f9bff', '#3d6dff') });
      part(g, G.pyramid, navy, s * 1.45, 2.52, 3.3, 0.36, 0.2, 0.36);
      // planters along the front
      part(g, G.box, '#9a8f7e', s * 3.5, 0, 1.95, 2.0, 0.45, 0.6);
      for (const k of [-0.6, 0, 0.6]) part(g, G.ball, '#4f9a45', s * 3.5 + k, 0.45, 1.95, 0.55, 0.45, 0.5);
    }
    // the badge above the porch
    const gold = mat('#d9b23a', { metalness: 0.6, roughness: 0.35 });
    part(g, G.cyl, '#d9b23a', 0, 4.35, 1.5, 1.0, 0.1, 1.0, { rx: Math.PI / 2, mat: gold });
    part(g, G.cyl, blue, 0, 4.35, 1.6, 0.7, 0.05, 0.7, { rx: Math.PI / 2 });
    part(g, G.cyl, '#d9b23a', 0, 4.35, 1.65, 0.3, 0.04, 0.3, { rx: Math.PI / 2, mat: gold });
    // on the roof: the siren bar, a flag, air conditioners and a radio mast with a blinking light
    const red = part(g, G.box, '#f00', -0.45, 5.62, 0.6, 0.8, 0.4, 0.5, { mat: glow('#ff4040', '#ff0000') });
    const blueL = part(g, G.box, '#00f', 0.45, 5.62, 0.6, 0.8, 0.4, 0.5, { mat: glow('#4060ff', '#2050ff') });
    part(g, G.cyl, '#ddd', -4.2, 5.6, 0.6, 0.08, 3.0, 0.08);
    part(g, G.box, blue, -3.72, 7.9, 0.6, 0.9, 0.55, 0.04);
    part(g, G.box, '#fff', -3.72, 8.1, 0.62, 0.9, 0.1, 0.04);
    for (const x of [-1.8, 1.4]) part(g, G.box, '#b9bec6', x, 5.6, -2.5, 1.2, 0.6, 0.9);
    part(g, G.cyl, '#8a94a6', 3.8, 5.6, -2.6, 0.12, 4.2, 0.12);
    for (const y of [6.6, 7.6, 8.6]) part(g, G.box, '#8a94a6', 3.8, y, -2.6, 0.9, 0.06, 0.06);
    const beacon = part(g, G.ball, '#f00', 3.8, 9.8, -2.6, 0.3, 0.3, 0.3, { mat: glow('#ff5050', '#ff2020') });
    // the garage wing: one door open with a patrol car coming out, one shut
    part(g, G.box, trim, 7.25, 0, -1.6, 4.3, 3.1, 4.2);
    part(g, G.box, blue, 7.25, 2.4, -1.6, 4.36, 0.3, 4.26);
    part(g, G.box, stone, 7.25, 3.1, -1.6, 4.4, 0.25, 4.3);
    part(g, G.box, '#1d2026', 6.2, 0, 0.51, 1.8, 2.0, 0.05);
    part(g, G.cyl, '#5d646e', 7.1, 2.0, 0.62, 0.26, 1.8, 0.26, { rz: Math.PI / 2 });
    part(g, G.box, '#5d646e', 8.3, 0, 0.51, 1.7, 2.0, 0.05);
    for (const y of [0.5, 1.0, 1.5]) part(g, G.box, '#48505a', 8.3, y, 0.55, 1.7, 0.05, 0.03);
    const cars = [];
    const c1 = policeCar(); c1.position.set(-3.4, 0, 4.5); c1.rotation.y = Math.PI / 2; g.add(c1); cars.push(c1);
    const c2 = policeCar(); c2.position.set(6.2, 0, 2.3); g.add(c2); cars.push(c2);
    // an officer at the door, and one waving the traffic through
    const o1 = officer(); o1.position.set(-0.85, 0.24, 3.15); g.add(o1);
    const o2 = officer(); o2.position.set(2.4, 0, 4.6); o2.rotation.y = -0.5; g.add(o2);
    const wave = arm(o2, blue);
    animations.push(t => {
      const on = Math.sin(t * 8) > 0;
      red.material.emissiveIntensity = on ? 2 : 0.1;
      blueL.material.emissiveIntensity = on ? 0.1 : 2;
      cars.forEach((c, k) => {
        const o = Math.sin(t * 9 + k * 1.7) > 0;
        c.userData.lights[0].material.emissiveIntensity = o ? 2.5 : 0;
        c.userData.lights[1].material.emissiveIntensity = o ? 0 : 2.5;
      });
      beacon.material.emissiveIntensity = Math.sin(t * 3) > 0.6 ? 2.5 : 0.2;
      wave.rotation.z = 2.3 + Math.sin(t * 3) * 0.5;
    });
  },
  dragon(g) {
    part(g, G.ball, '#6b6259', 0, -1, 0, 9, 5, 7.5);
    part(g, G.ball, '#2a2420', 0, 0.4, 3, 2.6, 2.2, 1);
    const d = new THREE.Group();
    part(d, G.ball, '#3a8f4f', 0, 0, 0, 1.8, 1.4, 3.2);
    part(d, G.box, '#3a8f4f', 0, 0.3, 1.6, 0.6, 0.6, 1.6, { rx: -0.6 });
    part(d, G.ball, '#3a8f4f', 0, 1.3, 2.6, 1, 0.8, 1.3);
    part(d, G.ball, '#ffdd33', 0.3, 1.55, 2.95, 0.2, 0.2, 0.2);
    part(d, G.ball, '#ffdd33', -0.3, 1.55, 2.95, 0.2, 0.2, 0.2);
    part(d, G.cone, '#3a8f4f', 0, -0.1, -2.6, 0.6, 2, 0.6, { rx: -Math.PI / 2 });
    const wl = new THREE.Group(), wr = new THREE.Group();
    part(wl, G.box, '#2c6e3c', 1.7, 0, 0, 3.4, 0.08, 2.2);
    part(wr, G.box, '#2c6e3c', -1.7, 0, 0, 3.4, 0.08, 2.2);
    wl.position.set(0.6, 0.4, 0); wr.position.set(-0.6, 0.4, 0);
    d.add(wl, wr);
    g.add(d);
    animations.push(t => {
      const f = Math.sin(t * 5) * 0.6;
      wl.rotation.z = f; wr.rotation.z = -f;
      const a = t * 0.35;
      d.position.set(Math.cos(a) * 7, 11 + Math.sin(t * 1.3) * 1.2, Math.sin(a) * 7);
      d.rotation.y = -a;
    });
  },
  stage(g) {
    const beat = t => Math.pow(1 - ((t * 2) % 1), 3);          // 120 bpm, 1 on the beat and fading
    // deck with a glowing front edge and steps
    part(g, G.box, '#3b3346', 0, 0, -0.6, 8.4, 1, 4.4);
    part(g, G.box, '#fff', 0, 0.94, 1.6, 8.4, 0.08, 0.08, { mat: glow('#ffd34f', '#ffc400') });
    for (let k = 0; k < 3; k++) part(g, G.box, '#2c2636', 0, 0, 1.6 + 0.3 + k * 0.3, 2, 0.75 - k * 0.25, 0.3);

    // silver truss: two towers and a beam across the top
    const steel = '#b9c0cc';
    for (const x of [-4, 4]) {
      for (const [dx, dz] of [[-0.25, -0.25], [0.25, -0.25], [-0.25, 0.25], [0.25, 0.25]]) part(g, G.box, steel, x + dx, 1, 1 + dz, 0.07, 5.6, 0.07);
      for (let y = 1.6; y < 6.6; y += 0.8) part(g, G.box, steel, x, y, 1, 0.55, 0.05, 0.55);
    }
    for (const dz of [-0.25, 0.25]) for (const dy of [0, 0.5]) part(g, G.box, steel, 0, 6.3 + dy, 1 + dz, 8.6, 0.07, 0.07);
    for (let x = -3.6; x <= 3.6; x += 0.6) part(g, G.box, steel, x, 6.3, 1, 0.05, 0.5, 0.05, { rz: 0.7 });

    // LED screen: an equalizer and who works here
    const names = citizens.filter(c => workType(c)?.id === 'stage').map(c => '@' + c.name);
    const cv = document.createElement('canvas'); cv.width = 512; cv.height = 256;
    const ctx = cv.getContext('2d'), tex = new THREE.CanvasTexture(cv);
    tex.colorSpace = THREE.SRGBColorSpace;
    part(g, G.box, '#15121c', 0, 1, -2.7, 7, 4.6, 0.3);
    const screen = new THREE.Mesh(new THREE.PlaneGeometry(6.6, 3.3), new THREE.MeshBasicMaterial({ map: tex, toneMapped: false }));
    screen.position.set(0, 3.55, -2.53);
    g.add(screen);
    const cols = ['#ff4fa3', '#4fd1ff', '#ffd34f', '#7cff6b', '#b46bff'];
    let drawT = 0;
    const drawScreen = t => {
      const b = beat(t);
      ctx.fillStyle = '#0d0a14'; ctx.fillRect(0, 0, 512, 256);
      ctx.globalAlpha = b * 0.35; ctx.fillStyle = cols[Math.floor(t * 2) % cols.length]; ctx.fillRect(0, 0, 512, 256); ctx.globalAlpha = 1;
      for (let i = 0; i < 32; i++) {
        const h = (0.25 + 0.5 * Math.abs(Math.sin(t * (1.3 + i * 0.37) + i)) + b * 0.35 * Math.abs(Math.sin(i * 1.7))) * 150;
        ctx.fillStyle = cols[(i + Math.floor(t * 2)) % cols.length];
        for (let y = 0; y < h; y += 9) ctx.fillRect(8 + i * 15.6, 248 - y - 7, 12, 7);
      }
      const slot = Math.floor(t / 4) % (names.length + 1);
      const line = slot === 0 ? 'FOLLOPOLIS LIVE' : 'ON STAGE ' + names[slot - 1];
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      let size = 52;
      do { ctx.font = `700 ${size}px Fredoka, Inter, sans-serif`; size -= 2; } while (size > 20 && ctx.measureText(line).width > 480);
      ctx.fillStyle = 'rgba(13,10,20,0.75)'; ctx.fillRect(0, 22, 512, size + 26);
      ctx.fillStyle = '#ffffff'; ctx.fillText(line, 256, 36 + size / 2, 490);
      tex.needsUpdate = true;
    };

    // speaker stacks that pump on the beat
    const woofers = [];
    for (const x of [-3.2, 3.2]) for (let k = 0; k < 2; k++) {
      part(g, G.box, '#1a1a1f', x, 1 + k * 1.1, 0.4, 1.1, 1.05, 0.9);
      woofers.push(part(g, G.cyl, '#3a3a44', x, 1.5 + k * 1.1, 0.85, 0.7, 0.08, 0.7, { rx: Math.PI / 2 }));
    }

    // the band: drums, keyboard and a singer with a guitar
    part(g, G.cyl, '#ff4fa3', -1.6, 1.45, -1.4, 0.9, 0.5, 0.9, { rx: Math.PI / 2 });
    part(g, G.cyl, '#eeeeee', -1.6, 1.45, -0.89, 0.8, 0.02, 0.8, { rx: Math.PI / 2 });
    for (const [x, z] of [[-2.2, -1.1], [-1, -1.1]]) part(g, G.cyl, '#ffffff', x, 1.75, z, 0.45, 0.25, 0.45);
    const cymbal = part(g, G.cyl, '#e8c25a', -2.4, 2.4, -1.5, 0.7, 0.03, 0.7, { mat: mat('#e8c25a', { metalness: 0.6, roughness: 0.3 }) });
    part(g, G.box, '#555', -2.4, 1, -1.5, 0.05, 1.4, 0.05);
    part(g, G.box, '#555', 1.7, 1, -1.2, 0.08, 0.8, 0.08);
    part(g, G.box, '#1e1e24', 1.7, 1.8, -1.2, 1.3, 0.12, 0.45);
    part(g, G.box, '#ffffff', 1.7, 1.92, -1.1, 1.2, 0.02, 0.2);
    const singer = new THREE.Group();
    part(singer, G.cyl, '#ff6f91', 0, 0, 0, 0.45, 0.85, 0.45);
    part(singer, G.ball, '#f2c9a0', 0, 1.05, 0, 0.42, 0.42, 0.42);
    part(singer, G.ball, '#2a1a10', 0, 1.15, -0.05, 0.44, 0.3, 0.44);
    part(singer, G.box, '#c97a3a', 0.05, 0.45, 0.28, 0.55, 0.22, 0.08, { rz: 0.5 });
    part(singer, G.box, '#5a3a2a', 0.45, 0.7, 0.28, 0.6, 0.06, 0.05, { rz: 0.5 });
    singer.position.set(0, 1, 0.6);
    g.add(singer);
    part(g, G.box, '#555', 0, 1, 1.15, 0.04, 1.2, 0.04);
    part(g, G.ball, '#222', 0, 2.2, 1.15, 0.12, 0.12, 0.12);

    // moving heads on the truss with light beams that sweep over the crowd
    const beamGeo = new THREE.ConeGeometry(1, 1, 20, 1, true).translate(0, -0.5, 0);
    const beams = [];
    [-3, -1, 1, 3].forEach((x, i) => {
      part(g, G.box, '#222', x, 5.95, 1, 0.4, 0.35, 0.4);
      const m = new THREE.MeshBasicMaterial({ color: cols[i], transparent: true, opacity: 0.15, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide });
      const b = new THREE.Mesh(beamGeo, m);
      b.scale.set(1.1, 6.5, 1.1);
      const pv = new THREE.Group();
      pv.position.set(x, 5.95, 1);
      pv.add(b);
      g.add(pv);
      beams.push({ pv, m, i });
    });

    // the crowd, dancing
    const crowd = [], r = rng(99);
    for (let i = 0; i < 27; i++) {
      const p = new THREE.Group(), x = -3.8 + (i % 9) * 0.95 + (r() - 0.5) * 0.3, z = 3.1 + Math.floor(i / 9) * 0.95 + (r() - 0.5) * 0.3;
      part(p, G.cyl, PEOPLE[i % PEOPLE.length], 0, 0, 0, 0.42, 0.7, 0.42);
      part(p, G.ball, ['#f2c9a0', '#c98c5a', '#8a5a3a', '#f7dcc0'][i % 4], 0, 0.9, 0, 0.38, 0.38, 0.38);
      const arms = i % 2 === 0;
      if (arms) for (const s of [-1, 1]) part(p, G.box, PEOPLE[i % PEOPLE.length], s * 0.22, 0.6, 0, 0.09, 0.6, 0.09, { rz: -s * 0.35 });
      p.position.set(x, 0.1, z);
      p.rotation.y = Math.PI + (r() - 0.5) * 0.6;        // facing the stage
      g.add(p);
      crowd.push({ p, ph: r() * 2, arms });
    }

    // music notes floating up from the stage
    const notes = [];
    for (let i = 0; i < 5; i++) {
      const n = new THREE.Group(), nm = glow(cols[i], cols[i]);
      part(n, G.ball, '#fff', 0, 0, 0, 0.42, 0.34, 0.3, { mat: nm });
      part(n, G.box, '#fff', 0.17, 0, 0, 0.07, 0.75, 0.07, { mat: nm });
      part(n, G.box, '#fff', 0.3, 0.68, 0, 0.3, 0.09, 0.07, { mat: nm, rz: -0.4 });
      n.children.forEach(m => m.castShadow = false);
      g.add(n);
      notes.push({ n, nm, off: i * 1.3, x: -2.5 + i * 1.25 });
    }


    // fire jets along the front of the stage, on the beat
    const flames = [-3.3, -1.1, 1.1, 3.3].map(x => {
      part(g, G.cyl, '#222', x, 1, 1.35, 0.4, 0.2, 0.4);
      const m = new THREE.MeshStandardMaterial({ color: '#ffb547', emissive: '#ff6a00', emissiveIntensity: 2.5, transparent: true, opacity: 0.9 });
      const f = part(g, G.cone, '#ffb547', x, 1.2, 1.35, 0.5, 1, 0.5, { mat: m });
      f.castShadow = false;
      return f;
    });

    // lasers fanning out from the top of the truss
    const laserGeo = new THREE.CylinderGeometry(0.04, 0.04, 1, 6).translate(0, 0.5, 0);
    const lasers = [];
    for (let i = 0; i < 8; i++) {
      const m = new THREE.MeshBasicMaterial({ color: cols[i % cols.length], transparent: true, opacity: 0.6, blending: THREE.AdditiveBlending, depthWrite: false });
      const l = new THREE.Mesh(laserGeo, m);
      l.scale.set(1, 22, 1);
      const pv = new THREE.Group();
      pv.position.set(0, 6.9, 1);
      pv.add(l);
      g.add(pv);
      lasers.push({ pv, m, i });
    }

    // a disco ball hanging from the truss
    part(g, G.box, '#b9c0cc', 0, 6.85, 1, 0.5, 0.3, 0.5);
    const disco = part(g, new THREE.IcosahedronGeometry(0.5, 2), '#ddd', 0, 7.75, 1, 1.3, 1.3, 1.3, { mat: new THREE.MeshStandardMaterial({ color: '#e8e8f0', metalness: 0.9, roughness: 0.15, flatShading: true, emissive: '#6a6a80', emissiveIntensity: 0.3 }) });

    // confetti raining on the crowd
    const CONF = 160, conf = new THREE.InstancedMesh(new THREE.PlaneGeometry(0.2, 0.12), new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }), CONF);
    const cd = [], cm = new THREE.Matrix4(), cq = new THREE.Quaternion(), ce = new THREE.Euler(), cp = new THREE.Vector3(), cs = new THREE.Vector3(1, 1, 1);
    for (let i = 0; i < CONF; i++) {
      cd.push({ x: (r() - 0.5) * 10, y: r() * 10, z: 0.5 + r() * 6, v: 1 + r() * 1.5, sp: 2 + r() * 5, ph: r() * 6 });
      conf.setColorAt(i, new THREE.Color(cols[i % cols.length]));
    }
    g.add(conf);

    // fireworks bursting over the stage, one after another
    const SHELLS = 5, SPARKS = 70, fwPos = new Float32Array(SHELLS * SPARKS * 3), fwCol = new Float32Array(SHELLS * SPARKS * 3);
    const fwGeo = new THREE.BufferGeometry();
    fwGeo.setAttribute('position', new THREE.BufferAttribute(fwPos, 3));
    fwGeo.setAttribute('color', new THREE.BufferAttribute(fwCol, 3));
    const dot = document.createElement('canvas'); dot.width = dot.height = 64;
    { const x = dot.getContext('2d'), gr = x.createRadialGradient(32, 32, 0, 32, 32, 32);
      gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(0.35, 'rgba(255,255,255,0.8)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
      x.fillStyle = gr; x.fillRect(0, 0, 64, 64); }
    const fw = new THREE.Points(fwGeo, new THREE.PointsMaterial({ size: 0.6, map: new THREE.CanvasTexture(dot), vertexColors: true, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false }));
    fw.frustumCulled = false;
    g.add(fw);
    const shells = [], fc = new THREE.Color();
    for (let k = 0; k < SHELLS; k++) {
      const dirs = [];
      for (let j = 0; j < SPARKS; j++) {
        const u = r() * 2 - 1, a = r() * Math.PI * 2, s = Math.sqrt(1 - u * u);
        dirs.push([Math.cos(a) * s, u, Math.sin(a) * s]);
      }
      shells.push({ dirs, start: -k * 0.55, x: 0, y: 0, z: 0, col: cols[k % cols.length] });
    }
    const relaunch = (sh, t) => { sh.start = t; sh.x = (r() - 0.5) * 12; sh.y = 13 + r() * 7; sh.z = -1 + r() * 5; sh.col = cols[Math.floor(r() * cols.length)]; };

    animations.push((t, dt, night) => {
      const b = beat(t), bar = Math.floor(t * 2) % 8;
      drawT += dt;
      if (drawT > 0.07) { drawT = 0; drawScreen(t); }

      // fire jets: big on every other beat, a flicker otherwise
      flames.forEach((f, i) => {
        const on = (Math.floor(t * 2) + i) % 2 === 0;
        const h = on ? 0.5 + b * 4.5 : 0.25 + Math.random() * 0.15;
        f.scale.set(0.5 + b * 0.25, h, 0.5 + b * 0.25);
        f.material.opacity = on ? 0.95 : 0.6;
      });
      // lasers
      lasers.forEach(({ pv, m, i }) => {
        const fan = (i - 3.5) / 3.5;
        pv.rotation.z = fan * (0.7 + Math.sin(t * 1.7) * 0.5);
        pv.rotation.x = 0.5 + Math.sin(t * 2.3 + i * 0.4) * 0.35;
        m.opacity = (0.08 + night * 0.55) * (0.6 + b * 0.4);
        m.color.set(cols[(i + Math.floor(t)) % cols.length]);
      });
      disco.rotation.y = t * 1.5;
      disco.material.emissiveIntensity = 0.2 + b * 0.8;
      // confetti
      cd.forEach((c, i) => {
        c.y -= c.v * dt;
        if (c.y < 0.1) c.y = 9 + Math.random() * 2;
        cp.set(c.x + Math.sin(t * 1.3 + c.ph) * 0.5, c.y, c.z);
        cq.setFromEuler(ce.set(t * c.sp + c.ph, t * c.sp * 0.7, c.ph));
        conf.setMatrixAt(i, cm.compose(cp, cq, cs));
      });
      conf.instanceMatrix.needsUpdate = true;
      // fireworks: 0.8s rocket going up, then 1.9s of sparks falling and fading
      shells.forEach((sh, k) => {
        let age = t - sh.start;
        if (age > 2.7 || age < -10) { relaunch(sh, t); age = 0; }
        fc.set(sh.col);
        for (let j = 0; j < SPARKS; j++) {
          const o = (k * SPARKS + j) * 3;
          if (age < 0) { fwPos[o + 1] = -50; continue; }
          if (age < 0.8) {
            const up = age / 0.8;
            fwPos[o] = sh.x * up; fwPos[o + 1] = 6 + (sh.y - 6) * up - j * 0.02; fwPos[o + 2] = sh.z * up;
            const w = j < 6 ? 1 : 0;
            fwCol[o] = w; fwCol[o + 1] = w * 0.85; fwCol[o + 2] = w * 0.6;
          } else {
            const e = age - 0.8, d = sh.dirs[j], sp = 5.5, fade = Math.max(0, 1 - e / 1.9);
            fwPos[o] = sh.x + d[0] * sp * e; fwPos[o + 1] = sh.y + d[1] * sp * e - 2.5 * e * e; fwPos[o + 2] = sh.z + d[2] * sp * e;
            fwCol[o] = fc.r * fade; fwCol[o + 1] = fc.g * fade; fwCol[o + 2] = fc.b * fade;
          }
        }
      });
      fwGeo.attributes.position.needsUpdate = true;
      fwGeo.attributes.color.needsUpdate = true;
      woofers.forEach(w => w.scale.set(0.7 + b * 0.12, 0.08, 0.7 + b * 0.12));
      cymbal.rotation.z = Math.sin(t * 12.5) * 0.08 * b;
      singer.position.y = 1 + b * 0.45;
      singer.rotation.y = bar === 0 ? ((t * 2) % 1) * Math.PI * 2 : Math.sin(t * 1.3) * 0.4;
      beams.forEach(({ pv, m, i }) => {
        pv.rotation.x = -(0.45 + Math.sin(t * 1.8 + i) * 0.35);
        pv.rotation.z = Math.sin(t * 1.4 + i * 1.7) * 0.6;
        m.color.set(cols[(i + Math.floor(t / 2)) % cols.length]);
        m.opacity = (0.06 + night * 0.2) * (0.75 + b * 0.25);
      });
      crowd.forEach(({ p, ph, arms }) => {
        p.position.y = 0.1 + (bar === 0 ? Math.sin(((t * 2) % 1) * Math.PI) * 0.9 : Math.abs(Math.sin((t * 2 + ph) * Math.PI)) * (arms ? 0.4 : 0.22));
      });
      notes.forEach(o => {
        const life = ((t + o.off) % 6.5) / 6.5;
        o.n.position.set(o.x + Math.sin(t * 1.5 + o.off) * 0.4, 2.4 + life * 6, 0.5 + life * 1.5);
        o.n.scale.setScalar(Math.sin(life * Math.PI) * 1.1);
        o.n.rotation.y = Math.sin(t + o.off) * 0.5;
        o.nm.emissiveIntensity = 0.6 + night * 1.4;
      });
    });
  },
  townhall(g) {
    part(g, G.box, '#e9e2d2', 0, 0, 0, 7, 0.5, 4.6);
    part(g, G.box, '#f7f1e3', 0, 0.5, -0.4, 6, 3.2, 3.2);
    for (let i = 0; i < 5; i++) part(g, G.cyl, '#ffffff', -2.6 + i * 1.3, 0.5, 1.7, 0.45, 3.2, 0.45);
    part(g, G.box, '#e9e2d2', 0, 3.7, 0.2, 6.8, 0.35, 4.4);
    part(g, G.prism, '#c96f4a', 0, 4.05, 0.2, 6.6, 1.1, 3.7);
    part(g, G.box, '#5a3a2a', 0, 0.5, 1.22, 1, 2, 0.06);
    part(g, G.box, '#f7f1e3', 0, 4.4, 0, 1.6, 2.2, 1.6);
    part(g, G.ball, '#fff', 0, 5.8, 0.82, 1, 1, 0.12, { mat: glow('#fff6dc', '#ffd27a') });
    part(g, G.pyramid, '#3f5f8f', 0, 6.6, 0, 1.7, 1.2, 1.7);
    part(g, G.cyl, '#4a4a55', 0, 7.7, 0, 0.1, 1.7, 0.1);
    const flag = part(g, G.box, '#ff6f91', 0.5, 8.7, 0, 1, 0.6, 0.06);
    animations.push(t => { flag.rotation.y = Math.sin(t * 2.2) * 0.35; });
    // the Prime Minister at a podium on the steps, waving
    const pm = citizens.find(c => workType(c)?.id === 'townhall' && /minister/i.test(c.job));
    const vp = citizens.find(c => workType(c)?.id === 'townhall' && /vice/i.test(c.job));
    let pmArm = null, kebab = null, kArm = null;
    if (pm) {
      const p = figure('#e8833a', '#c98c5a', '#1a120c');
      part(p, G.box, '#2f8f4f', 0, 0.05, 0.02, 0.38, 0.55, 0.34, { rz: 0.5 });   // sash
      part(g, G.box, '#e9e2d2', -2.5, 0, 2.7, 0.8, 0.3, 0.7);
      p.scale.setScalar(1.15);
      p.position.set(-2.5, 0.3, 2.7);
      pmArm = arm(p, '#e8833a');
      g.add(p);
      part(g, G.box, '#8a5a3a', -2.5, 0, 3.2, 0.75, 0.72, 0.4);
      board(g, signTexture(['PRIME MINISTER'], '#26305c', '#fff8ee'), -2.5, 0.25, 3.47, 1.5, 0.36, '#ffd34f');
      g.userData.pm = p;
    }
    // the Vice President, who only ever wears a kebab costume: meat, onion and peppers on a skewer, face peeking out
    if (vp) {
      kebab = new THREE.Group();
      for (const x of [-0.12, 0.12]) part(kebab, G.box, '#333', x, 0, 0, 0.1, 0.3, 0.1);
      part(kebab, G.cyl, '#c9ccd1', 0, 0.2, 0, 0.07, 1.95, 0.07, { mat: mat('#c9ccd1', { metalness: 0.7, roughness: 0.3 }) });
      ['#8a4a26', '#f4efe2', '#6e3519', '#3f9a3a', '#8a4a26', '#e2452b', '#6e3519'].forEach((c, i) =>
        part(kebab, G.box, c, 0, 0.28 + i * 0.2, 0, i % 2 ? 0.5 : 0.62, 0.19, i % 2 ? 0.46 : 0.56, { ry: i * 0.45 }));
      part(kebab, G.ball, '#f2c9a0', 0, 0.92, 0.27, 0.3, 0.3, 0.14);
      for (const x of [-0.06, 0.06]) part(kebab, G.ball, '#222', x, 0.97, 0.34, 0.04, 0.05, 0.02);
      kArm = arm(kebab, '#8a4a26', 0.33);
      kArm.position.y = 0.75;
      kebab.scale.setScalar(1.3);
      kebab.position.set(2.5, 0, 2.9);
      g.add(kebab);
      part(g, G.cyl, '#7a5638', 3.5, 0, 3.0, 0.1, 1.2, 0.1);
      board(g, signTexture(['VICE PRESIDENT'], '#26305c', '#fff8ee'), 3.5, 1.15, 3.0, 1.5, 0.36, '#ffd34f');
      g.userData.vp = kebab;
    }
    // when the leaders are out: a red carpet from the door, bodyguards in dark suits, and photographers with flashes
    const guards = [], flashes = [];
    let smoke = [];
    if (pm || vp) {
      part(g, G.box, '#c8102e', 0, 0.5, 1.75, 1.1, 0.02, 1.1);
      part(g, G.box, '#c8102e', 0, 0, 3.4, 1.1, 0.03, 2.2);
      for (const x of [-0.6, 0.6]) for (const z of [2.6, 4.2]) {
        part(g, G.cyl, '#d4af37', x, 0, z, 0.08, 0.6, 0.08, { mat: mat('#d4af37', { metalness: 0.7, roughness: 0.3 }) });
        part(g, G.ball, '#d4af37', x, 0.62, z, 0.12, 0.12, 0.12, { mat: mat('#d4af37', { metalness: 0.7, roughness: 0.3 }) });
      }
      for (const s of [-1, 1]) part(g, G.box, '#8a1020', s * 0.6, 0.45, 3.4, 0.03, 0.04, 1.6);
      for (const x of [-1.1, 1.1]) {
        const p = figure('#16161a', '#c98c5a', '#111');
        part(p, G.box, '#111', 0, 0.8, 0.13, 0.28, 0.07, 0.1);
        part(p, G.box, '#f4f4f4', 0, 0.42, 0.18, 0.08, 0.16, 0.02);
        p.scale.setScalar(1.2);
        p.position.set(x * (pm && !vp ? 2 : 1) + (pm && !vp ? -2.5 : 0), 0, 3.9);
        g.add(p);
        guards.push(p);
      }
      for (const x of [-1.6, 1.6]) {
        const p = figure(PEOPLE[x > 0 ? 3 : 6], '#f2c9a0', '#2a1a10');
        part(p, G.box, '#222', 0.05, 0.7, 0.22, 0.24, 0.16, 0.14);
        const f = part(p, G.ball, '#fff', 0.05, 0.84, 0.3, 0.14, 0.1, 0.06, { mat: new THREE.MeshStandardMaterial({ color: '#fff', emissive: '#ffffff', emissiveIntensity: 0 }) });
        p.position.set(x * 1.6, 0, 5.4);
        p.rotation.y = Math.PI + (x > 0 ? 0.3 : -0.3);
        g.add(p);
        flashes.push(f);
      }
    }
    if (pm) {
      // a microphone on the podium, a flag behind, and her hair in a bun
      part(g, G.cyl, '#333', -2.5, 0.72, 3.15, 0.04, 0.35, 0.04, { rx: 0.4 });
      part(g, G.ball, '#111', -2.5, 1.05, 2.98, 0.1, 0.12, 0.1);
      part(g, G.cyl, '#d8dde3', -3.5, 0, 2.5, 0.08, 2.6, 0.08);
      const f = part(g, G.box, '#ff6f91', -3.0, 2.0, 2.5, 1.0, 0.6, 0.04);
      part(g.userData.pm, G.ball, '#1a120c', 0, 0.86, -0.18, 0.2, 0.2, 0.2);
      animations.push(t => { f.rotation.y = Math.sin(t * 2.4) * 0.25; });
    }
    if (vp) {
      // tomato slices on the costume, and a kebab grill next to him with glowing coals and smoke
      for (let i = 0; i < 3; i++) part(kebab, G.cyl, '#e2452b', 0.37, 0.45 + i * 0.4, 0.1, 0.05, 0.22, 0.22, { rz: Math.PI / 2 });
      part(g, G.box, '#333', 4.4, 0, 3.8, 1.0, 0.7, 0.55);
      part(g, G.box, '#ff6a00', 4.4, 0.7, 3.8, 0.9, 0.04, 0.45, { mat: glow('#ff7a1a', '#ff5a00') });
      for (let i = 0; i < 3; i++) {
        part(g, G.box, '#c9ccd1', 4.4, 0.8, 3.65 + i * 0.15, 0.95, 0.03, 0.03);
        for (let k = 0; k < 4; k++) part(g, G.box, k % 2 ? '#3f9a3a' : '#8a4a26', 4.1 + k * 0.2, 0.78, 3.65 + i * 0.15, 0.12, 0.1, 0.1);
      }
      smoke = [0, 1, 2].map(i => ({ m: part(g, G.ball, '#d8d4cc', 4.4, 1, 3.8, 0.3, 0.3, 0.3, { mat: mat('#d8d4cc', { transparent: true, opacity: 0.5 }) }), off: i / 3 }));
    }
    if (pm || vp) animations.push(t => {
      guards.forEach((p, i) => { p.rotation.y = Math.sin(t * 0.5 + i * 2) * 0.6; });
      flashes.forEach((f, i) => { f.material.emissiveIntensity = ((t + i * 1.3) % 2.6) < 0.08 ? 4 : 0; });
      smoke.forEach(({ m, off }) => {
        const k = (t * 0.4 + off) % 1;
        m.position.set(4.4 + Math.sin(t + off * 6) * 0.15, 0.9 + k * 1.6, 3.8);
        m.scale.setScalar(0.25 + k * 0.5);
      });
      if (pmArm) pmArm.rotation.z = 2.4 + Math.sin(t * 5) * 0.4;
      if (kebab) { kebab.position.y = Math.abs(Math.sin(t * 3.2)) * 0.18; kArm.rotation.z = 2.3 + Math.sin(t * 7) * 0.5; }
    });
  },
  tech(g) {
    // a glass tower with the </> sign on top, a low white wing with a roof garden and a TECH HUB sign, a glass lobby,
    // a spinning hologram globe on the plaza, people on laptops, and a little delivery robot driving up and down
    const glass = '#2c3e66', frame = '#1c2747', white = '#eef2f6', win = glow('#7fd4f5', '#5fe0ff');
    const TX = -2.2, TZ = -1.2;
    part(g, G.box, '#d7e3ee', TX, 0, TZ, 5.2, 0.3, 4.6);
    part(g, G.box, glass, TX, 0.3, TZ, 4.6, 9, 4, { mat: mat(glass, { roughness: 0.25, metalness: 0.4 }) });
    for (let y = 0; y < 7; y++) for (let k = 0; k < 4; k++) part(g, G.box, '#fff', TX - 1.65 + k * 1.1, 1.0 + y * 1.18, TZ + 2.01, 0.85, 0.8, 0.06, { mat: win });
    for (let y = 0; y < 7; y++) for (let k = 0; k < 3; k++) {
      part(g, G.box, '#fff', TX - 2.31, 1.0 + y * 1.18, TZ - 1.2 + k * 1.2, 0.06, 0.8, 0.9, { mat: win });
      if (y > 2) part(g, G.box, '#fff', TX + 2.31, 1.0 + y * 1.18, TZ - 1.2 + k * 1.2, 0.06, 0.8, 0.9, { mat: win });
    }
    for (let y = 0; y < 7; y++) for (let k = 0; k < 4; k++) part(g, G.box, '#fff', TX - 1.65 + k * 1.1, 1.0 + y * 1.18, TZ - 2.01, 0.85, 0.8, 0.06, { mat: win });
    for (const x of [-0.7, 0.7]) part(g, G.box, white, TX + x, 0.3, TZ + 3.21, 0.08, 2.3, 0.05);
    for (const dx of [-2.33, 2.33]) for (const dz of [-2.03, 2.03]) part(g, G.box, white, TX + dx, 0.3, TZ + dz, 0.16, 9.2, 0.16);
    for (let y = 1; y < 8; y++) part(g, G.box, white, TX, 0.3 + y * 1.18 - 0.08, TZ + 2.03, 4.7, 0.08, 0.06);
    part(g, G.box, frame, TX, 9.3, TZ, 4.8, 0.3, 4.2);
    part(g, G.box, frame, TX, 9.6, TZ + 1.2, 3.4, 1.3, 0.2);
    // the sign says </>
    const ink = glow('#7dffc8', '#4dffb4'), sy = 4.55, sz = TZ + 0.3;
    part(g, G.box, '#fff', TX - 0.95, 5.65 + sy, 1.02 + sz, 0.6, 0.14, 0.06, { mat: ink, rz: 0.6 });
    part(g, G.box, '#fff', TX - 0.95, 5.36 + sy, 1.02 + sz, 0.6, 0.14, 0.06, { mat: ink, rz: -0.6 });
    part(g, G.box, '#fff', TX + 0.1, 5.3 + sy, 1.02 + sz, 0.14, 0.9, 0.06, { mat: ink, rz: -0.3 });
    part(g, G.box, '#fff', TX + 0.95, 5.65 + sy, 1.02 + sz, 0.6, 0.14, 0.06, { mat: ink, rz: -0.6 });
    part(g, G.box, '#fff', TX + 0.95, 5.36 + sy, 1.02 + sz, 0.6, 0.14, 0.06, { mat: ink, rz: 0.6 });
    part(g, G.cyl, '#8a94a6', TX - 1.8, 9.6, TZ - 1, 0.12, 2.4, 0.12);
    const ping = part(g, G.ball, '#f00', TX - 1.8, 12.05, TZ - 1, 0.4, 0.4, 0.4, { mat: glow('#ff6f91', '#ff3d77') });
    // the glass lobby in front of the tower
    part(g, G.box, '#fff', TX, 0.3, TZ + 2.6, 2.8, 2.3, 1.2, { mat: glow('#9fe3ff', '#d8f4ff') });
    part(g, G.box, white, TX, 2.6, TZ + 2.7, 3.4, 0.15, 1.6);
    part(g, G.box, frame, TX, 0.3, TZ + 3.21, 1.0, 1.8, 0.03);
    // the low wing, joined to the tower by a glass link, with a garden on the roof
    part(g, G.box, '#fff', 0.3, 0.3, -0.6, 0.6, 3.0, 2.6, { mat: glow('#9fe3ff', '#d8f4ff') });
    part(g, G.box, white, 3.3, 0, -0.4, 5.6, 3.4, 4.4);
    part(g, G.box, '#fff', 3.3, 0.5, 1.81, 5.2, 1.1, 0.06, { mat: win });
    part(g, G.box, '#fff', 3.3, 2.0, 1.81, 5.2, 0.9, 0.06, { mat: win });
    for (const x of [1.0, 2.15, 3.3, 4.45, 5.6]) part(g, G.box, white, x, 0.5, 1.84, 0.1, 2.5, 0.06);
    part(g, G.box, '#6fae4f', 3.3, 3.4, -0.4, 5.3, 0.15, 4.1);
    for (const [x, z] of [[1.6, -1.8], [4.9, -1.8], [3.3, -0.6]]) {
      part(g, G.cyl, '#7a5638', x, 3.55, z, 0.15, 0.6, 0.15);
      part(g, G.ball, '#4f9a45', x, 3.95, z, 1.0, 0.9, 1.0);
    }
    for (const x of [0.9, 5.7]) part(g, G.box, '#cfd6de', x, 3.55, 1.4, 0.8, 0.5, 0.5);
    board(g, signTexture(['TECH HUB'], frame, '#7dffc8'), 3.3, 3.55, 1.55, 3.0, 0.75, frame);
    // the plaza: a hologram globe that turns, and people on laptops
    part(g, G.cyl, frame, 2.2, 0, 4.2, 1.4, 0.55, 1.4);
    part(g, G.cyl, '#fff', 2.2, 0.55, 4.2, 1.5, 0.05, 1.5, { mat: glow('#5fe0ff', '#5fe0ff') });
    const globe = new THREE.Mesh(G.ball, new THREE.MeshBasicMaterial({ color: '#5fe0ff', wireframe: true }));
    globe.position.set(2.2, 1.6, 4.2);
    globe.scale.setScalar(1.5);
    g.add(globe);
    const core = part(g, G.ball, '#fff', 2.2, 1.6, 4.2, 0.7, 0.7, 0.7, { mat: glow('#9ff0ff', '#5fe0ff') });
    core.castShadow = false;
    for (const [x, z, ry, shirt] of [[0.4, 4.6, 0.6, '#ff8a5b'], [3.9, 4.5, -0.5, '#8cd17d']]) {
      const p = figure(shirt);
      part(p, G.box, '#c9cdd2', 0, 0.48, 0.24, 0.36, 0.03, 0.26);
      part(p, G.box, '#26313c', 0, 0.5, 0.36, 0.36, 0.24, 0.02, { rx: -0.3 });
      p.position.set(x, 0, z);
      p.rotation.y = ry;
      g.add(p);
    }
    // a delivery robot: a little white box on wheels with glowing eyes and an orange flag
    const bot = new THREE.Group();
    part(bot, G.box, '#f4f6fa', 0, 0.12, 0, 0.5, 0.42, 0.62);
    for (const x of [-0.27, 0.27]) for (const z of [-0.2, 0.2]) part(bot, G.cyl, '#26313c', x > 0 ? 0.33 : -0.21, 0.12, z, 0.24, 0.12, 0.24, { rz: Math.PI / 2 });
    for (const x of [-0.1, 0.1]) part(bot, G.ball, '#fff', x, 0.42, 0.31, 0.09, 0.09, 0.04, { mat: glow('#5fe0ff', '#5fe0ff') });
    part(bot, G.cyl, '#555', -0.18, 0.54, -0.22, 0.03, 0.8, 0.03);
    part(bot, G.box, '#ff8a2b', -0.1, 1.15, -0.22, 0.18, 0.13, 0.02);
    bot.position.set(0, 0, 5.6);
    g.add(bot);
    animations.push(t => {
      ping.scale.setScalar(0.35 + Math.abs(Math.sin(t * 2)) * 0.2);
      globe.rotation.y = t * 0.6;
      core.scale.setScalar(0.65 + Math.sin(t * 3) * 0.06);
      const a = t * 0.25;
      bot.position.x = Math.sin(a) * 5.2;
      bot.rotation.y = Math.cos(a) > 0 ? Math.PI / 2 : -Math.PI / 2;
    });
  },
  laserbase(g) {
    // next to the Air Base, and more advanced: a glowing pad under a shield dome, a laser fence, a command tower whose big
    // cannon charges up and fires a beam into the sky, four turrets shooting laser bolts at practice drones, a hover tank,
    // troopers with glowing visors, and the Commander on his platform
    const steel = mat('#d3d8df', { metalness: 0.25, roughness: 0.35 }), dark = mat('#3b3f48', { metalness: 0.15, roughness: 0.45 });
    const add = (color, opacity) => new THREE.MeshBasicMaterial({ color, transparent: true, opacity, blending: THREE.AdditiveBlending, depthWrite: false });
    const hex = new THREE.CylinderGeometry(0.5, 0.5, 1, 6).translate(0, 0.5, 0);
    part(g, G.box, '#3a3f49', 0, 0, 0, 17, 0.15, 15, { mat: mat('#3a3f49', { roughness: 0.55, metalness: 0.1 }) });
    const lineM = glow('#1d5f7a', '#3fe0ff');
    for (let k = -3; k <= 3; k++) part(g, G.box, '#1d5f7a', k * 2.4, 0.15, 0, 0.06, 0.01, 14.6, { mat: lineM });
    for (let k = -2; k <= 2; k++) part(g, G.box, '#1d5f7a', 0, 0.15, k * 2.8, 16.6, 0.01, 0.06, { mat: lineM });
    // the laser fence: steel posts with red beams between them, a gap at the gate
    const fenceM = add('#ff3b3b', 0.7), posts = [];
    const X = 8.2, Z = 7.1;
    for (let k = 0; k <= 8; k++) posts.push([-X + k * X / 4, -Z], [-X + k * X / 4, Z]);
    for (let k = 1; k < 7; k++) posts.push([-X, -Z + k * Z / 3.5], [X, -Z + k * Z / 3.5]);
    for (const [x, z] of posts) {
      if (Math.abs(x) < 1.5 && z > 0) continue;
      part(g, G.box, '#888', x, 0.15, z, 0.2, 1.4, 0.2, { mat: steel });
      part(g, G.ball, '#ff3b3b', x, 1.6, z, 0.18, 0.18, 0.18, { mat: add('#ff5050', 0.95) });
    }
    const beam = (x1, z1, x2, z2, y) => {
      const len = Math.hypot(x2 - x1, z2 - z1), m = new THREE.Mesh(G.box, fenceM);
      m.position.set((x1 + x2) / 2, y, (z1 + z2) / 2);
      m.scale.set(0.05, 0.05, len);
      m.rotation.y = Math.atan2(x2 - x1, z2 - z1);
      g.add(m);
    };
    for (const y of [0.55, 1.05]) {
      beam(-X, -Z, X, -Z, y); beam(-X, -Z, -X, Z, y); beam(X, -Z, X, Z, y);
      beam(-X, Z, -1.5, Z, y); beam(1.5, Z, X, Z, y);
    }
    // the gate: two tall pylons with glowing tips and the sign between them
    for (const s of [-1, 1]) {
      part(g, hex, '#888', s * 1.9, 0.15, Z, 0.6, 2.8, 0.6, { mat: dark });
      part(g, G.box, '#3fe0ff', s * 1.9, 0.6, Z + 0.28, 0.1, 2.0, 0.05, { mat: add('#3fe0ff', 0.9) });
      part(g, G.cone, '#3fe0ff', s * 1.9, 2.95, Z, 0.4, 0.6, 0.4, { mat: new THREE.MeshStandardMaterial({ color: '#bff6ff', emissive: '#3fe0ff', emissiveIntensity: 1.5 }) });
    }
    board(g, signTexture(['LASER BASE'], '#101820', '#ff4f4f'), 0, 2.2, Z, 3.2, 0.75, '#3a3f47');

    // the command tower, and the big cannon on top
    part(g, hex, '#888', 0, 0.15, -2.6, 3.4, 1.3, 3.4, { mat: dark });
    part(g, G.box, '#000', 0, 0.35, -1.15, 1.1, 0.9, 0.05, { mat: glow('#1d5f7a', '#7fe4ff') });
    part(g, G.cyl, '#ccc', 0, 1.45, -2.6, 1.3, 4.6, 1.3, { mat: steel });
    for (const y of [2.6, 3.9, 5.2]) part(g, G.cyl, '#3fe0ff', 0, y, -2.6, 1.42, 0.12, 1.42, { mat: new THREE.MeshStandardMaterial({ color: '#bff6ff', emissive: '#3fe0ff', emissiveIntensity: 1.2 }) });
    part(g, hex, '#888', 0, 6.05, -2.6, 2.2, 0.5, 2.2, { mat: dark });
    for (let k = 0; k < 6; k++) { const a = k / 6 * Math.PI * 2 + Math.PI / 6; part(g, G.box, '#000', Math.cos(a) * 0.93, 6.15, -2.6 + Math.sin(a) * 0.93, 0.5, 0.25, 0.04, { ry: -a + Math.PI / 2, mat: glow('#401010', '#ff5050') }); }
    const cannon = new THREE.Group(), tilt = new THREE.Group();
    cannon.position.set(0, 6.55, -2.6);
    part(cannon, G.ball, '#888', 0, 0, 0, 1.2, 0.9, 1.2, { mat: steel });
    tilt.rotation.x = 0.55;
    tilt.position.y = 0.3;
    part(tilt, G.cyl, '#888', 0, 0, 0, 0.42, 1.8, 0.42, { mat: dark });
    for (const y of [0.5, 0.9, 1.3]) part(tilt, G.cyl, '#ccc', 0, y, 0, 0.55, 0.12, 0.55, { mat: steel });
    const charge = part(tilt, G.ball, '#ff5050', 0, 1.85, 0, 0.35, 0.35, 0.35, { mat: add('#ff5050', 0.9) });
    const bigBeam = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.16, 60, 8, 1, true).translate(0, 30, 0), add('#ff4040', 0.9));
    const bigGlow = new THREE.Mesh(new THREE.CylinderGeometry(0.5, 0.5, 60, 12, 1, true).translate(0, 30, 0), add('#ff2020', 0.25));
    bigBeam.position.y = bigGlow.position.y = 1.85;
    tilt.add(bigBeam, bigGlow);
    cannon.add(tilt);
    g.add(cannon);
    g.userData.cannon = cannon;

    // practice drones circling inside the dome, with a red light that flashes when a bolt hits
    const drones = [0, 1].map(k => {
      const d = new THREE.Group(), light = new THREE.MeshStandardMaterial({ color: '#ff8080', emissive: '#ff2020', emissiveIntensity: 1 });
      part(d, G.box, '#333', 0, 0, 0, 0.5, 0.18, 0.5, { mat: dark });
      for (const r of [0.785, -0.785]) part(d, G.box, '#555', 0, 0.06, 0, 1.3, 0.05, 0.08, { ry: r });
      const props = [];
      for (const [x, z] of [[-0.46, -0.46], [0.46, -0.46], [-0.46, 0.46], [0.46, 0.46]]) {
        const p = part(d, G.box, '#bbb', x, 0.12, z, 0.5, 0.02, 0.06);
        p.castShadow = false;
        props.push(p);
      }
      part(d, G.ball, '#f00', 0, -0.1, 0, 0.2, 0.2, 0.2, { mat: light });
      g.add(d);
      return { d, props, light, hit: 0 };
    });
    // four turrets: a rotating head with twin barrels that follows a drone
    const turrets = [[-6.2, -5.4], [6.2, -5.4], [-6.2, 1.6], [6.2, 1.6]].map(([x, z], k) => {
      part(g, G.cyl, '#888', x, 0.15, z, 1.2, 0.6, 1.2, { mat: dark });
      part(g, G.cyl, '#3fe0ff', x, 0.75, z, 1.25, 0.08, 1.25, { mat: new THREE.MeshStandardMaterial({ color: '#bff6ff', emissive: '#3fe0ff', emissiveIntensity: 1.2 }) });
      part(g, G.cyl, '#ccc', x, 0.8, z, 0.5, 0.5, 0.5, { mat: steel });
      const head = new THREE.Group();
      head.position.set(x, 1.45, z);
      part(head, G.box, '#ccc', 0, -0.25, -0.1, 0.8, 0.5, 0.8, { mat: steel });
      for (const s of [-1, 1]) {
        part(head, G.cyl, '#333', s * 0.2, 0, 0.1, 0.14, 0.9, 0.14, { rx: Math.PI / 2, mat: dark });
        part(head, G.cyl, '#ff5050', s * 0.2, 0, 0.95, 0.16, 0.06, 0.16, { rx: Math.PI / 2, mat: add('#ff5050', 0.9) });
      }
      part(head, G.box, '#000', 0, -0.05, 0.31, 0.4, 0.12, 0.02, { mat: glow('#401010', '#ff5050') });
      g.add(head);
      const bolt = new THREE.Mesh(G.box, add('#ff5050', 1));
      bolt.scale.set(0.09, 0.09, 0.9);
      bolt.visible = false;
      g.add(bolt);
      return { head, bolt, k, target: drones[k % 2] };
    });
    // the hover tank: wedge-shaped, glowing blue underneath, a laser cannon on top, floating up and down as it patrols
    const tank = new THREE.Group();
    part(tank, G.box, '#2a2d35', 0, 0, 0, 1.8, 0.45, 2.8, { mat: dark });
    part(tank, G.box, '#2a2d35', 0, 0.45, -0.2, 1.4, 0.3, 1.8, { mat: dark });
    part(tank, G.box, '#2a2d35', 0, 0.1, 1.45, 1.6, 0.25, 0.4, { rx: -0.5, mat: dark });
    for (const s of [-1, 1]) part(tank, G.box, '#3fe0ff', s * 0.91, 0.18, 0, 0.03, 0.08, 2.4, { mat: add('#3fe0ff', 0.9) });
    const tTur = new THREE.Group();
    tTur.position.set(0, 0.75, -0.3);
    part(tTur, G.cyl, '#ccc', 0, 0, 0, 0.9, 0.3, 0.9, { mat: steel });
    part(tTur, G.cyl, '#333', 0, 0.15, 0.4, 0.16, 1.5, 0.16, { rx: Math.PI / 2, mat: dark });
    part(tTur, G.ball, '#ff5050', 0, 0.15, 1.95, 0.2, 0.2, 0.2, { mat: add('#ff5050', 0.95) });
    tank.add(tTur);
    const under = new THREE.Mesh(new THREE.PlaneGeometry(1.9, 2.9).rotateX(-Math.PI / 2), add('#3fe0ff', 0.6));
    under.position.y = -0.02;
    tank.add(under);
    const pool = new THREE.Mesh(new THREE.CircleGeometry(1.6, 24).rotateX(-Math.PI / 2), add('#3fe0ff', 0.25));
    g.add(tank, pool);
    g.userData.hoverTank = tank;
    // troopers: white armour, black helmets with a glowing red visor, two at the gate and two by the tower
    const troopers = [[-2.7, 6.4, 0], [2.7, 6.4, 0], [-1.9, -0.4, 0], [1.9, -0.4, 0]].map(([x, z, r], k) => {
      const p = figure('#e9edf2', '#e9edf2', null);
      part(p, G.ball, '#1c1f26', 0, 0.82, 0, 0.36, 0.38, 0.36, { mat: mat('#1c1f26', { metalness: 0.6, roughness: 0.3 }) });
      part(p, G.box, '#000', 0, 0.84, 0.15, 0.26, 0.07, 0.06, { mat: new THREE.MeshStandardMaterial({ color: '#ff8080', emissive: '#ff2020', emissiveIntensity: 1.5 }) });
      part(p, G.box, '#333', 0.12, 0.2, 0.2, 0.08, 0.08, 0.55, { rx: -0.6 });
      p.position.set(x, 0.15, z);
      p.rotation.y = r;
      g.add(p);
      return p;
    });
    // the Commander: black armour with red shoulders and a glowing visor, on a lit platform with a sign
    const commander = citizens.find(c => workType(c)?.id === 'laserbase');
    part(g, hex, '#888', 3.6, 0.15, 3.0, 1.8, 0.45, 1.8, { mat: dark });
    part(g, G.cyl, '#3fe0ff', 3.6, 0.6, 3.0, 1.85, 0.05, 1.85, { mat: add('#3fe0ff', 0.8) });
    const cmd = figure('#1c1f26', '#c98c5a', '#111');
    for (const s of [-1, 1]) part(cmd, G.ball, '#c8102e', s * 0.2, 0.55, 0, 0.18, 0.12, 0.2);
    part(cmd, G.box, '#000', 0, 0.8, 0.15, 0.3, 0.07, 0.06, { mat: new THREE.MeshStandardMaterial({ color: '#bff6ff', emissive: '#3fe0ff', emissiveIntensity: 1.5 }) });
    part(cmd, G.ball, '#ffd34f', -0.1, 0.42, 0.18, 0.08, 0.08, 0.03, { mat: glow('#ffd34f', '#ffcc33') });
    const cmdArm = arm(cmd, '#1c1f26');
    cmd.scale.setScalar(1.3);
    cmd.position.set(3.6, 0.65, 3.0);
    g.add(cmd);
    g.userData.commander = cmd;
    board(g, signTexture([commander ? 'COMMANDER' : 'COMMAND'], '#101820', '#3fe0ff'), 5.2, 0.15, 3.0, 1.5, 0.38, '#3a3f47');
    // a satellite dish and a power core by the back fence
    part(g, G.cyl, '#ccc', -5.0, 0.15, -6.0, 0.2, 1.6, 0.2, { mat: steel });
    const dish = new THREE.Group();
    dish.position.set(-5.0, 1.8, -6.0);
    part(dish, new THREE.SphereGeometry(0.9, 16, 8, 0, Math.PI * 2, 0, Math.PI / 3), '#e9edf2', 0, 0, 0, 1, 1, 1, { rx: -Math.PI / 2 - 0.6, mat: mat('#e9edf2', { side: THREE.DoubleSide }) });
    g.add(dish);
    part(g, hex, '#888', 4.8, 0.15, -6.0, 1.4, 0.5, 1.4, { mat: dark });
    const core = part(g, hex, '#3fe0ff', 4.8, 0.65, -6.0, 0.8, 1.6, 0.8, { mat: new THREE.MeshStandardMaterial({ color: '#bff6ff', emissive: '#3fe0ff', emissiveIntensity: 1.5, transparent: true, opacity: 0.85 }) });
    part(g, hex, '#888', 4.8, 2.25, -6.0, 1.0, 0.25, 1.0, { mat: dark });
    // the shield dome over everything
    const domeM = add('#3fe0ff', 0.06);
    domeM.side = THREE.DoubleSide;
    const dome = new THREE.Mesh(new THREE.SphereGeometry(8.6, 32, 12, 0, Math.PI * 2, 0, Math.PI / 2), domeM);
    dome.position.set(0, 0.15, -0.5);
    g.add(dome);
    const domeLines = new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.IcosahedronGeometry(8.6, 2)), new THREE.LineBasicMaterial({ color: '#3fe0ff', transparent: true, opacity: 0.12, blending: THREE.AdditiveBlending, depthWrite: false }));
    domeLines.position.copy(dome.position);
    g.add(domeLines);

    const tw = new THREE.Vector3(), mz = new THREE.Vector3();
    animations.push((t, dt, night) => {
      lineM.emissiveIntensity = Math.max(lineM.emissiveIntensity, 0.3 + Math.sin(t * 2) * 0.15);
      fenceM.opacity = 0.45 + night * 0.35 + Math.sin(t * 23) * 0.08;
      domeM.opacity = 0.045 + night * 0.05 + Math.sin(t * 1.3) * 0.015;
      domeLines.material.opacity = 0.08 + night * 0.12;
      core.material.emissiveIntensity = 1.2 + Math.sin(t * 5) * 0.5;
      core.rotation.y = t;
      dish.rotation.y = Math.sin(t * 0.3) * 1.2;
      drones.forEach((o, k) => {
        const a = t * 0.55 + k * Math.PI;
        o.d.position.set(Math.cos(a) * 4.6, 5.0 + Math.sin(t * 1.3 + k) * 0.5, -0.8 + Math.sin(a) * 3.8);
        o.d.rotation.y = -a;
        o.props.forEach((p, i) => { p.rotation.y = t * 40 + i; });
        o.hit = Math.max(0, o.hit - dt);
        o.light.emissiveIntensity = o.hit > 0 ? 6 : 1 + Math.sin(t * 6) * 0.5;
      });
      turrets.forEach(({ head, bolt, k, target }) => {
        tw.copy(target.d.position);
        g.localToWorld(tw);
        head.lookAt(tw);
        const cyc = (t + k * 0.45) % 1.8;
        if (cyc < 0.4) {
          const f = cyc / 0.4;
          mz.set(0, 0, 1.0).applyQuaternion(head.quaternion).add(head.position);
          bolt.position.lerpVectors(mz, target.d.position, f);
          bolt.quaternion.copy(head.quaternion);
          bolt.visible = true;
          if (f > 0.85) target.hit = 0.15;
        } else bolt.visible = false;
      });
      // the big cannon turns slowly, charges for two seconds and fires for one, every eight seconds
      cannon.rotation.y = t * 0.25;
      const c8 = t % 8, firing = c8 > 2 && c8 < 3;
      charge.scale.setScalar(c8 < 2 ? 0.2 + c8 * 0.25 : firing ? 0.75 : 0.25);
      charge.material.opacity = c8 < 3 ? 0.95 : 0.5;
      bigBeam.visible = bigGlow.visible = firing;
      if (firing) { const w = 1 + Math.sin(t * 60) * 0.15; bigBeam.scale.set(w, 1, w); bigGlow.material.opacity = 0.2 + Math.sin(t * 40) * 0.08; }
      // the hover tank glides back and forth in front of the tower
      const tx = -3.2 + Math.sin(t * 0.35) * 2.6;
      tank.position.set(tx, 0.75 + Math.sin(t * 2) * 0.1, 3.4);
      tank.rotation.y = Math.PI / 2 * Math.tanh(Math.cos(t * 0.35) * 6);
      tTur.rotation.y = Math.sin(t * 0.6) * 0.8;
      pool.position.set(tx, 0.17, 3.4);
      under.material.opacity = 0.45 + Math.sin(t * 8) * 0.1 + night * 0.3;
      troopers.forEach((p, k) => { p.rotation.y = (k < 2 ? 0 : Math.PI) + Math.sin(t * 0.5 + k * 2) * 0.35; });
      cmdArm.rotation.z = 2.6 + Math.sin(t * 0.8) * 0.05;
    });
  },
  airbase(g) {
    // runway: dark strip, centre dashes, white stripes at both ends
    part(g, G.box, '#5c6068', 0, 0.1, 1.2, 9.6, 0.06, 3.6);
    for (let i = 0; i < 5; i++) part(g, G.box, '#f2efe8', -3.2 + i * 1.6, 0.16, 1.2, 0.8, 0.02, 0.14);
    for (const x of [-4.4, 4.4]) for (let k = 0; k < 5; k++) part(g, G.box, '#f2efe8', x, 0.16, 0.2 + k * 0.5, 0.5, 0.02, 0.22);
    // smoke puffs, shared by everything that flies or fires
    // one instanced mesh for every puff, so 320 puffs cost a single draw
    const PUFFS = 320, puffMesh = new THREE.InstancedMesh(G.ball, new THREE.MeshBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0.6, depthWrite: false }), PUFFS);
    puffMesh.frustumCulled = false;
    g.add(puffMesh);
    const NONE = new THREE.Matrix4().makeScale(0, 0, 0);
    const puffs = [], pm = new THREE.Matrix4(), pq = new THREE.Quaternion(), pscl = new THREE.Vector3(), pcol = new THREE.Color();
    for (let i = 0; i < PUFFS; i++) { puffs.push({ pos: new THREE.Vector3(), life: 9, max: 1, size: 0 }); puffMesh.setMatrixAt(i, NONE); puffMesh.setColorAt(i, pcol.set('#fff')); }
    let puffI = 0;
    const puff = (pos, color, size, max, grow = 0.7) => {
      const i = puffI++ % PUFFS, q = puffs[i];
      q.life = 0; q.max = max; q.size = size; q.grow = grow;
      q.pos.copy(pos);
      puffMesh.setColorAt(i, pcol.set(color));
      puffMesh.instanceColor.needsUpdate = true;
    };

    // a flat part cut from an outline of (x, z) points, lying level, its top at y
    const slab = (group, pts, thick, color, y = 0, opt = {}) => {
      const geo = new THREE.ExtrudeGeometry(new THREE.Shape(pts.map(([x, z]) => new THREE.Vector2(x, z))),
        { depth: thick, bevelEnabled: !!opt.bevel, bevelThickness: thick * 0.4, bevelSize: opt.bevel || 0, bevelSegments: 1 }).rotateX(Math.PI / 2);
      const m = new THREE.Mesh(geo, opt.mat || mat(color));
      m.position.y = y;
      group.add(m);
      return m;
    };
    // an upright part (a tail fin) cut from an outline of (x, y) points, centred on z
    const fin = (group, pts, thick, color, z = 0, opt = {}) => {
      const geo = new THREE.ExtrudeGeometry(new THREE.Shape(pts.map(([x, y]) => new THREE.Vector2(x, y))), { depth: thick, bevelEnabled: false }).translate(0, 0, -thick / 2);
      const m = new THREE.Mesh(geo, opt.mat || mat(color));
      m.position.z = z;
      if (opt.rx) m.rotation.x = opt.rx;
      if (opt.ry) m.rotation.y = opt.ry;
      group.add(m);
      return m;
    };
    const mirror = pts => pts.map(([x, z]) => [x, -z]);
    const navLight = (group, color, x, y, z, r = 0.09) => part(group, G.ball, '#fff', x, y, z, r, r, r, { mat: new THREE.MeshStandardMaterial({ color: '#fff', emissive: color, emissiveIntensity: 2.5 }) });

    // a fighter jet model: pivot faces where it's going, bank rolls it, the model's nose points along +z.
    // A modern stealth-style fighter: a long pointed nose, a tinted bubble canopy with the pilot inside, side intakes,
    // swept wings with coloured tips and roundels, twin tails leaning outwards, missiles under the wings and twin afterburners
    const makeJet = (accent, body = '#9aa6b5') => {
      const pivot = new THREE.Group(), bank = new THREE.Group(), jet = new THREE.Group(), dark = '#5f6b7a', Y = 0.6;
      const bodyM = mat(body, { roughness: 0.55 });
      const fus = part(jet, new THREE.CylinderGeometry(0.25, 0.3, 2.7, 8).rotateZ(-Math.PI / 2), body, -0.3, Y, 0, 1, 0.8, 1.1, { mat: bodyM });
      part(jet, new THREE.ConeGeometry(0.25, 1.3, 8).rotateZ(-Math.PI / 2), body, 1.7, Y, 0, 1, 0.8, 1.1, { mat: bodyM });
      part(jet, G.cone, '#3a3f47', 2.28, Y, 0, 0.1, 0.14, 0.1, { rz: -Math.PI / 2 });                // pitot tip
      // intakes either side of the cockpit, with dark mouths
      for (const s of [-1, 1]) {
        part(jet, G.box, body, 0.2, Y - 0.24, s * 0.36, 1.2, 0.36, 0.22, { ry: -s * 0.08, mat: bodyM });
        part(jet, G.box, '#1b1d22', 0.81, Y - 0.2, s * 0.37, 0.04, 0.28, 0.18, { ry: -s * 0.08 });
      }
      part(jet, G.box, body, -0.6, Y + 0.12, 0, 1.6, 0.18, 0.42, { mat: bodyM });                  // spine
      // canopy and pilot
      part(jet, G.ball, '#fff', 0.95, Y + 0.24, 0, 0.2, 0.22, 0.2);
      part(jet, G.box, '#1b1d22', 1.03, Y + 0.25, 0, 0.04, 0.08, 0.14);
      part(jet, G.ball, '#7fb8e0', 0.9, Y + 0.2, 0, 1.15, 0.36, 0.36, { mat: new THREE.MeshStandardMaterial({ color: '#d9b45a', roughness: 0.05, metalness: 0.3, transparent: true, opacity: 0.55 }) });
      // swept wings, coloured tips, roundels
      const wing = [[0.5, 0.3], [-1.05, 0.3], [-1.3, 1.6], [-0.8, 1.6]];
      for (const s of [-1, 1]) {
        const pts = s > 0 ? wing : mirror(wing);
        slab(jet, pts, 0.06, dark, Y + 0.02, { mat: mat(dark, { roughness: 0.6 }) });
        slab(jet, s > 0 ? [[-0.72, 1.42], [-1.27, 1.42], [-1.3, 1.6], [-0.8, 1.6]] : mirror([[-0.72, 1.42], [-1.27, 1.42], [-1.3, 1.6], [-0.8, 1.6]]), 0.08, accent, Y + 0.03);
        part(jet, G.cyl, accent, -0.62, Y + 0.025, s * 0.95, 0.38, 0.012, 0.38);
        part(jet, G.cyl, '#fff', -0.62, Y + 0.03, s * 0.95, 0.18, 0.012, 0.18);
        navLight(jet, s > 0 ? '#20ff40' : '#ff2020', -1.05, Y, s * 1.62);
        // a missile under each wing on a pylon: white with a red nose
        for (const [mx, mz] of [[0.1, 0.72], [-0.15, 1.12]]) {
          part(jet, G.box, '#5f6b7a', mx - 0.45, Y - 0.1, s * mz, 0.5, 0.1, 0.04);
          part(jet, G.cyl, '#f4f4f2', mx, Y - 0.17, s * mz, 0.12, 0.9, 0.12, { rz: Math.PI / 2 });
          part(jet, G.cone, '#d81e1e', mx, Y - 0.17, s * mz, 0.12, 0.2, 0.12, { rz: -Math.PI / 2 });
          for (const r of [0, Math.PI / 2]) part(jet, G.box, '#9aa6b5', mx - 0.82, Y - 0.28, s * mz, 0.12, 0.22, 0.01, { rx: r });
        }
        // tail planes and twin tails leaning outwards, with coloured tips
        slab(jet, s > 0 ? [[-1.3, 0.25], [-1.95, 0.25], [-2.05, 0.9], [-1.75, 0.9]] : mirror([[-1.3, 0.25], [-1.95, 0.25], [-2.05, 0.9], [-1.75, 0.9]]), 0.05, dark, Y - 0.02);
        fin(jet, [[-0.95, 0], [-1.75, 0], [-1.95, 0.85], [-1.5, 0.85]], 0.05, body, s * 0.27, { rx: s * 0.35, mat: bodyM }).position.y = Y + 0.12;
        fin(jet, [[-1.42, 0.66], [-1.9, 0.66], [-1.95, 0.85], [-1.5, 0.85]], 0.07, accent, s * 0.27, { rx: s * 0.35 }).position.y = Y + 0.12;
      }
      navLight(jet, '#ffffff', -1.95, Y + 0.05, 0, 0.07);
      // twin engine nozzles, and their afterburner flames (fire.scale.y stretches both)
      for (const s of [-1, 1]) {
        part(jet, G.cyl, '#3a3a40', -1.55, Y, s * 0.15, 0.3, 0.38, 0.3, { rz: Math.PI / 2 });
        part(jet, G.cyl, '#ff9a3a', -1.94, Y, s * 0.15, 0.22, 0.01, 0.22, { rz: Math.PI / 2, mat: new THREE.MeshStandardMaterial({ color: '#ffb547', emissive: '#ff7a00', emissiveIntensity: 1.5 }) });
      }
      const fire = new THREE.Group();
      fire.position.set(-1.93, Y, 0);
      fire.rotation.z = Math.PI / 2;
      for (const s of [-1, 1]) {
        part(fire, G.cone, '#ffb547', 0, 0, s * 0.15, 0.26, 1.0, 0.26, { mat: new THREE.MeshStandardMaterial({ color: '#ffb547', emissive: '#ff6a00', emissiveIntensity: 2.4, transparent: true, opacity: 0.85 }) });
        part(fire, G.cone, '#fff', 0, 0, s * 0.15, 0.14, 0.65, 0.14, { mat: new THREE.MeshStandardMaterial({ color: '#fff', emissive: '#bfe4ff', emissiveIntensity: 3 }) });
        for (const d of [0.32, 0.55]) part(fire, G.ball, '#fff', 0, d, s * 0.15, 0.1, 0.12, 0.1, { mat: new THREE.MeshStandardMaterial({ color: '#fff', emissive: '#ffe2a8', emissiveIntensity: 3 }) });
      }
      jet.add(fire);
      // landing gear: struts and wheels
      const gear = new THREE.Group();
      for (const [x, z] of [[1.1, 0], [-0.55, -0.5], [-0.55, 0.5]]) {
        part(gear, G.box, '#444', x, 0.12, z, 0.06, 0.3, 0.06);
        part(gear, G.ball, '#1a1a1a', x, 0.09, z, 0.2, 0.2, 0.1);
      }
      jet.add(gear);
      jet.rotation.y = -Math.PI / 2;
      jet.scale.setScalar(1.35);
      jet.traverse(m => { if (m.isMesh) m.castShadow = false; });
      bank.add(jet); pivot.add(bank); g.add(pivot);
      return { pivot, bank, fire, gear };
    };
    const look = new THREE.Matrix4(), ahead = new THREE.Vector3(), upY = new THREE.Vector3(0, 1, 0), tmpV = new THREE.Vector3();
    const aim = (o, at, tan) => { o.pivot.position.copy(at); look.lookAt(ahead.copy(at).add(tan), at, upY); o.pivot.quaternion.setFromRotationMatrix(look); };

    // the runway jet: two laps around the whole city, lands, and is off again 3 seconds later (every 50 seconds)
    const CC = g.userData.cityCenter || new THREE.Vector3(0, 0, 30), C = new THREE.Vector3(CC.x, 19, CC.z), R = gridHalf * 0.8 / g.scale.x;
    const path = [[0.2, 0.16, 1.2], [3.2, 0.16, 1.2], [5.6, 1.4, 1.2], [7.6, 6, 1.2], [11, 11, 1.4], [18, 15, 2], [27, 16.5, 3]].map(p => new THREE.Vector3(...p));
    // the laps join up with the climb-out and the approach, whichever side of the base the city is on
    const th0 = Math.atan2(3 - C.z, 27 - C.x), th1raw = Math.atan2(2.5 - C.z, -27 - C.x);
    let th1 = th1raw; while (th1 < th0 + Math.PI * 2.5) th1 += Math.PI * 2;
    for (let th = th0 + 0.35; th <= th1 - 0.35; th += 0.4) path.push(new THREE.Vector3(C.x + Math.cos(th) * R, C.y + Math.sin(th * 2) * 2, C.z + Math.sin(th) * R));
    [[-27, 16.5, 2.5], [-17, 14.5, 1.6], [-10, 10, 1.2], [-6.8, 5, 1.2], [-4.6, 1.2, 1.2], [-2.4, 0.16, 1.2], [0.2, 0.16, 1.2]].forEach(p => path.push(new THREE.Vector3(...p)));
    const curve = new THREE.CatmullRomCurve3(path, false, 'centripetal');
    const solo = makeJet('#ff6f91');
    let lastHead = 0, roll = 0;
    // a second jet always parked beside the runway, engine glowing, so there's a jet here even while the other one flies
    const parked = makeJet('#4fc1e9');
    parked.pivot.position.set(-1.4, 0.1, -2.9);
    parked.pivot.rotation.y = Math.PI / 2 - 0.35;
    parked.fire.scale.y = 0.7;

    // the tank (Tiger II): patrols in front of the runway, its turret follows the jet, and it fires every 4 seconds
    const tank = new THREE.Group(), sand = '#b8a46a';
    for (const x of [-0.85, 0.85]) {
      part(tank, G.box, '#3a3a3a', x, 0, 0, 0.42, 0.55, 2.7);
      for (let k = 0; k < 5; k++) part(tank, G.cyl, '#5a5a52', x + Math.sign(x) * 0.22, 0.24, -1 + k * 0.5, 0.42, 0.06, 0.42, { rz: Math.PI / 2 });
    }
    part(tank, G.box, sand, 0, 0.3, -0.1, 1.65, 0.55, 2.3);
    part(tank, G.box, sand, 0, 0.42, 1.15, 1.65, 0.12, 0.55, { rx: -0.6 });
    part(tank, G.box, '#6f7a4a', -0.3, 0.86, -0.6, 0.6, 0.02, 0.9, { ry: 0.5 });
    part(tank, G.box, '#7a5a3a', 0.35, 0.86, 0.5, 0.5, 0.02, 0.7, { ry: -0.4 });
    const turret = new THREE.Group();
    part(turret, G.box, sand, 0, 0, -0.2, 1.2, 0.55, 1.6);
    part(turret, G.box, '#a89558', 0, 0.08, 0.6, 0.5, 0.4, 0.3);
    const gun = new THREE.Group();
    part(gun, G.cyl, sand, 0, 0, 0, 0.15, 2.3, 0.15, { rx: Math.PI / 2 });
    part(gun, G.box, '#3a3a3a', 0, -0.09, 2.3, 0.26, 0.18, 0.3);
    const flash = part(gun, G.ball, '#fff', 0, 0, 2.8, 0.7, 0.7, 1.1, { mat: new THREE.MeshStandardMaterial({ color: '#fff', emissive: '#ffb000', emissiveIntensity: 3 }) });
    flash.castShadow = false;
    gun.position.set(0, 0.28, 0.7);
    turret.add(gun);
    part(turret, G.cyl, '#8f7f4c', -0.3, 0.55, -0.4, 0.4, 0.12, 0.4);
    part(turret, G.ball, '#f2c9a0', -0.3, 0.8, -0.4, 0.28, 0.28, 0.28);
    part(turret, G.ball, '#4a5a3a', -0.3, 0.9, -0.4, 0.32, 0.18, 0.32);
    turret.position.y = 0.85;
    tank.add(turret);
    tank.position.set(0, 0.1, 4.6);
    g.add(tank);
    g.userData.jet = solo.pivot; g.userData.tank = tank;     // for the video tool (brand/promo.js)

    // the army: a squad marching up and down, and two guards saluting by the runway
    const soldier = (gun) => {
      const p = new THREE.Group();
      part(p, G.cyl, '#5e6b45', 0, 0, 0, 0.36, 0.6, 0.36);
      part(p, G.ball, '#f2c9a0', 0, 0.78, 0, 0.32, 0.32, 0.32);
      part(p, G.ball, '#4a5a3a', 0, 0.88, 0, 0.36, 0.2, 0.36);
      if (gun) part(p, G.box, '#333', 0.2, 0.25, 0, 0.06, 0.6, 0.06, { rx: 0.3 });
      g.add(p);
      return p;
    };
    const squad = [];
    for (let i = 0; i < 8; i++) squad.push(soldier(true));
    const guards = [-4.9, 4.9].map(x => {
      const p = soldier(false);
      const arm = new THREE.Group();
      part(arm, G.box, '#5e6b45', 0, 0, 0, 0.08, 0.42, 0.08);
      arm.position.set(0.18, 0.55, 0.05);
      p.add(arm);
      p.position.set(x, 0.1, 3.1);
      return { p, arm };
    });

    // the President of the base, if someone has that job: a podium with a sign, a flag, and a wave for everyone
    const president = citizens.find(c => workType(c)?.id === 'airbase' && /president/i.test(c.job));
    let presArm = null, flag = null;
    if (president) {
      part(g, G.box, '#26305c', 3.4, 0, -2.4, 1.3, 0.45, 1.1);
      part(g, G.box, '#8a5a3a', 3.4, 0.45, -1.95, 0.6, 0.5, 0.3);
      board(g, signTexture(['PRESIDENT'], '#26305c', '#fff8ee'), 3.4, 0.5, -1.78, 1.1, 0.34, '#ffd34f');
      const p = new THREE.Group();
      part(p, G.cyl, '#1c2747', 0, 0, 0, 0.4, 0.7, 0.4);
      part(p, G.box, '#e03a3a', 0, 0.35, 0.2, 0.08, 0.3, 0.04);
      part(p, G.ball, '#f2c9a0', 0, 0.88, 0, 0.36, 0.36, 0.36);
      part(p, G.ball, '#2a1a10', 0, 0.98, -0.04, 0.38, 0.2, 0.38);
      presArm = new THREE.Group();
      part(presArm, G.box, '#1c2747', 0, 0, 0, 0.09, 0.46, 0.09);
      presArm.position.set(0.22, 0.6, 0);
      p.add(presArm);
      p.position.set(3.4, 0.45, -2.5);
      g.add(p);
      g.userData.president = p;
      // the President's secret agent: black suit, dark glasses, an earpiece, and a laptop with code on the screen
      if (citizens.some(c => /secret agent|\bspy\b/i.test(c.job))) {
        const sp = figure('#16161a', '#c98c5a', '#111');
        part(sp, G.box, '#f4f4f2', 0, 0.38, 0.17, 0.1, 0.2, 0.02);
        part(sp, G.box, '#111', 0, 0.79, 0.14, 0.3, 0.07, 0.09);
        part(sp, G.box, '#d8dde3', -0.17, 0.55, 0.0, 0.02, 0.25, 0.02);
        part(sp, G.box, '#2a2c32', 0, 0.36, 0.3, 0.42, 0.03, 0.3);
        const scr = new THREE.MeshStandardMaterial({ color: '#0a1a0a', emissive: '#22ff66', emissiveIntensity: 0.8 });
        part(sp, G.box, '#000', 0, 0.39, 0.45, 0.42, 0.28, 0.02, { rx: -0.35, mat: scr });
        sp.scale.setScalar(1.1);
        sp.position.set(2.2, 0.1, -2.15);
        sp.rotation.y = 0.35;
        g.add(sp);
        g.userData.spy = sp;
        animations.push(t => {
          sp.rotation.y = 0.35 + Math.sin(t * 0.7) * 0.5 * (Math.sin(t * 0.23) > 0 ? 1 : 0);
          scr.emissiveIntensity = 0.6 + Math.abs(Math.sin(t * 17)) * 0.4;
        });
      }
      part(g, G.cyl, '#d8dde3', 4.6, 0, -2.6, 0.1, 3.4, 0.1);
      part(g, G.ball, '#ffd34f', 4.6, 3.45, -2.6, 0.18, 0.18, 0.18);
      flag = new THREE.Group();
      part(flag, G.box, '#ff6f91', 0.55, 0, 0, 1.1, 0.65, 0.04);
      part(flag, G.box, '#ffffff', 0.55, 0.22, 0.01, 1.1, 0.12, 0.04);
      flag.position.set(4.6, 2.6, -2.6);
      g.add(flag);
    }

    // the 5-star general, if someone holds that rank: peaked cap, five gold stars on the chest, a salute
    const general = citizens.find(c => workType(c)?.id === 'airbase' && /general/i.test(c.job));
    let genArm = null;
    if (general) {
      const p = figure('#3d4a2c', '#c98c5a', null);
      part(p, G.cyl, '#3d4a2c', 0, 0.9, 0, 0.4, 0.14, 0.4);
      part(p, G.box, '#1a1a1a', 0, 0.9, 0.17, 0.34, 0.04, 0.16);
      part(p, G.box, '#ffd34f', 0, 0.97, 0.2, 0.3, 0.05, 0.02);
      for (let k = 0; k < 5; k++) part(p, G.ball, '#ffd34f', -0.16 + k * 0.08, 0.45, 0.18, 0.07, 0.07, 0.04, { mat: glow('#ffd34f', '#ffcc33') });
      for (const s of [-1, 1]) part(p, G.box, '#ffd34f', s * 0.17, 0.56, 0, 0.12, 0.05, 0.22);
      for (let k = 0; k < 3; k++) part(p, G.box, ['#c8102e', '#1d4e89', '#3f9a3a'][k], -0.1 + k * 0.07, 0.36, 0.18, 0.06, 0.04, 0.02);
      genArm = arm(p, '#3d4a2c');
      p.scale.setScalar(1.15);
      p.position.set(5.5, 0.1, -2.4);
      g.add(p);
      g.userData.general = p;
      board(g, signTexture(['5-STAR GENERAL'], '#3d4a2c', '#ffd34f'), 6.75, 0.1, -2.4, 1.5, 0.38, '#ffd34f');
    }

    // a B-2 Spirit, if someone flies one: a dark flying wing that circles the whole city, high and slow
    let b2 = null;
    if (citizens.some(c => workType(c)?.id === 'airbase' && /b-?2|bomber|stealth/i.test(c.job))) {
      b2 = { pivot: new THREE.Group(), bank: new THREE.Group() };
      // one flying wing: straight swept leading edges, the zig-zag trailing edge, a smooth hump in the middle with the cockpit
      // windows, an engine hump either side with intakes on top and flat exhaust troughs behind
      const w = new THREE.Group(), skin = '#3b3e45', skinM = mat(skin, { roughness: 0.75 });
      const R = [[0, 1.15], [4.1, -1.55], [3.95, -1.95], [2.6, -2.75], [1.6, -2.0], [0.75, -2.75], [0, -2.3]];
      slab(w, [...R, ...R.slice(1, -1).reverse().map(([x, z]) => [-x, z])], 0.08, skin, 0.06, { bevel: 0.05, mat: skinM });
      part(w, G.ball, skin, 0, -0.04, -0.45, 1.5, 0.5, 3.1, { mat: skinM });
      for (const x of [-0.3, -0.1, 0.1, 0.3]) part(w, G.box, '#0d0e10', x, 0.13, 0.55, 0.17, 0.08, 0.16, { rx: -0.45, ry: -x * 0.6, mat: mat('#0d0e10', { roughness: 0.1, metalness: 0.4 }) });
      for (const s of [-1, 1]) {
        part(w, G.ball, skin, s * 0.95, -0.02, -0.5, 0.75, 0.36, 2.1, { mat: skinM });
        part(w, G.box, '#111', s * 0.95, 0.11, 0.05, 0.48, 0.05, 0.2, { ry: s * 0.12 });
        part(w, G.box, '#1b1d22', s * 0.95, 0.05, -1.4, 0.5, 0.03, 0.4);
        navLight(w, s > 0 ? '#20ff40' : '#ff2020', s * 4.0, 0.06, -1.75, 0.1);
      }
      w.scale.setScalar(1.5);
      w.traverse(m => { if (m.isMesh) m.castShadow = false; });
      b2.bank.add(w); b2.pivot.add(b2.bank); g.add(b2.pivot);
      g.userData.b2 = b2.pivot;
    }

    // a radar plane, if someone asked for one: a big four-engine plane with a spinning radar dish, circling to guard the base,
    // and a hangar to keep the planes in, with its captain at the door
    let awacs = null, dome = null, capArm = null;
    if (citizens.some(c => workType(c)?.id === 'airbase' && /radar/i.test(c.job))) {
      awacs = { pivot: new THREE.Group(), bank: new THREE.Group() };
      const a = new THREE.Group(), body = '#c9ced6', dk = '#7c8594';
      part(a, G.cyl, body, 0, 0, -3, 0.95, 6, 0.95, { rx: Math.PI / 2 });
      part(a, G.cone, body, 0, 0, 3, 0.95, 1.0, 0.95, { rx: Math.PI / 2 });
      part(a, G.cone, body, 0, 0, -3, 0.95, 1.3, 0.95, { rx: -Math.PI / 2 });
      part(a, G.box, '#3a4250', 0, 0.12, 3.25, 0.6, 0.18, 0.3);
      // swept wings with four engines hanging under them on pylons, a swept tail fin and tail planes
      const bodyM = mat(body, { roughness: 0.55 }), wingR = [[0.3, 1.25], [4.9, -0.9], [4.9, -1.35], [0.3, -0.55]];
      for (const s of [-1, 1]) {
        slab(a, s > 0 ? wingR : wingR.map(([x, z]) => [-x, z]), 0.1, body, -0.1, { mat: bodyM });
        for (const x of [1.75, 3.15]) {
          const zl = 1.25 - (x - 0.3) * (2.15 / 4.6);
          part(a, G.box, dk, s * x, -0.38, zl - 0.35, 0.07, 0.3, 0.6);
          part(a, G.cyl, dk, s * x, -0.5, zl - 0.95, 0.42, 1.2, 0.42, { rx: Math.PI / 2 });
          part(a, G.cyl, '#1b1d22', s * x, -0.5, zl + 0.25, 0.34, 0.03, 0.34, { rx: Math.PI / 2 });
          part(a, G.cone, '#3a3f47', s * x, -0.5, zl - 0.95, 0.3, 0.35, 0.3, { rx: -Math.PI / 2 });
        }
      }
      fin(a, [[2.5, 0.25], [3.9, 0.25], [4.25, 2.0], [3.65, 2.0]], 0.1, body, 0, { ry: Math.PI / 2, mat: bodyM });
      fin(a, [[3.45, 1.45], [4.16, 1.45], [4.25, 2.0], [3.65, 2.0]], 0.12, '#1d4e89', 0, { ry: Math.PI / 2 });
      const tailR = [[0.15, -2.95], [2.0, -3.95], [2.0, -4.25], [0.15, -3.75]];
      for (const s of [-1, 1]) slab(a, s > 0 ? tailR : tailR.map(([x, z]) => [-x, z]), 0.07, body, 0.32, { mat: bodyM });
      // cockpit windows
      for (const s of [-1, 1]) part(a, G.box, '#26313c', s * 0.28, 0.14, 3.15, 0.22, 0.14, 0.3, { ry: s * 0.4 });
      for (const z of [-0.9, -1.7]) part(a, G.box, dk, 0, 0.35, z, 0.12, 0.6, 0.12);
      for (const s of [-1, 1]) for (let k = 0; k < 8; k++) part(a, G.box, '#26313c', s * 0.47, 0.12, -2.2 + k * 0.6, 0.03, 0.12, 0.2);
      part(a, G.box, '#1d4e89', 0, -0.02, -0.5, 0.97, 0.08, 6.6);
      const beaconMat = new THREE.MeshStandardMaterial({ color: '#f00', emissive: '#ff0000', emissiveIntensity: 0 });
      const strobeMat = new THREE.MeshStandardMaterial({ color: '#fff', emissive: '#ffffff', emissiveIntensity: 0 });
      for (const y of [0.5, -0.5]) part(a, G.ball, '#f00', 0, y, 0.5, 0.18, 0.12, 0.18, { mat: beaconMat });
      for (const s of [-1, 1]) part(a, G.ball, '#fff', s * 4.85, -0.12, -1.12, 0.16, 0.16, 0.16, { mat: strobeMat });
      awacs.lights = { beaconMat, strobeMat };
      dome = new THREE.Group();
      part(dome, G.cyl, '#eef1f5', 0, -0.17, 0, 3.2, 0.34, 3.2);
      part(dome, G.cyl, '#1c2747', 0, -0.06, 0, 3.24, 0.12, 3.24);
      part(dome, G.box, '#1c2747', 0, 0.17, 0, 2.6, 0.03, 0.35);
      dome.position.set(0, 1.12, -1.3);
      a.add(dome);
      a.scale.setScalar(1.2);
      a.traverse(m => { if (m.isMesh) m.castShadow = false; });
      awacs.bank.add(a); awacs.pivot.add(awacs.bank); g.add(awacs.pivot);
      g.userData.awacs = awacs.pivot;
      // the hangar: a half-round shed behind the runway
      part(g, G.cyl, '#8f98a3', -4.2, 0, -8.4, 4.6, 3.4, 4.6, { rx: Math.PI / 2 });
      part(g, G.box, '#3a3f47', -4.2, 0, -5.03, 3.0, 1.75, 0.06);
      board(g, signTexture(['RADAR WING'], '#1c2747', '#ffffff'), -4.2, 1.8, -4.95, 2.0, 0.42, '#ffd34f');
      const rib = new THREE.TorusGeometry(2.33, 0.06, 4, 18, Math.PI);
      for (let k = 0; k < 5; k++) part(g, rib, '#6f7884', -4.2, 0, -8.2 + k * 0.82, 1, 1, 1);
      part(g, G.box, '#000', -4.2, 1.5, -5.0, 2.6, 0.1, 0.04, { mat: glow('#ffe8b0', '#fff2c0') });
      // a ground radar: a cabin with a rotating antenna on a mast
      part(g, G.box, '#8f98a3', -7.2, 0, -2.6, 1.2, 0.9, 1.0);
      part(g, G.box, '#000', -7.2, 0.35, -2.09, 0.6, 0.3, 0.03, { mat: glow('#7fd4f5', '#5fe0ff') });
      part(g, G.cyl, '#b9c0c9', -7.2, 0.9, -2.6, 0.16, 1.6, 0.16);
      const ant = new THREE.Group();
      part(ant, G.box, '#e9edf2', 0, 0, 0, 1.8, 0.55, 0.12);
      for (let k = 0; k < 4; k++) part(ant, G.box, '#8f98a3', -0.67 + k * 0.45, 0.02, 0.07, 0.04, 0.5, 0.02);
      ant.position.set(-7.2, 2.5, -2.6);
      g.add(ant);
      g.userData.groundRadar = ant;
      awacs.ant = ant;
      // recruits doing jumping jacks, and their drill sergeant
      const recruits = [];
      for (let k = 0; k < 4; k++) {
        const r = figure('#6f7a4a', ['#f2c9a0', '#8a5a3a', '#c98c5a', '#f7dcc0'][k], '#2a1a10');
        const arms = [-1, 1].map(s => arm(r, '#6f7a4a', s * 0.2));
        r.position.set(0.2 + k * 0.75, 0.1, -6.0);
        g.add(r);
        recruits.push({ r, arms, k });
      }
      const sarge = figure('#3d4a2c', '#8a5a3a', null);
      part(sarge, G.cyl, '#7a5a3a', 0, 0.9, 0, 0.62, 0.04, 0.62);
      part(sarge, G.cone, '#7a5a3a', 0, 0.92, 0, 0.36, 0.22, 0.36);
      sarge.position.set(1.3, 0.1, -4.6);
      sarge.rotation.y = Math.PI;
      g.add(sarge);
      awacs.recruits = recruits;
      const cap = figure('#3d4a2c', '#f2c9a0', null);
      part(cap, G.cyl, '#1c2747', 0, 0.9, 0, 0.4, 0.14, 0.4);
      part(cap, G.box, '#1a1a1a', 0, 0.9, 0.17, 0.34, 0.04, 0.16);
      capArm = arm(cap, '#3d4a2c');
      cap.position.set(-6.0, 0.1, -4.7);
      g.add(cap);
      g.userData.captain = cap;
    }
    // the general's staff car: an open jeep with two little flags on the front
    if (general) {
      const jeep = new THREE.Group(), olive = '#5e6b45';
      part(jeep, G.box, olive, 0, 0.25, 0, 1.0, 0.45, 1.9);
      part(jeep, G.box, olive, 0, 0.7, 0.45, 0.95, 0.04, 0.5, { rx: 0 });
      part(jeep, G.box, '#26313c', 0, 0.7, 0.2, 0.92, 0.4, 0.04);
      for (const x of [-0.25, 0.25]) part(jeep, G.box, '#3a3a3a', x, 0.7, -0.35, 0.32, 0.3, 0.3);
      part(jeep, G.cyl, '#1a1a1a', 0, 0.35, -1.0, 0.5, 0.18, 0.5, { rx: Math.PI / 2 });
      for (const x of [-0.5, 0.5]) for (const z of [-0.6, 0.6]) part(jeep, G.cyl, '#1a1a1a', x > 0 ? 0.62 : -0.42, 0.22, z, 0.44, 0.2, 0.44, { rz: Math.PI / 2 });
      for (const x of [-0.42, 0.42]) {
        part(jeep, G.cyl, '#d8dde3', x, 0.7, 0.9, 0.03, 0.55, 0.03);
        part(jeep, G.box, '#ffd34f', x + 0.13, 1.08, 0.9, 0.25, 0.16, 0.02);
      }
      for (const x of [-0.3, 0.3]) part(jeep, G.ball, '#fff', x, 0.45, 0.96, 0.16, 0.16, 0.05, { mat: glow('#fff6dc', '#fff2c0') });
      jeep.position.set(6.4, 0.1, -4.2);
      jeep.rotation.y = -Math.PI / 2;
      g.add(jeep);
      const aide = figure('#5e6b45', '#f2c9a0', '#7a3b2a');
      part(aide, G.box, '#8a5a3a', 0.12, 0.35, 0.2, 0.3, 0.4, 0.03, { rx: -0.3 });
      aide.position.set(4.7, 0.1, -3.2);
      g.add(aide);
    }
    // a windsock by the runway
    part(g, G.cyl, '#d8dde3', 5.9, 0, 0.4, 0.08, 2.6, 0.08);
    const sock = new THREE.Group();
    for (let k = 0; k < 4; k++) part(sock, G.cyl, k % 2 ? '#fff' : '#ff7a1a', 0, 0, 0.32 + k * 0.32, 0.4 - k * 0.06, 0.32, 0.4 - k * 0.06, { rx: Math.PI / 2 });
    sock.position.set(5.9, 2.5, 0.4);
    g.add(sock);
    const b2At = new THREE.Vector3(), b2Tan = new THREE.Vector3(), side = new THREE.Vector3(), trail = new THREE.Vector3();
    animations.push((t, dt) => {
      sock.rotation.y = 0.8 + Math.sin(t * 0.7) * 0.3;
      sock.rotation.x = 0.15 + Math.sin(t * 3.1) * 0.06;
      if (genArm) genArm.rotation.z = 2.6 + Math.sin(t * 0.8) * 0.05;
      if (capArm) capArm.rotation.z = Math.sin(t * 1.5 + 2) > 0 ? 2.6 : 0.15;
      if (b2) {
        const th = t * Math.PI * 2 / 80, R2 = (cityR + 15) / g.scale.x, CC = g.userData.cityCenter;
        b2At.set(CC.x + Math.cos(th) * R2, 34 + Math.sin(th * 3) * 1.5, CC.z + Math.sin(th) * R2);
        aim(b2, b2At, b2Tan.set(-Math.sin(th), 0, Math.cos(th)));
        b2.bank.rotation.z = 0.22;
        // four thin contrails behind the wing
        if (Math.random() < dt * 26) {
          side.set(b2Tan.z, 0, -b2Tan.x);
          const k = Math.random() < 0.5 ? -1.3 : 1.3;
          puff(trail.copy(b2At).addScaledVector(b2Tan, -2.5).addScaledVector(side, k), '#ffffff', 0.55, 2.6, 0.12);
        }
      }
      if (awacs) {
        const th = -t * Math.PI * 2 / 45, R3 = 15;
        b2At.set(Math.cos(th) * R3, 20 + Math.sin(th * 2) * 0.8, -1 + Math.sin(th) * R3);
        aim(awacs, b2At, b2Tan.set(Math.sin(th), 0, -Math.cos(th)));
        awacs.bank.rotation.z = -0.18;
        dome.rotation.y = t * 1.6;
        awacs.lights.beaconMat.emissiveIntensity = (t % 1.2) < 0.15 ? 3 : 0;
        awacs.lights.strobeMat.emissiveIntensity = (t % 0.9) < 0.06 ? 4 : 0;
        awacs.ant.rotation.y = t * 2.2;
        awacs.recruits.forEach(({ r, arms, k }) => {
          const j = Math.abs(Math.sin(t * 4 + k * 0.3));
          r.position.y = 0.1 + j * 0.25;
          arms.forEach((a, i) => { a.rotation.z = (i ? 1 : -1) * (0.3 + j * 2.6); });
        });
        if (Math.random() < dt * 14) {
          side.set(b2Tan.z, 0, -b2Tan.x);
          const k = Math.random() < 0.5 ? -2.4 : 2.4;
          puff(trail.copy(b2At).addScaledVector(b2Tan, -1.5).addScaledVector(side, k).setY(b2At.y - 0.4), '#ffffff', 0.35, 1.8, 0.1);
        }
      }
    });
    animations.push((t, dt, night) => {
      // runway jet
      const p = (t % 50) / 50, f = p < 0.06 ? 0 : (p - 0.06) / 0.94, u = f * 0.5 + f * f * (3 - 2 * f) * 0.5;
      const at = curve.getPointAt(u), tan = curve.getTangentAt(Math.min(u, 0.999));
      aim(solo, at, tan);
      const head = Math.atan2(tan.x, tan.z);
      let turn = head - lastHead; turn = Math.atan2(Math.sin(turn), Math.cos(turn));
      lastHead = head;
      roll += (Math.max(-0.8, Math.min(0.8, -turn / Math.max(dt, 0.001) * 0.9)) - roll) * Math.min(1, dt * 3);
      solo.bank.rotation.z = roll;
      solo.gear.visible = at.y < 3;
      solo.fire.visible = f > 0 && f < 0.98;
      solo.fire.scale.y = 1.4 + Math.sin(t * 40) * 0.3;
      parked.fire.scale.y = 0.6 + Math.sin(t * 25) * 0.15;
      if (at.y > 0.6 && Math.random() < dt * 18) puff(tmpV.copy(at).addScaledVector(tan, -2.6), '#ffffff', 0.35, 2.2);

      // tank: drive back and forth, turn at the ends, aim at the lead jet
      const tx = Math.sin(t * 0.32) * 3.6, vx = Math.cos(t * 0.32);
      tank.position.x = tx;
      const want = vx > 0 ? Math.PI / 2 : -Math.PI / 2;
      tank.rotation.y += (want - tank.rotation.y) * Math.min(1, dt * 2.5);
      const d = tmpV.copy(solo.pivot.position).sub(tank.position);
      turret.rotation.y = Math.atan2(d.x, d.z) - tank.rotation.y;
      gun.rotation.x = -Math.min(0.5, Math.atan2(d.y, Math.hypot(d.x, d.z)));
      const fp = t % 4, kick = Math.exp(-fp * 7);
      gun.position.z = 0.7 - kick * 0.4;
      flash.visible = fp < 0.1;
      if (fp < dt * 1.5) {
        const yaw = turret.rotation.y + tank.rotation.y;
        for (let k = 0; k < 4; k++) puff(tmpV.set(tank.position.x + Math.sin(yaw) * (3.4 + k * 0.4), 1.5 + k * 0.25, tank.position.z + Math.cos(yaw) * (3.4 + k * 0.4)), '#d8d4cc', 0.6, 1.6);
      }

      // soldiers: two rows of four marching in step, turning at each end; guards salute
      const sp = (t * 0.22) % 2, dir = sp < 1 ? 1 : -1, sx = sp < 1 ? -3.6 + sp * 7.2 : 3.6 - (sp - 1) * 7.2;
      squad.forEach((m, i) => {
        const col = i % 4, row = Math.floor(i / 4);
        m.position.set(sx - dir * col * 0.75, 0.1 + Math.abs(Math.sin(t * 8)) * 0.08, 6.5 + row * 0.7);
        m.rotation.y = dir > 0 ? Math.PI / 2 : -Math.PI / 2;
      });
      guards.forEach(({ p, arm }, i) => {
        p.rotation.y = 0;
        arm.rotation.z = Math.sin(t * 1.5 + i) > 0 ? 2.6 : 0.15;
      });
      if (presArm) presArm.rotation.z = 2.4 + Math.sin(t * 6) * 0.4;
      if (flag) { flag.rotation.y = Math.sin(t * 2.2) * 0.3; flag.rotation.x = Math.sin(t * 3.1) * 0.05; }
      // puffs
      puffs.forEach((q, i) => {
        if (q.life > q.max) { if (q.life < 50) { q.life = 99; puffMesh.setMatrixAt(i, NONE); } return; }
        q.life += dt;
        const k = q.life / q.max, sz = (q.size + q.life * q.grow) * (1 - k * k);
        puffMesh.setMatrixAt(i, pm.compose(q.pos, pq, pscl.setScalar(Math.max(0, sz))));
      });
      puffMesh.instanceMatrix.needsUpdate = true;

    });
  },
  workshop(g) {
    // a brick workshop with three gables to the front and a gear turning on the middle one, the big door rolled up
    // and the lights on inside, a forklift bringing crates out, a carpenter hammering at a bench, a timber shed and a smoking chimney
    const brick = '#b5563c', trim = '#e8dcc6', roof = '#4b4f57', win = glow('#ffe2a8', '#ffcf70');
    part(g, G.box, '#8f8a80', 0, 0, -1, 9.6, 0.3, 5.6);
    part(g, G.box, brick, 0, 0.3, -1, 9, 3.4, 5);
    for (const x of [-3, 0, 3]) {
      part(g, G.prism, brick, x, 3.7, -1, 5.0, 1.3, 3 / 1.155, { ry: Math.PI / 2 });
      for (const s of [-1, 1]) part(g, G.box, roof, x + s * 0.75, 4.3, -1, 2.15, 0.12, 5.4, { rz: -s * 0.714 });
      part(g, G.box, '#fff', x + 0.78, 4.4, -1, 1.3, 0.04, 4.2, { rz: -0.714, mat: glow('#bfe7fb', '#ffe0a0') });
    }
    part(g, G.box, trim, 0, 3.62, -1, 9.1, 0.12, 5.1);
    // the round windows in the outer gables, and the gear on the middle one
    for (const x of [-3, 3]) part(g, G.cyl, '#fff', x, 4.2, 1.5, 0.7, 0.06, 0.7, { rx: Math.PI / 2, mat: win });
    const gold = mat('#d9b23a', { metalness: 0.6, roughness: 0.35 });
    const gear = new THREE.Group();
    part(gear, G.cyl, '#d9b23a', 0, 0, 0, 0.8, 0.1, 0.8, { rx: Math.PI / 2, mat: gold });
    for (let k = 0; k < 8; k++) {
      const a = k / 8 * Math.PI * 2;
      part(gear, G.box, '#d9b23a', Math.cos(a) * 0.46, Math.sin(a) * 0.46 - 0.09, 0.05, 0.18, 0.18, 0.1, { rz: a, mat: gold });
    }
    part(gear, G.cyl, '#3a3030', 0, 0, 0.02, 0.25, 0.12, 0.25, { rx: Math.PI / 2 });
    gear.position.set(0, 4.22, 1.52);
    g.add(gear);
    // the big door, rolled up, with the lights on inside
    part(g, G.box, '#2a2622', 0, 0.3, 1.51, 3, 2.7, 0.05);
    part(g, G.box, '#fff', 0, 2.55, 1.45, 2.6, 0.12, 0.05, { mat: glow('#ffe2a0', '#ffd27a') });
    part(g, G.cyl, '#6b6f78', 1.65, 3.05, 1.62, 0.32, 3.3, 0.32, { rz: Math.PI / 2 });
    for (const x of [-1.6, 1.6]) part(g, G.box, trim, x, 0.3, 1.55, 0.18, 2.75, 0.1);
    for (const x of [-3.2, 3.2]) {
      part(g, G.box, '#fff', x, 1.1, 1.51, 1.3, 1.3, 0.06, { mat: win });
      part(g, G.box, trim, x, 1.0, 1.56, 1.5, 0.12, 0.14);
      part(g, G.box, trim, x, 1.1, 1.53, 0.08, 1.3, 0.08);
    }
    // the chimney, smoking
    part(g, G.box, brick, 3.6, 3.7, -3.0, 0.8, 3.2, 0.8);
    part(g, G.box, '#3a3030', 3.6, 6.9, -3.0, 0.95, 0.2, 0.95);
    chimneySmoke(g, 3.6, 7.2, -3.0);
    // the timber shed on the left, stacked with planks
    for (const x of [-5.3, -7.5]) for (const z of [-3.2, 0.8]) part(g, G.box, '#6b4a35', x, 0, z, 0.18, x < -6 ? 2.2 : 2.7, 0.18);
    part(g, G.box, roof, -6.4, 2.45, -1.2, 2.9, 0.12, 4.7, { rz: -0.2 });
    for (let k = 0; k < 6; k++) part(g, G.box, k % 2 ? '#d9b27c' : '#c99f68', -6.4, 0.05 + k * 0.2, -1.2, 1.7, 0.18, 3.8);
    // the forklift, bringing a crate out of the door and going back for another
    const lift = new THREE.Group();
    part(lift, G.box, '#f2b632', 0, 0.2, -0.2, 0.9, 0.55, 1.2);
    part(lift, G.box, '#3a3a40', 0, 0.75, -0.55, 0.9, 0.35, 0.4);
    for (const x of [-0.4, 0.4]) for (const z of [-0.6, 0.15]) part(lift, G.box, '#3a3a40', x, 0.75, z, 0.06, 0.9, 0.06);
    part(lift, G.box, '#f2b632', 0, 1.65, -0.22, 0.9, 0.06, 0.85);
    for (const x of [-0.42, 0.42]) for (const z of [-0.6, 0.3]) part(lift, G.cyl, '#1a1a1a', x > 0 ? 0.5 : -0.34, 0.15, z, 0.32, 0.16, 0.32, { rz: Math.PI / 2 });
    for (const x of [-0.3, 0.3]) part(lift, G.box, '#3a3a40', x, 0.05, 0.45, 0.08, 1.7, 0.08);
    const forks = new THREE.Group();
    for (const x of [-0.22, 0.22]) part(forks, G.box, '#3a3a40', x, 0, 0.35, 0.1, 0.04, 0.7);
    const crate = part(forks, G.box, '#c98b4a', 0, 0.05, 0.4, 0.75, 0.6, 0.7);
    forks.position.set(0, 0.25, 0.5);
    lift.add(forks);
    const driver = figure('#3b6ea5');
    driver.scale.setScalar(0.8);
    driver.position.set(0, 0.55, -0.2);
    lift.add(driver);
    lift.position.set(0, 0, 2.0);
    g.add(lift);
    // a carpenter hammering at a bench, with a vice and a saw
    part(g, G.box, '#8a6240', 3.2, 0.8, 3.6, 2.2, 0.12, 0.9);
    for (const x of [2.2, 4.2]) for (const z of [3.25, 3.95]) part(g, G.box, '#6b4a35', x, 0, z, 0.1, 0.8, 0.1);
    part(g, G.box, '#c99f68', 3.4, 0.92, 3.6, 1.2, 0.08, 0.3);
    part(g, G.box, '#555b66', 2.4, 0.92, 3.5, 0.3, 0.25, 0.3);
    part(g, G.cyl, '#c9cdd2', 4.0, 1.2, 3.6, 0.55, 0.03, 0.55, { rx: Math.PI / 2, mat: mat('#c9cdd2', { metalness: 0.7, roughness: 0.3 }) });
    const carp = figure('#c4572f', '#d9a77c', '#6b4a35');
    part(carp, G.box, '#f2b632', 0, 0.92, 0, 0.36, 0.1, 0.36);
    carp.position.set(3.3, 0, 4.4);
    carp.rotation.y = Math.PI;
    g.add(carp);
    const hammer = arm(carp, '#c4572f');
    part(hammer, G.box, '#6b4a35', 0, 0.38, 0.0, 0.05, 0.05, 0.32);
    part(hammer, G.box, '#555', 0, 0.36, 0.16, 0.16, 0.12, 0.1);
    // crates, barrels and the sign out front
    for (const [x, y, z, ry] of [[5.4, 0, 2.4, 0.2], [5.4, 0.85, 2.4, 0.6], [6.3, 0, 2.9, -0.3], [5.6, 0, 0.6, 0]]) part(g, G.box, '#c98b4a', x, y, z, 0.85, 0.85, 0.85, { ry });
    for (const [x, z] of [[-3.4, 2.2], [-4.0, 2.7]]) part(g, G.cyl, '#3d6fa8', x, 0, z, 0.6, 0.9, 0.6);
    for (const x of [-4.6, -2.6]) part(g, G.box, '#5b4636', x, 0, 4.6, 0.12, 1.1, 0.12);
    board(g, signTexture(['WORKSHOP'], '#3b2a20', '#ffd34f'), -3.6, 1.0, 4.6, 2.4, 0.7, '#5b4636');
    animations.push(t => {
      gear.rotation.z = t * 0.8;
      hammer.rotation.x = 1.0 + 1.2 * Math.abs(Math.sin(t * 4));
      // out of the door with a crate, put it down, and back in for the next one (every 12 seconds)
      const p = (t % 12) / 12, out = 0.5 - Math.cos(p * Math.PI * 2) * 0.5;
      lift.position.z = 1.4 + out * 1.9;
      crate.visible = p < 0.5;
      forks.position.y = 0.25 + (p < 0.45 ? 0.3 : 0);
    });
  },
};

const buildPick = [];   // building parts that can be clicked
const buildings = {};   // type id -> { pos, label }
// the middle of each building's footprint (x, z), measured from where its builder starts drawing
const FOOTPRINT_MID = { stadium: [0.1, 0.1], rink: [-0.2, 0.55], carmeet: citizens.some(c => workType(c)?.id === 'carmeet' && /mechanic/i.test(c.job)) ? [0.4, -3.1] : [-0.85, 0], press: [0, 0.2], airbase: [1, -0.5], farm: [2.1, 0.1],
  hospital: [0, 1.15], castle: [0, 2.55], stage: [0, 1.7], townhall: [0.7, 1.65], workshop: [-0.5, 0.45], police: [2.1, 0.7],
  tech: [0.65, 1.2], rocket: [-0.25, 0.35] };
JOB_TYPES.forEach(type => {
  if (!isActive(type.id)) return;
  // each workplace stands in its own district block, facing the street that leads to the town square
  const spot = DISTRICTS[type.id] ? { i: DISTRICTS[type.id][0], j: DISTRICTS[type.id][1] } : OUTSKIRTS[type.id] != null ? outskirt(type.id) : null;
  if (!spot) return;
  const f = spot.j > RINGS ? new THREE.Vector3(0, 0, -1) : facing(spot.i, spot.j);
  const g = new THREE.Group();
  g.rotation.y = Math.atan2(f.x, f.z);
  const s = Math.min(type.id === 'airbase' ? 1.15 : 1.5, 1.25 + Math.min(jobCount[type.id] || 0, 30) / 60);     // busier buildings grow a little
  // the middle of what gets built, in the building's own frame, so it stands in the middle of its block
  const [mx, mz] = FOOTPRINT_MID[type.id] || [0, 0];
  const mid = new THREE.Vector3(mx, 0, mz).multiplyScalar(s).applyAxisAngle(new THREE.Vector3(0, 1, 0), g.rotation.y);
  g.position.copy(blockAt(spot.i, spot.j)).sub(mid);
  g.position.y = 0.125;
  g.scale.setScalar(s);
  g.updateMatrixWorld(true);
  g.userData.cityCenter = g.worldToLocal(new THREE.Vector3(0, 0, 0));        // where the fountain is, seen from inside this building
  BUILDERS[type.id](g, type);
  scene.add(g);
  const door = g.position.clone().addScaledVector(f, BLOCK / 2 + 1);
  g.traverse(m => { if (m.isMesh) { m.userData.building = type.id; buildPick.push(m); } });
  buildings[type.id] = { pos: blockAt(spot.i, spot.j), face: f, group: g, door, type, top: (type.id === 'tower' ? 15 : type.id === 'dragon' ? 9 : 8) * s };
});

// ---------- citizen houses (instanced so thousands stay fast) ----------
const SIZES = [null,
  { w: 1.7, h: 1.2, d: 1.5, rh: 0.8 },
  { w: 2.2, h: 1.5, d: 1.8, rh: 1.0 },
  { w: 2.4, h: 2.0, d: 2.0, rh: 1.1, wing: true },
  { w: 2.8, h: 2.7, d: 2.3, rh: 1.3, wing: true },
];
const cap = Math.max(N, 1);
const white = new THREE.MeshStandardMaterial({ color: '#fff', roughness: 0.85, flatShading: true });
const inst = geo => { const m = new THREE.InstancedMesh(geo, white, cap); m.castShadow = m.receiveShadow = true; m.count = N; scene.add(m); return m; };
const H = {
  body: inst(G.box), roof: inst(G.prism), wing: inst(G.box), wingRoof: inst(G.prism), chimney: inst(G.box),
  door: new THREE.InstancedMesh(G.box, mat('#6b4a35'), cap),
  win: new THREE.InstancedMesh(G.box, glow('#3d4a5c'), cap),
};
H.door.count = H.win.count = N;
scene.add(H.door, H.win);
// shop signs for citizens who added a business
H.signPost = inst(G.box);
H.signBoard = new THREE.InstancedMesh(G.box, glow('#ffffff', '#ffe2a8'), cap);
H.signBoard.count = N;
H.signBoard.castShadow = true;
scene.add(H.signBoard);
const SIGN_COLORS = ['#ff6f91', '#4fc1e9', '#8cd17d', '#b48ef0', '#ff8a5b', '#5bd1b5'];

const M = new THREE.Matrix4(), L = new THREE.Matrix4(), OUT = new THREE.Matrix4(), ZERO = new THREE.Matrix4().makeScale(0, 0, 0);
const q = new THREE.Quaternion(), v = new THREE.Vector3(), sc = new THREE.Vector3(), up = new THREE.Vector3(0, 1, 0);
const col = new THREE.Color();
function setPart(mesh, i, ox, oy, oz, sx, sy, sz, color) {
  L.compose(v.set(ox, oy, oz), q.identity(), sc.set(sx, sy, sz));
  OUT.multiplyMatrices(M, L);
  mesh.setMatrixAt(i, OUT);
  if (color) mesh.setColorAt(i, col.set(color));
}

const homeSigns = [];
citizens.forEach((c, i) => {
  const lot = lots[c.home], r = rng(hash(c.name));
  const lv = levelOf(c), S = SIZES[lv];
  const rot = lot.rot;                 // the front door faces the street
  c._i = i; c._lv = lv; c._rot = rot;
  c._pos = new THREE.Vector3(lot.x, 0.125, lot.z);
  c._top = S.h + S.rh + 0.6;
  c._wall = pickFrom(WALLS, r);
  c._roof = pickFrom(ROOFS, r);
  M.compose(c._pos, q.setFromAxisAngle(up, rot), sc.set(1, 1, 1));
  setPart(H.body, i, 0, 0, 0, S.w, S.h, S.d, c._wall);
  setPart(H.roof, i, 0, S.h, 0, S.w * 1.1, S.rh, S.d / 1.15 * 1.12, c._roof);
  setPart(H.chimney, i, -S.w * 0.28, S.h, -S.d * 0.18, 0.28, S.rh * 0.95, 0.28, '#7a5a48');
  setPart(H.door, i, S.w * 0.22, 0, S.d / 2, 0.38, Math.min(0.85, S.h * 0.65), 0.06);
  setPart(H.win, i, -S.w * 0.18, S.h * 0.4, S.d / 2, S.w * 0.28, S.h * 0.28, 0.06);
  if (c.business && c.plot == null) {
    const sx = -S.w * 0.5 - 0.15, sz = S.d / 2 + 0.55;
    setPart(H.signPost, i, sx, 0, sz, 0.1, 1.5, 0.1, '#5a3a2a');
    setPart(H.signBoard, i, sx, 1.15, sz, 1.1, 0.55, 0.1, c.featured ? '#ffb547' : SIGN_COLORS[hash(c.business) % SIGN_COLORS.length]);
    if (homeSigns.length < 300) homeSigns.push({ c, rot, sx, sz });
  } else {
    H.signPost.setMatrixAt(i, ZERO); H.signBoard.setMatrixAt(i, ZERO);
    H.signPost.setColorAt(i, col.set('#fff')); H.signBoard.setColorAt(i, col.set('#fff'));
  }
  if (S.wing) {
    const wh = S.h * 0.62;
    setPart(H.wing, i, S.w / 2 + 0.5, 0, 0.15, 1.1, wh, S.d * 0.8, c._wall);
    setPart(H.wingRoof, i, S.w / 2 + 0.5, wh, 0.15, 1.2, S.rh * 0.7, S.d * 0.8 / 1.15 * 1.12, c._roof);
  } else {
    H.wing.setMatrixAt(i, ZERO); H.wingRoof.setMatrixAt(i, ZERO);
    H.wing.setColorAt(i, col.set('#fff')); H.wingRoof.setColorAt(i, col.set('#fff'));
  }
});
const pickable = [H.body, H.roof, H.wing, H.wingRoof, H.signBoard];

// ---------- the town square: 24 shop plots around the fountain ----------
// a board with writing on it. Drawn again once the font has loaded.
function signTexture(lines, bg, fg) {
  const cv = document.createElement('canvas');
  cv.width = 512; cv.height = 160;
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  const draw = () => {
    const x = cv.getContext('2d');
    x.fillStyle = bg; x.fillRect(0, 0, 512, 160);
    x.strokeStyle = fg; x.globalAlpha = 0.35; x.lineWidth = 8; x.strokeRect(10, 10, 492, 140); x.globalAlpha = 1;
    x.fillStyle = fg; x.textAlign = 'center'; x.textBaseline = 'middle';
    const fit = (list, max) => {
      let size = max;
      do { x.font = `700 ${size}px Fredoka, Inter, sans-serif`; size -= 2; } while (size > 24 && list.some(l => x.measureText(l).width > 460));
      return size + 2;
    };
    let list = lines, size = fit(list, list.length > 1 ? 58 : 96);
    if (list.length === 1 && size < 60 && list[0].includes(' ')) {       // long name: two lines
      const words = list[0].split(' '), half = list[0].length / 2;
      let first = words.shift();
      while (words.length > 1 && (first + ' ' + words[0]).length <= half + 4) first += ' ' + words.shift();
      list = [first, words.join(' ')];
      size = fit(list, 58);
    }
    list.forEach((l, i) => x.fillText(l, 256, 84 + (i - (list.length - 1) / 2) * size * 1.08, 470));
    tex.needsUpdate = true;
  };
  draw();
  signTextures.push(draw);
  return tex;
}
function board(group, tex, x, y, z, w, h, frame) {
  part(group, G.box, frame, x, y, z, w + 0.16, h + 0.16, 0.14);
  const m = new THREE.MeshBasicMaterial({ map: tex, toneMapped: false });     // readable at night too
  const planes = [1, -1].map(side => {
    const p = new THREE.Mesh(new THREE.PlaneGeometry(w, h), m);
    p.position.set(x, y + (h + 0.16) / 2, z + side * 0.08);
    if (side < 0) p.rotation.y = Math.PI;
    group.add(p);
    return p;
  });
  return planes;
}
// extras on a shop's roof, set with "look" in data.js
function shopLook(g, look) {
  if (look === 'radar') {               // a weather station: doppler radar dome on a mast
    part(g, G.cyl, '#d8dde3', 0.9, 2.3, -1.2, 0.3, 1.9, 0.3);
    part(g, G.cyl, '#b9c0c9', 0.9, 4.1, -1.2, 0.9, 0.15, 0.9);
    part(g, G.ball, '#f4f6f8', 0.9, 4.55, -1.2, 1.4, 1.4, 1.4, { mat: mat('#f4f6f8', { flatShading: true, roughness: 0.5 }) });
    const lamp = part(g, G.ball, '#f00', 0.9, 5.25, -1.2, 0.2, 0.2, 0.2, { mat: glow('#ff4040', '#ff0000') });
    animations.push(t => { lamp.material.emissiveIntensity = Math.sin(t * 3) > 0.5 ? 2 : 0.1; });
  } else if (look === 'rocket') {       // a space agency: a little rocket on the roof that hops every 30 seconds
    const r = new THREE.Group();
    part(r, G.cyl, '#f2f2f2', 0, 0, 0, 0.6, 1.8, 0.6);
    part(r, G.cone, '#3f5f8f', 0, 1.8, 0, 0.6, 0.8, 0.6);
    part(r, G.ball, '#ffd36b', 0, 1.25, 0.28, 0.25, 0.25, 0.12, { mat: glow('#ffd36b', '#ffc400') });
    for (let i = 0; i < 3; i++) part(r, G.box, '#3f5f8f', Math.cos(i * 2.09) * 0.35, 0, Math.sin(i * 2.09) * 0.35, 0.06, 0.6, 0.35, { ry: -i * 2.09 });
    const flame = part(r, G.cone, '#ffb547', 0, 0, 0, 0.4, 0.6, 0.4, { mat: glow('#ffb547', '#ff7a00'), rx: Math.PI });
    r.position.set(-0.9, 2.3, -1.2);
    r.scale.setScalar(1.5);
    g.add(r);
    animations.push(t => {
      const p = (t % 30) / 30, hop = p > 0.9 ? Math.sin((p - 0.9) / 0.1 * Math.PI) * 3 : 0;
      r.position.y = 2.3 + hop;
      flame.visible = hop > 0.05;
      flame.material.emissiveIntensity = 2;
    });
  }
}
// a grand piano on a shop's roof (set "piano": true in data.js), with the owner playing and glowing notes and stars floating up
function shopPiano(g, c) {
  const pg = new THREE.Group(), black = mat('#141418', { roughness: 0.25, metalness: 0.2 });
  part(pg, G.box, '#141418', 0, 0.45, 0, 0.95, 0.3, 1.2, { mat: black });
  part(pg, G.cyl, '#141418', 0.12, 0.45, -0.55, 0.75, 0.3, 0.7, { mat: black });
  part(pg, G.box, '#141418', -0.05, 0.75, -0.15, 0.9, 0.03, 1.15, { rx: 0.55, mat: black });
  for (const [x, z] of [[-0.38, 0.5], [0.38, 0.5], [0.1, -0.7]]) part(pg, G.cyl, '#141418', x, 0, z, 0.09, 0.45, 0.09, { mat: black });
  part(pg, G.box, '#f8f6ee', 0, 0.62, 0.68, 0.9, 0.05, 0.18);
  for (let i = 0; i < 7; i++) if (i !== 2 && i !== 6) part(pg, G.box, '#111', -0.36 + i * 0.12, 0.66, 0.65, 0.05, 0.03, 0.1);
  part(pg, G.box, '#5a3a22', 0, 0, 1.05, 0.6, 0.38, 0.3);
  const player = figure('#3f5f8f', '#c98c5a', '#2a1a10');
  player.position.set(0, 0.38, 1.05);
  player.rotation.y = Math.PI;
  pg.add(player);
  const hands = [-1, 1].map(s => { const a = arm(player, '#3f5f8f', s * 0.17); a.rotation.x = 1.3; return a; });
  pg.position.set(0.85, 4.05, -0.85);
  pg.rotation.y = Math.PI / 2;
  pg.scale.setScalar(0.95);
  g.add(pg);
  // the piano sits on a round stage above the sign, like a little planet with a glowing ring
  part(g, G.cyl, '#3f5f8f', 0.85, 2.55, -0.85, 0.5, 1.4, 0.5);
  part(g, G.cyl, '#26305c', 0.85, 3.85, -0.85, 2.0, 0.2, 2.0);
  const ringM = glow('#9fd8ff', '#5fc8ff');
  part(g, new THREE.TorusGeometry(1.0, 0.05, 6, 32).rotateX(Math.PI / 2), '#9fd8ff', 0.85, 3.95, -0.85, 1, 1, 1, { mat: ringM });
  for (let i = 0; i < 8; i++) part(g, G.ball, '#fff', 0.85 + Math.cos(i * 0.785) * 1.0, 3.95, -0.85 + Math.sin(i * 0.785) * 1.0, 0.1, 0.1, 0.1, { mat: glow('#ffffff', '#ffe9a8') });
  const notes = [0, 1, 2, 3, 4].map(i => {
    const n = new THREE.Group(), m = glow(['#ffd36b', '#9fd8ff', '#ff9ad5', '#b7a6ff', '#ffffff'][i], ['#ffc400', '#5fc8ff', '#ff5fc0', '#9a80ff', '#ffffff'][i]);
    if (i % 2) part(n, G.ball, '#fff', 0, 0, 0, 0.2, 0.2, 0.2, { mat: m });          // a little star
    else { part(n, G.ball, '#fff', 0, 0, 0, 0.2, 0.15, 0.12, { mat: m }); part(n, G.box, '#fff', 0.08, 0, 0, 0.03, 0.35, 0.03, { mat: m }); }
    g.add(n);
    return { n, m, off: i / 5 };
  });
  animations.push(t => {
    hands.forEach((h, i) => { h.rotation.x = 1.3 + Math.abs(Math.sin(t * 9 + i * 1.7)) * 0.25; });
    notes.forEach(({ n, m, off }) => {
      const k = (t * 0.25 + off) % 1;
      n.position.set(0.85 + Math.sin(k * 6 + off * 9) * 0.6, 5.0 + k * 2.6, -0.85 + Math.cos(k * 5 + off * 7) * 0.4);
      n.scale.setScalar(Math.sin(k * Math.PI) * 1.1);
      m.emissiveIntensity = Math.max(m.emissiveIntensity, 0.8);
    });
  });
}
const shopAt = [];
citizens.forEach(c => { if (c.business && c.plot != null) shopAt[c.plot] = c; });
const plots = [];         // { n, x, z, owner, group }
const shopPick = [];      // things in the square that can be clicked
// where shop #n stands: round the four sides of the town square, facing the fountain. Six along the north and
// south sides and four along the east and west, with a gap in the middle of each side for the street in.
// The first four shops take one side each, the next four the other middle spaces, and so on outward,
// so the shops are always spread round the square (shop numbers never change)
const SHOP_SPOTS = (() => {
  const spots = [], sides = [[0, -1], [0, 1], [1, 0], [-1, 0]];      // north (faces the usual view), south, east, west
  [-3.0, 3.0, -6.6, 6.6, -10.2, 10.2].forEach((a, tier) => sides.forEach(([nx, nz]) => {
    if (nx && tier >= 4) return;                                      // the east and west sides are shorter
    spots.push({ nx, nz, x: nx * 10 + nz * a, z: nz * 10 + nx * a });
  }));
  return spots;
})();
for (let n = 0; n < SHOP_PLOTS; n++) {
  const spot = SHOP_SPOTS[n], c = shopAt[n];
  if (!spot) break;
  const g = new THREE.Group();
  g.position.set(spot.x, 0.1, spot.z);
  g.rotation.y = Math.atan2(-spot.nx, -spot.nz);      // the front faces the fountain
  const pad = part(g, G.box, c ? '#cbb994' : '#a9c98a', 0, 0.02, 0, 3.5, 0.06, 4);
  pad.castShadow = false;
  if (c) {
    const tint = c.featured ? '#ffb547' : SIGN_COLORS[hash(c.business) % SIGN_COLORS.length];
    part(g, G.box, '#fff3e0', 0, 0, -0.3, 3, 2.3, 2.7);
    part(g, G.box, tint, 0, 2.3, -0.3, 3.2, 0.25, 2.9);
    part(g, G.box, '#5a3a2a', 0.85, 0, 1.06, 0.75, 1.5, 0.06);
    part(g, G.box, '#fff', -0.5, 0.45, 1.06, 1.4, 1.05, 0.06, { mat: glow('#8fc7e8', '#ffd98a') });
    for (let i = 0; i < 5; i++) part(g, G.box, i % 2 ? '#ffffff' : tint, -1.2 + i * 0.6, 1.72, 1.4, 0.6, 0.1, 0.95, { rx: 0.4 });
    part(g, G.box, '#5a3a2a', -1.1, 2.5, -0.1, 0.12, 0.5, 0.12);
    part(g, G.box, '#5a3a2a', 1.1, 2.5, -0.1, 0.12, 0.5, 0.12);
    board(g, signTexture([c.business], c.featured ? '#ffb547' : '#26305c', c.featured ? '#2a1a10' : '#fff8ee'), 0, 2.85, -0.1, 3.5, 1.1, tint);
    shopLook(g, c.look);
    if (c.piano) shopPiano(g, c);
  } else {
    part(g, G.box, '#7a5638', 0, 0, 0, 0.14, 0.9, 0.14);
    board(g, signTexture(['YOUR SHOP', 'HERE'], '#fff8ee', '#c2185b'), 0, 0.85, 0, 1.9, 0.6, '#7a5638');
  }
  scene.add(g);
  const plot = { n, x: g.position.x, z: g.position.z, owner: c || null, group: g };
  g.traverse(m => { if (m.isMesh) { m.userData.plot = plot; shopPick.push(m); } });
  plots.push(plot);
  if (c) c._shop = { pos: new THREE.Vector3(g.position.x, 0, g.position.z), top: c.piano ? 7.5 : c.look ? 5.6 : 4.4, plot, normal: new THREE.Vector3(spot.nx, 0, spot.nz) };
}
// when the center is full, a shop's name goes on the sign outside its owner's home
homeSigns.forEach(({ c, rot, sx, sz }) => {
  const g = new THREE.Group();
  g.position.copy(c._pos);
  g.rotation.y = rot;
  const tex = signTexture([c.business], c.featured ? '#ffb547' : '#26305c', c.featured ? '#2a1a10' : '#fff8ee');
  const m = new THREE.MeshBasicMaterial({ map: tex, toneMapped: false });
  [1, -1].forEach(side => {
    const p = new THREE.Mesh(new THREE.PlaneGeometry(1.06, 0.5), m);
    p.position.set(sx, 1.425, sz + side * 0.056);
    if (side < 0) p.rotation.y = Math.PI;
    g.add(p);
  });
  g.userData.home = c._i;
  scene.add(g);
  c._homeSign = g;
});
document.fonts.load('700 60px Fredoka').then(() => signTextures.forEach(d => d())).catch(() => {});

// a pet outside the door, for citizens who asked for one ("pet": "cat" in data.js)
citizens.forEach(c => {
  if (c.pet !== 'cat') return;
  const S = SIZES[c._lv], g = new THREE.Group(), fur = '#f0a04b', dark = '#c4722c';
  g.position.copy(c._pos);
  g.rotation.y = c._rot;
  const cat = new THREE.Group();
  cat.position.set(S.w * 0.22 + 0.75, 0, S.d / 2 + 0.55);
  cat.rotation.y = -0.6;
  [[-0.17, -0.08], [-0.17, 0.08], [0.17, -0.08], [0.17, 0.08]].forEach(([x, z]) => part(cat, G.box, dark, x, 0, z, 0.08, 0.14, 0.08));
  part(cat, G.box, fur, 0, 0.12, 0, 0.55, 0.26, 0.28);                       // body
  part(cat, G.box, fur, 0.33, 0.22, 0, 0.26, 0.24, 0.26);                    // head
  part(cat, G.box, '#fff6e8', 0.47, 0.25, 0, 0.03, 0.1, 0.14);               // face
  [-0.08, 0.08].forEach(z => part(cat, G.pyramid, dark, 0.33, 0.46, z, 0.1, 0.14, 0.1));   // ears
  part(cat, G.box, dark, -0.33, 0.2, 0, 0.07, 0.42, 0.07, { rz: 0.5 });      // tail
  g.add(cat);
  g.userData.home = c._i;
  scene.add(g);
  c._pet = g;
});

// a party at home, for citizens who asked for one ("party": true in data.js). Built to be seen from anywhere in the city:
// balloons, a big disco ball, sweeping light beams and small fireworks above the roof, plus lights and dancing guests at the door
const partyDot = (() => {
  const cv = document.createElement('canvas'); cv.width = cv.height = 64;
  const x = cv.getContext('2d'), gr = x.createRadialGradient(32, 32, 0, 32, 32, 32);
  gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(0.35, 'rgba(255,255,255,0.8)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
  x.fillStyle = gr; x.fillRect(0, 0, 64, 64);
  return new THREE.CanvasTexture(cv);
})();
citizens.forEach(c => {
  if (!c.party) return;
  const S = SIZES[c._lv], g = new THREE.Group(), cols = ['#ff4fa3', '#4fd1ff', '#ffd34f', '#7cff6b', '#b46bff'];
  const top = S.h + S.rh;
  g.position.copy(c._pos);
  g.rotation.y = c._rot;
  // string lights along the front
  const bulbs = [];
  for (let i = 0; i < 9; i++) {
    const m = new THREE.MeshStandardMaterial({ color: '#ffffff', emissive: cols[i % 5], emissiveIntensity: 1.6 });
    part(g, G.ball, '#fff', -S.w * 0.55 + i * S.w * 1.1 / 8, S.h - 0.05 - Math.sin(i / 8 * Math.PI) * 0.25, S.d / 2 + 0.12, 0.17, 0.17, 0.17, { mat: m });
    bulbs.push(m);
  }
  // a big disco ball hanging over the roof
  part(g, G.box, '#888', 0, top + 0.6, 0, 0.04, 1.2, 0.04);
  const disco = part(g, new THREE.IcosahedronGeometry(0.5, 1), '#ddd', 0, top + 1.55, 0, 1.5, 1.5, 1.5,
    { mat: new THREE.MeshStandardMaterial({ color: '#e8e8f0', metalness: 0.9, roughness: 0.2, flatShading: true, emissive: '#9a9ab8', emissiveIntensity: 0.5 }) });
  // balloon bunches tied to the four corners of the roof
  const balloons = [];
  [[-1, -1], [1, -1], [-1, 1], [1, 1]].forEach(([sx, sz], k) => {
    for (let j = 0; j < 3; j++) {
      const b = new THREE.Group(), h = 1.3 + j * 0.35;
      part(b, G.box, '#eee', 0, h / 2, 0, 0.02, h, 0.02);
      part(b, G.ball, cols[(k + j * 2) % 5], 0, h + 0.25, 0, 0.42, 0.52, 0.42,
        { mat: new THREE.MeshStandardMaterial({ color: cols[(k + j * 2) % 5], roughness: 0.3, emissive: cols[(k + j * 2) % 5], emissiveIntensity: 0.25 }) });
      b.position.set(sx * S.w * 0.45 + (j - 1) * 0.18, S.h, sz * S.d * 0.45);
      b.rotation.z = (j - 1) * 0.25;
      b.children.forEach(m => m.castShadow = false);
      g.add(b);
      balloons.push({ b, ph: k * 1.7 + j });
    }
  });
  // light beams sweeping the sky
  const beams = [];
  for (let i = 0; i < 3; i++) {
    const m = new THREE.MeshBasicMaterial({ color: ['#fff3c4', '#ffd34f', '#8fd8ff'][i], transparent: true, opacity: 0.1, blending: THREE.AdditiveBlending, depthWrite: false });
    const beam = new THREE.Mesh(new THREE.ConeGeometry(1.1, 14, 16, 1, true).rotateX(Math.PI).translate(0, 7, 0), m);   // narrow at the roof, wide in the sky
    const holder = new THREE.Group();
    holder.position.set((i - 1) * 0.9, top + 0.1, 0);
    holder.add(beam);
    g.add(holder);
    beams.push({ holder, m, ph: i * 2.1 });
  }
  // dancing guests at the front door
  const r = rng(hash(c.name) + 5), guests = [];
  for (let i = 0; i < 4; i++) {
    const p = new THREE.Group(), shirt = PEOPLE[(i * 3 + 1) % PEOPLE.length];
    part(p, G.cyl, shirt, 0, 0, 0, 0.36, 0.55, 0.36);
    part(p, G.ball, ['#f2c9a0', '#c98c5a', '#8a5a3a', '#f7dcc0'][i], 0, 0.72, 0, 0.32, 0.32, 0.32);
    if (i % 2 === 0) for (const sd of [-1, 1]) part(p, G.box, shirt, sd * 0.19, 0.5, 0, 0.07, 0.45, 0.07, { rz: -sd * 0.4 });
    p.position.set(-1.05 + i * 0.7, 0, S.d / 2 + 0.75 + (r() - 0.5) * 0.2);
    g.add(p);
    guests.push({ p, ph: r() });
  }
  // small fireworks above the house, one every couple of seconds
  const SH = 3, SP = 45, pos = new Float32Array(SH * SP * 3), colA = new Float32Array(SH * SP * 3);
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('color', new THREE.BufferAttribute(colA, 3));
  const fw = new THREE.Points(geo, new THREE.PointsMaterial({ size: 0.55, map: partyDot, vertexColors: true, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false }));
  fw.frustumCulled = false;
  g.add(fw);
  const dirs = [], fc = new THREE.Color();
  for (let k = 0; k < SH * SP; k++) {
    const u = r() * 2 - 1, th = r() * Math.PI * 2, rr = Math.sqrt(1 - u * u);
    dirs.push([rr * Math.cos(th), u, rr * Math.sin(th)]);
  }
  const shells = Array.from({ length: SH }, (_, k) => ({ off: k * 0.9, x: 0, z: 0, n: -1 }));
  animations.push((t, dt, night) => {
    bulbs.forEach((m, i) => m.emissive.set(cols[(i + Math.floor(t * 3)) % 5]));
    disco.rotation.y = t * 1.5;
    balloons.forEach(({ b, ph }) => { b.rotation.x = Math.sin(t * 1.3 + ph) * 0.12; b.position.y = S.h + Math.sin(t * 1.7 + ph) * 0.08; });
    beams.forEach(({ holder, m, ph }) => {
      holder.rotation.z = Math.sin(t * 0.9 + ph) * 0.55;
      holder.rotation.x = Math.cos(t * 0.7 + ph) * 0.35;
      m.opacity = 0.06 + night * 0.16;
    });
    guests.forEach(({ p, ph }) => { p.position.y = Math.abs(Math.sin((t * 2 + ph) * Math.PI)) * 0.25; p.rotation.y = Math.sin(t * 2 + ph * 6) * 0.6; });
    shells.forEach((sh, k) => {
      const cyc = (t + sh.off) / 2.7, n = Math.floor(cyc), f = cyc - n;
      if (n !== sh.n) { sh.n = n; sh.x = Math.sin(n * 12.9898 + k) * 1.2; sh.z = Math.cos(n * 78.233 + k) * 1.2; sh.c = cols[(n + k) % 5]; }
      fc.set(sh.c);
      const rise = Math.min(f / 0.3, 1), burst = Math.max(0, (f - 0.3) / 0.7), cy = top + 1 + rise * 4;
      for (let i = 0; i < SP; i++) {
        const j = (k * SP + i) * 3, d = dirs[k * SP + i];
        if (f < 0.3) { pos[j] = sh.x; pos[j + 1] = cy; pos[j + 2] = sh.z; const v = i === 0 ? 1 : 0; colA[j] = fc.r * v; colA[j + 1] = fc.g * v; colA[j + 2] = fc.b * v; continue; }
        const rad = Math.sqrt(burst) * 2.2, fade = 1 - burst;
        pos[j] = sh.x + d[0] * rad; pos[j + 1] = cy + d[1] * rad - burst * burst * 0.8; pos[j + 2] = sh.z + d[2] * rad;
        colA[j] = fc.r * fade; colA[j + 1] = fc.g * fade; colA[j + 2] = fc.b * fade;
      }
    });
    geo.attributes.position.needsUpdate = geo.attributes.color.needsUpdate = true;
  });
  g.userData.home = c._i;
  scene.add(g);
  c._party = g;
});

// a pool behind the house, for citizens who asked for one ("pool": true in data.js): a float ring, swimmers, a diving board
citizens.forEach(c => {
  if (!c.pool) return;
  const S = SIZES[c._lv], g = new THREE.Group(), z = -S.d / 2 - 1.0;
  g.position.copy(c._pos);
  g.rotation.y = c._rot;
  part(g, G.box, '#f2efe8', 0, 0, z, 3.0, 0.2, 1.6);
  const wm = new THREE.MeshStandardMaterial({ color: '#3fb8f0', roughness: 0.15, metalness: 0.1, emissive: '#1fa0e0', emissiveIntensity: 0.15 });
  part(g, G.box, '#3fb8f0', 0, 0.06, z, 2.6, 0.15, 1.2, { mat: wm });
  part(g, G.box, '#ffffff', 1.55, 0.2, z, 0.7, 0.06, 0.26);
  part(g, G.box, '#9aa0a8', 1.75, 0, z, 0.12, 0.2, 0.2);
  const ring = part(g, new THREE.TorusGeometry(0.2, 0.08, 6, 14).rotateX(Math.PI / 2), '#ff6f91', 0, 0.22, z, 1, 1, 1);
  const swimmers = [['#f2c9a0', '#2a1a10'], ['#8a5a3a', '#111']].map(([skin, hair], i) => {
    const h = new THREE.Group();
    part(h, G.ball, skin, 0, 0, 0, 0.3, 0.3, 0.3);
    part(h, G.ball, hair, 0, 0.06, -0.02, 0.32, 0.16, 0.32);
    for (const s of [-1, 1]) part(h, G.box, skin, s * 0.22, -0.05, 0.05, 0.07, 0.07, 0.3, { ry: s * 0.4 });
    g.add(h);
    return { h, ph: i * 2.4 };
  });
  // a pink flamingo float, ladder rails, underwater lights, two sun loungers with towels and a striped umbrella
  const flamingo = new THREE.Group();
  part(flamingo, G.ball, '#ff8fb8', 0, 0, 0, 0.5, 0.3, 0.36);
  part(flamingo, G.cyl, '#ff8fb8', 0.18, 0.05, 0, 0.09, 0.42, 0.09, { rz: -0.25 });
  part(flamingo, G.ball, '#ff8fb8', 0.3, 0.48, 0, 0.16, 0.14, 0.14);
  part(flamingo, G.cone, '#222', 0.42, 0.45, 0, 0.06, 0.14, 0.06, { rz: -Math.PI / 2 });
  g.add(flamingo);
  for (const x of [-1.05, -0.8]) {
    part(g, G.cyl, '#d8dde3', x, 0.1, z + 0.62, 0.04, 0.45, 0.04, { mat: mat('#d8dde3', { metalness: 0.8, roughness: 0.25 }) });
    part(g, G.box, '#d8dde3', x, 0.53, z + 0.72, 0.04, 0.04, 0.22, { mat: mat('#d8dde3', { metalness: 0.8, roughness: 0.25 }) });
  }
  for (const x of [-0.8, 0, 0.8]) part(g, G.ball, '#fff', x, 0.1, z - 0.58, 0.14, 0.1, 0.04, { mat: glow('#bfe7fb', '#7fe0ff') });
  for (const s of [-1, 1]) {
    const lz = z + s * 0.35;
    part(g, G.box, '#f4f4f2', -2.05, 0, lz, 0.5, 0.18, 0.95);
    part(g, G.box, '#f4f4f2', -2.05, 0.18, lz - 0.38, 0.5, 0.45, 0.06, { rx: -0.6 });
    part(g, G.box, s > 0 ? '#ff6f91' : '#4fc1e9', -2.05, 0.19, lz + 0.1, 0.42, 0.02, 0.6);
  }
  part(g, G.cyl, '#d8dde3', -2.55, 0, z, 0.05, 1.6, 0.05);
  part(g, new THREE.ConeGeometry(0.5, 1, 8, 1, true).translate(0, 0.5, 0), '#ff6f91', -2.55, 1.45, z, 1.3, 0.35, 1.3, { mat: mat('#ff6f91', { side: THREE.DoubleSide }) });
  part(g, G.cone, '#ffffff', -2.55, 1.62, z, 0.55, 0.2, 0.55);
  part(g, G.ball, '#ffffff', -2.55, 1.85, z, 0.1, 0.1, 0.1);
  animations.push((t, dt, night) => {
    flamingo.position.set(-Math.sin(t * 0.35) * 0.7, 0.2 + Math.sin(t * 1.8) * 0.02, z - 0.2 + Math.cos(t * 0.5) * 0.15);
    flamingo.rotation.y = t * 0.25;
    ring.position.set(Math.sin(t * 0.4) * 0.8, 0.22 + Math.sin(t * 2) * 0.02, z + Math.sin(t * 0.7) * 0.25);
    ring.rotation.y = t * 0.3;
    swimmers.forEach(({ h, ph }) => h.position.set(Math.sin(t * 0.5 + ph) * 0.9, 0.24 + Math.sin(t * 3 + ph) * 0.03, z + Math.cos(t * 0.5 + ph) * 0.3));
    wm.emissiveIntensity = 0.15 + night * 0.9;
  });
  g.userData.home = c._i;
  scene.add(g);
  (c._extras ||= []).push(g);
});

// a Kerala-style mansion, for citizens who asked for one ("house": "kerala" in data.js): four white wings with steep
// tiled roofs around an open courtyard with a tulsi stand, a gabled entrance on wooden pillars, and coconut palms
citizens.forEach(c => {
  if (c.house !== 'kerala') return;
  [H.body, H.roof, H.wing, H.wingRoof, H.chimney, H.door, H.win].forEach(m => m.setMatrixAt(c._i, ZERO));
  const g = new THREE.Group(), wall = '#f6efe2', tile = '#b0472c', wood = '#5a3a22';
  g.position.copy(c._pos);
  g.rotation.y = c._rot;
  const W = 3.4, T = 1.0, h = 1.3, y0 = 0.3, e = (W - T) / 2;
  part(g, G.box, '#b5562f', 0, 0, 0, 4.0, y0, 4.0);
  part(g, G.box, '#d8cba8', 0, y0, 0, W - 2 * T, 0.02, W - 2 * T);
  for (const s of [-1, 1]) {
    part(g, G.box, wall, 0, y0, s * e, W, h, T);
    part(g, G.box, wall, s * e, y0, 0, T, h, W - 2 * T);
    part(g, G.prism, tile, 0, y0 + h, s * e, W + 0.6, 1.1, T * 1.4);
    part(g, G.prism, tile, s * e, y0 + h, 0, W - 2 * T + 0.4, 1.1, T * 1.4, { ry: Math.PI / 2 });
    part(g, G.box, wood, s * 1.1, y0 + 0.35, W / 2 + 0.01, 0.5, 0.55, 0.05);
  }
  // the gabled entrance porch on the front
  part(g, G.prism, tile, 0, y0 + h + 0.25, W / 2 + 0.1, 1.6, 1.3, 1.3, { ry: Math.PI / 2 });
  part(g, G.prism, wood, 0, y0 + h + 0.3, W / 2 + 0.76, 0.04, 1.0, 1.0, { ry: Math.PI / 2 });
  for (const x of [-0.75, 0.75]) part(g, G.cyl, wood, x, y0, W / 2 + 0.6, 0.16, h + 0.3, 0.16);
  for (const x of [-1.55, 1.55]) part(g, G.cyl, wood, x, y0, W / 2 + 0.25, 0.14, h, 0.14);
  part(g, G.box, wood, 0, y0, W / 2 + 0.01, 0.6, 0.95, 0.05);
  part(g, G.box, '#e9e2d2', 0, y0, 0, 0.42, 0.45, 0.42);
  part(g, G.ball, '#3f8f3a', 0, y0 + 0.6, 0, 0.45, 0.4, 0.45);
  // coconut palms on two corners
  for (const [px, pz, lean] of [[-2.15, 1.9, -0.18], [2.1, -2.0, 0.16]]) {
    const palm = new THREE.Group();
    for (let k = 0; k < 7; k++) part(palm, G.cyl, '#8a6a48', lean * k * 0.5, k * 0.55, 0, 0.22 - k * 0.012, 0.62, 0.22 - k * 0.012, { rz: -lean * 0.9 });
    const top = new THREE.Vector3(lean * 7 * 0.5, 3.85, 0);
    for (let k = 0; k < 7; k++) {
      const f = new THREE.Group();
      part(f, G.box, '#3f8f3a', 0.75, 0, 0, 1.5, 0.04, 0.32, { rz: -0.4 });
      f.position.copy(top);
      f.rotation.y = k / 7 * Math.PI * 2;
      palm.add(f);
    }
    for (let k = 0; k < 3; k++) part(palm, G.ball, '#6b4a2a', top.x + Math.cos(k * 2.1) * 0.15, top.y - 0.25, Math.sin(k * 2.1) * 0.15, 0.2, 0.2, 0.2);
    palm.position.set(px, 0, pz);
    g.add(palm);
  }
  // ridge caps and a gold finial on the porch gable
  for (const s of [-1, 1]) {
    part(g, G.box, '#7a2e1c', 0, y0 + h + 1.06, s * e, W + 0.6, 0.08, 0.12);
    part(g, G.box, '#7a2e1c', s * e, y0 + h + 1.06, 0, 0.12, 0.08, W - 2 * T + 0.4);
  }
  part(g, G.cone, '#d4af37', 0, y0 + h + 1.5, W / 2 + 0.76, 0.14, 0.4, 0.14, { mat: mat('#d4af37', { metalness: 0.7, roughness: 0.3 }) });
  // wooden lattice on the windows, laterite steps, a brass lamp with a flickering flame
  for (const s of [-1, 1]) for (let k = 0; k < 3; k++) part(g, G.box, '#c9a46a', s * 1.1 - 0.16 + k * 0.16, y0 + 0.35, W / 2 + 0.04, 0.03, 0.55, 0.02);
  part(g, G.box, '#b5562f', 0, 0, W / 2 + 0.85, 1.0, 0.15, 0.35);
  part(g, G.cyl, '#d4af37', -0.45, y0, W / 2 + 0.45, 0.24, 0.05, 0.24, { mat: mat('#d4af37', { metalness: 0.7, roughness: 0.3 }) });
  part(g, G.cyl, '#d4af37', -0.45, y0, W / 2 + 0.45, 0.05, 0.55, 0.05, { mat: mat('#d4af37', { metalness: 0.7, roughness: 0.3 }) });
  part(g, G.cyl, '#d4af37', -0.45, y0 + 0.55, W / 2 + 0.45, 0.2, 0.04, 0.2, { mat: mat('#d4af37', { metalness: 0.7, roughness: 0.3 }) });
  const flame = part(g, G.cone, '#ffb547', -0.45, y0 + 0.59, W / 2 + 0.45, 0.07, 0.16, 0.07, { mat: new THREE.MeshStandardMaterial({ color: '#ffb547', emissive: '#ff8a00', emissiveIntensity: 1.5 }) });
  // flower pots along the veranda
  for (const x of [-1.25, 1.25]) {
    part(g, G.cyl, '#b0472c', x, y0, W / 2 + 0.3, 0.26, 0.22, 0.26);
    part(g, G.ball, x < 0 ? '#ff6f91' : '#ffd34f', x, y0 + 0.32, W / 2 + 0.3, 0.3, 0.26, 0.3);
  }
  // a stone well with a pulley and bucket, and a banana plant
  const wx = -2.15, wz = -1.75;
  part(g, G.cyl, '#b5562f', wx, 0, wz, 0.9, 0.55, 0.9);
  part(g, G.cyl, '#1f4a6a', wx, 0.5, wz, 0.72, 0.06, 0.72);
  for (const s of [-1, 1]) part(g, G.box, wood, wx + s * 0.4, 0.5, wz, 0.06, 0.8, 0.06);
  part(g, G.box, wood, wx, 1.28, wz, 0.9, 0.06, 0.06);
  part(g, G.cyl, '#7a5638', wx, 1.18, wz, 0.18, 0.04, 0.18, { rz: Math.PI / 2 });
  part(g, G.cyl, '#8a94a6', wx, 0.75, wz, 0.18, 0.18, 0.18);
  part(g, G.box, '#aaa', wx, 0.93, wz, 0.01, 0.27, 0.01);
  const bx = 2.2, bz = 1.95;
  part(g, G.cyl, '#7aa04a', bx, 0, bz, 0.16, 1.3, 0.16);
  const leaves = [];
  for (let k = 0; k < 5; k++) {
    const f = new THREE.Group();
    part(f, G.box, '#4f9a45', 0.4, 0, 0, 0.85, 0.03, 0.28, { rz: 0.35 - (k % 2) * 0.5 });
    f.position.set(bx, 1.25, bz);
    f.rotation.y = k / 5 * Math.PI * 2;
    g.add(f);
    leaves.push(f);
  }
  animations.push(t => {
    flame.scale.set(0.07, 0.16 + Math.sin(t * 13) * 0.03, 0.07);
    leaves.forEach((f, k) => { f.rotation.z = Math.sin(t * 1.2 + k) * 0.06; });
  });
  if (/minister/i.test(c.job)) board(g, signTexture(['PRIME MINISTER'], '#26305c', '#fff8ee'), 1.3, 0, 2.45, 1.4, 0.34, '#ffd34f');
  g.traverse(m => { if (m.isMesh) { m.userData.citizen = c._i; pickable.push(m); } });
  scene.add(g);
  (c._extras ||= []).push(g);
});

// a home that replaces the citizen's house ("house": "..." in data.js): hides the house and returns a group standing on its lot
function specialHome(c, top) {
  [H.body, H.roof, H.wing, H.wingRoof, H.chimney, H.door, H.win].forEach(m => m.setMatrixAt(c._i, ZERO));
  const g = new THREE.Group();
  g.position.copy(c._pos);
  g.rotation.y = c._rot;
  c._top = top;
  return g;
}
function addHome(c, g) {
  g.traverse(m => { if (m.isMesh) { m.userData.citizen = c._i; pickable.push(m); } });
  scene.add(g);
  (c._extras ||= []).push(g);
}
const hexPrism = new THREE.CylinderGeometry(0.5, 0.5, 1, 6).translate(0, 0.5, 0);
const hexTip = new THREE.ConeGeometry(0.5, 1, 6).translate(0, 0.5, 0);
const gem = new THREE.OctahedronGeometry(0.5);

// Dr. Doom's iron fortress ("house": "doom"): a gunmetal keep with four towers and green roofs, a portcullis glowing green,
// green banners, robot guards with green torches at the gate, and Doom on the balcony in his iron mask and green hooded cloak,
// throwing a ball of green energy every few seconds. A green orb crackles on top of the tallest tower.
citizens.forEach(c => {
  if (c.house !== 'doom') return;
  const g = specialHome(c, 8.2);
  const iron = '#9097a1', dark = '#737a84', green = '#2f8a44', gold = '#d4af37';
  const ironM = mat(iron, { metalness: 0.15, roughness: 0.6 }), darkM = mat(dark, { metalness: 0.15, roughness: 0.6 });
  const greenGlow = () => new THREE.MeshStandardMaterial({ color: '#7dffa0', emissive: '#2bff6a', emissiveIntensity: 1.2 });
  part(g, G.box, '#4a4d52', 0, 0, -0.3, 4.3, 0.3, 4.6);                                   // the rock it stands on
  // the keep, with battlements
  part(g, G.box, iron, 0, 0.3, -0.6, 2.7, 3.4, 2.5, { mat: ironM });
  for (let k = 0; k < 6; k++) for (const z of [-1.8, 0.6]) part(g, G.box, iron, -1.12 + k * 0.45, 3.7, z, 0.3, 0.3, 0.18, { mat: ironM });
  for (let k = 0; k < 5; k++) for (const x of [-1.3, 1.3]) part(g, G.box, iron, x, 3.7, -1.6 + k * 0.5, 0.18, 0.3, 0.3, { mat: ironM });
  // stone courses: darker bands round the keep
  for (const y of [1.2, 2.4]) part(g, G.box, dark, 0, 0.3 + y, -0.6, 2.76, 0.08, 2.56, { mat: darkM });
  // four round towers with battlements and green cone roofs
  const towers = [[-1.55, 0.75, 4.0], [1.55, 0.75, 4.0], [-1.55, -1.95, 4.6], [1.55, -1.95, 4.6]];
  for (const [x, z, h] of towers) {
    part(g, G.cyl, dark, x, 0.3, z, 1.1, h, 1.1, { mat: darkM });
    part(g, G.cyl, iron, x, 0.3 + h, z, 1.3, 0.22, 1.3, { mat: ironM });
    for (let k = 0; k < 8; k++) { const a = k / 8 * Math.PI * 2; part(g, G.box, iron, x + Math.cos(a) * 0.58, 0.52 + h, z + Math.sin(a) * 0.58, 0.2, 0.25, 0.2, { ry: -a, mat: ironM }); }
    part(g, G.cone, green, x, 0.5 + h, z, 1.15, 1.3, 1.15);
    part(g, G.cyl, '#888', x, 1.8 + h, z, 0.04, 0.5, 0.04);
    part(g, G.box, green, x + 0.2, 2.05 + h, z, 0.4, 0.22, 0.02);
    // arrow-slit windows, glowing green at night
    for (const y of [1.3, 2.6]) part(g, G.box, '#000', x, 0.3 + y, z + 0.55, 0.1, 0.45, 0.04, { mat: glow('#1d2a20', '#39ff6a') });
  }
  // the tall central spire with the crackling orb
  part(g, G.cyl, dark, 0, 3.7, -0.9, 0.9, 2.2, 0.9, { mat: darkM });
  part(g, G.cone, green, 0, 5.9, -0.9, 1.0, 1.1, 1.0);
  for (const s of [-1, 1]) part(g, G.box, gold, s * 0.3, 5.0, -0.9, 0.04, 0.8, 0.04);
  const orb = part(g, G.ball, '#7dffa0', 0, 7.35, -0.9, 0.55, 0.55, 0.55, { mat: greenGlow() });
  orb.castShadow = false;
  const rings = [0, 1].map(k => {
    const r = part(g, new THREE.TorusGeometry(0.5, 0.025, 6, 24), '#7dffa0', 0, 7.6, -0.9, 1, 1, 1, { mat: greenGlow() });
    r.castShadow = false;
    return r;
  });
  part(g, G.cyl, '#6f7680', 0, 7.0, -0.9, 0.06, 0.4, 0.06);
  // the gate: a dark arch with an iron portcullis and green light behind it, and a short drawbridge
  part(g, G.box, '#000', 0, 0.3, 0.66, 1.0, 1.35, 0.04, { mat: glow('#123018', '#2bff6a') });
  part(g, G.cyl, dark, 0, 1.65, 0.66, 1.0, 0.06, 0.5, { rx: Math.PI / 2, mat: darkM });
  for (let k = 0; k < 5; k++) part(g, G.box, '#1e2024', -0.4 + k * 0.2, 0.3, 0.7, 0.05, 1.35, 0.05);
  for (let k = 0; k < 3; k++) part(g, G.box, '#1e2024', 0, 0.55 + k * 0.4, 0.7, 1.0, 0.05, 0.05);
  part(g, G.box, '#5a3e2a', 0, 0.28, 1.45, 1.0, 0.06, 1.5);
  for (const s of [-1, 1]) part(g, G.box, '#1e2024', s * 0.5, 0.3, 1.45, 0.05, 0.1, 1.5);
  // green banners with a gold rim either side of the gate
  for (const s of [-1, 1]) {
    part(g, G.box, gold, s * 0.85, 3.2, 0.68, 0.5, 0.06, 0.06);
    part(g, G.box, green, s * 0.85, 1.6, 0.67, 0.42, 1.6, 0.03);
    part(g, G.cone, green, s * 0.85, 1.32, 0.67, 0.42, 0.3, 0.03, { rz: Math.PI });
    part(g, G.ball, gold, s * 0.85, 2.6, 0.7, 0.18, 0.18, 0.04, { mat: mat(gold, { metalness: 0.7, roughness: 0.3 }) });
  }
  // the balcony over the gate, where Doom stands
  part(g, G.box, dark, 0, 2.15, 0.95, 1.6, 0.14, 0.7, { mat: darkM });
  for (let k = 0; k < 6; k++) part(g, G.box, dark, -0.7 + k * 0.28, 2.29, 1.26, 0.07, 0.35, 0.07, { mat: darkM });
  part(g, G.box, dark, 0, 2.62, 1.26, 1.6, 0.06, 0.08, { mat: darkM });
  // Doom: iron armour, an iron mask with dark eye slits, a green hooded cloak and a green tunic with a belt
  const doom = new THREE.Group();
  part(doom, G.cone, green, 0, 0, -0.12, 0.75, 1.05, 0.55);                                 // cloak
  part(doom, G.cyl, '#9aa2ad', 0, 0, 0, 0.38, 0.62, 0.36, { mat: mat('#9aa2ad', { metalness: 0.3, roughness: 0.35 }) });
  part(doom, G.box, green, 0, 0.05, 0.12, 0.3, 0.45, 0.14);                                // tunic
  part(doom, G.box, '#2a2a2a', 0, 0.3, 0.15, 0.34, 0.06, 0.08);
  part(doom, G.ball, gold, 0, 0.32, 0.2, 0.08, 0.08, 0.04, { mat: mat(gold, { metalness: 0.7, roughness: 0.3 }) });
  part(doom, G.ball, '#c4cad2', 0, 0.8, 0, 0.32, 0.36, 0.32, { mat: mat('#c4cad2', { metalness: 0.35, roughness: 0.25 }) });
  for (const s of [-1, 1]) part(doom, G.box, '#111', s * 0.07, 0.84, 0.15, 0.08, 0.04, 0.04);
  part(doom, G.box, '#111', 0, 0.72, 0.155, 0.1, 0.02, 0.03);
  part(doom, G.ball, green, 0, 0.84, -0.11, 0.44, 0.46, 0.34);                               // hood
  const doomArm = new THREE.Group();
  part(doomArm, G.box, '#9aa2ad', 0, 0, 0, 0.1, 0.45, 0.1, { mat: mat('#9aa2ad', { metalness: 0.3, roughness: 0.35 }) });
  const fist = part(doomArm, G.ball, '#7dffa0', 0, 0.48, 0, 0.16, 0.16, 0.16, { mat: greenGlow() });
  doomArm.position.set(0.23, 0.52, 0);
  doom.add(doomArm);
  doom.scale.setScalar(1.25);
  doom.position.set(0, 2.29, 0.95);
  g.add(doom);
  g.userData.doom = doom;
  const blast = part(g, G.ball, '#7dffa0', 0, 0, 0, 0.3, 0.3, 0.3, { mat: new THREE.MeshBasicMaterial({ color: '#7dffa0', transparent: true, opacity: 0.9, blending: THREE.AdditiveBlending, depthWrite: false }) });
  blast.castShadow = false;
  // robot guards at the gate, iron all over with green tunics and glowing eyes, holding green torches
  const flames = [];
  for (const s of [-1, 1]) {
    const r = new THREE.Group();
    part(r, G.cyl, '#a9b0ba', 0, 0, 0, 0.36, 0.62, 0.36, { mat: mat('#a9b0ba', { metalness: 0.3, roughness: 0.35 }) });
    part(r, G.box, green, 0, 0.05, 0.12, 0.28, 0.4, 0.14);
    part(r, G.box, '#b8bfc8', 0, 0.68, 0, 0.3, 0.3, 0.3, { mat: mat('#b8bfc8', { metalness: 0.3, roughness: 0.3 }) });
    part(r, G.box, '#000', 0, 0.8, 0.16, 0.22, 0.05, 0.02, { mat: new THREE.MeshStandardMaterial({ color: '#7dffa0', emissive: '#2bff6a', emissiveIntensity: 1.5 }) });
    r.position.set(s * 0.95, 0.3, 1.75);
    g.add(r);
    part(g, G.cyl, '#3a2a1a', s * 1.35, 0.3, 1.85, 0.07, 0.95, 0.07);
    part(g, G.cyl, '#2a2a2a', s * 1.35, 1.25, 1.85, 0.2, 0.1, 0.2);
    flames.push(part(g, G.cone, '#7dffa0', s * 1.35, 1.35, 1.85, 0.18, 0.4, 0.18, { mat: greenGlow() }));
  }
  board(g, signTexture(['DR. DOOM'], '#1a1d22', '#7dffa0'), 0, 0.3, 2.45, 1.2, 0.32, gold);
  for (const s of [-1, 1]) part(g, G.box, dark, s * 0.62, 0, 2.45, 0.08, 0.6, 0.08, { mat: darkM });
  const from = new THREE.Vector3(), to = new THREE.Vector3();
  animations.push((t, dt, night) => {
    orb.scale.setScalar(0.55 + Math.sin(t * 6) * 0.05 + (Math.random() < 0.05 ? 0.1 : 0));
    orb.material.emissiveIntensity = 1.2 + night * 1.5 + Math.sin(t * 9) * 0.3;
    rings[0].rotation.set(t * 1.3, t * 0.7, 0);
    rings[1].rotation.set(-t * 0.9, 0, t * 1.1);
    flames.forEach((f, i) => f.scale.set(0.18, 0.4 + Math.sin(t * 11 + i * 2) * 0.08, 0.18));
    // every 4 seconds Doom raises his fist and throws a ball of green energy up into the sky
    const cyc = t % 4, up = Math.min(1, cyc / 0.5);
    doomArm.rotation.z = cyc < 2.2 ? 0.4 + up * 2.4 : 2.8 - Math.min(1, (cyc - 2.2) / 0.6) * 2.4;
    fist.material.emissiveIntensity = cyc > 0.5 && cyc < 1.6 ? 3 : 1;
    if (cyc > 1.0 && cyc < 2.2) {
      const f = (cyc - 1.0) / 1.2;
      fist.getWorldPosition(from); g.worldToLocal(from);
      to.set(0.4, 12, 4);
      blast.position.lerpVectors(from, to, f * f);
      blast.scale.setScalar(0.25 + f * 0.4);
      blast.material.opacity = 0.95 * (1 - f);
      blast.visible = true;
    } else blast.visible = false;
  });
  addHome(c, g);
});

// the Crystal Palace ("house": "crystal"): crystal towers in ice blue, lilac and pink on a white marble terrace, a glowing heart
// inside, gems floating round the top and sparkles in the air, and the Queen at the top of the stairs in a gown and crystal tiara
citizens.forEach(c => {
  if (c.house !== 'crystal') return;
  const g = specialHome(c, 8.4);
  const crystal = (color, glowC) => new THREE.MeshStandardMaterial({ color, emissive: glowC, emissiveIntensity: 0.25, roughness: 0.08, metalness: 0, transparent: true, opacity: 0.86, flatShading: true });
  const blueM = crystal('#8fd6ff', '#5fc8ff'), lilacM = crystal('#c3a6ff', '#9a7bff'), pinkM = crystal('#ffaad8', '#ff7ac8');
  const cmats = [blueM, lilacM, pinkM];
  part(g, G.box, '#f7f4f0', 0, 0, -0.4, 4.3, 0.35, 4.6, { mat: mat('#f7f4f0', { roughness: 0.3 }) });
  part(g, G.box, '#f2c6e0', 0, 0.35, -0.4, 4.36, 0.05, 4.66);
  // a glowing heart inside, so the crystal shines from within
  const heart = part(g, G.ball, '#ffffff', 0, 1.3, -0.7, 1.2, 1.4, 1.2, { mat: new THREE.MeshStandardMaterial({ color: '#ffe6f6', emissive: '#ff9ad8', emissiveIntensity: 0.8 }) });
  // the main hall: a wide crystal hexagon with a crystal dome
  part(g, hexPrism, '#bfe9ff', 0, 0.4, -0.7, 2.9, 2.2, 2.6, { mat: blueM });
  part(g, hexTip, '#dcc8ff', 0, 2.6, -0.7, 2.9, 1.5, 2.6, { mat: lilacM });
  // crystal towers all round: hexagonal shafts with pointed tips, tallest at the back
  const spires = [[0, -1.2, 0.95, 4.6, 0], [-1.45, 0.35, 0.7, 2.6, 2], [1.45, 0.35, 0.7, 2.6, 2], [-1.5, -1.6, 0.8, 3.6, 1], [1.5, -1.6, 0.8, 3.6, 1],
    [-0.75, -2.15, 0.55, 2.9, 2], [0.75, -2.15, 0.55, 2.9, 2]];
  for (const [x, z, w, h, k] of spires) {
    part(g, hexPrism, '#fff', x, 0.4, z, w, h, w, { mat: cmats[k] });
    part(g, hexTip, '#fff', x, 0.4 + h, z, w, w * 1.6, w, { mat: cmats[(k + 1) % 3] });
    part(g, G.cyl, '#ffffff', x, 0.4 + h - 0.04, z, w * 1.04, 0.06, w * 1.04, { mat: mat('#ffffff', { metalness: 0.6, roughness: 0.2 }) });
  }
  // a crystal star on the tallest tip
  const star = part(g, gem, '#fff', 0, 0.4 + 4.6 + 1.85, -1.2, 0.45, 0.65, 0.45, { mat: new THREE.MeshStandardMaterial({ color: '#ffffff', emissive: '#bfe9ff', emissiveIntensity: 1.2, roughness: 0.1 }) });
  // the grand staircase with a pink carpet, and crystal lamps on posts
  for (let k = 0; k < 4; k++) part(g, G.box, '#f7f4f0', 0, 0.35 - k * 0.09, 0.75 + k * 0.28, 1.5, 0.09, 0.3);
  part(g, G.box, '#e85aa8', 0, 0.36, 0.95, 0.6, 0.02, 1.2, { rx: 0.3 });
  part(g, G.box, '#000', 0, 0.4, 0.55, 0.8, 1.2, 0.04, { mat: glow('#fde7f4', '#ffd0ec') });
  for (const s of [-1, 1]) {
    part(g, G.cyl, '#f7f4f0', s * 1.0, 0.05, 1.7, 0.1, 1.2, 0.1);
    part(g, gem, '#fff', s * 1.0, 1.45, 1.7, 0.24, 0.34, 0.24, { mat: glow('#dcefff', '#9fe0ff') });
  }
  // the Queen: a long lilac gown, a crystal tiara and a pink sash, waving from the top of the stairs
  const queen = new THREE.Group();
  part(queen, G.cone, '#b46bff', 0, 0, 0, 0.75, 0.75, 0.75);
  part(queen, G.cyl, '#b46bff', 0, 0.45, 0, 0.32, 0.35, 0.28);
  part(queen, G.box, '#ff6fb8', 0, 0.5, 0.1, 0.06, 0.32, 0.1, { rz: 0.6 });
  part(queen, G.ball, '#f2c9a0', 0, 0.98, 0, 0.32, 0.32, 0.32);
  part(queen, G.ball, '#6b3a1e', 0, 1.04, -0.05, 0.36, 0.3, 0.36);
  part(queen, G.ball, '#6b3a1e', 0, 0.82, -0.12, 0.3, 0.36, 0.2);
  for (let k = 0; k < 5; k++) part(queen, G.cone, '#fff', -0.12 + k * 0.06, 1.12, 0.04, 0.05, k === 2 ? 0.2 : 0.12, 0.05, { mat: glow('#e8f7ff', '#bfe9ff') });
  const qArm = arm(queen, '#b46bff', 0.2);
  qArm.position.y = 0.72;
  queen.scale.setScalar(1.25);
  queen.position.set(0, 0.4, 0.42);
  g.add(queen);
  g.userData.queen = queen;
  board(g, signTexture(['CRYSTAL PALACE'], '#5b3d8a', '#ffffff'), -1.55, 0.35, 1.6, 1.2, 0.34, '#e8c8ff');
  // gems floating round the top, and sparkles drifting in the air
  const gems = [];
  for (let k = 0; k < 6; k++) {
    const m = part(g, gem, '#fff', 0, 0, 0, 0.28, 0.42, 0.28, { mat: cmats[k % 3] });
    m.castShadow = false;
    gems.push(m);
  }
  const SPK = 40, sp = new Float32Array(SPK * 3), sr = rng(hash(c.name) + 9), seeds = [];
  for (let k = 0; k < SPK; k++) seeds.push([sr() * 4.4 - 2.2, sr() * 6 + 0.5, sr() * 4.6 - 2.6, sr() * 6]);
  const sgeo = new THREE.BufferGeometry();
  sgeo.setAttribute('position', new THREE.BufferAttribute(sp, 3));
  const smat = new THREE.PointsMaterial({ size: 0.32, map: partyDot, color: '#e6f6ff', transparent: true, blending: THREE.AdditiveBlending, depthWrite: false });
  const sparkles = new THREE.Points(sgeo, smat);
  sparkles.frustumCulled = false;
  g.add(sparkles);
  animations.push((t, dt, night) => {
    gems.forEach((m, k) => {
      const a = t * 0.5 + k / 6 * Math.PI * 2;
      m.position.set(Math.cos(a) * 2.0, 5.2 + Math.sin(t * 1.5 + k) * 0.25, -1.0 + Math.sin(a) * 1.6);
      m.rotation.y = t * 1.5 + k;
    });
    star.rotation.y = t * 0.8;
    cmats.forEach(m => { m.emissiveIntensity = 0.25 + night * 0.9; });
    heart.material.emissiveIntensity = 0.8 + night * 1.2 + Math.sin(t * 2) * 0.2;
    for (let k = 0; k < SPK; k++) {
      const [x, y, z, ph] = seeds[k], f = (t * 0.15 + ph / 6) % 1;
      sp[k * 3] = x + Math.sin(t + ph) * 0.2; sp[k * 3 + 1] = y + f * 1.5; sp[k * 3 + 2] = z;
    }
    sgeo.attributes.position.needsUpdate = true;
    smat.opacity = 0.5 + Math.sin(t * 4) * 0.2 + night * 0.3;
    qArm.rotation.z = 2.4 + Math.sin(t * 4) * 0.5;
  });
  addHome(c, g);
});

// the AI House ("house": "ai"): a white two-storey modern house with glowing blue glass, a holographic globe on the roof
// with little AI models orbiting it, and a learning terrace out front where friendly AI robots, each a different colour,
// explain a concept on a floating screen to the people sitting with them
function conceptTexture(lines, color) {
  const cv = document.createElement('canvas');
  cv.width = 256; cv.height = 160;
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  const draw = () => {
    const x = cv.getContext('2d');
    x.clearRect(0, 0, 256, 160);
    x.fillStyle = 'rgba(10,30,60,0.55)'; x.fillRect(0, 0, 256, 160);
    x.strokeStyle = color; x.lineWidth = 6; x.strokeRect(4, 4, 248, 152);
    x.fillStyle = color; x.textAlign = 'center'; x.textBaseline = 'middle';
    x.font = '700 52px Fredoka, Inter, sans-serif';
    x.fillText(lines[0], 128, lines[1] ? 62 : 80, 236);
    if (lines[1]) { x.font = '600 28px Fredoka, Inter, sans-serif'; x.fillText(lines[1], 128, 118, 236); }
    tex.needsUpdate = true;
  };
  draw();
  signTextures.push(draw);
  return tex;
}
citizens.forEach(c => {
  if (c.house !== 'ai') return;
  const g = specialHome(c, 7.2);
  const white = mat('#f4f6fa', { roughness: 0.4 }), glass = glow('#5fb4e0', '#7fe4ff');
  part(g, G.box, '#d9dde3', 0, 0, -0.3, 4.2, 0.2, 4.6);
  part(g, G.box, '#a7c4a0', 0, 0.2, 1.3, 4.0, 0.02, 1.2);
  // ground floor, and a second floor that sticks out over the terrace
  part(g, G.box, '#f4f6fa', 0, 0.2, -1.0, 3.4, 1.5, 2.6, { mat: white });
  part(g, G.box, '#000', 0.2, 0.35, 0.31, 2.4, 1.1, 0.04, { mat: glass });
  part(g, G.box, '#2a2c32', -1.25, 0.2, 0.31, 0.55, 1.2, 0.05);
  part(g, G.box, '#f4f6fa', 0.25, 1.7, -0.8, 3.6, 1.3, 2.9, { mat: white });
  part(g, G.box, '#000', 0.25, 1.9, 0.66, 3.2, 0.9, 0.04, { mat: glass });
  part(g, G.box, '#3a8dde', 0.25, 1.7, 0.67, 3.62, 0.08, 0.04, { mat: glow('#3a8dde', '#4fd1ff') });
  part(g, G.box, '#3a8dde', 0.25, 2.98, 0.67, 3.62, 0.06, 0.04, { mat: glow('#3a8dde', '#4fd1ff') });
  part(g, G.box, '#e6e9ee', 0.25, 3.0, -0.8, 3.7, 0.12, 3.0);
  // solar panels and a little dish on the roof
  for (const x of [-1.1, -0.3]) part(g, G.box, '#1d3a6b', x, 3.2, -1.6, 0.7, 0.05, 0.9, { rx: 0.35, mat: mat('#1d3a6b', { metalness: 0.5, roughness: 0.2 }) });
  part(g, G.cyl, '#c9cdd2', 1.4, 3.1, -1.7, 0.06, 0.45, 0.06);
  part(g, G.cone, '#e9edf2', 1.4, 3.6, -1.6, 0.5, 0.2, 0.5, { rx: -0.6 });
  // the holographic globe on the roof: a glowing core inside a wireframe sphere, with AI models orbiting it
  part(g, G.cyl, '#2a2c32', 0.4, 3.12, -0.4, 0.7, 0.15, 0.7);
  part(g, G.cyl, '#4fd1ff', 0.4, 3.27, -0.4, 0.6, 0.03, 0.6, { mat: new THREE.MeshBasicMaterial({ color: '#4fd1ff' }) });
  const holo = new THREE.Group();
  holo.position.set(0.4, 4.4, -0.4);
  g.add(holo);
  const wireM = new THREE.LineBasicMaterial({ color: '#7fe4ff', transparent: true, opacity: 0.7, blending: THREE.AdditiveBlending, depthWrite: false });
  holo.add(new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.IcosahedronGeometry(0.85, 1)), wireM));
  const core = new THREE.Mesh(G.ball, new THREE.MeshBasicMaterial({ color: '#bff3ff', transparent: true, opacity: 0.85, blending: THREE.AdditiveBlending, depthWrite: false }));
  core.scale.setScalar(0.6);
  holo.add(core);
  const beam = new THREE.Mesh(new THREE.CylinderGeometry(0.85, 0.3, 1.1, 16, 1, true).translate(0, -0.55, 0),
    new THREE.MeshBasicMaterial({ color: '#4fd1ff', transparent: true, opacity: 0.12, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide }));
  holo.add(beam);
  const BOT_COLORS = ['#ff8a5b', '#8cd17d', '#b48ef0', '#ffd34f', '#ff6f91'];
  const orbiters = BOT_COLORS.map((col, k) => {
    const m = new THREE.Mesh(G.ball, new THREE.MeshStandardMaterial({ color: col, emissive: col, emissiveIntensity: 0.9 }));
    m.scale.setScalar(0.2);
    holo.add(m);
    return m;
  });
  board(g, signTexture(['AI HOUSE', 'ASK ANYTHING'], '#0f2a4a', '#7fe4ff'), -1.45, 0.2, 2.0, 1.1, 0.4, '#3a8dde');
  // the learning terrace: robots with screen faces float beside learners on stools, a concept glowing on a screen above
  const lessons = [[['E = mc²', 'energy & mass'], '#ffd34f'], [['a² + b² = c²', 'triangles'], '#8cd17d'], [['H₂O', 'water molecule'], '#ff8a5b']];
  const bots = [];
  lessons.forEach(([lines, col], k) => {
    const x = -0.6 + k * 1.05, z = 1.45;
    const bot = new THREE.Group();
    part(bot, G.ball, '#f4f6fa', 0, 0, 0, 0.42, 0.38, 0.38, { mat: mat('#f4f6fa', { roughness: 0.3 }) });
    part(bot, G.box, '#0a1a2a', 0, -0.08, 0.15, 0.3, 0.18, 0.06);
    for (const s of [-1, 1]) part(bot, G.box, '#fff', s * 0.06, -0.02, 0.19, 0.05, 0.05, 0.01, { mat: new THREE.MeshBasicMaterial({ color: col }) });
    part(bot, G.cyl, '#c9cdd2', 0, 0.17, 0, 0.03, 0.14, 0.03);
    part(bot, G.ball, col, 0, 0.33, 0, 0.09, 0.09, 0.09, { mat: new THREE.MeshStandardMaterial({ color: col, emissive: col, emissiveIntensity: 1 }) });
    part(bot, G.ball, col, 0, -0.22, 0, 0.22, 0.08, 0.22, { mat: new THREE.MeshBasicMaterial({ color: col, transparent: true, opacity: 0.6 }) });
    bot.position.set(x - 0.22, 1.0, z);
    bot.rotation.y = 0.5;
    g.add(bot);
    const kid = figure(PEOPLE[(k * 2 + 1) % PEOPLE.length], ['#f2c9a0', '#8a5a3a', '#c98c5a'][k], ['#2a1a10', '#111', '#7a3b2a'][k]);
    kid.position.set(x + 0.25, 0.22, z + 0.1);
    kid.rotation.y = -0.4;
    kid.scale.setScalar(0.9);
    g.add(kid);
    const scr = new THREE.Mesh(new THREE.PlaneGeometry(0.9, 0.56), new THREE.MeshBasicMaterial({ map: conceptTexture(lines, col), transparent: true, side: THREE.DoubleSide, toneMapped: false, depthWrite: false }));
    scr.position.set(x, 1.75, z - 0.2);
    g.add(scr);
    bots.push({ bot, scr, k });
  });
  animations.push((t, dt, night) => {
    holo.rotation.y = t * 0.6;
    core.scale.setScalar(0.55 + Math.sin(t * 3) * 0.06);
    orbiters.forEach((m, k) => {
      const a = t * (0.9 + k * 0.15) + k * 1.3;
      m.position.set(Math.cos(a) * 1.25, Math.sin(a * 1.3 + k) * 0.5, Math.sin(a) * 1.25);
    });
    wireM.opacity = 0.5 + night * 0.4;
    bots.forEach(({ bot, scr, k }) => {
      bot.position.y = 1.0 + Math.sin(t * 2.2 + k * 2) * 0.08;
      bot.rotation.y = 0.5 + Math.sin(t * 1.1 + k) * 0.25;
      scr.position.y = 1.75 + Math.sin(t * 1.6 + k) * 0.04;
    });
  });
  addHome(c, g);
});

// ---------- forest around the edge ----------
{
  const count = 900, r = rng(7);
  const trunk = new THREE.InstancedMesh(G.cyl, mat('#6e4c32'), count);
  const leaves = new THREE.InstancedMesh(G.cone, white, count);
  trunk.castShadow = leaves.castShadow = true;
  const greens = ['#3f7d3a', '#4c8c3f', '#2f6b38', '#5c9a45'];
  for (let i = 0; i < count; i++) {
    let a = r() * Math.PI * 2, d = gridHalf + 10 + Math.pow(r(), 0.7) * 90, s = 0.8 + r() * 0.9;
    // keep the forest out of the streets and away from the countryside places
    const fx = Math.cos(a) * d, fz = Math.sin(a) * d;
    const inside = (Math.abs(fx) < gridHalf + 8 && Math.abs(fz) < gridHalf + 8) ||
      Object.keys(OUTSKIRTS).some(id => isActive(id) && Math.abs(fx - outskirt(id).i * PITCH) < PITCH * 0.75 && Math.abs(fz - outskirt(id).j * PITCH) < PITCH * 0.75 + 4);
    if (inside) { d = 0; s = 0; }
    M.compose(v.set(Math.cos(a) * d, 0, Math.sin(a) * d), q.identity(), sc.set(0.5 * s, 1.2 * s, 0.5 * s));
    trunk.setMatrixAt(i, M);
    M.compose(v.set(Math.cos(a) * d, 1.0 * s, Math.sin(a) * d), q.identity(), sc.set(2.6 * s, 3.8 * s, 2.6 * s));
    leaves.setMatrixAt(i, M);
    leaves.setColorAt(i, col.set(greens[i % greens.length]));
  }
  scene.add(trunk, leaves);
}

// clouds
const clouds = [];
{
  const r = rng(11), cm = mat('#ffffff', { transparent: true, opacity: 0.92 });
  for (let i = 0; i < 12; i++) {
    const c = new THREE.Group();
    for (let k = 0; k < 4; k++) part(c, G.ball, '#fff', k * 2.4 - 3.6, r() * 0.8, r() * 1.6 - 0.8, 4 + r() * 2, 2.6 + r(), 3.4, { mat: cm });
    c.position.set((r() - 0.5) * 400, 45 + r() * 15, (r() - 0.5) * 400);
    c.children.forEach(m => m.castShadow = false);
    scene.add(c);
    clouds.push(c);
  }
}

// stars for the night sky
const stars = (() => {
  const r = rng(3), p = [];
  for (let i = 0; i < 1500; i++) {
    const a = r() * Math.PI * 2, e = 0.15 + r() * 1.3, R = 900;
    p.push(Math.cos(a) * Math.cos(e) * R, Math.sin(e) * R, Math.sin(a) * Math.cos(e) * R);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3));
  const s = new THREE.Points(g, new THREE.PointsMaterial({ color: '#ffffff', size: 2, sizeAttenuation: false, transparent: true, opacity: 0, fog: false }));
  scene.add(s);
  return s;
})();

// ---------- walking citizens ----------
const walkers = [];
{
  const working = citizens.filter(c => c._shop || (workType(c) && buildings[workType(c).id]));
  const chosen = working.slice(-350);
  for (const c of chosen) {
    // people walk along the pavements: out to the street in front of their house, along the streets,
    // and in at the door of their workplace (shop owners go in through the gap in the middle of their side of the square)
    const r = rng(hash(c.name) ^ 99);
    const door = c._shop ? c._shop.normal.clone().multiplyScalar(BLOCK / 2 + 1) : buildings[workType(c).id].door;
    const side = (r() < 0.5 ? -1 : 1) * 2.2;
    const lineNear = val => (Math.round(val / PITCH - 0.5) + 0.5) * PITCH + side;
    const hx = c._pos.x, hz = c._pos.z, zA = lineNear(hz), xB = lineNear(door.x), zB = lineNear(door.z);
    const pts = [[hx, hz], [hx, zA], [xB, zA], [xB, zB], [door.x, zB], [door.x, door.z]].map(([x, z]) => new THREE.Vector3(x, 0, z));
    if (c._shop) {
      const n = c._shop.normal;
      pts.push(n.clone().multiplyScalar(6.5), c._shop.pos.clone().addScaledVector(n, -2.6));
    }
    const lens = []; let total = 0;
    for (let i = 1; i < pts.length; i++) { const l = pts[i].distanceTo(pts[i - 1]); lens.push(l); total += l; }
    walkers.push({ c, pts, lens, total, speed: 2.2 + r() * 1.4, t: r() * 1000, color: pickFrom(PEOPLE, r) });
  }
}
const pBody = new THREE.InstancedMesh(new THREE.CapsuleGeometry(0.2, 0.4, 2, 6).translate(0, 0.42, 0), white, Math.max(walkers.length, 1));
const pHead = new THREE.InstancedMesh(new THREE.SphereGeometry(0.17, 8, 6).translate(0, 0.98, 0), mat('#f0c9a5'), Math.max(walkers.length, 1));
pBody.count = pHead.count = walkers.length;
pBody.castShadow = true;
walkers.forEach((w, i) => pBody.setColorAt(i, col.set(w.color)));
scene.add(pBody, pHead);
const wp = new THREE.Vector3();
function walkerPos(w, dist) {
  for (let i = 0; i < w.lens.length; i++) {
    if (dist <= w.lens[i]) return wp.lerpVectors(w.pts[i], w.pts[i + 1], dist / (w.lens[i] || 1));
    dist -= w.lens[i];
  }
  return wp.copy(w.pts[w.pts.length - 1]);
}
const prev = new THREE.Vector3();
function updateWalkers(time, dt) {
  walkers.forEach((w, i) => {
    w.t += dt * w.speed;
    const dwell = 6, cycle = w.total * 2 + dwell * 2;
    const p = w.t % cycle;
    let d = p < w.total ? p : p < w.total + dwell ? w.total : p < w.total * 2 + dwell ? w.total * 2 + dwell - p : 0;
    const moving = p < w.total || (p > w.total + dwell && p < w.total * 2 + dwell);
    prev.copy(walkerPos(w, Math.max(0, d - 0.05)));
    const pos = walkerPos(w, d);
    const dir = Math.atan2(pos.x - prev.x, pos.z - prev.z) + (p > w.total ? Math.PI : 0);
    const bob = moving ? Math.abs(Math.sin(w.t * 5)) * 0.12 : 0;
    M.compose(v.set(pos.x, bob, pos.z), q.setFromAxisAngle(up, dir), sc.set(1, 1, 1));
    pBody.setMatrixAt(i, M);
    pHead.setMatrixAt(i, M);
  });
  pBody.instanceMatrix.needsUpdate = pHead.instanceMatrix.needsUpdate = true;
}

// ---------- selection marker ----------
const marker = new THREE.Group();
part(marker, G.cone, '#ff6f91', 0, 0, 0, 1, 1.6, 1, { rx: Math.PI, mat: glow('#ff6f91', '#ff3d77') });
const ringM = new THREE.Mesh(new THREE.RingGeometry(1.9, 2.3, 32).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: '#ff6f91', transparent: true, opacity: 0.8 }));
scene.add(marker, ringM);
marker.visible = ringM.visible = false;

// ---------- camera framing ----------
const homeView = () => ({ target: new THREE.Vector3(0, 0, 6), pos: new THREE.Vector3(0, gridHalf * 1.05 + 18, gridHalf * 1.25 + 26) });
controls.maxDistance = cityR * 3 + 150;
{ const h = homeView(); camera.position.copy(h.pos); controls.target.copy(h.target); }
let fly = null;
// fly to a place; `front` is the way its front faces, so the camera ends up looking at its door
function flyTo(target, distance = 32, front = null) {
  const dir = front ? front.clone() : camera.position.clone().sub(controls.target).setY(0).normalize();
  if (!isFinite(dir.x) || dir.lengthSq() < 0.1) dir.set(0, 0, 1);
  const pos = target.clone().addScaledVector(dir, distance * 0.8).setY(distance * 0.75);
  fly = { t: 0, fromT: controls.target.clone(), fromP: camera.position.clone(), toT: target.clone(), toP: pos };
}

// stand by the fountain and look at the shop's front
function flyToShop(pos) {
  const n = new THREE.Vector3(Math.sign(Math.round(pos.x / 9)), 0, Math.sign(Math.round(pos.z / 9)));
  if (Math.abs(pos.x) > Math.abs(pos.z)) n.z = 0; else n.x = 0;
  fly = { t: 0, fromT: controls.target.clone(), fromP: camera.position.clone(),
    toT: pos.clone().setY(1.8), toP: pos.clone().addScaledVector(n, -11).setY(8.5) };
}

// ---------- labels ----------
const labelBox = $('#labels');
const labelPool = [];
for (let i = 0; i < 45; i++) { const el = document.createElement('div'); el.className = 'lbl'; el.style.display = 'none'; labelBox.appendChild(el); labelPool.push(el); }
const bldLabels = Object.values(buildings).map(b => {
  const el = document.createElement('div');
  el.className = 'lbl bld';
  el.addEventListener('click', () => showBuilding(b.type.id));
  labelBox.appendChild(el);
  return { el, pos: b.pos.clone().setY(b.top), long: jobCount[b.type.id] ? `${b.type.label} · ${jobCount[b.type.id]}` : b.type.label, short: b.type.emoji };
});
const shopLabels = plots.filter(p => p.owner).map(p => {
  const el = document.createElement('div');
  el.className = 'lbl shop' + (p.owner.featured ? ' star' : '');
  el.textContent = p.owner.business;
  labelBox.appendChild(el);
  return { el, p, pos: new THREE.Vector3(p.x, 4.4, p.z) };
});
const selLabel = document.createElement('div');
selLabel.className = 'lbl sel';
selLabel.style.display = 'none';
labelBox.appendChild(selLabel);

let showNames = true, nearby = [], frame = 0;
const proj = new THREE.Vector3();
function placeLabel(el, world, minScale = 0.7, minY = 0) {
  proj.copy(world).project(camera);
  if (proj.z > 1 || Math.abs(proj.x) > 1.1 || Math.abs(proj.y) > 1.1) { el.style.display = 'none'; return; }
  const x = (proj.x + 1) / 2 * innerWidth, y = Math.max(minY, (1 - proj.y) / 2 * innerHeight);
  const dist = camera.position.distanceTo(world);
  const s = Math.max(minScale, Math.min(1.1, 40 / dist));
  el.style.display = '';
  el.style.transform = `translate(${x}px, ${y}px) translate(-50%, -100%) scale(${s})`;
}
function updateLabels() {
  if (frame++ % 8 === 0) {
    nearby = [];
    if (showNames) {
      const camDist = camera.position.distanceTo(controls.target);
      const maxD = Math.min(90, camDist * 1.3);
      for (const c of citizens) {
        const d = c._pos.distanceTo(controls.target);
        if (d < maxD && c !== selected) nearby.push([d, c]);
      }
      nearby.sort((a, b) => a[0] - b[0]);
      nearby = nearby.slice(0, camDist < 70 ? labelPool.length : 18).map(x => x[1]);
    }
  }
  labelPool.forEach((el, i) => {
    const c = nearby[i];
    if (!c) { el.style.display = 'none'; return; }
    if (el._c !== c) {
      el._c = c;
      el.innerHTML = esc(c.name) + (c.business && !c._shop ? ` <span class="lbl-biz">· ${esc(c.business)}</span>` : '');
    }
    placeLabel(el, v.copy(c._pos).setY(c._top));
  });
  // zoomed out, building labels shrink to just their emoji so they don't pile up
  const far = camera.position.distanceTo(controls.target) > 110;
  bldLabels.forEach(b => {
    if (b.far !== far) { b.far = far; b.el.textContent = far ? b.short : b.long; }
    placeLabel(b.el, b.pos, 0.75);
  });
  const close = camera.position.distanceTo(controls.target) < 62;      // close up, the sign itself can be read
  shopLabels.forEach(s => {
    if (!showNames || close || (selected === s.p.owner && selAt === s.p.owner._shop)) s.el.style.display = 'none';
    else placeLabel(s.el, s.pos, 0.7);
  });
  // a shop's label sits just above its sign, and never slides under the box at the top (search bar, or the city box on phones)
  if (selected) placeLabel(selLabel, v.copy(selAt.pos).setY(selAt.top + (selAt === selected._shop ? 0.9 : 2.4)), 0.9,
    document.querySelector(innerWidth > 760 ? '.search' : '.brand').getBoundingClientRect().bottom + 34);
}

// ---------- day / night ----------
let timeMode = 'auto';   // auto follows the viewer's clock
let night = 0;
const nightTarget = () => {
  if (timeMode === 'day') return 0;
  if (timeMode === 'night') return 1;
  const h = new Date().getHours() + new Date().getMinutes() / 60;
  return h >= 19.5 || h < 6 ? 1 : h >= 18 ? (h - 18) / 1.5 : h < 7 ? 1 - (h - 6) : 0;
};
const dayFog = new THREE.Color(), tmp = new THREE.Color();
function updateSky(dt) {
  night += (nightTarget() - night) * Math.min(1, dt * 2);
  scene.background.copy(DAY_SKY).lerp(NIGHT_SKY, night);
  scene.fog.color.copy(scene.background);
  hemi.intensity = 1.5 - night * 1.15;
  sun.intensity = 2.6 - night * 2.25;
  sun.color.copy(tmp.set('#fff0d0')).lerp(dayFog.set('#8fa6ff'), night);
  // animated lights (sirens, stage) run after this and override their own glow
  glowMats.forEach(m => m.emissiveIntensity = night * 1.6);
  stars.material.opacity = night;
}

// ---------- shadow camera follows the view ----------
function updateSun() {
  const t = controls.target;
  sun.position.set(t.x + 60, 90, t.z + 40);
  sun.target.position.copy(t);
  const span = Math.min(cityR + 20, Math.max(40, camera.position.distanceTo(t) * 0.9));
  const sc2 = sun.shadow.camera;
  if (sc2.right !== span) { sc2.left = -span; sc2.right = span; sc2.top = span; sc2.bottom = -span; sc2.near = 1; sc2.far = 400; sc2.updateProjectionMatrix(); }
}

// ---------- UI ----------
let selected = null, selAt = null;       // selAt: the place being looked at, their shop or their home
const working = citizens.filter(c => c.job || c.business).length;
document.title = `${CFG.name} · built by followers`;
// wordmark: "Follo" + "polis" in the accent colour
$('#city-name').innerHTML = esc(CFG.name).replace(/(polis)$/i, '<span>$1</span>');
$('#city-tagline').textContent = CFG.tagline;
$('#stat-day').textContent = DATA.day;
$('#stat-citizens').textContent = N.toLocaleString();
$('#stat-jobs').textContent = working.toLocaleString();
document.querySelectorAll('.handle').forEach(e => e.textContent = '@' + CFG.instagram);
{
  // social links (some pages that reuse city.js, like brand/reel.html, don't have all of these)
  const ig = `https://www.instagram.com/${CFG.instagram}/`;
  const yt = CFG.youtube ? `https://www.youtube.com/@${CFG.youtube}` : '';
  const link = (sel, url) => document.querySelectorAll(sel).forEach(a => { if (url) a.href = url; else a.hidden = true; });
  link('#follow-btn, #welcome-ig, #welcome-follow, .social.ig', ig);
  link('#yt-btn, #welcome-yt, .social.yt', yt);
}
$('#reel-day').textContent = `Day ${DATA.day}`;
$('#reel-name').textContent = `${CFG.name} · ${N.toLocaleString()} citizens`;

// feed
$('#feed').innerHTML = (DATA.events || []).slice().sort((a, b) => b.day - a.day)
  .map(e => `<li><span class="chip">Day ${e.day}</span>${esc(e.text.replace(/\s*[\p{Extended_Pictographic}️‍]+\s*$/u, ''))}</li>`).join('') || '<li>Nothing yet. The city is waiting for its first citizens.</li>';

// jobs leaderboard
{
  const rows = Object.entries(jobCount).sort((a, b) => b[1] - a[1]);
  const max = rows.length ? rows[0][1] : 1;
  $('#jobs').innerHTML = rows.map(([id, n]) => {
    const t = JOB_TYPES.find(x => x.id === id);
    return `<li data-b="${id}"><div class="bar-row"><span>${t.label}</span><b>${n}</b></div><div class="bar"><i style="width:${n / max * 100}%"></i></div></li>`;
  }).join('') || '<li>No jobs yet. Comment a job to start one!</li>';
  $('#jobs').addEventListener('click', e => {
    const li = e.target.closest('li[data-b]');
    if (li) showBuilding(li.dataset.b);
  });
  // the real jobs people have in the city, newest citizens first
  const roles = citizens.filter(c => (c.job || '').trim() || c.party)
    .sort((a, b) => (b.joined || 0) - (a.joined || 0) || (b.comments || 0) - (a.comments || 0));
  $('#rare').innerHTML = roles.map(c => {
    const job = (c.job || '').trim() || 'Party host';
    return `<li data-n="${esc(c.name)}"><span class="role">${esc(job.replace(/^\w/, m => m.toUpperCase()))}</span><span class="who">@${esc(c.name)}</span></li>`;
  }).join('') || '<li>No jobs yet. Comment a job to get one!</li>';
  $('#rare').addEventListener('click', e => { const n = e.target.closest('li[data-n]')?.dataset.n; if (n) { closePanelOnPhone(); select(byName.get(n)); } });
}

// shops directory: featured first, then the most active
{
  const shops = citizens.filter(c => c.business)
    .sort((a, b) => (b.featured ? 1 : 0) - (a.featured ? 1 : 0) || (b.comments || 0) - (a.comments || 0));
  $('#shops').innerHTML = shops.map(c => {
    const link = safeLink(c.link), t = jobType(c.job);
    return `<li data-n="${esc(c.name)}" class="${c.featured ? 'star' : ''}">
      <span class="shop-dot" style="background:${c.featured ? '#ffc25c' : avatarColor(c)}">${esc((c.business.match(/[a-z0-9]/i) || ['?'])[0].toUpperCase())}</span>
      <span class="shop-txt"><b>${esc(c.business)}</b><small>${c._shop ? `Shop #${c.plot + 1} · ` : ''}@${esc(c.name)}${c.job ? ' · ' + esc(c.job) : ''}</small></span>
      ${link ? `<a class="shop-go" href="${esc(link)}" target="_blank" rel="noopener nofollow ugc">Visit</a>` : ''}
    </li>`;
  }).join('') || '<li>No shops yet. Add your business to your job comment!</li>';
  const free = plots.filter(p => !p.owner);
  if ($('#shop-count')) {
    $('#shop-count').innerHTML = free.length ? `<b>${free.length} of ${SHOP_PLOTS}</b> shop spaces in the town square are free.` : 'The town square is full! New shops get a sign at home.';
    $('#see-square').addEventListener('click', () => {
      closePanelOnPhone();
      deselect();
      hideBuilding();
      fly = { t: 0, fromT: controls.target.clone(), fromP: camera.position.clone(), toT: new THREE.Vector3(0, 0, 0), toP: new THREE.Vector3(0, 34, 40) };
    });
  }
  $('#shops').addEventListener('click', e => {
    if (e.target.closest('a')) return;
    const li = e.target.closest('li[data-n]');
    if (li) select(byName.get(li.dataset.n));
  });
}

// highlight
if (DATA.highlight && DATA.highlight.name) {
  const h = DATA.highlight;
  $('#highlight').hidden = false;
  $('#highlight-text').innerHTML = `<b data-n="${esc(h.name)}">@${esc(h.name)}</b> became a <i>${esc(h.job)}</i>. ${esc(h.note || '')}`;
  $('#highlight-text').addEventListener('click', e => { const n = e.target.dataset.n; if (n && byName.get(n)) select(byName.get(n)); });
}

// tabs + phone panel
document.querySelectorAll('.tabs button').forEach(b => b.addEventListener('click', () => {
  document.querySelectorAll('.tabs button, .tab').forEach(x => x.classList.remove('on'));
  b.classList.add('on');
  $('#tab-' + b.dataset.tab).classList.add('on');
}));
$('#panel-toggle').addEventListener('click', () => { $('#panel').classList.toggle('open'); $('#card').hidden = true; });
function closePanelOnPhone() { $('#panel').classList.remove('open'); }

// search
const byName = new Map(citizens.map(c => [c.name, c]));
const searchEl = $('#search'), resultsEl = $('#results');
let results = [], resultIdx = 0;
function renderResults() {
  resultsEl.innerHTML = results.map((c, i) => {
    const t = jobType(c.job);
    return `<li data-i="${i}" class="${i === resultIdx ? 'on' : ''}"><span>@${esc(c.name)}</span><small>${c.business ? esc(c.business) : t ? esc(c.job) : c.party ? 'Party host' : 'Looking for work'}</small></li>`;
  }).join('') || (searchEl.value.trim() ? '<li><small>No citizen with that name yet. Follow to move in!</small></li>' : '');
}
searchEl.addEventListener('input', () => {
  const s = searchEl.value.trim().toLowerCase().replace(/^@/, '');
  const has = (v, w) => (v || '').toLowerCase().indexOf(w);
  // names first, then businesses, then jobs (so "designer" finds every designer in the city)
  const score = c => { const n = has(c.name, s), b = has(c.business, s); return n >= 0 ? n : b >= 0 ? 100 + b : 200 + has(c.job, s); };
  results = s ? citizens.filter(c => [c.name, c.business, c.job].some(v => has(v, s) >= 0))
    .sort((a, b) => score(a) - score(b)).slice(0, 8) : [];
  resultIdx = 0;
  renderResults();
});
searchEl.addEventListener('keydown', e => {
  if (e.key === 'ArrowDown') { resultIdx = Math.min(results.length - 1, resultIdx + 1); renderResults(); e.preventDefault(); }
  if (e.key === 'ArrowUp') { resultIdx = Math.max(0, resultIdx - 1); renderResults(); e.preventDefault(); }
  if (e.key === 'Enter' && results[resultIdx]) choose(results[resultIdx]);
  if (e.key === 'Escape') { searchEl.value = ''; results = []; renderResults(); searchEl.blur(); }
});
resultsEl.addEventListener('click', e => { const li = e.target.closest('li[data-i]'); if (li) choose(results[+li.dataset.i]); });
function choose(c) { searchEl.value = ''; results = []; renderResults(); searchEl.blur(); select(c); }

// citizen card
function neighbours(c) {
  const out = [];
  for (let j = Math.max(0, c._i - 30); j < Math.min(N, c._i + 30); j++) {
    if (j !== c._i) out.push([citizens[j]._pos.distanceTo(c._pos), citizens[j]]);
  }
  return out.sort((a, b) => a[0] - b[0]).slice(0, 2).map(x => x[1]);
}
function avatarColor(c) { return PEOPLE[hash(c.name) % PEOPLE.length]; }
function select(c, place) {
  if (!c) return;
  hideBuilding();
  selected = c;
  selAt = c._shop && place !== 'home' ? c._shop : { pos: c._pos, top: c._top };
  closePanelOnPhone();
  if (selAt === c._shop) flyToShop(selAt.pos); else flyTo(c._pos.clone().setY(1), 32, new THREE.Vector3(Math.sin(c._rot), 0, Math.cos(c._rot)));
  ringM.visible = true;
  marker.visible = selAt !== c._shop;      // the arrow would cover the shop's sign
  ringM.position.set(selAt.pos.x, 0.18, selAt.pos.z);
  selLabel.textContent = '@' + c.name + (c.business ? ` · ${c.business}` : '');
  selLabel.style.display = '';
  const t = jobType(c.job);
  const days = Math.max(0, DATA.day - (c.joined || DATA.day));
  $('#card-avatar').textContent = c.name.replace(/[^a-z0-9]/gi, '')[0]?.toUpperCase() || '?';
  $('#card-avatar').style.background = avatarColor(c);
  $('#card-name').textContent = '@' + c.name;
  $('#card-no').textContent = `Citizen #${(c._i + 1).toLocaleString()}`;
  const sub = t => `<span class="sub">${t}</span>`;
  $('#card-job').innerHTML = c.business ? `${esc(c.job || 'Shop owner')}${sub('Works at their own shop')}`
    : t ? `${esc(c.job)}${sub('Works at the ' + t.label)}` : c.party ? `Party host${sub('Throws a party at home every day. Everyone is invited')}` : '<span class="want">Looking for work. Comment a job on any post!</span>';
  document.querySelectorAll('.biz-row').forEach(e => e.hidden = !c.business);
  if (c.business) {
    const link = safeLink(c.link), ig = link.includes('instagram.com');
    const acts = (link ? `<a class="go" href="${esc(link)}" target="_blank" rel="noopener nofollow ugc">${ig ? 'Instagram' : 'Website'} ${icon('out')}</a>` : '') +
      (c._shop ? `<button class="go" data-go="shop">${icon('pin')} Shop #${c.plot + 1}</button>` : '');
    $('#card-biz').innerHTML = `<span class="biz">${esc(c.business)}</span>` +
      (c._shop ? '' : sub('Sign outside their home')) + (acts ? `<span class="acts">${acts}</span>` : '');
  }
  const next = [2, 5, 10][c._lv - 1], left = next - (c.comments || 0);
  $('#card-home').innerHTML = LEVELS[c._lv] + (next ? sub(`${left} more comment${left === 1 ? '' : 's'} to upgrade`) : sub('Top level')) +
    (c._shop ? `<span class="acts"><button class="go" data-go="home">${icon('home')} See home</button></span>` : '');
  $('#card-joined').textContent = `Day ${c.joined || 1} · ${days === 0 ? 'new today!' : `lived here ${days} day${days === 1 ? '' : 's'}`}`;
  $('#card-nbrs').innerHTML = neighbours(c).map(n => `<span class="nbr" data-n="${esc(n.name)}">@${esc(n.name)}</span>`).join(', ') || '—';
  $('#card').hidden = false;
  history.replaceState(null, '', '?c=' + encodeURIComponent(c.name));
}
$('#card-nbrs').addEventListener('click', e => { const n = e.target.dataset.n; if (n) select(byName.get(n)); });
$('#card').addEventListener('click', e => { const go = e.target.closest('[data-go]'); if (go && selected) select(selected, go.dataset.go); });
$('#card-close').addEventListener('click', deselect);
function deselect() {
  selected = selAt = null;
  $('#card').hidden = true;
  marker.visible = ringM.visible = false;
  selLabel.style.display = 'none';
  history.replaceState(null, '', location.pathname);
}

// building card: what the place is and who works there
const bcard = document.createElement('section');
bcard.className = 'card';
bcard.id = 'bcard';
bcard.hidden = true;
document.body.appendChild(bcard);
function showBuilding(id) {
  const b = buildings[id];
  if (!b) return;
  deselect();
  closePanelOnPhone();
  flyTo(b.pos.clone().setY(2), 38, b.face);
  const staff = citizens.filter(c => workType(c) === b.type), shown = staff.slice(0, 12);
  bcard.innerHTML = `<button class="close" aria-label="Close">×</button>
    <div class="card-name">${b.type.label}</div>
    <p class="b-about">${b.type.about}</p>
    <div class="b-staff"><small>${staff.length} ${staff.length === 1 ? 'person works' : 'people work'} here</small>
    ${shown.map(c => `<button class="go" data-n="${esc(c.name)}">@${esc(c.name)} · ${esc(c.job)}</button>`).join('')}
    ${staff.length > shown.length ? `<small>and ${staff.length - shown.length} more</small>` : ''}
    ${openedBy[id] ? `<small>Built because @${esc(openedBy[id].name)} asked for it.${staff.length ? '' : ' Comment a job to be the first to work here!'}</small>` : ''}</div>`;
  bcard.hidden = false;
}
function hideBuilding() { bcard.hidden = true; }
bcard.addEventListener('click', e => {
  if (e.target.closest('.close')) return hideBuilding();
  const n = e.target.closest('[data-n]');
  if (n) select(byName.get(n.dataset.n), 'home');
});

function toast(msg) {
  const t = $('#toast');
  t.textContent = msg; t.hidden = false;
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => t.hidden = true, 2200);
}
$('#btn-link').addEventListener('click', async () => {
  const url = location.origin + location.pathname + '?c=' + encodeURIComponent(selected.name);
  try { await navigator.clipboard.writeText(url); toast('Link copied. Share your home!'); } catch { prompt('Copy this link:', url); }
});

// story card (1080x1920 PNG for Instagram stories)
const logoImg = new Image();
logoImg.src = 'img/logo.svg';
function roundRect(ctx, x, y, w, h, r) { ctx.beginPath(); ctx.roundRect(x, y, w, h, r); }
$('#btn-story').addEventListener('click', async () => {
  const c = selected; if (!c) return;
  await document.fonts.ready;
  renderer.render(scene, camera);
  const W = 1080, Hh = 1920, cv = document.createElement('canvas');
  cv.width = W; cv.height = Hh;
  const x = cv.getContext('2d');
  const g = x.createLinearGradient(0, 0, W, Hh);
  g.addColorStop(0, '#1f2a55'); g.addColorStop(1, '#3a1f45');
  x.fillStyle = g; x.fillRect(0, 0, W, Hh);
  // snapshot of the city around their house
  const src = renderer.domElement, side = Math.min(src.width, src.height) * 0.8;
  x.save(); roundRect(x, 130, 280, 820, 820, 48); x.clip();
  x.drawImage(src, (src.width - side) / 2, (src.height - side) / 2, side, side, 130, 280, 820, 820);
  x.restore();
  // logo + city name, centred together
  x.font = '600 56px Fredoka';
  const nameW = x.measureText(CFG.name).width, logoS = 76, left = (W - (logoS + 18 + nameW)) / 2;
  if (logoImg.complete && logoImg.naturalWidth) x.drawImage(logoImg, left, 116, logoS, logoS);
  x.textAlign = 'left'; x.fillStyle = '#ffb547'; x.fillText(CFG.name, left + logoS + 18, 172);
  x.textAlign = 'center';
  x.fillStyle = '#b4b0c4'; x.font = '500 34px Inter'; x.fillText(`Day ${DATA.day}`, W / 2, 228);
  x.fillStyle = '#fff'; x.font = '700 76px Fredoka'; x.fillText('@' + c.name, W / 2, 1200, 960);
  x.fillStyle = '#b4b0c4'; x.font = '500 38px Inter'; x.fillText(`Citizen #${(c._i + 1).toLocaleString()}`, W / 2, 1258);
  const t = jobType(c.job);
  const rows = [
    ['Job', c.business ? `🏪 ${c.job || 'Shop owner'}` : t ? `${t.emoji} ${c.job}` : c.party ? '🎉 Party host' : '😴 Looking for work'],
    ...(c.business ? [['Business', `🏪 ${c.business}${c._shop ? ` · Shop #${c.plot + 1}` : ''}`]] : []),
    ['Home', `🏠 ${LEVELS[c._lv]}`],
    ['Moved in', `📅 Day ${c.joined || 1}`],
  ];
  rows.forEach(([k, val], i) => {
    const y = 1320 + i * 125;
    x.fillStyle = 'rgba(255,255,255,0.08)'; roundRect(x, 120, y, 840, 105, 28); x.fill();
    x.textAlign = 'left'; x.fillStyle = '#b4b0c4'; x.font = '500 34px Inter'; x.fillText(k, 160, y + 64);
    x.textAlign = 'right'; x.fillStyle = '#fff'; x.font = '600 42px Fredoka'; x.fillText(val, 920, y + 66, 560);
  });
  x.textAlign = 'center'; x.fillStyle = '#ffb547'; x.font = '600 44px Fredoka';
  x.fillText(`Follow @${CFG.instagram} to get your home`, W / 2, 1760, 980);
  x.fillStyle = '#b4b0c4'; x.font = '500 32px Inter'; x.fillText(CFG.website, W / 2, 1830);
  const a = document.createElement('a');
  a.download = `${c.name}-${CFG.name}.png`;
  a.href = cv.toDataURL('image/png');
  a.click();
  toast('Story card saved. Post it and tag us!');
});

// controls
const timeLabels = { auto: icon('auto'), day: icon('sun'), night: icon('moon') };
$('#btn-time').addEventListener('click', () => {
  timeMode = { auto: 'day', day: 'night', night: 'auto' }[timeMode];
  $('#btn-time').innerHTML = timeLabels[timeMode];
  toast({ auto: 'Time follows your clock', day: 'Daytime', night: 'Night time' }[timeMode]);
});
$('#btn-names').addEventListener('click', e => { showNames = !showNames; e.currentTarget.classList.toggle('on', showNames); frame = 0; });
$('#btn-home').addEventListener('click', () => { const h = homeView(); fly = { t: 0, fromT: controls.target.clone(), fromP: camera.position.clone(), toT: h.target, toP: h.pos }; });
function setReel(on) {
  document.body.classList.toggle('reel', on);
  $('#reel').hidden = !on;
  controls.autoRotate = on;
  if (on) { deselect(); hideBuilding(); toast('Reel mode. Press Esc to exit'); }
}
$('#btn-reel').addEventListener('click', () => setReel(true));
addEventListener('keydown', e => {
  if (e.key === 'Escape' && document.body.classList.contains('reel')) setReel(false);
  if (e.target.tagName === 'INPUT') return;
  if (e.key === 'r' || e.key === 'R') setReel(!document.body.classList.contains('reel'));
});

// click a house to see who lives there
const ray = new THREE.Raycaster(), mouse = new THREE.Vector2();
let down = null;
canvas.addEventListener('pointerdown', e => { down = [e.clientX, e.clientY]; });
canvas.addEventListener('pointerup', e => {
  if (!down || Math.hypot(e.clientX - down[0], e.clientY - down[1]) > 6) return;
  mouse.set(e.clientX / innerWidth * 2 - 1, -(e.clientY / innerHeight) * 2 + 1);
  ray.setFromCamera(mouse, camera);
  const hit = ray.intersectObjects(pickable.concat(shopPick, buildPick), false)[0];
  if (!hit) return;
  if (hit.object.userData.building) return showBuilding(hit.object.userData.building);
  const plot = hit.object.userData.plot;
  if (plot && plot.owner) select(plot.owner, 'shop');
  else if (plot) {
    toast('This space is free. Comment your business name and your shop goes here!');
    const join = document.querySelector('[data-tab=join]');
    if (join) { join.click(); $('#panel').classList.add('open'); }
  } else if (hit.object.userData.citizen != null) select(citizens[hit.object.userData.citizen], 'home');
  else if (hit.instanceId != null) select(citizens[hit.instanceId], 'home');
});
canvas.addEventListener('pointermove', e => {
  if (e.buttons) return;
  mouse.set(e.clientX / innerWidth * 2 - 1, -(e.clientY / innerHeight) * 2 + 1);
  ray.setFromCamera(mouse, camera);
  canvas.style.cursor = ray.intersectObjects(pickable.concat(shopPick, buildPick), false).length ? 'pointer' : '';
});

// ---------- main loop ----------
function resize() {
  renderer.setSize(innerWidth, innerHeight, false);
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
}
addEventListener('resize', resize);
resize();

const clock = new THREE.Clock();
function tick(dt, t) {
  updateSky(dt);
  animations.forEach(f => f(t, dt, night));
  updateWalkers(t, dt);
  if (fly) {
    fly.t = Math.min(1, fly.t + dt / 1.3);
    const e = fly.t < 0.5 ? 4 * fly.t ** 3 : 1 - (-2 * fly.t + 2) ** 3 / 2;
    controls.target.lerpVectors(fly.fromT, fly.toT, e);
    camera.position.lerpVectors(fly.fromP, fly.toP, e);
    if (fly.t >= 1) fly = null;
  }
  if (selected) {
    marker.position.set(selAt.pos.x, selAt.top + 0.6 + Math.sin(t * 3) * 0.3, selAt.pos.z);
    marker.rotation.y = t * 2;
    ringM.scale.setScalar(1 + Math.sin(t * 3) * 0.08);
  }
  for (const c of clouds) { c.position.x += dt * 2; if (c.position.x > 220) c.position.x = -220; }
  controls.update();
  updateSun();
  renderer.render(scene, camera);
  updateLabels();
}
function loop() {
  if (!recording.manual) tick(Math.min(clock.getDelta(), 0.05), clock.elapsedTime);
  requestAnimationFrame(loop);
}

// brand/reel.html drives the city frame by frame through this to record smooth videos
const recording = window.__city = {
  manual: false, time: 0, camera, controls, renderer, citizens, buildings, walkers: walkers.length,
  frame(dt) { this.time += dt; tick(dt, this.time); },
  plots,
  setHouseCount(n) {
    Object.values(H).forEach(m => m.count = Math.min(n, N));
    citizens.forEach(c => { if (c._homeSign) c._homeSign.visible = c._i < n; if (c._pet) c._pet.visible = c._i < n; if (c._party) c._party.visible = c._i < n; (c._extras || []).forEach(x => x.visible = c._i < n); });
    plots.forEach(p => { if (p.owner) p.group.visible = p.owner._i < n; });      // a shop appears with its owner
  },
  setWalkers(on) { pBody.count = pHead.count = on ? walkers.length : 0; },
  setTime(mode) { timeMode = mode; night = mode === 'night' ? 1 : 0; },
  // world point -> 0..1 screen position, for drawing labels onto recorded frames
  project(x, y, z) { const p = new THREE.Vector3(x, y, z).project(camera); return { x: (p.x + 1) / 2, y: (1 - p.y) / 2, visible: p.z < 1 }; },
};

// ?time=day|night and ?view=plaza let brand.html take clean pictures of the city.
// This runs before the first frame, because hidden frames may only ever draw that one.
{
  const p = new URLSearchParams(location.search);
  if (p.get('time') === 'day' || p.get('time') === 'night') { timeMode = p.get('time'); night = timeMode === 'night' ? 1 : 0; }
  if (p.get('view') === 'plaza') { camera.position.set(0, 15, 27); controls.target.set(0, 4, -6); }
}

loop();

// open a shared link straight to that citizen
const shared = new URLSearchParams(location.search).get('c');
setTimeout(() => {
  $('#loader').classList.add('gone');
  if (shared && byName.get(shared)) select(byName.get(shared));
  else showWelcome();
}, 400);

// ---------- three ways in: business, work, home ----------
// One set of words for the welcome screen and the Join tab, so they always say the same thing.
const shopsFree = plots.filter(p => !p.owner).length;
const PATHS = {
  business: {
    icon: 'shop', door: 'I run a business', note: shopsFree ? `Founders and shop owners · ${shopsFree} of ${SHOP_PLOTS} shop spaces left` : 'Founders and shop owners',
    title: 'Give your business a shop in the city',
    perks: ['Your business name on a shop sign in the town square', 'A button on your shop that opens your website or Instagram', 'A spot in the Shops directory, so people can search for you'],
    steps: [['Follow @' + CFG.instagram, 'You get a home in the city first.'],
      ['Comment your business on any post', 'Your job, the business name and its link, split with | like below.'],
      ['Your shop opens', 'We reply to your comment when it is up.']],
    say: 'Founder | Your Business | yourlink.com',
  },
  work: {
    icon: 'work', door: "I'm looking for work", note: 'Freelancers, creators and job seekers',
    title: 'Put your skills on the map',
    perks: ['Your job on your citizen card, for everyone who visits', 'A place at the building for your field, like the Tech Hub or the Workshop', 'Easy to find: anyone can search the city for your job'],
    steps: [['Follow @' + CFG.instagram, 'You get a home in the city first.'],
      ['Comment your job or skill on any post', 'Be specific: "3D designer" says more than "designer".'],
      ['You go to work', 'You show up at your building. We reply to your comment when you are in.']],
    say: '3D designer',
  },
  home: {
    icon: 'home', door: 'I just want a house', note: 'Everyone is welcome',
    title: 'Get a home and grow it',
    perks: ['A house with your name over it', 'Levels as you comment: Hut, House, Villa, Mansion', 'A story card of your house to share'],
    steps: [['Follow @' + CFG.instagram, 'A home is built for you.'],
      ['Comment any job, real or not', 'Pirate, wizard, astronaut… your citizen goes to work.'],
      ['Keep commenting', 'Every few comments your house gets bigger.']],
    say: 'Pirate',
  },
};
const pathBody = k => {
  const p = PATHS[k];
  return `<h3 class="path-title">${esc(p.title)}</h3>
    <ul class="perks">${p.perks.map(x => `<li>${icon('check')}<span>${esc(x)}</span></li>`).join('')}</ul>
    <ol class="steps">${p.steps.map(([b, t]) => `<li><b>${esc(b)}</b><span>${esc(t)}</span></li>`).join('')}</ol>
    <div class="say"><small>Comment this</small><code>${esc(p.say)}</code><button class="go" data-copy="${esc(p.say)}">${icon('copy')} Copy</button></div>`;
};
document.addEventListener('click', async e => {
  const b = e.target.closest('[data-copy]');
  if (!b) return;
  try { await navigator.clipboard.writeText(b.dataset.copy); toast('Copied. Paste it as a comment on Instagram'); } catch { prompt('Copy this:', b.dataset.copy); }
});
// Join tab: pick a path, see what you get and what to comment
if ($('#join-paths')) {
  const short = { business: 'Business', work: 'Job seeker', home: 'Resident' };
  $('#join-paths').innerHTML = Object.keys(PATHS).map(k => `<button data-path="${k}" role="tab">${icon(PATHS[k].icon)}<span>${short[k]}</span></button>`).join('');
  const pick = k => {
    $('#join-paths').querySelectorAll('button').forEach(b => { const on = b.dataset.path === k; b.classList.toggle('on', on); b.setAttribute('aria-selected', on); });
    $('#join-path').innerHTML = pathBody(k);
  };
  $('#join-paths').addEventListener('click', e => { const b = e.target.closest('[data-path]'); if (b) pick(b.dataset.path); });
  pick('business');
}

// ---------- first-visit welcome ----------
// Only for real visitors: not inside brand.html's picture frames, not on links with ?c= / ?time= / ?view=.
function showWelcome() {
  const w = $('#welcome');
  if (!w || window.self !== window.top || location.search) return;
  let seen = false;
  try { seen = localStorage.getItem('fp-welcomed') === '1'; } catch {}
  if (seen) return;
  $('#welcome-stats').textContent = `Day ${DATA.day} · ${N.toLocaleString()} ${N === 1 ? 'citizen' : 'citizens'}`;
  w.hidden = false;
  const close = then => {
    w.hidden = true;
    try { localStorage.setItem('fp-welcomed', '1'); } catch {}
    if (then) then();
  };
  $('#welcome-doors').innerHTML = Object.keys(PATHS).map(k => `<button class="door" data-path="${k}">
      <span class="door-icon">${icon(PATHS[k].icon)}</span><span class="door-txt"><b>${esc(PATHS[k].door)}</b><small>${esc(PATHS[k].note)}</small></span>${icon('next')}</button>`).join('');
  const view = k => {
    $('#welcome-pick').hidden = !!k;
    $('#welcome-path').hidden = !k;
    $('.welcome-card').classList.toggle('in-path', !!k);
    if (k) { $('#welcome-path-body').innerHTML = pathBody(k); $('#welcome-back').focus(); }
    else $('#welcome-doors').querySelector('.door').focus();
  };
  $('#welcome-doors').addEventListener('click', e => { const d = e.target.closest('[data-path]'); if (d) view(d.dataset.path); });
  $('#welcome-back').onclick = () => view(null);
  $('#welcome-explore').onclick = () => close();
  $('#welcome-go').onclick = () => close();
  $('#welcome-find').onclick = () => close(() => searchEl.focus());
  w.addEventListener('click', e => { if (e.target === w) close(); });
  addEventListener('keydown', e => { if (e.key === 'Escape' && !w.hidden) close(); });
  $('#welcome-doors').querySelector('.door').focus();
}
