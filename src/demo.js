import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { MobileControls } from './mobile-controls.js';
import { CameraRig } from './camera-rig.js';
import { MissionSystem } from './mission-system.js';
import { buildSky, buildLights, followSun, mergeStatic, tuneImportedMaterials, grassTexture, stubbleTexture, skyAt, phaseAt, DAY_PHASES, applyTimeOfDay } from './environment.js';
import { buildPlow, DustEmitter, buildCabInterior, buildHeadlights, buildTrailer, buildSeeder, buildHarvester, buildCropField, buildFarmyard, clayTexture, trackTexture } from './props.js';
import { WeatherSystem } from './weather.js';
import { EngineAudio, AmbientAudio } from './engine-audio.js';

const BASE = import.meta.env.BASE_URL;
const $ = (s) => document.querySelector(s);
const canvas = $('#game-canvas');

/* ------------------------------- renderer -------------------------------- */
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
const MAX_PIXEL_RATIO = Math.min(window.devicePixelRatio || 1, 1.5);
let pixelRatio = MAX_PIXEL_RATIO;
renderer.setPixelRatio(pixelRatio);
renderer.setSize(innerWidth, innerHeight);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.05;
renderer.setClearColor(0xd6e7f2, 1);

const scene = new THREE.Scene();
const HORIZON = new THREE.Color(0xd6e7f2);
scene.fog = new THREE.Fog(HORIZON, 130, 420);

const camera = new THREE.PerspectiveCamera(64, innerWidth / innerHeight, 0.12, 1400);
camera.position.set(-16, 8, 22);

/* --------------------------------- world --------------------------------- */
const sky = buildSky(scene, { sunDirection: new THREE.Vector3(-0.8, 0.12, 0.59).normalize() });
const lights = buildLights(scene, new THREE.Vector3(-0.8, 0.12, 0.59).normalize());
// The clock runs 0..1 from dawn through midday and dusk into night. A full day
// takes DAY_LENGTH seconds, which is long enough that the light visibly moves
// while you work a field and short enough that you see the whole arc in a session.
const DAY_LENGTH = 300;
let dayTime = (() => {
  try {
    const saved = parseFloat(localStorage.getItem('golden-field-day'));
    if (Number.isFinite(saved) && saved >= 0 && saved < 1) return saved;
  } catch { /* storage blocked */ }
  return 0.30;
})();
let skyState = skyAt(dayTime);
const weather = new WeatherSystem(scene);
let sunDirection = applyTimeOfDay({ scene, lights, sky, renderer }, skyState);
let lastPhaseName = skyState.phase.name;

// Grass beyond the field. A generated texture beats a flat green plane, and it
// tiles far enough out that the horizon still reads as farmland.
// Surfaces that darken when it rains: the grass, the field stubble, the crop.
const wetMats = [];
const grassMat = new THREE.MeshStandardMaterial({ map: grassTexture(), roughness: 1, metalness: 0 });
const ground = new THREE.Mesh(new THREE.PlaneGeometry(900, 900), grassMat);
ground.name = 'GrassGround';
ground.rotation.x = -Math.PI / 2;
ground.position.y = -0.06;
ground.receiveShadow = true;
scene.add(ground);

const stubbleMat = new THREE.MeshStandardMaterial({ map: stubbleTexture(), roughness: 1, metalness: 0 });
wetMats.push(grassMat, stubbleMat);

/* ------------------------------- game state ------------------------------ */
const COCKPIT_EYE = new THREE.Vector3(0, 2.55, 0.35); // driver's eye in tractor space (nose points -Z)
const START_POS = new THREE.Vector3(-16, 0, 12);
const START_ROT = 0; // nose points -Z, i.e. north up the field

let tractorRoot = new THREE.Group();
tractorRoot.name = 'GoldenField_Tractor_Loading';
tractorRoot.position.copy(START_POS);
tractorRoot.rotation.y = START_ROT;
scene.add(tractorRoot);

let cockpitRoot = null;
let fieldRoot = null;
let farmsteadRoot = null;
let soilPlane = null;
let plowRig = null;
let cabInterior = null;
let headlights = null;
let trailer = null;
let trailerYaw = 0;
let implement = 'plough';          // plough | seed | harvest
let seederRig = null;
let harvesterRig = null;
let cropMesh = null;
const crop = new Map();            // "cx,cz" -> { t: 0..1 growth }
const CROP_RATE = 1 / 85;          // ripe in ~85 seconds of game time
const CROP_YIELD = 0.0035;         // cubic metres of grain per 2.25 m2 cell
let cropTimer = 0;
let cropDirty = false;
let growthBoost = 1;               // raised by dry weather
let cabinAnchor = new THREE.Object3D();
cabinAnchor.position.copy(COCKPIT_EYE);
tractorRoot.add(cabinAnchor);

let assetsReady = false;
let paused = false;
let cameraRig = null;
let missionSystem = null;
let steerAngle = 0;
let speed = 0;
let lastDriveGear = 'D';

function loadNum(key, fallback, min = 0, max = Infinity) {
  try {
    const raw = localStorage.getItem(key);
    if (raw === null) return fallback;
    const n = Number(raw);
    return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
  } catch { return fallback; }
}

let fuel = loadNum('golden-field-fuel', 100, 0, 100);
let money = loadNum('golden-field-money', 25680, 0);
let plowedArea = 0;
let lastTrackPosition = null;
const plowedCells = new Set((() => {
  try {
    const a = JSON.parse(localStorage.getItem('golden-field-plowed-cells') || '[]');
    return Array.isArray(a) ? a.filter(k => typeof k === 'string') : [];
  } catch { return []; }
})());
let progressDirty = false;
const CELL_SIZE = 1.5;
const GRAIN_PRICE = 320; // per cubic metre

// Equipment is sold at the barn and nowhere else. Nothing but the plough comes
// with the tractor.
const EQUIPMENT = [
  { id: 'plough', name: 'Four-furrow plough', price: 0, blurb: 'On the tractor from the start. Turns stubble into a seedbed.' },
  { id: 'seed', name: 'Seed drill', price: 2600, blurb: 'Sows ploughed soil. Without it nothing ever grows.' },
  { id: 'harvest', name: 'Harvester header', price: 4200, blurb: 'Takes ripe crop off the field and into the trailer.' },
  { id: 'trailer', name: 'Grain trailer', price: 8000, blurb: '6 m³. Everything you harvest rides in it, and you tip it here.' }
];
const IMPLEMENT_ORDER = ['plough', 'seed', 'harvest'];

// Second-tier equipment, also sold at the barn. Each widens or enlarges what you
// already own; there is one step of each.
const UPGRADES = [
  { id: 'plough', name: 'Wider plough', price: 6000, blurb: 'One and a half metres more cut, so a strip takes fewer passes.' },
  { id: 'seed', name: 'Wider seed drill', price: 5000, blurb: 'Sows a wider band behind the tractor.' },
  { id: 'harvest', name: 'Bigger header', price: 9000, blurb: 'Takes a wider bite out of the crop on every pass.' },
  { id: 'trailer', name: 'High-sided trailer', price: 7000, blurb: 'Doubles the trailer to 12 m³, so fewer trips to the barn.' }
];
const upgrades = (() => {
  const base = { plough: 0, seed: 0, harvest: 0, trailer: 0 };
  try {
    const raw = JSON.parse(localStorage.getItem('golden-field-upgrades') || '[]');
    if (Array.isArray(raw)) for (const key of raw) if (key in base) base[key] = 1;
  } catch { /* storage blocked */ }
  return base;
})();
// A short chain that teaches the loop: plough, buy the drill, fill the trailer.
const GOALS = [
  { id: 'plough', title: 'Plough a strip of the field', hint: 'PLOUGH down, hold THROTTLE', target: 40, reward: 400 },
  { id: 'seed', title: 'Buy the seed drill at the barn', hint: 'Drive to the barn, tap SHOP', target: 1, reward: 500 },
  { id: 'harvest', title: 'Get grain into the trailer', hint: 'Buy the header and trailer, then harvest', target: 0.25, reward: 800 }
];
let goalIndex = (() => {
  try { const n = parseInt(localStorage.getItem('golden-field-goal') || '0', 10); return Number.isFinite(n) ? Math.max(0, Math.min(GOALS.length, n)) : 0; } catch { return 0; }
})();

const WORK_WIDTH = { plough: 2.4, seed: 2.4, harvest: 4.2 };
const widthOf = (id) => WORK_WIDTH[id] + (upgrades[id] ? 1.5 : 0);
const trailerCapacity = () => 6 + (upgrades.trailer ? 6 : 0);
const owned = (() => {
  const base = { plough: true, seed: false, harvest: false, trailer: false };
  try {
    const raw = JSON.parse(localStorage.getItem('golden-field-owned') || 'null');
    if (Array.isArray(raw)) for (const key of raw) if (key in base) base[key] = true;
    const legacy = JSON.parse(localStorage.getItem('golden-field-trailer') || '{}');
    if (legacy.owned) base.trailer = true;
  } catch { /* storage blocked */ }
  return base;
})();
let shopOpen = false;
let trailerOwned = owned.trailer;
let trailerLoad = 0;
try {
  const savedTrailer = JSON.parse(localStorage.getItem('golden-field-trailer') || '{}');
  trailerLoad = Number(savedTrailer.load) || 0;
} catch { /* storage blocked */ }

const fieldBounds = { minX: -25, maxX: 53, minZ: -72, maxZ: 20 };
// The second field: heavier clay, north of the yard, a drive away.
const clayField = { id: 'clay', minX: -34, maxX: 26, minZ: -196, maxZ: -128 };
const allFields = [fieldBounds, clayField];
const fieldArea = { minX: -40, maxX: 60, minZ: -200, maxZ: 24 };

function fieldAt(x, z) {
  for (const f of allFields) {
    if (x >= f.minX && x <= f.maxX && z >= f.minZ && z <= f.maxZ) return f;
  }
  return null;
}
const fuelPoint = new THREE.Vector3(-43, 0, -26);
const deliveryPoint = new THREE.Vector3(-53, 0, -23.7);
const groundZones = [];
let stampBaseY = 0.53;

function groundHeightAt(x, z) {
  let y = 0;
  for (const g of groundZones) if (x >= g.minX && x <= g.maxX && z >= g.minZ && z <= g.maxZ && g.y > y) y = g.y;
  return y;
}
function inField() {
  const p = tractorRoot.position;
  return !!fieldAt(p.x, p.z);
}

/* ------------------------------ ploughed soil ---------------------------- */
function sweepCells(from, to, width, visit) {
  const half = width / 2;
  const minX = Math.max(fieldArea.minX, Math.min(from.x, to.x) - half - CELL_SIZE * 0.71);
  const maxX = Math.min(fieldArea.maxX, Math.max(from.x, to.x) + half + CELL_SIZE * 0.71);
  const minZ = Math.max(fieldArea.minZ, Math.min(from.z, to.z) - half - CELL_SIZE * 0.71);
  const maxZ = Math.min(fieldArea.maxZ, Math.max(from.z, to.z) + half + CELL_SIZE * 0.71);
  const dx = to.x - from.x, dz = to.z - from.z;
  const lenSq = dx * dx + dz * dz;
  for (let cx = Math.floor(minX / CELL_SIZE); cx <= Math.floor(maxX / CELL_SIZE); cx++) {
    for (let cz = Math.floor(minZ / CELL_SIZE); cz <= Math.floor(maxZ / CELL_SIZE); cz++) {
      const px = (cx + 0.5) * CELL_SIZE, pz = (cz + 0.5) * CELL_SIZE;
      if (!fieldAt(px, pz)) continue;
      const t = lenSq > 1e-8 ? Math.max(0, Math.min(1, ((px - from.x) * dx + (pz - from.z) * dz) / lenSq)) : 0;
      const nearX = from.x + t * dx, nearZ = from.z + t * dz;
      const radius = half + CELL_SIZE * 0.7072;
      if ((px - nearX) ** 2 + (pz - nearZ) ** 2 > radius * radius) continue;
      visit(`${cx},${cz}`);
    }
  }
}

function markSweptPlowCells(from, to, width = 2.4) {
  // Credit only grid cells intersecting the actual swept implement corridor,
  // so a tiny nudge cannot claim a whole patch of field.
  const half = width / 2;
  const minX = Math.max(fieldArea.minX, Math.min(from.x, to.x) - half - CELL_SIZE * 0.71);
  const maxX = Math.min(fieldArea.maxX, Math.max(from.x, to.x) + half + CELL_SIZE * 0.71);
  const minZ = Math.max(fieldArea.minZ, Math.min(from.z, to.z) - half - CELL_SIZE * 0.71);
  const maxZ = Math.min(fieldArea.maxZ, Math.max(from.z, to.z) + half + CELL_SIZE * 0.71);
  const dx = to.x - from.x, dz = to.z - from.z;
  const lenSq = dx * dx + dz * dz;
  let added = 0;
  for (let cx = Math.floor(minX / CELL_SIZE); cx <= Math.floor(maxX / CELL_SIZE); cx++) {
    for (let cz = Math.floor(minZ / CELL_SIZE); cz <= Math.floor(maxZ / CELL_SIZE); cz++) {
      const px = (cx + 0.5) * CELL_SIZE, pz = (cz + 0.5) * CELL_SIZE;
      if (!fieldAt(px, pz)) continue;
      const t = lenSq > 1e-8 ? Math.max(0, Math.min(1, ((px - from.x) * dx + (pz - from.z) * dz) / lenSq)) : 0;
      const nearX = from.x + t * dx, nearZ = from.z + t * dz;
      const radius = half + CELL_SIZE * 0.7072;
      if ((px - nearX) ** 2 + (pz - nearZ) ** 2 > radius * radius) continue;
      const key = `${cx},${cz}`;
      if (!plowedCells.has(key)) { plowedCells.add(key); added++; }
    }
  }
  const area = added * CELL_SIZE * CELL_SIZE;
  if (added) { plowedArea += area; progressDirty = true; }
  return area;
}

const MAX_STAMPS = 6000;
function buildStampGeometry() {
  const colored = (geo, hex, y) => {
    geo.rotateX(-Math.PI / 2);
    geo.translate(0, y, 0);
    const c = new THREE.Color(hex);
    const n = geo.attributes.position.count;
    const arr = new Float32Array(n * 3);
    for (let k = 0; k < n; k++) { arr[k * 3] = c.r; arr[k * 3 + 1] = c.g; arr[k * 3 + 2] = c.b; }
    geo.setAttribute('color', new THREE.BufferAttribute(arr, 3));
    return geo;
  };
  const parts = [colored(new THREE.PlaneGeometry(3.0, 1), 0x4a3320, 0.03)];
  for (let k = -3; k <= 3; k++) {
    const f = new THREE.PlaneGeometry(0.14, 1);
    f.translate(k * 0.4, 0, 0);
    parts.push(colored(f, 0x35241a, 0.05));
  }
  return mergeGeometries(parts.map(g => (g.index ? g.toNonIndexed() : g)));
}
const plowedTracks = new THREE.InstancedMesh(
  buildStampGeometry(),
  new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }),
  MAX_STAMPS
);
plowedTracks.name = 'DynamicPlowedTracks';
plowedTracks.count = 0;
plowedTracks.frustumCulled = false;
plowedTracks.receiveShadow = true;
scene.add(plowedTracks);

let stampCursor = 0, stampTotal = 0;
const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _p = new THREE.Vector3(), _sc = new THREE.Vector3();
const _up = new THREE.Vector3(0, 1, 0);

function stampPlowedTrack(from, to) {
  const dx = to.x - from.x, dz = to.z - from.z;
  const len = Math.hypot(dx, dz);
  if (len < 0.35) return;
  _q.setFromAxisAngle(_up, Math.atan2(dx, dz));
  _p.set((from.x + to.x) / 2, stampBaseY, (from.z + to.z) / 2);
  _sc.set(1, 1, len + 0.15);
  _m.compose(_p, _q, _sc);
  plowedTracks.setMatrixAt(stampCursor, _m);
  stampCursor = (stampCursor + 1) % MAX_STAMPS;
  stampTotal = Math.min(stampTotal + 1, MAX_STAMPS);
  plowedTracks.count = stampTotal;
  plowedTracks.instanceMatrix.needsUpdate = true;
}

function sowCell(key) {
  if (!plowedCells.has(key) || crop.has(key)) return false;
  crop.set(key, { t: 0 });
  return true;
}

function harvestCell(key) {
  const cell = crop.get(key);
  if (!cell || cell.t < 0.85) return false;
  crop.delete(key);
  trailerLoad = Math.min(trailerCapacity(), trailerLoad + CROP_YIELD);
  return true;
}

const _cropMatrix = new THREE.Matrix4();
const _cropQuat = new THREE.Quaternion();
const _cropPos = new THREE.Vector3();
const _cropScale = new THREE.Vector3();
const _cropColor = new THREE.Color();
function refreshCropInstances() {
  if (!cropMesh) return;
  let i = 0;
  const limit = cropMesh.instanceMatrix.count;
  for (const [key, cell] of crop) {
    if (i >= limit) break;
    const comma = key.indexOf(',');
    const cx = Number(key.slice(0, comma));
    const cz = Number(key.slice(comma + 1));
    const t = Math.max(0, Math.min(1, cell.t));
    _cropPos.set((cx + 0.5) * CELL_SIZE, stampBaseY, (cz + 0.5) * CELL_SIZE);
    _cropQuat.setFromAxisAngle(_up, ((cx * 7 + cz * 13) % 20) * 0.31);
    _cropScale.set(0.7 + 0.4 * t, 0.16 + 0.98 * t, 0.7 + 0.4 * t);
    _cropMatrix.compose(_cropPos, _cropQuat, _cropScale);
    cropMesh.setMatrixAt(i, _cropMatrix);
    // Tint only: the texture already carries the gold, so a ripe stalk stays
    // golden and a sprout goes green instead of both coming out brown.
    _cropColor.setRGB(0.45 + 0.55 * t, 0.62 + 0.36 * t, 0.30 + 0.62 * t);
    cropMesh.setColorAt(i, _cropColor);
    i++;
  }
  cropMesh.count = i;
  cropMesh.instanceMatrix.needsUpdate = true;
  if (cropMesh.instanceColor) cropMesh.instanceColor.needsUpdate = true;
}

function loadCrop() {
  try {
    const raw = JSON.parse(localStorage.getItem('golden-field-crop') || '[]');
    if (Array.isArray(raw)) for (const entry of raw) {
      if (Array.isArray(entry) && typeof entry[0] === 'string') crop.set(entry[0], { t: Math.max(0, Math.min(1, Number(entry[1]) || 0)) });
    }
  } catch { /* storage blocked */ }
}

function restorePlowedVisuals() {
  for (const key of plowedCells) {
    const [cx, cz] = key.split(',').map(Number);
    if (!Number.isFinite(cx) || !Number.isFinite(cz)) continue;
    _q.identity();
    _p.set((cx + 0.5) * CELL_SIZE, stampBaseY, (cz + 0.5) * CELL_SIZE);
    _sc.set(0.5, 1, CELL_SIZE + 0.15);
    _m.compose(_p, _q, _sc);
    plowedTracks.setMatrixAt(stampCursor, _m);
    stampCursor = (stampCursor + 1) % MAX_STAMPS;
    stampTotal = Math.min(stampTotal + 1, MAX_STAMPS);
  }
  plowedTracks.count = stampTotal;
  plowedTracks.instanceMatrix.needsUpdate = true;
}

/* ---------------------------------- HUD ---------------------------------- */
let toastTimer = 0;
function setStatus(message, seconds = 5) {
  const el = $('#status-toast');
  if (!el) return;
  el.textContent = message;
  el.classList.add('is-visible');
  toastTimer = seconds;
}
function setGearLabel(gear) {
  const el = $('#gear-selector');
  if (el) el.textContent = gear;
}
let hudAccumulator = 1;
function updateHud(dt = 0.016) {
  hudAccumulator += dt;
  if (hudAccumulator < 0.08) return;
  hudAccumulator = 0;
  const speedEl = $('#hud-speed');
  if (speedEl) speedEl.textContent = String(Math.round(Math.abs(speed) * 3.6));
  const fuelBar = $('#hud-fuel-bar');
  if (fuelBar) {
    fuelBar.style.width = `${Math.max(0, Math.min(100, fuel))}%`;
    fuelBar.classList.toggle('is-low', fuel < 20);
  }
  const fuelText = $('#hud-fuel-text');
  if (fuelText) fuelText.textContent = `${Math.round(fuel)}%`;
  const loadChip = $('#hud-load');
  if (loadChip) {
    if (trailerOwned) {
      loadChip.style.display = 'flex';
      loadChip.textContent = `LOAD ${trailerLoad.toFixed(1)}/${trailerCapacity()} m³`;
    } else {
      loadChip.style.display = 'none';
    }
  }
  const moneyEl = $('#control-money');
  if (moneyEl) moneyEl.textContent = '$ ' + Math.round(money).toLocaleString('en-US');

  // Ploughed share of the field, from the same swept-corridor cells the
  // cultivation contracts are scored on.
  const totalCells = Math.max(1, allFields.reduce((sum, f) => sum + (f.maxX - f.minX) * (f.maxZ - f.minZ), 0) / (CELL_SIZE * CELL_SIZE));
  const pct = Math.min(100, (plowedCells.size / totalCells) * 100);
  const fieldBar = $('#hud-field-bar');
  if (fieldBar) fieldBar.style.width = `${pct.toFixed(1)}%`;
  const fieldText = $('#hud-field-text');
  if (fieldText) fieldText.textContent = `${pct < 10 ? pct.toFixed(1) : Math.round(pct)}%`;
  const chip = $('#hud-plow');
  if (chip) {
    const label = chipLabel();
    if (chip.textContent !== label) chip.textContent = label;
  }
  updateGoals();
  updateActionButton();
  updateCompass();
  if (shopOpen) {
    const cash = $('#shop-cash');
    const text = '$' + Math.round(money).toLocaleString('en-US');
    if (cash && cash.textContent !== text) renderShop();
  }
}

function chipLabel() {
  return implement === 'plough' ? 'PLOUGH DOWN' : implement === 'seed' ? 'SEEDING' : 'HARVESTING';
}

const IMPLEMENT_LABEL = {
  plough: ['PLOUGH', 'Ploughing'],
  seed: ['SEED', 'Sowing'],
  harvest: ['HARVEST', 'Harvesting']
};

// A wider implement is literally a wider model: the rigs are stretched on X to
// match the working width they now cover.
function applyUpgrades() {
  for (const id of IMPLEMENT_ORDER) {
    const rig = id === 'plough' ? plowRig : id === 'seed' ? seederRig : harvesterRig;
    if (!rig) continue;
    rig.scale.x = widthOf(id) / WORK_WIDTH[id];
  }
}

function applyImplement() {
  if (!owned[implement]) implement = 'plough';
  if (plowRig) plowRig.visible = implement === 'plough';
  if (seederRig) seederRig.visible = implement === 'seed';
  if (harvesterRig) harvesterRig.visible = implement === 'harvest';
  controls.input.plowEnabled = implement === 'plough';
  const button = $('#plow-button');
  if (button) {
    button.textContent = IMPLEMENT_LABEL[implement][0];
    button.classList.toggle('is-active', implement !== 'harvest');
    button.classList.toggle('is-harvest', implement === 'harvest');
  }
  const chip = $('#hud-plow');
  if (chip) {
    chip.textContent = chipLabel();
    chip.classList.toggle('is-on', true);
  }
  setStatus(
    implement === 'plough' ? 'Plough down. Drive over stubble to turn it.'
      : implement === 'seed' ? 'Seeder down. Drive over ploughed soil to sow it.'
        : 'Header down. Drive over ripe crop to harvest it.', 4
  );
}

function updateActionButton() {
  const button = $('#action-button');
  if (!button) return;
  let label = '';
  const atBarn = distanceToPoint(deliveryPoint) < 15;
  if (shopOpen) {
    button.classList.remove('is-visible');
    return;
  }
  if (atBarn && trailerOwned && trailerLoad > 0.25) {
    const value = Math.round(trailerLoad * GRAIN_PRICE);
    label = `SELL ${trailerLoad.toFixed(1)} m³ · $${value.toLocaleString('en-US')}`;
    button.dataset.action = 'sell';
  } else if (atBarn) {
    label = 'SHOP';
    button.dataset.action = 'shop';
  }
  if (label) {
    if (button.textContent !== label) button.textContent = label;
    button.classList.add('is-visible');
  } else {
    button.classList.remove('is-visible');
  }
}

/* ------------------------------ photo mode ------------------------------- */
const photo = { on: false, yaw: 0, pitch: 0.18, dist: 12, target: new THREE.Vector3(), fov: 52 };
const _photoPos = new THREE.Vector3();

function enterPhotoMode() {
  if (photo.on) return;
  photo.on = true;
  document.body.classList.add('photo-mode');
  photo.target.copy(tractorRoot.position).add(new THREE.Vector3(0, 1.4, 0));
  const offset = new THREE.Vector3().subVectors(camera.position, photo.target);
  photo.dist = Math.max(4, Math.min(40, offset.length()));
  photo.yaw = Math.atan2(offset.x, offset.z);
  photo.pitch = Math.max(-0.2, Math.min(1.2, Math.asin(Math.max(-1, Math.min(1, offset.y / photo.dist)))));
  photo.fov = camera.fov;
  controls.releaseAll();
  controls.input.throttle = 0;
  controls.input.brake = 0;
  setStatus('Photo mode. Drag to look, tap CAPTURE.', 4);
}

function exitPhotoMode() {
  if (!photo.on) return;
  photo.on = false;
  document.body.classList.remove('photo-mode');
  camera.fov = photo.fov;
  camera.updateProjectionMatrix();
  cameraRig?.snap?.();
}

function updatePhotoCamera() {
  const cosP = Math.cos(photo.pitch);
  _photoPos.set(
    photo.target.x + Math.sin(photo.yaw) * cosP * photo.dist,
    photo.target.y + Math.sin(photo.pitch) * photo.dist,
    photo.target.z + Math.cos(photo.yaw) * cosP * photo.dist
  );
  if (_photoPos.y < 0.6) _photoPos.y = 0.6;
  camera.position.copy(_photoPos);
  camera.lookAt(photo.target);
  if (camera.fov !== photo.fov) { camera.fov = photo.fov; camera.updateProjectionMatrix(); }
}

function capturePhoto() {
  if (!photo.on) return;
  const flash = document.createElement('div');
  flash.className = 'photo-flash is-on';
  document.body.append(flash);
  setTimeout(() => { flash.classList.remove('is-on'); }, 60);
  setTimeout(() => flash.remove(), 500);
  try {
    renderer.render(scene, camera);
    const url = renderer.domElement.toDataURL('image/png');
    const link = document.createElement('a');
    link.href = url;
    link.download = `golden-field-${Date.now()}.png`;
    document.body.append(link);
    link.click();
    link.remove();
    setStatus('Photo saved to your downloads.', 4);
  } catch (error) {
    console.error('Golden Field: photo failed', error);
    setStatus('Could not save the photo on this device.', 5);
  }
}

function openShop() {
  if (shopOpen) return;
  shopOpen = true;
  controls.releaseAll();
  controls.input.throttle = 0;
  controls.input.brake = 0;
  speed = 0;
  renderShop();
  const panel = $('#shop-panel');
  if (panel) panel.hidden = false;
  updateActionButton();
}

function closeShop() {
  if (!shopOpen) return;
  shopOpen = false;
  const panel = $('#shop-panel');
  if (panel) panel.hidden = true;
  updateActionButton();
}

function renderShop() {
  const list = $('#shop-list');
  if (!list) return;
  const cash = $('#shop-cash');
  if (cash) cash.textContent = '$' + Math.round(money).toLocaleString('en-US');
  list.replaceChildren();
  for (const item of EQUIPMENT) {
    const row = document.createElement('li');
    row.className = 'shop-item' + (owned[item.id] ? ' is-owned' : '');
    const info = document.createElement('div');
    info.className = 'shop-info';
    const name = document.createElement('div');
    name.className = 'shop-name';
    name.textContent = item.name;
    const blurb = document.createElement('div');
    blurb.className = 'shop-blurb';
    blurb.textContent = item.blurb;
    info.append(name, blurb);
    row.append(info);
    if (owned[item.id]) {
      const tag = document.createElement('span');
      tag.className = 'shop-owned';
      tag.textContent = 'OWNED';
      row.append(tag);
    } else {
      const buy = document.createElement('button');
      buy.type = 'button';
      buy.className = 'shop-buy';
      buy.textContent = `BUY $${item.price.toLocaleString('en-US')}`;
      buy.disabled = money < item.price;
      buy.addEventListener('click', () => buyEquipment(item.id));
      row.append(buy);
    }
    list.append(row);
  }
  renderUpgrades();
}

function renderUpgrades() {
  const list = $('#shop-upgrades');
  if (!list) return;
  list.replaceChildren();
  for (const item of UPGRADES) {
    const row = document.createElement('li');
    row.className = 'shop-item' + (upgrades[item.id] ? ' is-owned' : '');
    const info = document.createElement('div');
    info.className = 'shop-info';
    const name = document.createElement('div');
    name.className = 'shop-name';
    name.textContent = item.name;
    const blurb = document.createElement('div');
    blurb.className = 'shop-blurb';
    blurb.textContent = item.blurb;
    info.append(name, blurb);
    row.append(info);
    if (upgrades[item.id]) {
      const tag = document.createElement('span');
      tag.className = 'shop-owned';
      tag.textContent = 'FITTED';
      row.append(tag);
    } else {
      const buy = document.createElement('button');
      buy.type = 'button';
      buy.className = 'shop-buy';
      buy.textContent = `BUY $${item.price.toLocaleString('en-US')}`;
      buy.disabled = money < item.price;
      buy.addEventListener('click', () => buyUpgrade(item.id));
      row.append(buy);
    }
    list.append(row);
  }
}

function buyUpgrade(id) {
  const item = UPGRADES.find((entry) => entry.id === id);
  if (!item || upgrades[id]) return;
  if (!owned[IMPLEMENT_ORDER.includes(id) ? id : 'trailer']) {
    setStatus(`Buy the ${item.name.toLowerCase().replace('wider ', '').replace('bigger ', '').replace('high-sided ', '')} first.`, 4);
    return;
  }
  if (money < item.price) {
    setStatus(`You need $${(item.price - Math.round(money)).toLocaleString('en-US')} more.`, 4);
    return;
  }
  money -= item.price;
  upgrades[id] = 1;
  applyUpgrades();
  savePrefs(true);
  updateHud(1);
  renderShop();
  setStatus(`${item.name} fitted.`, 5);
}

function buyEquipment(id) {
  const item = EQUIPMENT.find((entry) => entry.id === id);
  if (!item || owned[id]) return;
  if (money < item.price) {
    setStatus(`You need $${(item.price - Math.round(money)).toLocaleString('en-US')} more for the ${item.name.toLowerCase()}.`, 4);
    return;
  }
  money -= item.price;
  owned[id] = true;
  if (id === 'trailer') {
    trailerOwned = true;
    hitchTrailer(true);
  }
  if (IMPLEMENT_ORDER.includes(id)) implement = id;
  applyImplement();
  savePrefs(true);
  updateHud(1);
  renderShop();
  setStatus(
    id === 'trailer'
      ? 'Trailer hitched. Fill it in the field, then tip it here at the barn.'
      : `${item.name} fitted. Back to the field.`, 6
  );
}

function doAction() {
  const action = $('#action-button')?.dataset.action;
  if (action === 'shop') {
    openShop();
  } else if (action === 'sell') {
    if (trailerLoad <= 0) return;
    const value = Math.round(trailerLoad * GRAIN_PRICE);
    money += value;
    setStatus(`Tipped ${trailerLoad.toFixed(1)} m³ of grain for $${value.toLocaleString('en-US')}.`, 5);
    trailerLoad = 0;
    savePrefs(true);
    updateHud(1);
  }
}

function hitchTrailer(on) {
  if (!trailer) return;
  if (on) {
    trailerYaw = tractorRoot.rotation.y;
    const fx = -Math.sin(trailerYaw), fz = -Math.cos(trailerYaw);
    trailer.position.set(
      tractorRoot.position.x - fx * 2.8 - fx * 4.0,
      0,
      tractorRoot.position.z - fz * 2.8 - fz * 4.0
    );
    trailer.rotation.y = trailerYaw;
  }
}

let compassTarget = null;
let lastBeam = -1;
function updateCompass() {
  const arrow = $('#compass-arrow');
  const label = $('#compass-distance');
  if (!arrow || !label) return;
  const job = missionSystem?.activeJob?.();
  const point = job ? { fuel: fuelPoint, delivery: deliveryPoint }[job.id] : null;
  if (!point) {
    arrow.parentElement?.classList.remove('is-visible');
    return;
  }
  arrow.parentElement?.classList.add('is-visible');
  const dx = point.x - tractorRoot.position.x;
  const dz = point.z - tractorRoot.position.z;
  const distance = Math.hypot(dx, dz);
  label.textContent = `${Math.round(distance)} m`;
  const yaw = tractorRoot.rotation.y;
  const forwardAngle = Math.atan2(-Math.sin(yaw), -Math.cos(yaw));
  let relative = Math.atan2(dx, dz) - forwardAngle;
  while (relative > Math.PI) relative -= Math.PI * 2;
  while (relative < -Math.PI) relative += Math.PI * 2;
  arrow.style.transform = `rotate(${(-relative).toFixed(3)}rad)`;
}

/* -------------------------------- controls ------------------------------- */
const controls = new MobileControls({
  root: document,
  onGearChange: gear => {
    const driveGear = lastDriveGear;
    if (gear !== 'N' && gear !== driveGear && Math.abs(speed) * 3.6 > 1.2) {
      setStatus('Stop the tractor before changing direction.');
      controls.input.gear = tractorRoot.userData.lastGear || 'N';
      setGearLabel(controls.input.gear);
      return;
    }
    if (gear !== 'N') lastDriveGear = gear;
    setGearLabel(gear);
    tractorRoot.userData.lastGear = gear;
  },
  onSteeringVisual: radians => { steerAngle = radians; },
  onPlowToggle: () => {
    const mine = IMPLEMENT_ORDER.filter((key) => owned[key]);
    if (mine.length < 2) {
      applyImplement();
      const missing = !owned.seed ? 'seed drill' : 'harvester header';
      setStatus(`The ${missing} is at the barn shop. Drive to the barn to buy it.`, 5);
      return;
    }
    implement = mine[(mine.indexOf(implement) + 1) % mine.length];
    applyImplement();
  }
});

/* ------------------------------- the assets ------------------------------ */
const loader = new GLTFLoader();
const loadGLB = (path) => new Promise((resolve, reject) => loader.load(path, resolve, undefined, reject));

function measure(root, ...keys) {
  if (!root) return null;
  let found = null;
  root.traverse(o => {
    const n = (o.name || '').toLowerCase();
    if (!found && keys.some(k => n.includes(k))) found = o;
  });
  if (!found) return null;
  const box = new THREE.Box3().setFromObject(found);
  return Number.isFinite(box.min.x) ? { box, object: found } : null;
}

function mergeMeshes(meshes, root) {
  const rootInverse = new THREE.Matrix4().copy(root.matrixWorld).invert();
  const geometries = [];
  for (const mesh of meshes) {
    let g = mesh.geometry.clone();
    g.applyMatrix4(new THREE.Matrix4().multiplyMatrices(rootInverse, mesh.matrixWorld));
    if (g.index) g = g.toNonIndexed();
    geometries.push(g);
  }
  if (!geometries.length) return null;
  return geometries.length === 1 ? geometries[0] : mergeGeometries(geometries, false);
}

// Split the tractor's wheels out of the body before merging so they can still
// spin with speed and the front pair can steer.
function splitWheels(tractorRoot, wheelSet) {
  const groups = new Map();
  const candidates = [];
  tractorRoot.traverse(o => { if (o.isMesh && /^(front|rear)_/.test(o.name || '')) candidates.push(o); });
  for (const mesh of candidates) {
    const box = new THREE.Box3().setFromObject(mesh);
    const center = box.getCenter(new THREE.Vector3());
    const local = tractorRoot.worldToLocal(center.clone());
    const key = `${local.z < 0 ? 'front' : 'rear'}${local.x < 0 ? 'Left' : 'Right'}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(mesh);
    wheelSet.add(mesh);
  }
  const wheels = [];
  for (const [key, meshes] of groups) {
    const material = Array.isArray(meshes[0].material) ? meshes[0].material[0] : meshes[0].material;
    const merged = mergeMeshes(meshes, tractorRoot);
    if (!merged) continue;
    merged.computeBoundingBox();
    const center = merged.boundingBox.getCenter(new THREE.Vector3());
    const radius = Math.max(0.1, (merged.boundingBox.max.y - merged.boundingBox.min.y) / 2);
    merged.translate(-center.x, -center.y, -center.z);
    const mesh = new THREE.Mesh(merged, material);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.name = `Wheel_${key}`;
    const pivot = new THREE.Group();
    pivot.name = `WheelPivot_${key}`;
    pivot.position.copy(center);
    pivot.add(mesh);
    tractorRoot.add(pivot);
    wheels.push({ key, pivot, mesh, radius, front: key.startsWith('front') });
  }
  for (const mesh of candidates) {
    mesh.parent?.remove(mesh);
    mesh.geometry.dispose?.();
  }
  return wheels;
}

let wheels = [];
let dust = null;
const audio = new EngineAudio();
const ambient = new AmbientAudio(audio);

function setLoading(text, progress) {
  const label = $('#loading-text');
  const bar = $('#loading-bar');
  if (label) label.textContent = text;
  if (bar && typeof progress === 'number') bar.style.width = `${Math.round(progress * 100)}%`;
}
function hideLoading() {
  const overlay = $('#loading');
  if (!overlay) return;
  overlay.classList.add('is-done');
  setTimeout(() => { overlay.style.display = 'none'; }, 700);
}

function setTractorBodyVisible(visible) {
  tractorRoot.children.forEach(c => {
    if (c !== cockpitRoot && c !== cabinAnchor && c !== plowRig) c.visible = visible;
  });
}

async function loadWorldAssets() {
  setLoading('Loading the tractor, the plough and the farm…', 0.08);
  try {
    const optional = async (name, path) => {
      try { return await loadGLB(BASE + path); }
      catch (error) { console.warn(`Golden Field: ${name} failed to load, continuing without it`, error); return null; }
    };

    setLoading('Unloading the tractor…', 0.2);
    const [tractorGltf, fieldGltf, farmGltf] = await Promise.all([
      optional('tractor', 'models/john_deere_6R110_reference_rebuild.glb'),
      optional('unplowed field', 'models/unplowed_farm_field.glb'),
      optional('farmstead', 'models/vintage_farmstead_asset_pack.glb')
    ]);

    /* ---------------------------- tractor ---------------------------- */
    setLoading('Warming up the diesel…', 0.45);
    if (tractorGltf) {
      scene.remove(tractorRoot);
      tractorRoot = tractorGltf.scene;
      tractorRoot.name = 'GoldenField_Tractor_GLB';
      tractorRoot.position.copy(START_POS);
      tractorRoot.rotation.y = START_ROT;
      scene.add(tractorRoot);
      tuneImportedMaterials(tractorRoot, { roughness: 0.72, metalness: 0.12 });
      tractorRoot.traverse(o => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });
      tractorRoot.updateMatrixWorld(true);

      const wheelSet = new Set();
      wheels = splitWheels(tractorRoot, wheelSet);
      mergeStatic(tractorRoot, { skip: m => wheelSet.has(m) });

      plowRig = buildPlow();
      tractorRoot.add(plowRig);
      seederRig = buildSeeder();
      seederRig.visible = false;
      tractorRoot.add(seederRig);
      harvesterRig = buildHarvester();
      harvesterRig.visible = false;
      tractorRoot.add(harvesterRig);

      // Headlights sit on the model's own lamp housings.
      const lampBox = measure(tractorRoot, 'headlight_lens');
      const lampCentre = lampBox ? lampBox.box.getCenter(new THREE.Vector3()) : null;
      headlights = buildHeadlights({
        left: lampCentre ? Math.min(-0.62, lampBox.box.min.x + 0.1) : -0.85,
        right: lampCentre ? Math.max(0.62, lampBox.box.max.x - 0.1) : 0.85,
        y: lampCentre ? lampCentre.y : 1.2,
        z: lampCentre ? lampBox.box.max.z : -2.3
      });
      tractorRoot.add(headlights);
      tractorRoot.userData.headlights = headlights;

      cabinAnchor = new THREE.Object3D();
      cabinAnchor.name = 'DriverEye';
      cabinAnchor.position.copy(COCKPIT_EYE);
      tractorRoot.add(cabinAnchor);

      const cabinLight = new THREE.PointLight(0xffe9c9, 2.2, 5.5, 2);
      cabinLight.position.set(0, 0.55, 0.1);
      cabinLight.name = 'CabinLight';
      cabinLight.visible = false;
      cabinAnchor.add(cabinLight);
      tractorRoot.userData.cabinLight = cabinLight;
    } else {
      addFallbackTractor();
    }

    /* ----------------------------- field ----------------------------- */
    setLoading('Ploughing the field…', 0.62);
    fieldRoot = fieldGltf?.scene || null;
    if (fieldRoot) {
      fieldRoot.name = 'GoldenField_Field';
      fieldRoot.rotation.x = -Math.PI / 2;
      fieldRoot.updateMatrixWorld(true);
      let box = new THREE.Box3().setFromObject(fieldRoot);
      fieldRoot.position.y -= box.min.y;
      fieldRoot.position.x = -25;
      fieldRoot.position.z = 20;
      scene.add(fieldRoot);
      fieldRoot.updateMatrixWorld(true);

      const soil = measure(fieldRoot, 'plowed soil', 'plowed_soil');
      if (soil) {
        Object.assign(fieldBounds, {
          minX: soil.box.min.x, maxX: soil.box.max.x,
          minZ: soil.box.min.z, maxZ: soil.box.max.z
        });
        stampBaseY = soil.box.max.y + 0.02;
        groundZones.push({ minX: soil.box.min.x, maxX: soil.box.max.x, minZ: soil.box.min.z, maxZ: soil.box.max.z, y: soil.box.max.y });
        // The supplied soil is a flat untextured slab that already looks worked.
        // Swap it for golden stubble so freshly ploughed furrows read clearly.
        soil.object.visible = false;
        soilPlane = new THREE.Mesh(
          new THREE.PlaneGeometry(fieldBounds.maxX - fieldBounds.minX, fieldBounds.maxZ - fieldBounds.minZ),
          stubbleMat
        );
        soilPlane.name = 'StubbleSurface';
        soilPlane.rotation.x = -Math.PI / 2;
        soilPlane.position.set(
          (fieldBounds.minX + fieldBounds.maxX) / 2,
          soil.box.max.y + 0.004,
          (fieldBounds.minZ + fieldBounds.maxZ) / 2
        );
        soilPlane.receiveShadow = true;
        scene.add(soilPlane);
      }
      const dry = measure(fieldRoot, 'dry ground');
      if (dry) {
        groundZones.push({ minX: dry.box.min.x, maxX: dry.box.max.x, minZ: dry.box.min.z, maxZ: dry.box.max.z, y: dry.box.max.y });
        dry.object.material = new THREE.MeshStandardMaterial({ color: 0x9c8a63, vertexColors: true, roughness: 1, metalness: 0 });
      }
      fieldRoot.traverse(o => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });
      tuneImportedMaterials(fieldRoot, { roughness: 0.92, metalness: 0 });
      mergeStatic(fieldRoot, { skip: m => !m.visible });
    }

    /* --------------------------- farmstead --------------------------- */
    setLoading('Building the barn…', 0.76);
    farmsteadRoot = farmGltf?.scene || null;
    if (farmsteadRoot) {
      farmsteadRoot.name = 'GoldenField_Farmstead';
      farmsteadRoot.rotation.x = -Math.PI / 2;
      farmsteadRoot.updateMatrixWorld(true);
      const box = new THREE.Box3().setFromObject(farmsteadRoot);
      farmsteadRoot.position.y -= box.min.y;
      farmsteadRoot.position.x = -50;
      farmsteadRoot.position.z = -30;
      scene.add(farmsteadRoot);
      farmsteadRoot.updateMatrixWorld(true);
      farmsteadRoot.traverse(o => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });
      tuneImportedMaterials(farmsteadRoot, { roughness: 0.82, metalness: 0.08 });
      const yard = measure(farmsteadRoot, 'farmyard base');
      if (yard) groundZones.push({ minX: yard.box.min.x, maxX: yard.box.max.x, minZ: yard.box.min.z, maxZ: yard.box.max.z, y: yard.box.max.y });
      const pad = measure(farmsteadRoot, 'pump concrete pad');
      if (pad) {
        const c = pad.box.getCenter(new THREE.Vector3());
        fuelPoint.set(c.x, 0, c.z + 2.2);
      }
      const barn = measure(farmsteadRoot, 'barn timber shell');
      if (barn) {
        const c = barn.box.getCenter(new THREE.Vector3());
        deliveryPoint.set(c.x, 0, barn.box.max.z + 5);
      }
      mergeStatic(farmsteadRoot);
    }

    /* --------------------------- second field --------------------------- */
    setLoading('Laying the clay field…', 0.8);
    const clayMat = new THREE.MeshStandardMaterial({ map: clayTexture(), roughness: 1, metalness: 0 });
    wetMats.push(clayMat);
    const clayPlane = new THREE.Mesh(
      new THREE.PlaneGeometry(clayField.maxX - clayField.minX, clayField.maxZ - clayField.minZ),
      clayMat
    );
    clayPlane.name = 'ClayFieldSurface';
    clayPlane.rotation.x = -Math.PI / 2;
    clayPlane.position.set((clayField.minX + clayField.maxX) / 2, 0.02, (clayField.minZ + clayField.maxZ) / 2);
    clayPlane.receiveShadow = true;
    scene.add(clayPlane);
    // Worn track between the two fields, so the drive reads as a route.
    const trackMat = new THREE.MeshStandardMaterial({ map: trackTexture(), roughness: 1, metalness: 0 });
    wetMats.push(trackMat);
    const track = new THREE.Mesh(new THREE.PlaneGeometry(7, (fieldBounds.minZ - clayField.maxZ) + 12), trackMat);
    track.name = 'FieldTrack';
    track.rotation.x = -Math.PI / 2;
    track.position.set(0, 0.015, (fieldBounds.minZ + clayField.maxZ) / 2);
    track.receiveShadow = true;
    scene.add(track);

    /* ----------------------------- farmyard ----------------------------- */
    setLoading('Dressing the yard…', 0.84);
    const yard = buildFarmyard();
    // Sit the yard just above the concrete slab the barn stands on, so the gravel
    // apron covers it instead of disappearing underneath.
    yard.position.set(deliveryPoint.x, groundHeightAt(deliveryPoint.x, deliveryPoint.z - 2) + 0.14, deliveryPoint.z - 2);
    scene.add(yard);
    yard.updateMatrixWorld(true);
    mergeStatic(yard);
    applyUpgrades();

    addMarker(fuelPoint, 0xff9a1f, groundHeightAt(fuelPoint.x, fuelPoint.z));
    addMarker(deliveryPoint, 0x3aa0ff, groundHeightAt(deliveryPoint.x, deliveryPoint.z));
    restorePlowedVisuals();

    /* ---------------------------- cab view ---------------------------- */
    setLoading('Fitting the cab…', 0.9);
    // The supplied cockpit GLB is not used: its seat, dash and wheel are packed
    // against the windscreen and its bonnet sits 0.2 m below eye height, so no
    // eye position frames the road properly. buildCabInterior() models the cab
    // at real proportions instead.
    cockpitRoot = null;
    // Driver's-eye fittings (wheel, dash, binnacle) placed at real reach,
    // parented to the eye anchor so they move with the tractor.
    cabInterior = buildCabInterior();
    cabInterior.visible = cameraRig?.mode === 'firstPerson';
    cabinAnchor.add(cabInterior);

    // Grain trailer, parked at the west edge of the field next to the start.
    trailer = buildTrailer();
    trailer.position.set(-21.5, groundHeightAt(-21.5, 2), 2);
    trailer.rotation.y = 0.35;
    trailerYaw = 0.35;
    scene.add(trailer);
    if (trailerOwned) hitchTrailer(true);

    cropMesh = buildCropField();
    scene.add(cropMesh);
    loadCrop();
    refreshCropInstances();

    dust = new DustEmitter(scene);

    assetsReady = true;
    if (cameraRig) {
      cameraRig.tractorRoot = tractorRoot;
      cameraRig.cabinAnchor = cabinAnchor;
      cameraRig.snap();
    }
    applyImplement();
    setLoading('Ready', 1);
    setTimeout(hideLoading, 120);
    setStatus('Hold THROTTLE to drive. Tap PLOUGH, then drive up the field.', 7);
    updateHud(1);
  } catch (err) {
    console.error('Golden Field: asset loading failed', err);
    setLoading('Some models failed to load. The game is still playable.', 1);
    setTimeout(hideLoading, 1200);
    if (!tractorRoot.children.length) addFallbackTractor();
    assetsReady = true;
  }
}

function addFallbackTractor() {
  const body = new THREE.Mesh(new THREE.BoxGeometry(2.1, 1.1, 3.4), new THREE.MeshStandardMaterial({ color: 0x3d7b39, roughness: 0.7 }));
  body.position.y = 1.35;
  body.castShadow = true;
  tractorRoot.add(body);
  const cab = new THREE.Mesh(new THREE.BoxGeometry(1.5, 1.25, 1.35), new THREE.MeshStandardMaterial({ color: 0x243d38, transparent: true, opacity: 0.78 }));
  cab.position.set(0, 2.35, 0.05);
  tractorRoot.add(cab);
  for (const [x, z, r] of [[-1.05, -1, 0.7], [1.05, -1, 0.7], [-0.88, 1, 0.45], [0.88, 1, 0.45]]) {
    const w = new THREE.Mesh(new THREE.CylinderGeometry(r, r, 0.26, 16), new THREE.MeshStandardMaterial({ color: 0x202326, roughness: 0.9 }));
    w.rotation.z = Math.PI / 2;
    w.position.set(x, r, z);
    w.castShadow = true;
    tractorRoot.add(w);
  }
  plowRig = buildPlow();
  tractorRoot.add(plowRig);
}

/* -------------------------------- markers -------------------------------- */
const markerRings = [];
function addMarker(point, color, y) {
  const ring = new THREE.Mesh(
    new THREE.RingGeometry(3.1, 3.9, 44),
    new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.8, side: THREE.DoubleSide, depthWrite: false })
  );
  ring.rotation.x = -Math.PI / 2;
  ring.position.set(point.x, y + 0.14, point.z);
  scene.add(ring);
  const beam = new THREE.Mesh(
    new THREE.CylinderGeometry(0.34, 0.34, 7, 14, 1, true),
    new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.35, depthWrite: false, side: THREE.DoubleSide })
  );
  beam.position.set(point.x, y + 3.6, point.z);
  scene.add(beam);
  markerRings.push({ ring, beam, phase: Math.random() * Math.PI * 2 });
}

/* ------------------------------- missions -------------------------------- */
missionSystem = new MissionSystem({
  onReward: reward => { money += reward; updateHud(1); },
  onRefuel: () => { fuel = 100; updateHud(1); setStatus('Fuel tank refilled. Ready to work!'); },
  getState: () => ({
    nearFuel: distanceToPoint(fuelPoint) < 9,
    nearFarm: distanceToPoint(deliveryPoint) < 6,
    fuelPercent: fuel,
    speedKmh: Math.abs(speed) * 3.6,
    gear: controls.input.gear,
    plowEnabled: controls.input.plowEnabled
  })
});
function distanceToPoint(point) {
  return Math.hypot(tractorRoot.position.x - point.x, tractorRoot.position.z - point.z);
}

/* --------------------------------- camera -------------------------------- */
cameraRig = new CameraRig({
  camera,
  tractorRoot,
  cabinAnchor,
  thirdPersonOffset: new THREE.Vector3(0, 4.9, 9.6),
  firstPersonOffset: new THREE.Vector3(0, 0, 0),
  storageKey: 'golden-field-camera-mode',
  onModeChange: mode => {
    const firstPerson = mode === 'firstPerson';
    const label = $('#view-label');
    if (label) {
      label.textContent = firstPerson ? 'CABIN VIEW' : 'CHASE VIEW';
      label.classList.add('is-visible');
      setTimeout(() => label.classList.remove('is-visible'), 2200);
    }
    setTractorBodyVisible(!firstPerson);
    if (tractorRoot.userData.cabinLight) tractorRoot.userData.cabinLight.visible = firstPerson;
    if (cabInterior) cabInterior.visible = firstPerson;
    setStatus(firstPerson ? 'Cabin view. Tap the camera button to go back.' : 'Chase view.', 2.5);
  }
});
$('#camera-toggle').addEventListener('click', () => cameraRig.toggle());
$('#control-pause').addEventListener('click', () => {
  paused = !paused;
  if (paused) controls.releaseAll();
  savePrefs(true);
  $('#control-pause').textContent = paused ? '▶' : 'Ⅱ';
  setStatus(paused ? 'PAUSED' : 'Hold THROTTLE to drive', paused ? 3600 : 4);
});
$('#time-toggle')?.addEventListener('click', () => {
  // Jump the clock to the next phase so dusk, night and dawn are always one tap away.
  const next = DAY_PHASES.find((phase) => phase.at > dayTime + 0.001) || DAY_PHASES[0];
  dayTime = next.at;
  applyClock(true);
  setStatus(`${next.name}. The day keeps moving on its own.`, 3);
});
$('#action-button')?.addEventListener('click', doAction);
$('#shop-close')?.addEventListener('click', closeShop);
$('#photo-toggle')?.addEventListener('click', () => { if (photo.on) exitPhotoMode(); else enterPhotoMode(); });
$('#photo-exit')?.addEventListener('click', exitPhotoMode);
$('#photo-shutter')?.addEventListener('click', capturePhoto);
$('#photo-zoom-in')?.addEventListener('click', () => { photo.dist = Math.max(2.5, photo.dist * 0.82); });
$('#photo-zoom-out')?.addEventListener('click', () => { photo.dist = Math.min(48, photo.dist * 1.22); });

// Drag to look, wheel or pinch to zoom, only while photo mode is on.
let photoDrag = null;
const canvasEl = renderer.domElement;
canvasEl.addEventListener('pointerdown', (event) => {
  if (!photo.on) return;
  photoDrag = { x: event.clientX, y: event.clientY };
  canvasEl.setPointerCapture?.(event.pointerId);
});
canvasEl.addEventListener('pointermove', (event) => {
  if (!photo.on || !photoDrag) return;
  const dx = event.clientX - photoDrag.x;
  const dy = event.clientY - photoDrag.y;
  photoDrag = { x: event.clientX, y: event.clientY };
  photo.yaw -= dx * 0.006;
  photo.pitch = Math.max(-0.15, Math.min(1.25, photo.pitch + dy * 0.004));
});
canvasEl.addEventListener('pointerup', () => { photoDrag = null; });
canvasEl.addEventListener('pointercancel', () => { photoDrag = null; });
canvasEl.addEventListener('wheel', (event) => {
  if (!photo.on) return;
  event.preventDefault();
  photo.dist = Math.max(2.5, Math.min(48, photo.dist * (event.deltaY > 0 ? 1.1 : 0.9)));
}, { passive: false });
$('#shop-panel')?.addEventListener('click', (event) => { if (event.target.id === 'shop-panel') closeShop(); });
$('#sound-toggle')?.addEventListener('click', (event) => {
  const on = !audio.enabled;
  audio.setEnabled(on);
  event.currentTarget.textContent = on ? '🔊' : '🔇';
  event.currentTarget.setAttribute('aria-label', on ? 'Mute sound' : 'Unmute sound');
});
// Browsers only allow audio after a gesture; the first touch anywhere starts it.
const startAudio = () => { audio.start(); };
document.addEventListener('pointerdown', startAudio, { once: true, passive: true });

/* ---------------------------------- save --------------------------------- */
let lastSaveAt = 0;
function applyClock(announce = false) {
  const raw = skyAt(dayTime);
  skyState = weather.modifyPreset(raw);
  skyState.phase = raw.phase;
  sunDirection = applyTimeOfDay({ scene, lights, sky, renderer }, skyState);
  const phase = skyState.phase;
  const button = $('#time-toggle');
  if (button) {
    if (button.textContent !== phase.icon) button.textContent = phase.icon;
    const label = `Time of day: ${phase.name}. Tap for the next phase.`;
    if (button.getAttribute('aria-label') !== label) button.setAttribute('aria-label', label);
  }
  if (phase.name !== lastPhaseName) {
    lastPhaseName = phase.name;
    if (announce || phase.name === 'Dusk' || phase.name === 'Night') {
      setStatus(phase.name === 'Dusk' ? 'Dusk. Headlights on.' : phase.name === 'Night' ? 'Night. Watch the headlights.' : phase.name, 3);
    }
  }
}

function goalProgress(goal) {
  if (goal.id === 'plough') return plowedCells.size;
  if (goal.id === 'seed') return owned.seed ? 1 : 0;
  return trailerLoad;
}

function updateGoals() {
  const chip = $('#hud-goal');
  if (!chip) return;
  if (goalIndex >= GOALS.length) {
    chip.hidden = true;
    return;
  }
  const goal = GOALS[goalIndex];
  const value = goalProgress(goal);
  if (value >= goal.target) {
    money += goal.reward;
    goalIndex += 1;
    try { localStorage.setItem('golden-field-goal', String(goalIndex)); } catch { /* storage blocked */ }
    setStatus(`Goal done: ${goal.title}. +$${goal.reward.toLocaleString('en-US')}`, 6);
    updateHud(1);
    return;
  }
  chip.hidden = false;
  const step = $('#hud-goal-step');
  const text = $('#hud-goal-text');
  const progress = $('#hud-goal-progress');
  if (step) step.textContent = `GOAL ${goalIndex + 1}/${GOALS.length}`;
  if (text) text.textContent = goal.title;
  if (progress) {
    progress.textContent = goal.target > 1
      ? `${Math.floor(Math.min(value, goal.target))}/${goal.target}`
      : goal.hint;
  }
}

function applyWeatherToWorld() {
  const wet = 1 - 0.45 * weather.rain;
  const rough = 1 - 0.3 * weather.rain;
  for (const mat of wetMats) {
    if (!mat) continue;
    mat.color.setRGB(wet, wet, wet);
    mat.roughness = rough;
  }
  if (weather.changed) {
    weather.changed = false;
    const badge = $('#weather-badge');
    if (badge) {
      badge.textContent = weather.label;
      badge.dataset.state = weather.state;
    }
    setStatus(
      weather.state === 'rain' ? 'Rain. The field is wet and the wheels slip.'
        : weather.state === 'dry' ? 'Dry spell. The crop is ripening fast.'
          : 'Clear skies.', 5
    );
  }
}

function savePrefs(force = false) {
  const t = performance.now();
  if (!force && t - lastSaveAt < 2000) return;
  lastSaveAt = t;
  try {
    localStorage.setItem('golden-field-fuel', String(fuel));
    localStorage.setItem('golden-field-money', String(money));
    localStorage.setItem('golden-field-trailer', JSON.stringify({ owned: trailerOwned, load: trailerLoad }));
    if (cropDirty) {
      localStorage.setItem('golden-field-crop', JSON.stringify([...crop].map(([k, v]) => [k, Math.round(v.t * 100) / 100])));
      cropDirty = false;
    }
    if (progressDirty) {
      localStorage.setItem('golden-field-plowed-cells', JSON.stringify([...plowedCells]));
      progressDirty = false;
    }
    localStorage.setItem('golden-field-day', String(Math.round(dayTime * 10000) / 10000));
    localStorage.setItem('golden-field-owned', JSON.stringify(Object.keys(owned).filter((key) => owned[key])));
    localStorage.setItem('golden-field-upgrades', JSON.stringify(Object.keys(upgrades).filter((key) => upgrades[key])));
    missionSystem?.save();
  } catch (err) {
    console.error('Golden Field: save failed', err);
    setStatus('SAVE FAILED — free device storage and retry.', 8);
  }
}
document.addEventListener('visibilitychange', () => { if (document.hidden) savePrefs(true); });
window.addEventListener('pagehide', () => savePrefs(true));

/* -------------------------------- the loop ------------------------------- */
let last = performance.now();
let dustAccumulator = 0;
let fpsAccumulator = 0;
let fpsFrames = 0;
let qualityCooldown = 4;

function animate(now) {
  requestAnimationFrame(animate);
  const dt = Math.min((now - last) / 1000, 0.05);
  last = now;

  // Adaptive resolution: if the phone is struggling, drop the render scale once.
  fpsAccumulator += dt;
  fpsFrames++;
  qualityCooldown -= dt;
  if (fpsAccumulator > 2.5 && qualityCooldown <= 0) {
    const fps = fpsFrames / fpsAccumulator;
    if (fps < 32 && pixelRatio > 0.85) {
      pixelRatio = Math.max(0.75, pixelRatio - 0.35);
      renderer.setPixelRatio(pixelRatio);
      renderer.setSize(innerWidth, innerHeight);
      qualityCooldown = 6;
    }
    fpsAccumulator = 0;
    fpsFrames = 0;
  }

  if (toastTimer > 0) {
    toastTimer -= dt;
    if (toastTimer <= 0) $('#status-toast')?.classList.remove('is-visible');
  }

  if (!paused && !shopOpen && !photo.on && assetsReady) {
    const i = controls.input;
    const speedBeforeFrame = Math.abs(speed) * 3.6;
    const gearDirection = i.gear === 'R' ? -1 : i.gear === 'N' ? 0 : 1;
    const clutch = i.clutch ? 0 : 1;
    const plowLoad = i.plowEnabled && inField() ? 0.66 : 1;
    const throttle = fuel > 0 ? i.throttle * (i.gear === 'N' ? 0 : 1) * clutch * plowLoad : 0;

    // Wet grass is slippery: less pull, less braking, a lower top speed.
    const grip = weather.grip;
    if (i.brake > 0) speed = Math.max(0, speed - i.brake * 6.5 * grip * dt);
    else if (gearDirection !== 0 && !i.clutch) speed = Math.min((i.gear === 'R' ? 2.8 : 10.5) * (1 - 0.12 * weather.rain), speed + throttle * 2.9 * grip * dt);
    if (i.throttle === 0 || i.clutch || i.gear === 'N') speed *= Math.pow(i.gear === 'N' ? 0.91 : 0.992, dt * 60);
    if (speed < 0.025) speed = 0;

    const travelDirection = gearDirection !== 0 ? gearDirection : (lastDriveGear === 'R' ? -1 : 1);
    const travel = speed * travelDirection * dt;
    tractorRoot.position.x -= Math.sin(tractorRoot.rotation.y) * travel;
    tractorRoot.position.z -= Math.cos(tractorRoot.rotation.y) * travel;
    tractorRoot.position.y += (groundHeightAt(tractorRoot.position.x, tractorRoot.position.z) - tractorRoot.position.y) * Math.min(1, dt * 6);

    const steeringAngle = i.steer * 0.48;
    const wheelbase = 2.65;
    const yawRate = speed > 0.05 ? (speed / wheelbase) * Math.tan(steeringAngle) : 0;
    tractorRoot.rotation.y -= yawRate * dt * (travelDirection < 0 ? -1 : 1);

    // Wheels: roll with distance covered, front pair follows the steering.
    for (const wheel of wheels) {
      wheel.mesh.rotation.x -= (speed * dt) / wheel.radius;
      if (wheel.front) wheel.pivot.rotation.y = steerAngle * 0.42;
    }

    if (cabInterior?.userData.wheelSpin) cabInterior.userData.wheelSpin.rotation.z = -steerAngle * 1.6;

    if (trailer && trailerOwned) {
      // The trailer trails the drawbar: its heading lags the tractor's, so it
      // cuts the corner the way a real trailer does.
      let delta = tractorRoot.rotation.y - trailerYaw;
      while (delta > Math.PI) delta -= Math.PI * 2;
      while (delta < -Math.PI) delta += Math.PI * 2;
      trailerYaw += delta * Math.min(1, dt * 2.2);
      const fx = -Math.sin(trailerYaw), fz = -Math.cos(trailerYaw);
      const hitchX = tractorRoot.position.x + Math.sin(tractorRoot.rotation.y) * 2.9;
      const hitchZ = tractorRoot.position.z + Math.cos(tractorRoot.rotation.y) * 2.9;
      trailer.position.x = hitchX - fx * 4.0;
      trailer.position.z = hitchZ - fz * 4.0;
      trailer.position.y += (groundHeightAt(trailer.position.x, trailer.position.z) - trailer.position.y) * Math.min(1, dt * 6);
      trailer.rotation.y = trailerYaw;
    }
    if (trailer?.userData.heap) {
      const fill = Math.min(1, trailerLoad / trailerCapacity());
      trailer.userData.heap.visible = fill > 0.02;
      trailer.userData.heap.scale.set(0.98, 0.1 + fill * 0.52, 1.9);
      trailer.userData.heap.position.y = 1.28 + fill * 0.16;
    }

    // The plough swings down into the soil when engaged.
    if (plowRig) {
      const targetY = i.plowEnabled ? plowRig.userData.loweredY : plowRig.userData.raisedY;
      const targetTilt = i.plowEnabled ? 0 : -0.16;
      plowRig.position.y += (targetY - plowRig.position.y) * Math.min(1, dt * 6);
      plowRig.rotation.x += (targetTilt - plowRig.rotation.x) * Math.min(1, dt * 6);
    }

    let cultivatedAreaDelta = 0;
    const implementReady = implement === 'plough' ? i.plowEnabled : true;
    const workingNow = implementReady && Math.abs(speed) > 0.6 && i.gear === 'D' && inField();
    if (workingNow) {
      const p = tractorRoot.position;
      const rear = new THREE.Vector3(
        p.x + Math.sin(tractorRoot.rotation.y) * 2.6,
        0,
        p.z + Math.cos(tractorRoot.rotation.y) * 2.6
      );
      if (!lastTrackPosition) {
        lastTrackPosition = rear.clone();
      } else if (lastTrackPosition.distanceTo(rear) > 0.35) {
        const from = lastTrackPosition;
        if (implement === 'plough') {
          stampPlowedTrack(from, rear);
          cultivatedAreaDelta = markSweptPlowCells(from, rear, widthOf('plough'));
        } else if (implement === 'seed') {
          sweepCells(from, rear, widthOf('seed'), (key) => { if (sowCell(key)) cropDirty = true; });
        } else if (implement === 'harvest') {
          let harvested = 0;
          sweepCells(from, rear, widthOf('harvest'), (key) => { if (harvestCell(key)) harvested++; });
          if (harvested) {
            cropDirty = true;
            progressDirty = true;
            dustAccumulator += harvested * 0.6;
          }
        }
        lastTrackPosition.copy(rear);
        if (trailerOwned && cultivatedAreaDelta > 0 && trailerLoad < trailerCapacity()) {
          trailerLoad = Math.min(trailerCapacity(), trailerLoad + cultivatedAreaDelta * 0.0002);
          progressDirty = true;
        }
      }
      // Soil thrown up by the plough.
      if (implement === 'plough') {
        dustAccumulator += dt * (6 + speed * 2.2);
      }
      while (dustAccumulator > 1) {
        dustAccumulator -= 1;
        if (weather.rain < 0.35) dust?.emit(rear.x + (Math.random() - 0.5) * 2.2, tractorRoot.position.y + 0.25, rear.z + (Math.random() - 0.5) * 2.2, 1.2, 0.7, 0.55);
      }
    } else {
      lastTrackPosition = null;
      if (Math.abs(speed) > 6 && !inField()) {
        dustAccumulator += dt * 1.6;
        while (dustAccumulator > 1) {
          dustAccumulator -= 1;
          if (weather.rain < 0.35) dust?.emit(tractorRoot.position.x, tractorRoot.position.y + 0.2, tractorRoot.position.z, 1.6, 0.35, 0.45);
        }
      }
    }

    fuel = Math.max(0, fuel - dt * (0.0015 + i.throttle * 0.012 + (i.plowEnabled && inField() && speed > 0.3 ? 0.014 : 0)));
    savePrefs();
    updateHud(dt);

    missionSystem?.update(dt, {
      inField: inField(),
      nearFuel: distanceToPoint(fuelPoint) < 9,
      nearFarm: distanceToPoint(deliveryPoint) < 6,
      speedKmh: Math.abs(speed) * 3.6,
      previousSpeedKmh: speedBeforeFrame,
      gear: i.gear,
      plowEnabled: i.plowEnabled,
      fuelPercent: fuel,
      brakePressed: i.brake > 0,
      distanceDelta: Math.abs(travel),
      cultivatedAreaDelta
    });

    audio.update(dt, {
      speedKmh: Math.abs(speed) * 3.6,
      throttle: i.throttle,
      plowing: workingNow,
      engineOn: fuel > 0
    });
    cameraRig.shake = workingNow && implement === 'plough' ? Math.min(1, Math.abs(speed) / 4) : 0;
  }

  // Ambient bed follows the clock and the weather.
  const phaseName = skyState.phase ? skyState.phase.name : 'Morning';
  ambient.update(dt, {
    night: phaseName === 'Night' ? 1 : phaseName === 'Dusk' ? 0.35 : 0,
    birds: phaseName === 'Dawn' ? 1 : phaseName === 'Morning' ? 0.55 : 0,
    rain: weather.rain
  });

  // Crop growth, four times a second.
  if (assetsReady) {
    cropTimer += dt;
    if (cropTimer > 0.25) {
      growthBoost = weather.growth;
      const step = cropTimer * CROP_RATE * growthBoost;
      cropTimer = 0;
      let changed = false;
      for (const cell of crop.values()) {
        if (cell.t < 1) {
          cell.t = Math.min(1, cell.t + step);
          changed = true;
        }
      }
      if (changed) { refreshCropInstances(); cropDirty = true; }
    }
    if (harvesterRig?.userData.reel && implement === 'harvest' && Math.abs(speed) > 0.3) {
      harvesterRig.userData.reel.rotation.x += dt * Math.abs(speed) * 2.2;
    }
  }

  dayTime = (dayTime + dt / DAY_LENGTH) % 1;
  weather.update(dt, camera);
  applyClock();
  applyWeatherToWorld();
  dust?.update(dt);
  const beam = Math.round(180 * skyState.headlights);
  if (headlights && Math.abs(beam - lastBeam) > 4) { headlights.userData.setBeam(beam); lastBeam = beam; }
  cameraRig.trailing = !!(trailer && trailerOwned);
  if (photo.on) updatePhotoCamera();
  else cameraRig.update(dt, Math.abs(speed) * 3.6);
  followSun(lights.sun, tractorRoot.position, sunDirection);

  // Marker pulses.
  for (const marker of markerRings) {
    marker.phase += dt * 1.6;
    const pulse = 0.9 + Math.sin(marker.phase) * 0.08;
    marker.ring.scale.setScalar(pulse);
    marker.ring.material.opacity = 0.55 + Math.sin(marker.phase) * 0.22;
  }

  sky.clouds.rotation.y += dt * 0.004;
  renderer.render(scene, camera);
}

window.addEventListener('resize', () => {
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(innerWidth, innerHeight);
});
renderer.getContext().canvas.addEventListener('webglcontextlost', event => {
  event.preventDefault();
  setStatus('Graphics paused by the device. Return to the game to retry.', 10);
});
window.addEventListener('error', event => {
  console.error('Golden Field runtime error:', event.error || event.message);
});

/* Debug/telemetry hook: lets automated checks read real scene state, and is
   handy when tuning the tractor on a real phone. */
window.__GF = {
  get assetsReady() { return assetsReady; },
  get paused() { return paused; },
  get speed() { return speed; },
  get fuel() { return fuel; },
  get money() { return money; },
  get plowedArea() { return plowedArea; },
  get fieldBounds() { return fieldBounds; },
  get clayField() { return clayField; },
  get fieldAt() { return fieldAt; },
  get fuelPoint() { return fuelPoint; },
  get deliveryPoint() { return deliveryPoint; },
  get owned() { return owned; },
  get weather() { return weather; },
  get upgrades() { return upgrades; },
  get goalIndex() { return goalIndex; },
  get photo() { return photo; },
  get audio() { return audio; },
  get ambient() { return ambient; },
  enterPhotoMode, exitPhotoMode, capturePhoto,
  buyUpgrade, applyUpgrades,
  setWeather(name) {
    const t = { rain: name === 'rain' ? 1 : 0, dry: name === 'dry' ? 1 : 0 };
    weather.state = name; weather.target = t;
    weather.rain = t.rain; weather.dry = t.dry;
    weather.grip = 1 - 0.42 * t.rain;
    weather.growth = 1 - 0.5 * t.rain + 0.85 * t.dry;
    weather.timer = 999; weather.changed = true;
  },
  get shopOpen() { return shopOpen; },
  openShop, closeShop, buyEquipment,
  get missionSystem() { return missionSystem; },
  get trailerOwned() { return trailerOwned; },
  get trailerLoad() { return trailerLoad; },
  set trailerLoad(v) { trailerLoad = Math.max(0, Math.min(trailerCapacity(), Number(v) || 0)); },
  get plowedCells() { return plowedCells.size; },
  get crop() { return crop; },
  get cropMesh() { return cropMesh; },
  get implement() { return implement; },
  set implement(v) { implement = v; applyImplement(); },
  sowAll() { for (const key of plowedCells) sowCell(key); refreshCropInstances(); cropDirty = true; },
  get dayTime() { return dayTime; },
  get skyState() { return skyState; },
  setDay(t) { dayTime = ((t % 1) + 1) % 1; applyClock(true); },
  fillCrop(x0, z0, x1, z1, growth = 1) {
    for (let cx = Math.min(x0, x1); cx <= Math.max(x0, x1); cx++) {
      for (let cz = Math.min(z0, z1); cz <= Math.max(z0, z1); cz++) crop.set(`${cx},${cz}`, { t: growth });
    }
    refreshCropInstances(); cropDirty = true;
  },
  ripenAll() { for (const cell of crop.values()) cell.t = 1; refreshCropInstances(); },
  get groundZones() { return groundZones; },
  get tractorRoot() { return tractorRoot; },
  get fieldRoot() { return fieldRoot; },
  get farmsteadRoot() { return farmsteadRoot; },
  get cockpitRoot() { return cockpitRoot; },
  get cabinAnchor() { return cabinAnchor; },
  get cameraRig() { return cameraRig; },
  get controls() { return controls; },
  get scene() { return scene; },
  get camera() { return camera; },
  get renderer() { return renderer; },
  get wheels() { return wheels; },
  get plowRig() { return plowRig; },
  THREE,
  setInput(k, v) { controls.input[k] = v; },
  teleport(x, z, rotY) { tractorRoot.position.x = x; tractorRoot.position.z = z; if (rotY !== undefined) tractorRoot.rotation.y = rotY; cameraRig.snap(); },
  setSpeed(v) { speed = Number(v) || 0; },
};

requestAnimationFrame(animate);
loadWorldAssets();
