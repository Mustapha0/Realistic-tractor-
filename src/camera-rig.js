import * as THREE from 'three';

/**
 * Chase / cockpit camera for the tractor.
 *
 * The chase camera follows the vehicle's heading (not its full orientation, so
 * it never rolls), trails behind with a springy lag and pulls back a little as
 * speed rises. The cockpit camera sits on a driver-eye anchor inside the cab
 * and looks down the bonnet, with a small amount of plough shake.
 */
export class CameraRig {
  constructor({
    camera,
    tractorRoot,
    cabinAnchor,
    thirdPersonOffset = new THREE.Vector3(0, 5.0, 10.2),
    firstPersonOffset = new THREE.Vector3(0, 0, 0),
    lookAhead = 6,
    smoothness = 6,
    storageKey = null,
    onModeChange = () => {}
  } = {}) {
    if (!camera || !tractorRoot) throw new Error('CameraRig requires camera and tractorRoot');
    this.camera = camera;
    this.tractorRoot = tractorRoot;
    this.cabinAnchor = cabinAnchor || tractorRoot;
    this.thirdPersonOffset = thirdPersonOffset.clone();
    this.firstPersonOffset = firstPersonOffset.clone();
    this.lookAhead = lookAhead;
    this.smoothness = smoothness;
    this.storageKey = storageKey;
    this.onModeChange = onModeChange;
    this.mode = 'thirdPerson';
    this.targetPosition = new THREE.Vector3();
    this.lookTarget = new THREE.Vector3();
    this.smoothedLook = new THREE.Vector3();
    this.shake = 0;
    this.baseFov = camera.fov;
    this.firstPersonFov = 56;
    this.firstPersonPitch = 0.105; // about 6 degrees down
    this.thirdPersonFov = this.baseFov;
    this.speedFactor = 0;
    this.initialised = false;
    if (storageKey && localStorage.getItem(storageKey) === 'firstPerson') this.mode = 'firstPerson';
    this.cameraModeChanged();
  }

  toggle() {
    this.mode = this.mode === 'thirdPerson' ? 'firstPerson' : 'thirdPerson';
    this.cameraModeChanged();
    this.initialised = false;
    return this.mode;
  }

  setMode(mode) {
    if (mode !== 'firstPerson' && mode !== 'thirdPerson') throw new Error('Unknown camera mode');
    if (this.mode === mode) return;
    this.mode = mode;
    this.cameraModeChanged();
    this.initialised = false;
  }

  cameraModeChanged() {
    if (this.storageKey) {
      try { localStorage.setItem(this.storageKey, this.mode); } catch { /* storage blocked */ }
    }
    this.onModeChange(this.mode);
  }

  /** Jump straight to the resting pose instead of flying in from the last one. */
  snap() {
    this.initialised = false;
    this.update(1 / 60, 0);
  }

  update(dt = 1 / 60, speedKmh = 0) {
    const tractor = this.tractorRoot;
    if (!tractor) return;
    this.speedFactor += (Math.min(Math.abs(speedKmh) / 38, 1) - this.speedFactor) * Math.min(1, dt * 2);

    if (this.mode === 'firstPerson') {
      this.cabinAnchor.getWorldPosition(this.targetPosition);
      const quat = tractor.getWorldQuaternion(new THREE.Quaternion());
      const forward = new THREE.Vector3(0, 0, -1).applyQuaternion(quat);
      const desired = this.targetPosition.clone().add(this.firstPersonOffset.clone().applyQuaternion(quat));
      if (this.shake > 0.001) {
        desired.x += (Math.random() - 0.5) * this.shake * 0.05;
        desired.y += (Math.random() - 0.5) * this.shake * 0.05;
      }
      if (!this.initialised) {
        this.camera.position.copy(desired);
        this.initialised = true;
      } else {
        this.camera.position.lerp(desired, 1 - Math.exp(-14 * dt));
      }
      // Aim a few degrees below the horizon, the way a driver looks at the
      // ground ahead, which also lifts the windscreen header out of the frame.
      this.lookTarget.copy(this.camera.position).add(forward.multiplyScalar(this.lookAhead));
      this.lookTarget.y -= this.lookAhead * Math.tan(this.firstPersonPitch);
      this.camera.lookAt(this.lookTarget);
      this.setFov(this.firstPersonFov + 2 * this.speedFactor);
      return;
    }

    const yaw = tractor.rotation.y;
    const offset = this.thirdPersonOffset.clone();
    if (this.trailing) { offset.z += 4.2; offset.y += 1.6; }
    offset.z += this.speedFactor * 1.8;
    offset.y += this.speedFactor * 0.5;
    offset.applyAxisAngle(new THREE.Vector3(0, 1, 0), yaw);
    const position = tractor.position.clone().add(offset);
    const groundY = tractor.position.y + 0.9;
    position.y = Math.max(position.y, groundY);

    if (!this.initialised) {
      this.camera.position.copy(position);
      this.smoothedLook.copy(tractor.position);
      this.initialised = true;
    } else {
      this.camera.position.lerp(position, 1 - Math.exp(-this.smoothness * dt));
    }

    // Look slightly ahead of the tractor so the road fills the frame.
    const forward = new THREE.Vector3(0, 0, -1).applyAxisAngle(new THREE.Vector3(0, 1, 0), yaw);
    this.lookTarget.copy(tractor.position).add(forward.multiplyScalar(3.2));
    this.lookTarget.y = tractor.position.y + 1.7;
    this.smoothedLook.lerp(this.lookTarget, 1 - Math.exp(-9 * dt));
    this.camera.lookAt(this.smoothedLook);
    this.setFov(this.thirdPersonFov + 6 * this.speedFactor);
  }

  setFov(fov) {
    if (Math.abs(this.camera.fov - fov) > 0.05) {
      this.camera.fov = fov;
      this.camera.updateProjectionMatrix();
    }
  }
}
