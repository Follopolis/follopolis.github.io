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
// from the middle out: fountain, shops (SHOP_R), job buildings (JOB_R), edge of the square (PLAZA_R), homes
const CELL = 4, ROAD_EVERY = 3, PLAZA_R = 40, JOB_R = 29, SHOP_R = 16;
const ROAD_GAP = CELL * ROAD_EVERY;

function makeLots(n) {
  const R = Math.ceil((Math.sqrt(36 * Math.max(n, 1) / Math.PI) + PLAZA_R) / CELL) + 4;
  const lots = [];
  for (let gx = -R; gx <= R; gx++) for (let gz = -R; gz <= R; gz++) {
    if (gx % ROAD_EVERY === 0 || gz % ROAD_EVERY === 0) continue;
    const x = gx * CELL, z = gz * CELL, d = Math.hypot(x, z);
    if (d < PLAZA_R) continue;
    lots.push({ x, z, d, a: Math.atan2(z, x) });
  }
  lots.sort((a, b) => a.d - b.d || a.a - b.a);
  return lots;
}
const N = citizens.length;
assignPlots(citizens);               // fills in anything data.js doesn't have yet
const homes = citizens.reduce((m, c) => Math.max(m, c.home + 1), 0);
const lots = makeLots(homes);
const cityR = Math.max(PLAZA_R + 8, (homes ? lots[homes - 1].d : PLAZA_R) + CELL);

// ---------- ground, roads, plaza ----------
const ground = new THREE.Mesh(new THREE.CircleGeometry(1400, 64).rotateX(-Math.PI / 2), mat('#7fae4f'));
ground.receiveShadow = true;
scene.add(ground);
// a slightly brighter meadow under the city
const meadow = new THREE.Mesh(new THREE.CircleGeometry(cityR + 10, 64).rotateX(-Math.PI / 2), mat('#8bbb58'));
meadow.position.y = 0.01;
meadow.receiveShadow = true;
scene.add(meadow);

{
  const roadMat = mat('#d9c596');
  const roads = new THREE.Group();
  const lim = cityR + 2;
  for (let k = -Math.floor(lim / ROAD_GAP); k <= Math.floor(lim / ROAD_GAP); k++) {
    const p = k * ROAD_GAP, half = Math.sqrt(Math.max(0, lim * lim - p * p));
    if (half < 1) continue;
    const a = new THREE.Mesh(G.box, roadMat); a.scale.set(1.8, 0.04, half * 2); a.position.set(p, 0.01, 0);
    const b = new THREE.Mesh(G.box, roadMat); b.scale.set(half * 2, 0.04, 1.8); b.position.set(0, 0.012, p);
    a.receiveShadow = b.receiveShadow = true;
    roads.add(a, b);
  }
  scene.add(roads);

  const plaza = new THREE.Mesh(new THREE.CylinderGeometry(PLAZA_R - 3, PLAZA_R - 3, 0.12, 64), mat('#e2d6bd'));
  plaza.position.y = 0.06;
  plaza.receiveShadow = true;
  scene.add(plaza);
  const ring = new THREE.Mesh(new THREE.RingGeometry(9, 10.2, 48).rotateX(-Math.PI / 2), mat('#cbbd9f'));
  ring.position.y = 0.13;
  scene.add(ring);
}

// ---------- which workplaces stand, and where ----------
// a building appears when someone works there. People with a business work at their own shop instead.
const workType = c => (c.business ? null : jobType(c.job));
const jobCount = {};
for (const c of citizens) { const t = workType(c); if (t) jobCount[t.id] = (jobCount[t.id] || 0) + 1; }
// the workplaces that exist share the ring evenly, in the order of JOB_TYPES, so they never bunch up
const activeTypes = JOB_TYPES.filter(t => jobCount[t.id]);
const jobAngle = id => activeTypes.findIndex(t => t.id === id) / Math.max(activeTypes.length, 1) * Math.PI * 2 + 0.2;

// fountain at the centre
{
  const f = new THREE.Group();
  part(f, G.cyl, '#bfb6a6', 0, 0, 0, 7, 0.8, 7);
  const water = part(f, G.cyl, '#5fb8e6', 0, 0.8, 0, 6.2, 0.05, 6.2, { mat: mat('#5fb8e6', { roughness: 0.2, metalness: 0.1 }) });
  part(f, G.cyl, '#bfb6a6', 0, 0, 0, 1, 2.6, 1);
  part(f, G.cyl, '#bfb6a6', 0, 2.6, 0, 3, 0.35, 3);
  const jet = part(f, G.ball, '#bfe7fb', 0, 3.3, 0, 1, 1.2, 1, { mat: mat('#bfe7fb', { transparent: true, opacity: 0.8 }) });
  animations.push(t => { jet.scale.y = 1.1 + Math.sin(t * 4) * 0.25; water.position.y = 0.8 + Math.sin(t * 2) * 0.02; });
  scene.add(f);

  // lamps around the plaza
  for (let i = 0; i < 14; i++) {
    const a = i / 14 * Math.PI * 2, lamp = new THREE.Group();
    part(lamp, G.cyl, '#3b3b46', 0, 0, 0, 0.18, 2.6, 0.18);
    part(lamp, G.ball, '#fff', 0, 2.75, 0, 0.55, 0.55, 0.55, { mat: glow('#fff6dc', '#ffd27a') });
    lamp.position.set(Math.cos(a) * (PLAZA_R - 4.5), 0, Math.sin(a) * (PLAZA_R - 4.5));
    scene.add(lamp);
  }
  // round trees inside the plaza
  // one tree in each gap between workplaces, so trees never stand in front of a building
  const treeAngles = activeTypes.length >= 3
    ? activeTypes.map(t => jobAngle(t.id) + Math.PI / activeTypes.length)
    : [...Array(8)].map((_, i) => (i + 0.5) / 8 * Math.PI * 2);
  for (const a of treeAngles) {
    const t = new THREE.Group();
    part(t, G.cyl, '#7a5638', 0, 0, 0, 0.35, 1.4, 0.35);
    part(t, G.ball, '#4f9a45', 0, 2.2, 0, 2.4, 2.2, 2.4);
    t.position.set(Math.cos(a) * 22, 0, Math.sin(a) * 22);
    scene.add(t);
  }
}

// ---------- job buildings ----------

function roofHouse(g, wall, roof, w, h, d, x = 0, z = 0) {
  part(g, G.box, wall, x, 0, z, w, h, d);
  part(g, G.prism, roof, x, h, z, w * 1.08, h * 0.55, d / 1.15 * 1.1);
}
const BUILDERS = {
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
  },
  hospital(g) {
    part(g, G.box, '#f4f4f2', 0, 0, 0, 5.5, 5, 4);
    part(g, G.box, '#d8dde3', 0, 5, 0, 5.8, 0.3, 4.3);
    part(g, G.box, '#e03a3a', 0, 3.2, 2.02, 0.5, 1.6, 0.06);
    part(g, G.box, '#e03a3a', 0, 3.75, 2.02, 1.6, 0.5, 0.06);
    for (const x of [-1.8, 1.8]) for (const y of [1.2, 3]) part(g, G.box, '#000', x, y, 2.02, 1, 0.8, 0.05, { mat: glow('#8fb6d3') });
  },
  rocket(g) {
    part(g, G.cyl, '#8a8f99', 0, 0, 0, 6, 0.5, 6);
    const r = new THREE.Group();
    part(r, G.cyl, '#f2f2f2', 0, 0, 0, 1.6, 6, 1.6);
    part(r, G.cone, '#e03a3a', 0, 6, 0, 1.6, 2.2, 1.6);
    part(r, G.ball, '#4fc1e9', 0, 4.3, 0.75, 0.6, 0.6, 0.3);
    for (let i = 0; i < 3; i++) part(r, G.box, '#e03a3a', Math.cos(i * 2.09) * 0.9, 0, Math.sin(i * 2.09) * 0.9, 0.12, 1.6, 0.9, { ry: -i * 2.09 });
    const flame = part(r, G.cone, '#ffb547', 0, -1.2, 0, 1.1, 1.4, 1.1, { mat: glow('#ffb547', '#ff7a00'), rx: Math.PI });
    flame.position.y = 0;
    r.position.y = 0.5;
    g.add(r);
    // the rocket lifts off for a few seconds every minute
    animations.push(t => {
      const p = (t % 60) / 60;
      const lift = p > 0.85 ? Math.pow((p - 0.85) / 0.15, 2) * 60 : 0;
      r.position.y = 0.5 + lift;
      flame.visible = p > 0.82;
      flame.scale.y = 1.4 + Math.sin(t * 30) * 0.3;
      flame.material.emissiveIntensity = 2;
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
    part(g, G.box, '#2f4f8f', 0, 0, 0, 5.2, 3.4, 4);
    part(g, G.box, '#e7ebf3', 0, 3.4, 0, 5.5, 0.3, 4.3);
    part(g, G.box, '#e7ebf3', 0, 2.2, 2.02, 3.2, 0.6, 0.05);
    const red = part(g, G.box, '#f00', -0.5, 3.7, 0, 0.8, 0.4, 0.5, { mat: glow('#ff4040', '#ff0000') });
    const blue = part(g, G.box, '#00f', 0.5, 3.7, 0, 0.8, 0.4, 0.5, { mat: glow('#4060ff', '#2050ff') });
    animations.push(t => { const on = Math.sin(t * 8) > 0; red.material.emissiveIntensity = on ? 2 : 0.1; blue.material.emissiveIntensity = on ? 0.1 : 2; });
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
  },
  tech(g) {
    part(g, G.box, '#d7e3ee', 0, 0, 0, 5.4, 0.4, 4.2);
    part(g, G.box, '#2c3e66', 0, 0.4, 0, 5, 4.4, 3.6);
    for (let y = 0; y < 3; y++) for (let k = 0; k < 4; k++) part(g, G.box, '#fff', -1.75 + k * 1.17, 1.15 + y * 1.2, 1.82, 0.9, 0.8, 0.06, { mat: glow('#7fd4f5', '#5fe0ff') });
    part(g, G.box, '#1c2747', 0, 4.8, 0, 5.2, 0.25, 3.8);
    part(g, G.box, '#1c2747', 0, 5.05, 0.9, 3.4, 1.3, 0.2);
    // the sign says </>
    const ink = glow('#7dffc8', '#4dffb4');
    part(g, G.box, '#fff', -0.95, 5.65, 1.02, 0.6, 0.14, 0.06, { mat: ink, rz: 0.6 });
    part(g, G.box, '#fff', -0.95, 5.36, 1.02, 0.6, 0.14, 0.06, { mat: ink, rz: -0.6 });
    part(g, G.box, '#fff', 0.1, 5.3, 1.02, 0.14, 0.9, 0.06, { mat: ink, rz: -0.3 });
    part(g, G.box, '#fff', 0.95, 5.65, 1.02, 0.6, 0.14, 0.06, { mat: ink, rz: -0.6 });
    part(g, G.box, '#fff', 0.95, 5.36, 1.02, 0.6, 0.14, 0.06, { mat: ink, rz: 0.6 });
    part(g, G.cyl, '#8a94a6', -1.8, 5.05, -1, 0.12, 2.4, 0.12);
    const ping = part(g, G.ball, '#f00', -1.8, 7.5, -1, 0.4, 0.4, 0.4, { mat: glow('#ff6f91', '#ff3d77') });
    animations.push(t => { ping.scale.setScalar(0.35 + Math.abs(Math.sin(t * 2)) * 0.2); });
  },
  airbase(g) {
    // runway: dark strip, centre dashes, white stripes at both ends
    part(g, G.box, '#5c6068', 0, 0.1, 1.2, 9.6, 0.06, 3.6);
    for (let i = 0; i < 5; i++) part(g, G.box, '#f2efe8', -3.2 + i * 1.6, 0.16, 1.2, 0.8, 0.02, 0.14);
    for (const x of [-4.4, 4.4]) for (let k = 0; k < 5; k++) part(g, G.box, '#f2efe8', x, 0.16, 0.2 + k * 0.5, 0.5, 0.02, 0.22);
    // smoke puffs, shared by everything that flies or fires
    // one instanced mesh for every puff, so 170 puffs cost a single draw
    const PUFFS = 170, puffMesh = new THREE.InstancedMesh(G.ball, new THREE.MeshBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0.6, depthWrite: false }), PUFFS);
    puffMesh.frustumCulled = false;
    g.add(puffMesh);
    const NONE = new THREE.Matrix4().makeScale(0, 0, 0);
    const puffs = [], pm = new THREE.Matrix4(), pq = new THREE.Quaternion(), pscl = new THREE.Vector3(), pcol = new THREE.Color();
    for (let i = 0; i < PUFFS; i++) { puffs.push({ pos: new THREE.Vector3(), life: 9, max: 1, size: 0 }); puffMesh.setMatrixAt(i, NONE); puffMesh.setColorAt(i, pcol.set('#fff')); }
    let puffI = 0;
    const puff = (pos, color, size, max) => {
      const i = puffI++ % PUFFS, q = puffs[i];
      q.life = 0; q.max = max; q.size = size;
      q.pos.copy(pos);
      puffMesh.setColorAt(i, pcol.set(color));
      puffMesh.instanceColor.needsUpdate = true;
    };

    // a fighter jet model: pivot faces where it's going, bank rolls it, the model's nose points along +z
    const makeJet = (accent, body = '#9aa6b5') => {
      const pivot = new THREE.Group(), bank = new THREE.Group(), jet = new THREE.Group(), dark = '#5f6b7a';
      part(jet, G.box, body, 0, 0.38, 0, 3, 0.45, 0.5);
      part(jet, G.cone, body, 1.5, 0.6, 0, 0.5, 1.2, 0.5, { rz: -Math.PI / 2 });
      part(jet, G.ball, '#4fc1e9', 0.75, 0.86, 0, 1, 0.36, 0.36, { mat: mat('#4fc1e9', { roughness: 0.15, metalness: 0.3 }) });
      for (const z of [-0.33, 0.33]) part(jet, G.box, dark, 0.3, 0.42, z, 0.9, 0.34, 0.18);
      for (const s of [-1, 1]) {
        part(jet, G.box, dark, -0.35, 0.55, s * 0.85, 1.7, 0.05, 1.3, { ry: s * 0.45 });
        part(jet, G.box, dark, -0.55, 0.55, s * 0.4, 1.6, 0.05, 0.6);
        part(jet, G.box, body, -1.3, 0.75, s * 0.22, 0.7, 0.8, 0.05, { rx: s * 0.3 });
        part(jet, G.box, accent, -1.45, 1.35, s * 0.4, 0.4, 0.16, 0.05, { rx: s * 0.3 });
        part(jet, G.box, accent, -0.4, 0.58, s * 1.3, 0.5, 0.06, 0.3, { ry: s * 0.45 });
        part(jet, G.box, dark, -1.3, 0.5, s * 0.6, 0.6, 0.05, 0.6);
        part(jet, G.cyl, '#3a3a40', -1.5, 0.6, s * 0.13, 0.26, 0.3, 0.26, { rz: Math.PI / 2 });
      }
      const fire = part(jet, G.cone, '#ffb547', -1.75, 0.6, 0, 0.42, 1.4, 0.42, { mat: new THREE.MeshStandardMaterial({ color: '#ffb547', emissive: '#ff7a00', emissiveIntensity: 2.2 }), rz: Math.PI / 2 });
      fire.castShadow = false;
      const gear = new THREE.Group();
      for (const [x, z] of [[1, 0], [-0.6, -0.45], [-0.6, 0.45]]) part(gear, G.box, '#333', x, 0, z, 0.1, 0.38, 0.1);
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
    const C = new THREE.Vector3(0, 16, JOB_R), R = JOB_R + 22;
    const path = [[0.2, 0.16, 1.2], [3.2, 0.16, 1.2], [5.6, 1.4, 1.2], [7.6, 6, 1.2], [11, 11, 1.4], [18, 15, 2], [27, 16.5, 3]].map(p => new THREE.Vector3(...p));
    for (let th = -0.62; th <= 3.76 + Math.PI * 2; th += 0.5) path.push(new THREE.Vector3(C.x + Math.cos(th) * R, C.y + Math.sin(th * 2) * 2, C.z + Math.sin(th) * R));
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
      part(g, G.cyl, '#d8dde3', 4.6, 0, -2.6, 0.1, 3.4, 0.1);
      part(g, G.ball, '#ffd34f', 4.6, 3.45, -2.6, 0.18, 0.18, 0.18);
      flag = new THREE.Group();
      part(flag, G.box, '#ff6f91', 0.55, 0, 0, 1.1, 0.65, 0.04);
      part(flag, G.box, '#ffffff', 0.55, 0.22, 0.01, 1.1, 0.12, 0.04);
      flag.position.set(4.6, 2.6, -2.6);
      g.add(flag);
    }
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
        const k = q.life / q.max, sz = (q.size + q.life * 0.7) * (1 - k * k);
        puffMesh.setMatrixAt(i, pm.compose(q.pos, pq, pscl.setScalar(Math.max(0, sz))));
      });
      puffMesh.instanceMatrix.needsUpdate = true;

    });
  },
  workshop(g) {
    roofHouse(g, '#a07a55', '#5b4636', 4.6, 3, 3.6);
    part(g, G.box, '#5b4636', 0, 0, 1.82, 1.6, 2, 0.05);
    part(g, G.box, '#7a5a48', 1.5, 3, -0.8, 0.6, 2.6, 0.6);
    part(g, G.box, '#c9a67a', -3, 0, 1, 1.2, 1, 1.2);
    part(g, G.box, '#c9a67a', -3, 1, 1, 1, 0.8, 1, { ry: 0.4 });
  },
};

const buildPick = [];   // building parts that can be clicked
const buildings = {};   // type id -> { pos, label }
JOB_TYPES.forEach((type, i) => {
  if (!jobCount[type.id]) return;
  const a = jobAngle(type.id);
  const g = new THREE.Group();
  BUILDERS[type.id](g, type);
  g.position.set(Math.cos(a) * JOB_R, 0, Math.sin(a) * JOB_R);
  g.rotation.y = Math.atan2(-Math.cos(a), -Math.sin(a));   // face the fountain
  const s = 0.9 + Math.min(jobCount[type.id], 30) / 60;     // busier buildings grow a little
  g.scale.setScalar(s);
  scene.add(g);
  const door = new THREE.Vector3(Math.cos(a) * (JOB_R - 4.5), 0, Math.sin(a) * (JOB_R - 4.5));
  g.traverse(m => { if (m.isMesh) { m.userData.building = type.id; buildPick.push(m); } });
  buildings[type.id] = { pos: g.position.clone(), group: g, door, type, top: (type.id === 'tower' ? 15 : type.id === 'dragon' ? 9 : 8) * s };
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
  const x = lot.x + (r() - 0.5) * 0.5, z = lot.z + (r() - 0.5) * 0.5;
  const rot = Math.floor(r() * 4) * Math.PI / 2;
  c._i = i; c._lv = lv; c._rot = rot;
  c._pos = new THREE.Vector3(x, 0, z);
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
const shopAt = [];
citizens.forEach(c => { if (c.business && c.plot != null) shopAt[c.plot] = c; });
const plots = [];         // { n, x, z, owner, group }
const shopPick = [];      // things in the square that can be clicked
// where shop #n stands: each new shop takes the free space farthest from the others,
// so the first few are spread around the fountain instead of sitting in a row (shop numbers never change)
const SEAT = (() => {
  const seats = [0], dist = (a, b) => { const d = Math.abs(a - b) % SHOP_PLOTS; return Math.min(d, SHOP_PLOTS - d); };
  while (seats.length < SHOP_PLOTS) {
    let best = -1, bestD = -1;
    for (let k = 0; k < SHOP_PLOTS; k++) {
      if (seats.includes(k)) continue;
      const d = Math.min(...seats.map(x => dist(x, k)));
      if (d > bestD) { bestD = d; best = k; }
    }
    seats.push(best);
  }
  return seats;
})();
for (let n = 0; n < SHOP_PLOTS; n++) {
  const a = -Math.PI / 2 + (SEAT[n] + 0.5) / SHOP_PLOTS * Math.PI * 2, c = shopAt[n];
  const g = new THREE.Group();
  g.position.set(Math.cos(a) * SHOP_R, 0.1, Math.sin(a) * SHOP_R);
  g.rotation.y = Math.atan2(-Math.cos(a), -Math.sin(a));      // the front faces the fountain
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
  } else {
    part(g, G.box, '#7a5638', 0, 0, 0, 0.14, 0.9, 0.14);
    board(g, signTexture(['YOUR SHOP', 'HERE'], '#fff8ee', '#c2185b'), 0, 0.85, 0, 1.9, 0.6, '#7a5638');
  }
  scene.add(g);
  const plot = { n, x: g.position.x, z: g.position.z, owner: c || null, group: g };
  g.traverse(m => { if (m.isMesh) { m.userData.plot = plot; shopPick.push(m); } });
  plots.push(plot);
  if (c) c._shop = { pos: new THREE.Vector3(g.position.x, 0, g.position.z), top: c.look ? 5.6 : 4.4, plot, angle: a };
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

// ---------- forest around the edge ----------
{
  const count = 900, r = rng(7);
  const trunk = new THREE.InstancedMesh(G.cyl, mat('#6e4c32'), count);
  const leaves = new THREE.InstancedMesh(G.cone, white, count);
  trunk.castShadow = leaves.castShadow = true;
  const greens = ['#3f7d3a', '#4c8c3f', '#2f6b38', '#5c9a45'];
  for (let i = 0; i < count; i++) {
    const a = r() * Math.PI * 2, d = cityR + 4 + Math.pow(r(), 0.7) * 70, s = 0.8 + r() * 0.9;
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
    const ringDoor = JOB_R - 4.5, gap = c._shop && c._shop.angle + Math.PI / SHOP_PLOTS;
    // shop owners leave the ring through the gap beside their shop
    const door = c._shop ? new THREE.Vector3(Math.cos(gap) * ringDoor, 0, Math.sin(gap) * ringDoor) : buildings[workType(c).id].door;
    const r = rng(hash(c.name) ^ 99);
    const hx = c._pos.x, hz = c._pos.z;
    const roadX = Math.round(hx / ROAD_GAP) * ROAD_GAP;
    const pts = [new THREE.Vector3(hx, 0, hz), new THREE.Vector3(roadX, 0, hz)];
    const ringR = Math.hypot(door.x, door.z);
    {
      // walk in to the ring in front of the job buildings, then around it, so nobody walks through a shop
      const straight = Math.abs(roadX) < ringR ? Math.sqrt(ringR * ringR - roadX * roadX) * (Math.sign(hz) || 1) : hz;
      const a0 = Math.atan2(straight, roadX), a1 = Math.atan2(door.z, door.x);
      const turn = Math.atan2(Math.sin(a1 - a0), Math.cos(a1 - a0)), steps = Math.max(1, Math.ceil(Math.abs(turn) / 0.25));
      for (let k = 0; k <= steps; k++) pts.push(new THREE.Vector3(Math.cos(a0 + turn * k / steps) * ringR, 0, Math.sin(a0 + turn * k / steps) * ringR));
    }
    if (c._shop) pts.push(new THREE.Vector3(Math.cos(gap) * (SHOP_R - 3.4), 0, Math.sin(gap) * (SHOP_R - 3.4)),
      new THREE.Vector3(Math.cos(c._shop.angle) * (SHOP_R - 2.8), 0, Math.sin(c._shop.angle) * (SHOP_R - 2.8)));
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
const homeView = () => ({ target: new THREE.Vector3(0, 0, 0), pos: new THREE.Vector3(0, cityR * 1.1 + 16, cityR * 1.2 + 22) });
controls.maxDistance = cityR * 3 + 150;
{ const h = homeView(); camera.position.copy(h.pos); controls.target.copy(h.target); }
let fly = null;
function flyTo(target, distance = 32) {
  const dir = camera.position.clone().sub(controls.target).setY(0).normalize();
  if (!isFinite(dir.x) || dir.lengthSq() < 0.1) dir.set(0, 0, 1);
  const pos = target.clone().addScaledVector(dir, distance * 0.8).setY(distance * 0.75);
  fly = { t: 0, fromT: controls.target.clone(), fromP: camera.position.clone(), toT: target.clone(), toP: pos };
}

// stand by the fountain and look at the shop's front
function flyToShop(pos) {
  const r = Math.hypot(pos.x, pos.z), k = (r - 13) / r;
  fly = { t: 0, fromT: controls.target.clone(), fromP: camera.position.clone(),
    toT: pos.clone().setY(1.8), toP: new THREE.Vector3(pos.x * k, 8.5, pos.z * k) };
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
  return { el, pos: b.pos.clone().setY(b.top), long: `${b.type.label} · ${jobCount[b.type.id]}`, short: b.type.emoji };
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
  if (selAt === c._shop) flyToShop(selAt.pos); else flyTo(c._pos.clone().setY(1));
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
  flyTo(b.pos.clone().setY(2), 38);
  const staff = citizens.filter(c => workType(c) === b.type), shown = staff.slice(0, 12);
  bcard.innerHTML = `<button class="close" aria-label="Close">×</button>
    <div class="card-name">${b.type.label}</div>
    <p class="b-about">${b.type.about}</p>
    <div class="b-staff"><small>${staff.length} ${staff.length === 1 ? 'person works' : 'people work'} here</small>
    ${shown.map(c => `<button class="go" data-n="${esc(c.name)}">@${esc(c.name)} · ${esc(c.job)}</button>`).join('')}
    ${staff.length > shown.length ? `<small>and ${staff.length - shown.length} more</small>` : ''}</div>`;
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
  } else if (hit.instanceId != null) select(citizens[hit.instanceId], 'home');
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
    citizens.forEach(c => { if (c._homeSign) c._homeSign.visible = c._i < n; if (c._pet) c._pet.visible = c._i < n; if (c._party) c._party.visible = c._i < n; });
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
