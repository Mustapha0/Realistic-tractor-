import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { dustSprite } from './environment.js';

/* ---------------------------------------------------------------------------
   The plough. Until now the PLOW button changed a label and a number but the
   tractor had no implement, so nothing happened on screen. This builds a
   4-furrow reversible plough that hangs off the rear three-point hitch and
   swings down into the soil when the plough is engaged.
--------------------------------------------------------------------------- */

export function buildPlow() {
  const root = new THREE.Group();
  root.name = 'PlowImplement';

  const frameMat = new THREE.MeshStandardMaterial({ color: 0x1f4d2b, roughness: 0.62, metalness: 0.25 });
  const steelMat = new THREE.MeshStandardMaterial({ color: 0x8d959a, roughness: 0.34, metalness: 0.75 });
  const wearMat = new THREE.MeshStandardMaterial({ color: 0xb9c0c4, roughness: 0.28, metalness: 0.85 });
  const yellowMat = new THREE.MeshStandardMaterial({ color: 0xf2c518, roughness: 0.5, metalness: 0.15 });

  const add = (geometry, material, x, y, z) => {
    const mesh = new THREE.Mesh(geometry, material);
    mesh.position.set(x, y, z);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    root.add(mesh);
    return mesh;
  };

  // Headstock: the triangular A-frame that couples to the tractor's links.
  const beam = new THREE.BoxGeometry(0.16, 0.16, 1.05);
  for (const side of [-1, 1]) {
    const arm = add(beam, frameMat, side * 0.34, 0.02, 0.42);
    arm.rotation.y = side * 0.30;
    arm.rotation.x = -0.12;
  }
  add(new THREE.BoxGeometry(0.9, 0.18, 0.16), frameMat, 0, 0.02, 0.0);
  add(new THREE.BoxGeometry(0.22, 0.22, 0.24), frameMat, 0, 0.02, -0.12);

  // Top link and mast.
  const mast = add(new THREE.BoxGeometry(0.14, 0.72, 0.14), frameMat, 0, 0.42, 0.16);
  mast.rotation.x = 0.16;
  const topLink = add(new THREE.CylinderGeometry(0.055, 0.055, 1.1, 8), steelMat, 0, 0.44, 0.6);
  topLink.rotation.x = Math.PI / 2 - 0.16;

  // Toolbar carrying the bodies.
  const toolbar = add(new THREE.BoxGeometry(2.35, 0.18, 0.18), yellowMat, 0, -0.02, 0.94);

  // Four plough bodies: a shank, a mouldboard and a disc coulter each.
  const bodies = new THREE.Group();
  bodies.name = 'PlowBodies';
  root.add(bodies);
  const offsets = [-0.82, -0.27, 0.27, 0.82];
  for (let i = 0; i < offsets.length; i++) {
    const x = offsets[i];
    const body = new THREE.Group();
    body.position.set(x, 0, 0.98);

    const shank = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.5, 0.13), frameMat);
    shank.position.set(0, -0.24, 0.02);
    shank.castShadow = true;
    body.add(shank);

    // Mouldboard: a tilted, curved plate that turns the furrow slice over.
    const board = new THREE.Mesh(new THREE.CylinderGeometry(0.30, 0.34, 0.62, 10, 1, true, 0.5, 2.1), steelMat);
    board.position.set(0.14, -0.46, 0.16);
    board.rotation.set(0.35, 0.2, -0.55);
    board.material = steelMat;
    board.castShadow = true;
    body.add(board);

    const share = new THREE.Mesh(new THREE.ConeGeometry(0.19, 0.42, 4), wearMat);
    share.position.set(0.02, -0.58, 0.30);
    share.rotation.set(-1.42, 0, Math.PI / 4);
    share.castShadow = true;
    body.add(share);

    const coulter = new THREE.Mesh(new THREE.CylinderGeometry(0.19, 0.19, 0.035, 18), wearMat);
    coulter.position.set(-0.16, -0.42, 0.02);
    coulter.rotation.set(0, 0, Math.PI / 2);
    coulter.rotation.x = 0.2;
    coulter.castShadow = true;
    body.add(coulter);

    const coulterArm = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.34, 0.07), frameMat);
    coulterArm.position.set(-0.16, -0.2, 0.02);
    body.add(coulterArm);

    bodies.add(body);
  }

  // Land wheel on the right-hand side keeps the plough depth steady.
  const landWheel = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.28, 0.1, 16), new THREE.MeshStandardMaterial({ color: 0x24272a, roughness: 0.9 }));
  landWheel.position.set(1.22, -0.28, 0.72);
  landWheel.rotation.z = Math.PI / 2;
  landWheel.castShadow = true;
  root.add(landWheel);
  const leg = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.5, 0.08), frameMat);
  leg.position.set(1.22, -0.02, 0.72);
  root.add(leg);

  root.userData.toolbar = toolbar;
  root.userData.bodies = bodies;
  // y is the toolbar height above the ground: the shares hang 0.58 m below it,
  // so 0.60 puts the points just under the surface and 0.98 lifts them clear.
  root.userData.loweredY = 0.60;
  root.userData.raisedY = 0.98;
  root.position.set(0, 0.98, 2.1);
  root.rotation.x = -0.14;
  return root;
}

/* ---------------------------------------------------------------------------
   Dust kicked up by the plough, plus a little tyre dust when driving. One
   BufferGeometry, recycled particles, one draw call.
--------------------------------------------------------------------------- */

export class DustEmitter {
  constructor(scene, { count = 220 } = {}) {
    this.count = count;
    this.positions = new Float32Array(count * 3);
    this.velocities = new Float32Array(count * 3);
    this.life = new Float32Array(count);
    this.maxLife = new Float32Array(count);
    this.sizes = new Float32Array(count);
    this.cursor = 0;

    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(this.positions, 3));
    geometry.setAttribute('aSize', new THREE.BufferAttribute(this.sizes, 1));
    // Park unused particles far below the world so they are never visible.
    for (let i = 0; i < count; i++) this.positions[i * 3 + 1] = -500;

    const material = new THREE.PointsMaterial({
      map: dustSprite(),
      size: 1.5,
      sizeAttenuation: true,
      transparent: true,
      depthWrite: false,
      opacity: 0.34,
      color: 0xd8c39a
    });
    // Per-particle size: the stock PointsMaterial uses one uniform size, so the
    // vertex shader is patched to read a per-vertex attribute instead.
    material.onBeforeCompile = (shader) => {
      shader.vertexShader = 'attribute float aSize;\n' + shader.vertexShader.replace(
        'gl_PointSize = size;',
        'gl_PointSize = aSize;'
      );
    };
    this.points = new THREE.Points(geometry, material);
    this.points.frustumCulled = false;
    this.points.name = 'Dust';
    this.points.renderOrder = 5;
    scene.add(this.points);
    this.geometry = geometry;
  }

  emit(x, y, z, spread = 0.8, upward = 1.1, scale = 1) {
    const i = this.cursor;
    this.cursor = (this.cursor + 1) % this.count;
    const p = i * 3;
    this.positions[p] = x + (Math.random() - 0.5) * spread;
    this.positions[p + 1] = y;
    this.positions[p + 2] = z + (Math.random() - 0.5) * spread;
    this.velocities[p] = (Math.random() - 0.5) * 0.9;
    this.velocities[p + 1] = upward * (0.5 + Math.random() * 0.8);
    this.velocities[p + 2] = (Math.random() - 0.5) * 0.9;
    this.life[i] = 0;
    this.maxLife[i] = 1.1 + Math.random() * 1.0;
    this.sizes[i] = (0.45 + Math.random() * 0.85) * scale;
  }

  update(dt) {
    const { positions, velocities, life, maxLife, sizes } = this;
    for (let i = 0; i < this.count; i++) {
      if (life[i] >= maxLife[i]) {
        if (positions[i * 3 + 1] !== -500) positions[i * 3 + 1] = -500;
        continue;
      }
      life[i] += dt;
      const p = i * 3;
      velocities[p] *= 0.97;
      velocities[p + 2] *= 0.97;
      velocities[p + 1] += 0.5 * dt;
      positions[p] += velocities[p] * dt;
      positions[p + 1] += velocities[p + 1] * dt;
      positions[p + 2] += velocities[p + 2] * dt;
      sizes[i] *= 1 + dt * 0.85;
      if (life[i] >= maxLife[i]) positions[p + 1] = -500;
    }
    this.geometry.attributes.position.needsUpdate = true;
    this.geometry.attributes.aSize.needsUpdate = true;
  }
}

/* ---------------------------------------------------------------------------
   Driver's-eye cab. The supplied cockpit asset packs its seat, dash, wheel and
   levers into the space between the driver's knees and the windscreen, and its
   bonnet sits only 0.2 m below eye height, so no eye position gives a usable
   view: either the bonnet fills the lower half of the screen or the roof bar
   cuts across the top. This builds the cab at real proportions instead:
   windscreen 1.05 m ahead, bonnet top 0.30 m below the eye, wheel 0.55 m ahead
   and 0.30 m below, header just above the top of the frame.
--------------------------------------------------------------------------- */

export function buildCabInterior() {
  const group = new THREE.Group();
  group.name = 'CabInterior';

  const frameMat = new THREE.MeshStandardMaterial({ color: 0x22252a, roughness: 0.9, metalness: 0.05 });
  const panelMat = new THREE.MeshStandardMaterial({ color: 0x2c3036, roughness: 0.85, metalness: 0.05 });
  const plastic = new THREE.MeshStandardMaterial({ color: 0x1d2023, roughness: 0.9, metalness: 0.04 });
  const rubber = new THREE.MeshStandardMaterial({ color: 0x14161a, roughness: 0.96, metalness: 0.02 });
  const steel = new THREE.MeshStandardMaterial({ color: 0xa8b0b5, roughness: 0.4, metalness: 0.55 });
  const hoodMat = new THREE.MeshStandardMaterial({ color: 0x2f7d3a, roughness: 0.42, metalness: 0.15 });
  const yellowMat = new THREE.MeshStandardMaterial({ color: 0xf2c518, roughness: 0.45, metalness: 0.1 });
  const glassMat = new THREE.MeshStandardMaterial({
    color: 0xcfe3ef, roughness: 0.06, metalness: 0, transparent: true, opacity: 0.10, depthWrite: false, side: THREE.DoubleSide
  });

  const box = (w, h, d, mat, x, y, z, rx = 0, ry = 0, rz = 0) => {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
    mesh.position.set(x, y, z);
    mesh.rotation.set(rx, ry, rz);
    group.add(mesh);
    return mesh;
  };

  // Windscreen frame.
  box(0.085, 1.26, 0.10, frameMat, -0.70, 0.03, -1.06, 0, 0, 0.05);
  box(0.085, 1.26, 0.10, frameMat, 0.70, 0.03, -1.06, 0, 0, -0.05);
  box(1.50, 0.085, 0.11, frameMat, 0, 0.64, -1.06);
  box(1.50, 0.10, 0.36, frameMat, 0, -0.60, -1.00);

  const glass = new THREE.Mesh(new THREE.PlaneGeometry(1.36, 1.20), glassMat);
  glass.position.set(0, 0.02, -1.055);
  group.add(glass);
  for (const side of [-1, 1]) {
    const sideGlass = new THREE.Mesh(new THREE.PlaneGeometry(1.1, 1.2), glassMat);
    sideGlass.position.set(side * 0.70, 0.02, -0.42);
    sideGlass.rotation.y = side * Math.PI / 2;
    group.add(sideGlass);
  }

  // Roof, above the header so it never crosses the view.
  box(1.54, 0.07, 1.24, frameMat, 0, 0.705, -0.44);

  // Bonnet, well below eye level, with the yellow stripe and front grille.
  box(1.20, 0.14, 1.52, hoodMat, 0, -0.67, -1.88);
  box(0.26, 0.02, 1.52, yellowMat, 0, -0.592, -1.88);
  box(1.16, 0.22, 0.07, plastic, 0, -0.74, -2.66);
  box(0.30, 0.16, 0.05, plastic, 0, -0.52, -2.64);

  // Dash and binnacle.
  box(1.30, 0.13, 0.42, panelMat, 0, -0.585, -0.82, 0.09);
  box(1.26, 0.30, 0.05, plastic, 0, -0.72, -0.63);
  box(0.36, 0.10, 0.17, panelMat, -0.02, -0.535, -0.88, 0.2);
  for (const x of [-0.075, 0.075]) {
    const gauge = new THREE.Mesh(new THREE.CylinderGeometry(0.042, 0.042, 0.012, 14), rubber);
    gauge.rotation.x = Math.PI / 2 - 0.2;
    gauge.position.set(-0.02 + x, -0.528, -0.945);
    group.add(gauge);
  }

  // Steering wheel on a tilted column.
  const wheelPivot = new THREE.Group();
  wheelPivot.name = 'CabSteeringWheel';
  wheelPivot.position.set(0, -0.38, -0.55);
  wheelPivot.rotation.x = -0.22;
  group.add(wheelPivot);

  const spin = new THREE.Group();
  spin.name = 'CabSteeringWheelSpin';
  wheelPivot.add(spin);

  const rim = new THREE.Mesh(new THREE.TorusGeometry(0.225, 0.023, 10, 32), rubber);
  spin.add(rim);
  for (let i = 0; i < 3; i++) {
    const angle = i * (Math.PI * 2 / 3) + Math.PI / 2;
    const spoke = new THREE.Mesh(new THREE.BoxGeometry(0.19, 0.026, 0.018), steel);
    spoke.position.set(Math.cos(angle) * 0.10, Math.sin(angle) * 0.10, 0);
    spoke.rotation.z = angle;
    spin.add(spoke);
  }
  const hub = new THREE.Mesh(new THREE.CylinderGeometry(0.052, 0.052, 0.034, 14), plastic);
  hub.rotation.x = Math.PI / 2;
  spin.add(hub);
  const badge = new THREE.Mesh(new THREE.CylinderGeometry(0.020, 0.020, 0.037, 12), yellowMat);
  badge.rotation.x = Math.PI / 2;
  spin.add(badge);

  const column = new THREE.Mesh(new THREE.CylinderGeometry(0.034, 0.044, 0.30, 12), plastic);
  column.position.set(0, -0.46, -0.70);
  column.rotation.x = Math.PI / 2 - 0.22;
  group.add(column);

  // Floor and side panels, so nothing shows through beneath the cab.
  box(1.44, 0.06, 1.45, panelMat, 0, -1.06, -0.36);
  box(0.06, 0.66, 1.20, panelMat, -0.72, -0.70, -0.36);
  box(0.06, 0.66, 1.20, panelMat, 0.72, -0.70, -0.36);

  group.traverse(o => { if (o.isMesh && o.material !== glassMat) { o.castShadow = true; o.receiveShadow = true; } });
  group.userData.wheelSpin = spin;
  return group;
}

/* ---------------------------------------------------------------------------
   Headlights: two spot lamps on the tractor's nose plus a warm glow sprite on
   each lens, switched on at dusk.
--------------------------------------------------------------------------- */

export function buildHeadlights({ left, right, y = 1.15, z = -2.25 } = {}) {
  const group = new THREE.Group();
  group.name = 'Headlights';

  const lensMat = new THREE.MeshBasicMaterial({ color: 0xfff0cf });
  const glowTex = (() => {
    const size = 64;
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = size;
    const ctx = canvas.getContext('2d');
    const g = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
    g.addColorStop(0, 'rgba(255,244,214,0.95)');
    g.addColorStop(0.35, 'rgba(255,214,150,0.45)');
    g.addColorStop(1, 'rgba(255,190,120,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, size, size);
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  })();
  const glowMat = new THREE.SpriteMaterial({ map: glowTex, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending });

  const spots = [];
  for (const x of [left, right]) {
    const lens = new THREE.Mesh(new THREE.CircleGeometry(0.13, 16), lensMat);
    lens.position.set(x, y, z + 0.02);
    lens.rotation.y = Math.PI;
    lens.visible = false;
    group.add(lens);

    const glow = new THREE.Sprite(glowMat);
    glow.position.set(x, y, z - 0.02);
    glow.scale.set(1.1, 1.1, 1);
    glow.visible = false;
    group.add(glow);

    const spot = new THREE.SpotLight(0xffe9c4, 0, 55, 0.52, 0.55, 1.1);
    spot.position.set(x, y, z);
    spot.target.position.set(x * 1.6, -1.4, z - 16);
    group.add(spot);
    group.add(spot.target);
    spots.push(spot);
  }

  group.userData.setBeam = (strength) => {
    for (const spot of spots) spot.intensity = strength;
    for (const child of group.children) {
      if (child.isSprite || (child.isMesh && child.material === lensMat)) child.visible = strength > 0;
    }
  };
  group.userData.setBeam(0);
  return group;
}

/* ---------------------------------------------------------------------------
   Grain trailer. Bought at the yard, hitched behind the tractor, filled by
   ploughing, tipped at the barn for cash.
--------------------------------------------------------------------------- */

export function buildTrailer() {
  const root = new THREE.Group();
  root.name = 'GrainTrailer';

  const green = new THREE.MeshStandardMaterial({ color: 0x2f7d3a, roughness: 0.55, metalness: 0.2 });
  const yellow = new THREE.MeshStandardMaterial({ color: 0xf2c518, roughness: 0.5, metalness: 0.1 });
  const steel = new THREE.MeshStandardMaterial({ color: 0x8d959a, roughness: 0.45, metalness: 0.6 });
  const tyre = new THREE.MeshStandardMaterial({ color: 0x1b1d1f, roughness: 0.95 });
  const grain = new THREE.MeshStandardMaterial({ color: 0xd8b463, roughness: 0.95 });

  const add = (mesh, x, y, z, rx = 0) => {
    mesh.position.set(x, y, z);
    mesh.rotation.x = rx;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    root.add(mesh);
    return mesh;
  };

  // Chassis and drawbar.
  add(new THREE.Mesh(new THREE.BoxGeometry(2.0, 0.16, 4.4), steel), 0, 0.62, 0);
  add(new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.12, 1.5), steel), 0, 0.6, 2.6);
  add(new THREE.Mesh(new THREE.BoxGeometry(0.7, 0.12, 0.14), steel), 0, 0.6, 3.3);

  // Body: floor, four walls, front and tailgate.
  add(new THREE.Mesh(new THREE.BoxGeometry(2.1, 0.10, 4.2), green), 0, 0.72, 0);
  for (const x of [-1.03, 1.03]) add(new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.95, 4.2), green), x, 1.2, 0);
  add(new THREE.Mesh(new THREE.BoxGeometry(2.14, 0.95, 0.08), green), 0, 1.2, -2.06);
  add(new THREE.Mesh(new THREE.BoxGeometry(2.14, 0.8, 0.08), green), 0, 1.13, 2.06);
  add(new THREE.Mesh(new THREE.BoxGeometry(2.16, 0.09, 0.12), yellow), 0, 1.69, -2.06);
  add(new THREE.Mesh(new THREE.BoxGeometry(2.16, 0.09, 0.12), yellow), 0, 1.69, 2.06);

  // Grain heap, scaled by the load.
  const heap = new THREE.Mesh(new THREE.SphereGeometry(1, 16, 10, 0, Math.PI * 2, 0, Math.PI / 2), grain);
  heap.scale.set(0.98, 0.5, 1.9);
  heap.position.set(0, 1.28, 0);
  heap.castShadow = true;
  heap.visible = false;
  root.add(heap);

  // Wheels and lights.
  for (const z of [-1.35, 1.35]) {
    for (const x of [-1.12, 1.12]) {
      const wheel = new THREE.Mesh(new THREE.CylinderGeometry(0.46, 0.46, 0.3, 18), tyre);
      wheel.rotation.z = Math.PI / 2;
      wheel.position.set(x, 0.46, z);
      wheel.castShadow = true;
      root.add(wheel);
    }
  }
  const lampMat = new THREE.MeshBasicMaterial({ color: 0x7a1f1f });
  for (const x of [-0.85, 0.85]) {
    const lamp = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.1, 0.05), lampMat);
    lamp.position.set(x, 1.1, 2.12);
    root.add(lamp);
  }

  root.userData.heap = heap;
  root.userData.capacity = 6;
  return root;
}

/* ---------------------------------------------------------------------------
   Seeder and harvester implements. The toolbar cycles between them, so the
   same rear hitch carries plough, drill or header.
--------------------------------------------------------------------------- */

export function buildSeeder() {
  const root = new THREE.Group();
  root.name = 'SeederImplement';
  const green = new THREE.MeshStandardMaterial({ color: 0x1f4d2b, roughness: 0.62, metalness: 0.2 });
  const yellow = new THREE.MeshStandardMaterial({ color: 0xf2c518, roughness: 0.5, metalness: 0.1 });
  const steel = new THREE.MeshStandardMaterial({ color: 0x9aa3a8, roughness: 0.4, metalness: 0.7 });
  const seed = new THREE.MeshStandardMaterial({ color: 0x6d8f3a, roughness: 0.95 });

  const add = (geo, mat, x, y, z, rx = 0) => {
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.set(x, y, z);
    mesh.rotation.x = rx;
    mesh.castShadow = true;
    root.add(mesh);
    return mesh;
  };

  add(new THREE.BoxGeometry(0.9, 0.16, 0.5), green, 0, 0.02, 0.1);
  add(new THREE.BoxGeometry(0.14, 0.6, 0.14), green, 0, 0.3, 0.05);
  // Hopper with a visible seed fill.
  add(new THREE.BoxGeometry(2.1, 0.62, 0.9), yellow, 0, 0.42, 0.95);
  add(new THREE.BoxGeometry(2.14, 0.08, 0.94), green, 0, 0.74, 0.95);
  add(new THREE.BoxGeometry(1.9, 0.2, 0.7), seed, 0, 0.62, 0.95);
  // Coulters and seed tubes.
  for (let i = 0; i < 9; i++) {
    const x = -0.96 + i * 0.24;
    add(new THREE.BoxGeometry(0.06, 0.5, 0.06), steel, x, -0.22, 1.34);
    const disc = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.16, 0.03, 14), steel);
    disc.rotation.z = Math.PI / 2;
    disc.position.set(x, -0.46, 1.36);
    disc.castShadow = true;
    root.add(disc);
    add(new THREE.BoxGeometry(0.05, 0.28, 0.05), green, x, 0.12, 1.3);
  }
  root.userData.loweredY = 0.58;
  root.userData.raisedY = 0.98;
  root.position.set(0, 0.98, 2.1);
  root.rotation.x = -0.14;
  return root;
}

export function buildHarvester() {
  const root = new THREE.Group();
  root.name = 'HarvesterImplement';
  const green = new THREE.MeshStandardMaterial({ color: 0x1f4d2b, roughness: 0.62, metalness: 0.2 });
  const yellow = new THREE.MeshStandardMaterial({ color: 0xf2c518, roughness: 0.5, metalness: 0.1 });
  const steel = new THREE.MeshStandardMaterial({ color: 0xa9b1b6, roughness: 0.35, metalness: 0.75 });

  const add = (geo, mat, x, y, z, rx = 0) => {
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.set(x, y, z);
    mesh.rotation.x = rx;
    mesh.castShadow = true;
    root.add(mesh);
    return mesh;
  };

  // Wide header with a reel, the way a combine's front looks.
  add(new THREE.BoxGeometry(2.9, 0.26, 0.3), yellow, 0, 0.0, 1.5);
  add(new THREE.BoxGeometry(2.9, 0.16, 0.9), green, 0, -0.2, 1.62);
  add(new THREE.BoxGeometry(0.14, 0.14, 1.1), green, -1.35, 0.05, 1.2);
  add(new THREE.BoxGeometry(0.14, 0.14, 1.1), green, 1.35, 0.05, 1.2);
  for (let i = 0; i < 13; i++) {
    const x = -1.34 + i * 0.223;
    add(new THREE.BoxGeometry(0.05, 0.22, 0.05), steel, x, -0.42, 1.85);
  }
  // Reel: a cross of bars that can spin.
  const reel = new THREE.Group();
  reel.name = 'HeaderReel';
  reel.position.set(0, 0.36, 1.72);
  for (let i = 0; i < 4; i++) {
    const bar = new THREE.Mesh(new THREE.BoxGeometry(2.8, 0.05, 0.05), steel);
    bar.position.set(0, Math.cos(i * Math.PI / 4) * 0.22, Math.sin(i * Math.PI / 4) * 0.22);
    bar.rotation.x = i * Math.PI / 4;
    reel.add(bar);
  }
  root.add(reel);
  add(new THREE.BoxGeometry(2.4, 0.7, 0.8), yellow, 0, 0.5, 0.6);
  root.userData.reel = reel;
  root.userData.loweredY = 0.52;
  root.userData.raisedY = 0.98;
  root.position.set(0, 0.98, 2.1);
  root.rotation.x = -0.14;
  return root;
}

/* ---------------------------------------------------------------------------
   Crop. One InstancedMesh carries every sown cell: a crossed pair of quads with
   a wheat texture, scaled and tinted from sprout to ripe.
--------------------------------------------------------------------------- */

export function wheatTexture() {
  const w = 64, h = 96;
  const canvas = document.createElement('canvas');
  canvas.width = w; canvas.height = h;
  const ctx = canvas.getContext('2d');
  ctx.clearRect(0, 0, w, h);
  for (let i = 0; i < 9; i++) {
    const x = 6 + Math.random() * (w - 12);
    const lean = (Math.random() - 0.5) * 10;
    ctx.strokeStyle = ['#c9a94e', '#b89a42', '#d8bc6a'][(Math.random() * 3) | 0];
    ctx.lineWidth = 2 + Math.random();
    ctx.beginPath();
    ctx.moveTo(x, h);
    ctx.quadraticCurveTo(x + lean * 0.5, h * 0.5, x + lean, h * 0.18);
    ctx.stroke();
    ctx.fillStyle = '#d9bf72';
    ctx.beginPath();
    ctx.ellipse(x + lean, h * 0.14, 2.6, 7, lean * 0.02, 0, Math.PI * 2);
    ctx.fill();
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export function buildCropField(maxInstances = 7200) {
  // Three crossed quads per cell, a little wider than the cell itself, so a ripe
  // field closes up into a crop instead of reading as sticks in stubble.
  const quad = new THREE.PlaneGeometry(1.6, 1.15);
  quad.translate(0, 0.575, 0);
  const arms = [quad];
  for (const angle of [Math.PI / 3, (Math.PI * 2) / 3]) {
    const arm = quad.clone();
    arm.rotateY(angle);
    arms.push(arm);
  }
  const geometry = mergeGeometries(arms);

  const material = new THREE.MeshStandardMaterial({
    map: wheatTexture(),
    transparent: true,
    alphaTest: 0.35,
    side: THREE.DoubleSide,
    roughness: 0.95,
    metalness: 0,
    vertexColors: false
  });
  const mesh = new THREE.InstancedMesh(geometry, material, maxInstances);
  mesh.name = 'CropField';
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  mesh.frustumCulled = false;
  mesh.receiveShadow = true;
  mesh.count = 0;
  const colors = new Float32Array(maxInstances * 3);
  mesh.instanceColor = new THREE.InstancedBufferAttribute(colors, 3);
  return mesh;
}

/* ------------------------------- farmyard -------------------------------- */

function canvasTexture(w, h, draw) {
  const canvas = document.createElement('canvas');
  canvas.width = w; canvas.height = h;
  draw(canvas.getContext('2d'), w, h);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function gravelTexture() {
  return canvasTexture(256, 256, (ctx, w, h) => {
    ctx.fillStyle = '#8d8677';
    ctx.fillRect(0, 0, w, h);
    for (let i = 0; i < 2600; i++) {
      const g = 90 + Math.random() * 90;
      ctx.fillStyle = `rgb(${g | 0},${(g * 0.96) | 0},${(g * 0.86) | 0})`;
      const r = 1 + Math.random() * 2.6;
      ctx.beginPath();
      ctx.arc(Math.random() * w, Math.random() * h, r, 0, Math.PI * 2);
      ctx.fill();
    }
  });
}

function signTexture() {
  return canvasTexture(512, 160, (ctx, w, h) => {
    ctx.fillStyle = '#1d3a24';
    ctx.fillRect(0, 0, w, h);
    ctx.strokeStyle = '#d8c07a';
    ctx.lineWidth = 8;
    ctx.strokeRect(10, 10, w - 20, h - 20);
    ctx.fillStyle = '#f2e2b4';
    ctx.textAlign = 'center';
    ctx.font = 'bold 62px Georgia, serif';
    ctx.fillText('GOLDEN FIELD', w / 2, 78);
    ctx.font = 'bold 34px Georgia, serif';
    ctx.fillStyle = '#ffd36d';
    ctx.fillText('FARM SHOP  ▲', w / 2, 126);
  });
}

// The yard the barn shop lives in: gravel pad, open machinery shed, fuel tank,
// a sign and the kind of clutter a working farmyard collects.
export function buildFarmyard() {
  const root = new THREE.Group();
  root.name = 'Farmyard';

  const gravelMap = gravelTexture();
  gravelMap.wrapS = gravelMap.wrapT = THREE.RepeatWrapping;
  gravelMap.repeat.set(7, 5);
  const gravel = new THREE.MeshStandardMaterial({ map: gravelMap, color: 0xffffff, roughness: 1, metalness: 0 });
  const wood = new THREE.MeshStandardMaterial({ color: 0x6b4b30, roughness: 0.95, metalness: 0 });
  const darkWood = new THREE.MeshStandardMaterial({ color: 0x4a3320, roughness: 0.95, metalness: 0 });
  const roofMat = new THREE.MeshStandardMaterial({ color: 0x3d4348, roughness: 0.8, metalness: 0.25 });
  const steel = new THREE.MeshStandardMaterial({ color: 0x9aa3a8, roughness: 0.45, metalness: 0.65 });
  const tankMat = new THREE.MeshStandardMaterial({ color: 0x2f6b46, roughness: 0.5, metalness: 0.3 });
  const hayMat = new THREE.MeshStandardMaterial({ color: 0xc9a94e, roughness: 1, metalness: 0 });
  const tyreMat = new THREE.MeshStandardMaterial({ color: 0x1d1f21, roughness: 0.95, metalness: 0 });
  const signMat = new THREE.MeshStandardMaterial({ map: signTexture(), roughness: 0.85, metalness: 0 });

  const box = (w, h, d, mat, x, y, z, ry = 0) => {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
    mesh.position.set(x, y, z);
    mesh.rotation.y = ry;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    root.add(mesh);
    return mesh;
  };

  // Gravel apron over the concrete slab.
  const apron = new THREE.Mesh(new THREE.PlaneGeometry(34, 22), gravel);
  apron.rotation.x = -Math.PI / 2;
  apron.position.set(0, 0.02, 0);
  apron.receiveShadow = false;
  root.add(apron);

  // Open-fronted machinery shed on the west side.
  const shedX = -12, shedZ = -2;
  for (const [px, pz] of [[-4, -3], [4, -3], [-4, 3], [4, 3]]) {
    box(0.3, 3.6, 0.3, darkWood, shedX + px, 1.8, shedZ + pz);
  }
  box(8.6, 3.2, 0.22, wood, shedX, 1.6, shedZ - 3.1);            // back wall
  box(0.22, 3.2, 6.2, wood, shedX - 4.1, 1.6, shedZ);            // side walls
  box(0.22, 3.2, 6.2, wood, shedX + 4.1, 1.6, shedZ);
  const roofA = box(9.4, 0.18, 3.6, roofMat, shedX - 2.1, 4.1, shedZ, 0);
  roofA.rotation.z = 0.16;
  const roofB = box(9.4, 0.18, 3.6, roofMat, shedX + 2.1, 4.1, shedZ, 0);
  roofB.rotation.z = -0.16;
  box(8.4, 0.16, 6.4, new THREE.MeshStandardMaterial({ color: 0x9a9384, roughness: 1, metalness: 0 }), shedX, 0.09, shedZ);

  // Fuel tank on legs, with a pump and hose beside it.
  const tank = new THREE.Mesh(new THREE.CylinderGeometry(0.85, 0.85, 3.2, 16), tankMat);
  tank.rotation.z = Math.PI / 2;
  tank.position.set(9.4, 1.75, -2.4);
  tank.castShadow = true;
  root.add(tank);
  for (const dx of [-1.1, 1.1]) box(0.16, 1.0, 0.16, steel, 9.4 + dx, 0.5, -2.4);
  box(0.9, 1.5, 0.7, steel, 11.4, 0.75, -2.4);
  box(0.5, 0.35, 0.1, tyreMat, 11.4, 1.35, -2.0);
  const hose = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 1.6, 6), tyreMat);
  hose.position.set(11.0, 1.0, -2.1);
  hose.rotation.z = 0.5;
  root.add(hose);

  // Sign at the yard entrance, facing the field.
  box(0.16, 2.6, 0.16, darkWood, 4.6, 1.3, 8.6);
  box(0.16, 2.6, 0.16, darkWood, 7.4, 1.3, 8.6);
  const sign = new THREE.Mesh(new THREE.PlaneGeometry(3.6, 1.15), signMat);
  sign.position.set(6, 2.1, 8.72);          // faces the field, so you read it driving in
  root.add(sign);
  const signBack = new THREE.Mesh(new THREE.PlaneGeometry(3.6, 1.15), darkWood);
  signBack.position.set(6, 2.1, 8.70);
  signBack.rotation.y = Math.PI;
  root.add(signBack);

  // Parked clutter: hay bales, a tyre stack, pallets, a spare plough on blocks.
  for (let i = 0; i < 3; i++) {
    const bale = new THREE.Mesh(new THREE.CylinderGeometry(0.72, 0.72, 1.2, 14), hayMat);
    bale.rotation.z = Math.PI / 2;
    bale.position.set(-6.5 + i * 1.45, 0.72, 4.4 + (i % 2) * 1.4);
    bale.castShadow = true;
    bale.receiveShadow = true;
    root.add(bale);
  }
  for (let i = 0; i < 3; i++) {
    const tyre = new THREE.Mesh(new THREE.TorusGeometry(0.52, 0.2, 8, 16), tyreMat);
    tyre.rotation.x = Math.PI / 2;
    tyre.position.set(3.4, 0.2 + i * 0.36, -6.2);
    tyre.castShadow = true;
    root.add(tyre);
  }
  box(1.2, 0.14, 0.9, wood, -2.6, 0.09, -6.0, 0.3);
  box(1.2, 0.14, 0.9, wood, -2.4, 0.24, -6.0, 0.1);

  const spare = buildPlow();
  spare.position.set(5.2, 0.55, 4.2);
  spare.rotation.y = 0.7;
  spare.traverse((o) => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });
  root.add(spare);

  root.traverse((o) => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });
  return root;
}

// Heavier clay soil for the second field: darker, redder, with clods in it.
export function clayTexture() {
  return canvasTexture(256, 256, (ctx, w, h) => {
    ctx.fillStyle = '#6b4a34';
    ctx.fillRect(0, 0, w, h);
    for (let i = 0; i < 1400; i++) {
      const shade = 60 + Math.random() * 70;
      ctx.fillStyle = `rgb(${(shade * 1.25) | 0},${(shade * 0.85) | 0},${(shade * 0.62) | 0})`;
      ctx.beginPath();
      ctx.ellipse(Math.random() * w, Math.random() * h, 2 + Math.random() * 6, 1.5 + Math.random() * 4, Math.random() * 3, 0, Math.PI * 2);
      ctx.fill();
    }
    for (let i = 0; i < 120; i++) {
      ctx.strokeStyle = 'rgba(40,26,18,0.45)';
      ctx.lineWidth = 1 + Math.random() * 2;
      ctx.beginPath();
      const y = Math.random() * h;
      ctx.moveTo(0, y);
      ctx.lineTo(w, y + (Math.random() - 0.5) * 8);
      ctx.stroke();
    }
  });
}

// Worn dirt track between the two fields.
export function trackTexture() {
  return canvasTexture(128, 512, (ctx, w, h) => {
    ctx.fillStyle = '#8a7a5c';
    ctx.fillRect(0, 0, w, h);
    for (let i = 0; i < 900; i++) {
      const g = 105 + Math.random() * 70;
      ctx.fillStyle = `rgba(${g | 0},${(g * 0.9) | 0},${(g * 0.7) | 0},0.7)`;
      ctx.beginPath();
      ctx.arc(Math.random() * w, Math.random() * h, 1 + Math.random() * 2.4, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.fillStyle = 'rgba(120,132,80,0.5)';
    for (let i = 0; i < 40; i++) {
      ctx.fillRect(Math.random() * 10, Math.random() * h, 6, 10 + Math.random() * 20);
      ctx.fillRect(w - 10 - Math.random() * 10, Math.random() * h, 6, 10 + Math.random() * 20);
    }
  });
}
