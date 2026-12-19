import * as THREE from 'three';

// Weather in three states. Rain wets the ground and cuts grip; a dry spell speeds
// the crop up. Everything blends over a few seconds so the change is visible
// rather than a switch.

const STATES = {
  clear: { rain: 0, dry: 0, label: 'CLEAR', icon: '' },
  rain: { rain: 1, dry: 0, label: 'RAIN', icon: '' },
  dry: { rain: 0, dry: 1, label: 'DRY SPELL', icon: '' }
};

const ORDER = ['clear', 'rain', 'dry'];

function streakTexture() {
  const w = 16, h = 64;
  const canvas = document.createElement('canvas');
  canvas.width = w; canvas.height = h;
  const ctx = canvas.getContext('2d');
  const grad = ctx.createLinearGradient(0, 0, 0, h);
  grad.addColorStop(0, 'rgba(200,225,255,0)');
  grad.addColorStop(0.35, 'rgba(205,228,255,0.85)');
  grad.addColorStop(1, 'rgba(180,210,245,0)');
  ctx.fillStyle = grad;
  ctx.fillRect(w / 2 - 1.5, 0, 3, h);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export class WeatherSystem {
  constructor(scene, count = 2400) {
    this.state = 'clear';
    this.target = STATES.clear;
    this.rain = 0;
    this.dry = 0;
    this.timer = 55 + Math.random() * 40;
    this.changed = false;
    this.grip = 1;
    this.growth = 1;

    const positions = new Float32Array(count * 3);
    this.speeds = new Float32Array(count);
    for (let i = 0; i < count; i++) {
      positions[i * 3] = (Math.random() - 0.5) * 70;
      positions[i * 3 + 1] = Math.random() * 30;
      positions[i * 3 + 2] = (Math.random() - 0.5) * 70;
      this.speeds[i] = 17 + Math.random() * 11;
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    const material = new THREE.PointsMaterial({
      map: streakTexture(),
      color: 0xc6ddf5,
      size: 1.35,
      sizeAttenuation: true,
      transparent: true,
      opacity: 0,
      depthWrite: false,
      fog: false
    });
    this.points = new THREE.Points(geometry, material);
    this.points.name = 'Rain';
    this.points.frustumCulled = false;
    this.points.visible = false;
    scene.add(this.points);
  }

  pick() {
    // Never pick the state we are already in; clear is the most likely outcome
    // so a session is not constantly wet or constantly parched.
    const pool = [];
    for (const key of ORDER) {
      if (key === this.state) continue;
      pool.push(key, key);
      if (key === 'clear') pool.push(key);
    }
    return pool[(Math.random() * pool.length) | 0];
  }

  update(dt, camera) {
    this.timer -= dt;
    if (this.timer <= 0) {
      this.state = this.pick();
      this.target = STATES[this.state];
      this.timer = 50 + Math.random() * 45;
      this.changed = true;
    }
    // Time constant of two simulated seconds: a change reads as weather rolling
    // in rather than a switch, and it does not depend on the frame rate.
    const ease = 1 - Math.exp(-dt / 2);
    this.rain += (this.target.rain - this.rain) * ease;
    this.dry += (this.target.dry - this.dry) * ease;
    if (this.rain < 0.002) this.rain = this.target.rain === 0 ? 0 : this.rain;
    if (this.dry < 0.002) this.dry = this.target.dry === 0 ? 0 : this.dry;

    this.grip = 1 - 0.42 * this.rain;
    this.growth = 1 - 0.5 * this.rain + 0.85 * this.dry;

    const material = this.points.material;
    this.points.visible = this.rain > 0.02;
    material.opacity = 0.85 * this.rain;
    if (!this.points.visible || !camera) return;

    const pos = this.points.geometry.attributes.position;
    const arr = pos.array;
    const cx = camera.position.x, cy = camera.position.y, cz = camera.position.z;
    const n = this.speeds.length;
    for (let i = 0; i < n; i++) {
      const i3 = i * 3;
      arr[i3 + 1] -= this.speeds[i] * dt;
      arr[i3] += dt * 2.2; // a little wind
      if (arr[i3 + 1] < cy - 9) {
        arr[i3 + 1] = cy + 16 + Math.random() * 6;
        arr[i3] = cx + (Math.random() - 0.5) * 70;
        arr[i3 + 2] = cz + (Math.random() - 0.5) * 70;
      } else if (Math.abs(arr[i3] - cx) > 38 || Math.abs(arr[i3 + 2] - cz) > 38) {
        arr[i3] = cx + (Math.random() - 0.5) * 70;
        arr[i3 + 2] = cz + (Math.random() - 0.5) * 70;
      }
    }
    pos.needsUpdate = true;
  }

  // Fold the weather into the time-of-day preset before it is applied, so the
  // sky, fog and sun all agree with what is falling out of it.
  modifyPreset(preset) {
    const rain = this.rain, dry = this.dry;
    if (rain > 0.001) {
      preset.zenith.lerp(OVERCAST_ZENITH, 0.62 * rain);
      preset.horizon.lerp(OVERCAST_HORIZON, 0.6 * rain);
      preset.ground.lerp(OVERCAST_GROUND, 0.4 * rain);
      preset.sunColor.lerp(OVERCAST_SUN, 0.6 * rain);
      preset.hemiSky.lerp(OVERCAST_HORIZON, 0.5 * rain);
      preset.fog.lerp(OVERCAST_HORIZON, 0.65 * rain);
      preset.sunIntensity *= 1 - 0.55 * rain;
      preset.hemiIntensity *= 1 - 0.12 * rain;
      preset.fogNear *= 1 - 0.42 * rain;
      preset.fogFar *= 1 - 0.45 * rain;
      preset.cloudOpacity = Math.min(1, preset.cloudOpacity + 0.55 * rain);
      preset.exposure *= 1 - 0.05 * rain;
    }
    if (dry > 0.001) {
      preset.horizon.lerp(DRY_HORIZON, 0.42 * dry);
      preset.fog.lerp(DRY_HORIZON, 0.3 * dry);
      preset.sunColor.lerp(DRY_SUN, 0.45 * dry);
      preset.sunIntensity *= 1 + 0.14 * dry;
      preset.fogFar *= 1 + 0.1 * dry;
      preset.cloudOpacity *= 1 - 0.55 * dry;
    }
    return preset;
  }

  get label() { return STATES[this.state].label; }
  get icon() { return STATES[this.state].icon; }
}

const OVERCAST_ZENITH = new THREE.Color(0x4a5766);
const OVERCAST_HORIZON = new THREE.Color(0x8d9aa8);
const OVERCAST_GROUND = new THREE.Color(0x5f6558);
const OVERCAST_SUN = new THREE.Color(0xc8d4e2);
const DRY_HORIZON = new THREE.Color(0xe8c88a);
const DRY_SUN = new THREE.Color(0xffe6b0);
