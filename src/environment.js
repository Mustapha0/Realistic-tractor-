import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

/* ---------------------------------------------------------------------------
   Procedural textures. Everything is generated on the device at startup, so the
   game ships no image files and works offline inside the Android APK.
--------------------------------------------------------------------------- */

function makeCanvas(size) {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  return c;
}

export function noiseTexture(size, painter, { repeat = [1, 1], anisotropy = 4 } = {}) {
  const canvas = makeCanvas(size);
  const ctx = canvas.getContext('2d');
  painter(ctx, size);
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeat[0], repeat[1]);
  tex.anisotropy = anisotropy;
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function speckle(ctx, size, count, colors, rMin = 0.6, rMax = 2.2) {
  for (let i = 0; i < count; i++) {
    ctx.fillStyle = colors[(Math.random() * colors.length) | 0];
    const r = rMin + Math.random() * (rMax - rMin);
    ctx.beginPath();
    ctx.arc(Math.random() * size, Math.random() * size, r, 0, Math.PI * 2);
    ctx.fill();
  }
}

export function grassTexture() {
  return noiseTexture(256, (ctx, size) => {
    ctx.fillStyle = '#6d9440';
    ctx.fillRect(0, 0, size, size);
    for (let i = 0; i < 260; i++) {
      ctx.fillStyle = ['#759e46', '#638a38', '#7ea94c', '#5c8033'][(Math.random() * 4) | 0];
      ctx.beginPath();
      ctx.arc(Math.random() * size, Math.random() * size, 8 + Math.random() * 26, 0, Math.PI * 2);
      ctx.fill();
    }
    speckle(ctx, size, 5200, ['#86b153', '#5a7d33', '#8fbb5c', '#4e7029', '#9bc463'], 0.5, 1.6);
  }, { repeat: [90, 90], anisotropy: 8 });
}

// Unworked field: golden stubble. Ploughed furrows read as dark soil against it.
export function stubbleTexture() {
  return noiseTexture(512, (ctx, size) => {
    ctx.fillStyle = '#c2a05e';
    ctx.fillRect(0, 0, size, size);
    for (let i = 0; i < 200; i++) {
      ctx.fillStyle = ['#c9a866', '#b9985a', '#d0b070', '#b18f52'][(Math.random() * 4) | 0];
      ctx.beginPath();
      ctx.ellipse(Math.random() * size, Math.random() * size, 14 + Math.random() * 40, 8 + Math.random() * 24, Math.random() * Math.PI, 0, Math.PI * 2);
      ctx.fill();
    }
    // Short stubble strokes, roughly aligned with the ploughing direction.
    for (let i = 0; i < 2600; i++) {
      const x = Math.random() * size, y = Math.random() * size;
      ctx.strokeStyle = ['#a98a4e', '#d8bc80', '#b99a5c', '#e0c98d'][(Math.random() * 4) | 0];
      ctx.lineWidth = 0.7 + Math.random();
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(x + (Math.random() - 0.5) * 5, y - 3 - Math.random() * 7);
      ctx.stroke();
    }
    speckle(ctx, size, 1800, ['#8f7340', '#e5d2a0'], 0.5, 1.5);
  }, { repeat: [16, 18], anisotropy: 8 });
}

export function dustSprite() {
  const size = 64;
  const canvas = makeCanvas(size);
  const ctx = canvas.getContext('2d');
  const g = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  g.addColorStop(0, 'rgba(255,246,225,0.95)');
  g.addColorStop(0.45, 'rgba(226,205,166,0.55)');
  g.addColorStop(1, 'rgba(200,178,140,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export function cloudTexture() {
  const size = 256;
  const canvas = makeCanvas(size);
  const ctx = canvas.getContext('2d');
  ctx.clearRect(0, 0, size, size);
  for (let i = 0; i < 26; i++) {
    const x = size * (0.2 + Math.random() * 0.6);
    const y = size * (0.35 + Math.random() * 0.35);
    const r = size * (0.08 + Math.random() * 0.16);
    const g = ctx.createRadialGradient(x, y, 0, x, y, r);
    g.addColorStop(0, 'rgba(255,255,255,0.85)');
    g.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/* ---------------------------------------------------------------------------
   Sky: a gradient dome with a sun disc, plus a few billboard clouds. One draw
   call each, no HDR files, and it replaces the flat blue backdrop.
--------------------------------------------------------------------------- */

export function buildSky(scene, { sunDirection = new THREE.Vector3(-0.55, 0.62, 0.55) } = {}) {
  const dir = sunDirection.clone().normalize();
  const geometry = new THREE.SphereGeometry(600, 32, 20);
  const material = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
    uniforms: {
      uZenith: { value: new THREE.Color(0x2f74c0) },
      uHorizon: { value: new THREE.Color(0xd6e7f2) },
      uGround: { value: new THREE.Color(0x9fb4a2) },
      uSunDir: { value: dir },
      uSunColor: { value: new THREE.Color(0xfff2cf) },
      uSunDisc: { value: 900 },
      uSunDiscStrength: { value: 1.6 },
      uSunGlow: { value: 0.16 }
    },
    vertexShader: `
      varying vec3 vDir;
      void main() {
        vDir = normalize(position);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      varying vec3 vDir;
      uniform vec3 uZenith, uHorizon, uGround, uSunDir, uSunColor;
      uniform float uSunDisc, uSunDiscStrength, uSunGlow;
      void main() {
        float h = vDir.y;
        vec3 col = mix(uHorizon, uZenith, smoothstep(-0.01, 0.26, h));
        col = mix(uGround, col, smoothstep(-0.16, 0.02, h));
        float d = max(dot(normalize(vDir), normalize(uSunDir)), 0.0);
        col += uSunColor * pow(d, uSunDisc) * uSunDiscStrength;
        col += uSunColor * pow(d, 8.0) * uSunGlow;
        gl_FragColor = vec4(col, 1.0);
      }
    `
  });
  const dome = new THREE.Mesh(geometry, material);
  dome.name = 'SkyDome';
  dome.frustumCulled = false;
  dome.renderOrder = -100;
  scene.add(dome);

  const clouds = new THREE.Group();
  clouds.name = 'Clouds';
  const tex = cloudTexture();
  const cloudMat = new THREE.SpriteMaterial({ map: tex, transparent: true, opacity: 0.55, depthWrite: false, fog: false });
  for (let i = 0; i < 14; i++) {
    const sprite = new THREE.Sprite(cloudMat);
    const angle = (i / 14) * Math.PI * 2 + Math.random() * 0.5;
    const radius = 240 + Math.random() * 200;
    sprite.position.set(Math.cos(angle) * radius, 70 + Math.random() * 90, Math.sin(angle) * radius);
    const s = 90 + Math.random() * 110;
    sprite.scale.set(s, s * 0.42, 1);
    clouds.add(sprite);
  }
  clouds.renderOrder = -90;
  scene.add(clouds);
  return { dome, clouds, cloudMaterial: cloudMat, sunDirection: dir };
}

export function buildLights(scene, sunDirection) {
  const hemisphere = new THREE.HemisphereLight(0xbcd8f5, 0x6a6b45, 1.0);
  scene.add(hemisphere);

  const ambient = new THREE.AmbientLight(0xffffff, 0.16);
  scene.add(ambient);

  const sun = new THREE.DirectionalLight(0xfff0d2, 3.7);
  sun.position.copy(sunDirection).multiplyScalar(90);
  sun.castShadow = true;
  const size = 62;
  sun.shadow.mapSize.set(2048, 2048);
  sun.shadow.camera.left = -size;
  sun.shadow.camera.right = size;
  sun.shadow.camera.top = size;
  sun.shadow.camera.bottom = -size;
  sun.shadow.camera.near = 1;
  sun.shadow.camera.far = 260;
  sun.shadow.bias = -0.0004;
  sun.shadow.normalBias = 0.045;
  // Without this the shadow camera keeps its default +/-5m frustum and nothing
  // in the scene ever casts a visible shadow.
  sun.shadow.camera.updateProjectionMatrix();
  scene.add(sun);
  scene.add(sun.target);

  return { hemisphere, ambient, sun };
}

// Keeps the tight shadow frustum centred on the player as they drive.
export function followSun(sun, target, sunDirection) {
  sun.target.position.set(target.x, 0, target.z);
  sun.position.set(target.x + sunDirection.x * 90, sunDirection.y * 90, target.z + sunDirection.z * 90);
  sun.target.updateMatrixWorld();
  sun.updateMatrixWorld();
}

/* ---------------------------------------------------------------------------
   Draw-call reduction. The supplied models are split into 550-570 small
   meshes each, which is brutal on a phone GPU. Everything that shares a
   material and vertex layout is merged into a single mesh.
--------------------------------------------------------------------------- */

export function mergeStatic(root, { skip = () => false, bucketOf = () => 'default' } = {}) {
  root.updateMatrixWorld(true);
  const rootInverse = new THREE.Matrix4().copy(root.matrixWorld).invert();
  const buckets = new Map();
  const originals = [];
  root.traverse((obj) => {
    if (obj.isMesh) originals.push(obj);
  });

  for (const mesh of originals) {
    if (!mesh.visible || skip(mesh) || Array.isArray(mesh.material)) continue;
    const material = mesh.material;
    const signature = Object.entries(mesh.geometry.attributes)
      .map(([name, attr]) => `${name}:${attr.itemSize}`)
      .sort()
      .join(',');
    const key = `${material.uuid}|${signature}|${bucketOf(mesh)}`;
    let bucket = buckets.get(key);
    if (!bucket) {
      bucket = { material, geometries: [], castShadow: mesh.castShadow, receiveShadow: mesh.receiveShadow };
      buckets.set(key, bucket);
    }
    let geometry = mesh.geometry.clone();
    geometry.applyMatrix4(new THREE.Matrix4().multiplyMatrices(rootInverse, mesh.matrixWorld));
    if (geometry.index) geometry = geometry.toNonIndexed();
    bucket.geometries.push(geometry);
  }

  const merged = [];
  for (const bucket of buckets.values()) {
    if (!bucket.geometries.length) continue;
    let geometry;
    try {
      geometry = bucket.geometries.length === 1
        ? bucket.geometries[0]
        : mergeGeometries(bucket.geometries, false);
    } catch (error) {
      console.warn('Golden Field: geometry merge skipped for one group:', error);
      geometry = null;
    }
    if (!geometry) continue;
    geometry.computeBoundingSphere();
    const mesh = new THREE.Mesh(geometry, bucket.material);
    mesh.castShadow = bucket.castShadow;
    mesh.receiveShadow = bucket.receiveShadow;
    mesh.name = `Merged_${bucket.material.name || 'surface'}`;
    merged.push(mesh);
  }

  for (const mesh of originals) {
    if (!mesh.visible || skip(mesh)) continue;
    mesh.parent?.remove(mesh);
    mesh.geometry.dispose?.();
  }
  for (const mesh of merged) root.add(mesh);
  return merged;
}

// Make imported vertex-coloured models read as painted metal and timber instead
// of the near-black metalness=1 default that the GLB files imply.
export function tuneImportedMaterials(root, { roughness = 0.88, metalness = 0.0, envIntensity = 0.25 } = {}) {
  const seen = new Set();
  root.traverse((obj) => {
    if (!obj.isMesh) return;
    const materials = Array.isArray(obj.material) ? obj.material : [obj.material];
    for (const material of materials) {
      if (!material || seen.has(material.uuid)) continue;
      seen.add(material.uuid);
      if ('metalness' in material) material.metalness = metalness;
      if ('roughness' in material) material.roughness = roughness;
      if ('envMapIntensity' in material) material.envMapIntensity = envIntensity;
      if (material.map) material.map.colorSpace = THREE.SRGBColorSpace;
      material.needsUpdate = true;
    }
  });
  return seen.size;
}

/* ---------------------------------------------------------------------------
   Time of day. Day keeps the bright morning look; dusk drops the sun onto the
   horizon, warms the sky, thickens the haze and switches the headlights on.
--------------------------------------------------------------------------- */

// Keyframes for the day. t runs 0..1 from dawn through midday and dusk into
// night and back to dawn. Every value interpolates, so the light actually moves
// across the field instead of switching between two looks.
const K = (t, o) => ({ t, ...o });
export const SKY_KEYFRAMES = [
  K(0.00, { zenith: 0x2a4a7a, horizon: 0xf6b98a, ground: 0x6a6355, sunColor: 0xffc9a0, sunIntensity: 1.7, sunDisc: 500, sunDiscStrength: 1.9, sunGlow: 0.45, hemiSky: 0x8ea6c8, hemiGround: 0x5a4c3a, hemiIntensity: 0.8, ambient: 0.16, fog: 0xe8bc96, fogNear: 95, fogFar: 340, azimuth: 0.05, elevation: 0.08, cloud: 0xffd2b0, cloudOpacity: 0.5, exposure: 1.1, headlights: 1 }),
  K(0.18, { zenith: 0x2f74c0, horizon: 0xd6e7f2, ground: 0x9fb4a2, sunColor: 0xfff2cf, sunIntensity: 3.5, sunDisc: 900, sunDiscStrength: 1.6, sunGlow: 0.16, hemiSky: 0xbcd8f5, hemiGround: 0x6a6b45, hemiIntensity: 1.0, ambient: 0.16, fog: 0xd6e7f2, fogNear: 130, fogFar: 420, azimuth: 1.0, elevation: 0.55, cloud: 0xffffff, cloudOpacity: 0.55, exposure: 1.05, headlights: 0 }),
  K(0.42, { zenith: 0x2b6cc0, horizon: 0xcfe6f5, ground: 0xa6b7a6, sunColor: 0xfff8e6, sunIntensity: 4.0, sunDisc: 1100, sunDiscStrength: 1.5, sunGlow: 0.12, hemiSky: 0xc6ddf7, hemiGround: 0x74744e, hemiIntensity: 1.05, ambient: 0.17, fog: 0xd2e6f4, fogNear: 140, fogFar: 430, azimuth: 2.2, elevation: 0.96, cloud: 0xffffff, cloudOpacity: 0.5, exposure: 1.0, headlights: 0 }),
  K(0.66, { zenith: 0x2a5f9e, horizon: 0xe8d7b8, ground: 0x8f8a6e, sunColor: 0xffdda8, sunIntensity: 3.0, sunDisc: 900, sunDiscStrength: 1.7, sunGlow: 0.22, hemiSky: 0xb0c4de, hemiGround: 0x6a5c42, hemiIntensity: 0.92, ambient: 0.16, fog: 0xe4d5b8, fogNear: 110, fogFar: 380, azimuth: 3.2, elevation: 0.38, cloud: 0xffe3c4, cloudOpacity: 0.5, exposure: 1.06, headlights: 0 }),
  K(0.82, { zenith: 0x121f45, horizon: 0xf2a763, ground: 0x6a5a48, sunColor: 0xffb877, sunIntensity: 2.1, sunDisc: 240, sunDiscStrength: 2.4, sunGlow: 0.55, hemiSky: 0x7b93c4, hemiGround: 0x5c4a35, hemiIntensity: 0.72, ambient: 0.18, fog: 0xdda06c, fogNear: 70, fogFar: 300, azimuth: 3.95, elevation: 0.11, cloud: 0xffc79a, cloudOpacity: 0.45, exposure: 1.16, headlights: 1 }),
  K(0.90, { zenith: 0x04070d, horizon: 0x131b2a, ground: 0x14161b, sunColor: 0x9fb4d8, sunIntensity: 0.30, sunDisc: 1400, sunDiscStrength: 0.9, sunGlow: 0.04, hemiSky: 0x243049, hemiGround: 0x101215, hemiIntensity: 0.17, ambient: 0.06, fog: 0x0d131c, fogNear: 55, fogFar: 210, azimuth: 4.6, elevation: 0.45, cloud: 0x2c3648, cloudOpacity: 0.28, exposure: 1.12, headlights: 1 }),
  K(0.97, { zenith: 0x04070d, horizon: 0x131b2a, ground: 0x14161b, sunColor: 0x9fb4d8, sunIntensity: 0.30, sunDisc: 1400, sunDiscStrength: 0.9, sunGlow: 0.04, hemiSky: 0x243049, hemiGround: 0x101215, hemiIntensity: 0.17, ambient: 0.06, fog: 0x0d131c, fogNear: 55, fogFar: 210, azimuth: 5.2, elevation: 0.30, cloud: 0x2c3648, cloudOpacity: 0.28, exposure: 1.12, headlights: 1 }),
  K(1.00, { zenith: 0x2a4a7a, horizon: 0xf6b98a, ground: 0x6a6355, sunColor: 0xffc9a0, sunIntensity: 1.7, sunDisc: 500, sunDiscStrength: 1.9, sunGlow: 0.45, hemiSky: 0x8ea6c8, hemiGround: 0x5a4c3a, hemiIntensity: 0.8, ambient: 0.16, fog: 0xe8bc96, fogNear: 95, fogFar: 340, azimuth: 0.05, elevation: 0.08, cloud: 0xffd2b0, cloudOpacity: 0.5, exposure: 1.1, headlights: 1 })
];

const COLOR_KEYS = ['zenith', 'horizon', 'ground', 'sunColor', 'hemiSky', 'hemiGround', 'fog', 'cloud'];
const _c1 = new THREE.Color();
const _c2 = new THREE.Color();

export const DAY_PHASES = [
  { at: 0.00, name: 'Dawn', icon: '☀' },
  { at: 0.14, name: 'Morning', icon: '☀' },
  { at: 0.38, name: 'Midday', icon: '☀' },
  { at: 0.62, name: 'Afternoon', icon: '☀' },
  { at: 0.82, name: 'Dusk', icon: '🌙' },
  { at: 0.90, name: 'Night', icon: '🌙' }
];

export function phaseAt(t) {
  let current = DAY_PHASES[0];
  for (const phase of DAY_PHASES) if (t >= phase.at) current = phase;
  return current;
}

export function skyAt(t) {
  const time = ((t % 1) + 1) % 1;
  let a = SKY_KEYFRAMES[0], b = SKY_KEYFRAMES[SKY_KEYFRAMES.length - 1];
  for (let i = 0; i < SKY_KEYFRAMES.length - 1; i++) {
    if (time >= SKY_KEYFRAMES[i].t && time <= SKY_KEYFRAMES[i + 1].t) {
      a = SKY_KEYFRAMES[i]; b = SKY_KEYFRAMES[i + 1];
      break;
    }
  }
  const span = Math.max(1e-6, b.t - a.t);
  const f = Math.max(0, Math.min(1, (time - a.t) / span));
  const smooth = f * f * (3 - 2 * f);
  const out = { t: time };
  for (const key of Object.keys(a)) {
    if (key === 't') continue;
    if (COLOR_KEYS.includes(key)) {
      out[key] = new THREE.Color().copy(_c1.setHex(a[key])).lerp(_c2.setHex(b[key]), smooth);
    } else {
      out[key] = a[key] + (b[key] - a[key]) * smooth;
    }
  }
  const elevation = out.elevation * Math.PI / 2;
  const azimuth = out.azimuth * Math.PI;
  out.sunDir = new THREE.Vector3(
    Math.cos(elevation) * Math.cos(azimuth),
    Math.sin(elevation),
    Math.cos(elevation) * Math.sin(azimuth)
  ).normalize();
  out.phase = phaseAt(time);
  return out;
}

export function applyTimeOfDay({ scene, lights, sky, renderer }, preset) {
  const uniforms = sky.dome.material.uniforms;
  uniforms.uZenith.value.copy(preset.zenith);
  uniforms.uHorizon.value.copy(preset.horizon);
  uniforms.uGround.value.copy(preset.ground);
  uniforms.uSunColor.value.copy(preset.sunColor);
  uniforms.uSunDir.value.copy(preset.sunDir).normalize();
  uniforms.uSunDisc.value = preset.sunDisc;
  uniforms.uSunDiscStrength.value = preset.sunDiscStrength;
  uniforms.uSunGlow.value = preset.sunGlow;

  lights.sun.color.copy(preset.sunColor);
  lights.sun.intensity = preset.sunIntensity;
  lights.hemisphere.color.copy(preset.hemiSky);
  lights.hemisphere.groundColor.copy(preset.hemiGround);
  lights.hemisphere.intensity = preset.hemiIntensity;
  lights.ambient.intensity = preset.ambient;

  scene.fog.color.copy(preset.fog);
  scene.fog.near = preset.fogNear;
  scene.fog.far = preset.fogFar;
  renderer.setClearColor(preset.fog, 1);
  renderer.toneMappingExposure = preset.exposure;

  sky.cloudMaterial.color.copy(preset.cloud);
  sky.cloudMaterial.opacity = preset.cloudOpacity;

  return preset.sunDir.clone().normalize();
}
