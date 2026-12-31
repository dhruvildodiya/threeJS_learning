import {
  CAMERA_MAX_PITCH,
  CAMERA_MIN_PITCH,
  normalizeYawAngle,
} from "@combat-zone/shared";
import { getPeekAngle, getPeekOffset } from "@combat-zone/game-config";
import * as THREE from "three";

const MIN_PITCH = CAMERA_MIN_PITCH;
const MAX_PITCH = CAMERA_MAX_PITCH;
/** Vertical degrees. Guns are modelled for it and sensitivity is based on it. */
const STANDARD_FOV = 60;

/** Share of a lean the view tilts by: enough to feel, not to get dizzy. */
const PEEK_ROLL = 0.3;

/** The vertical angle behind a horizontal one on a 16:9 screen. */
function toVerticalFov(horizontal: number): number {
  const half = THREE.MathUtils.degToRad(horizontal / 2);
  return THREE.MathUtils.radToDeg(2 * Math.atan((Math.tan(half) * 9) / 16));
}

function approach(value: number, target: number, blend: number): number {
  const next = value + (target - value) * blend;
  return Math.abs(target - next) < 0.05 ? target : next;
}

export class FirstPersonCamera {
  readonly camera: THREE.PerspectiveCamera;
  private yaw = 0;
  private pitch = 0;
  private recoilPitchOffset = 0;
  private recoilYawOffset = 0;
  private roll = 0;
  private sensitivity = 0.0022;
  private aimSensitivity = 1;
  private isAiming = false;
  private hipFov = STANDARD_FOV;
  /** What the FOV would be now for a player who never changed the setting. */
  private standardFov = STANDARD_FOV;
  private readonly euler = new THREE.Euler(0, 0, 0, "YXZ");

  constructor(camera: THREE.PerspectiveCamera) {
    this.camera = camera;
  }

  setSensitivity(sensitivity: number): void {
    this.sensitivity = Math.max(0.0002, Math.min(sensitivity, 0.02));
  }

  setAimSensitivity(multiplier: number): void {
    this.aimSensitivity = multiplier;
  }

  /** Horizontal degrees on a 16:9 screen. */
  setFieldOfView(horizontal: number): void {
    this.hipFov = toVerticalFov(horizontal);
  }

  getOrientation(): { yaw: number; pitch: number } {
    return {
      yaw: normalizeYawAngle(this.yaw),
      pitch: Math.max(MIN_PITCH, Math.min(MAX_PITCH, this.pitch)),
    };
  }

  /** Where the crosshair really points, including the recoil currently on screen. */
  getAimOrientation(): { yaw: number; pitch: number } {
    return {
      yaw: normalizeYawAngle(this.yaw + this.recoilYawOffset),
      pitch: Math.max(
        MIN_PITCH,
        Math.min(MAX_PITCH, this.pitch + this.recoilPitchOffset)
      ),
    };
  }

  setOrientationFromQuaternion(quaternion: THREE.Quaternion): void {
    this.euler.setFromQuaternion(quaternion, "YXZ");
    this.yaw = this.euler.y;
    this.pitch = 0;
    this.recoilPitchOffset = 0;
    this.recoilYawOffset = 0;
    this.applyRotation();
  }

  setOrientation(yaw: number, pitch: number): void {
    this.yaw = normalizeYawAngle(yaw);
    this.pitch = Math.max(MIN_PITCH, Math.min(MAX_PITCH, pitch));
    this.recoilPitchOffset = 0;
    this.recoilYawOffset = 0;
    this.applyRotation();
  }

  applyMouseDelta(deltaX: number, deltaY: number): void {
    if (deltaX === 0 && deltaY === 0) {
      return;
    }
    // Not the real FOV: widening the view must not change how the mouse feels.
    const zoomScale = this.standardFov / STANDARD_FOV;
    const effectiveSens =
      this.sensitivity * zoomScale * (this.isAiming ? this.aimSensitivity : 1);
    this.yaw -= deltaX * effectiveSens;
    this.pitch = Math.max(
      MIN_PITCH,
      Math.min(MAX_PITCH, this.pitch - deltaY * effectiveSens)
    );
    this.applyRotation();
  }

  /** Radians the phone turned; slower through a scope, like everything else. */
  applyGyroTurn(yaw: number, pitch: number): void {
    if (yaw === 0 && pitch === 0) {
      return;
    }
    const zoomScale = this.standardFov / STANDARD_FOV;
    this.yaw += yaw * zoomScale;
    this.pitch = Math.max(
      MIN_PITCH,
      Math.min(MAX_PITCH, this.pitch + pitch * zoomScale)
    );
    this.applyRotation();
  }

  /**
   * Eases towards the FOV of the sights, or the player's own when aimFov is
   * null. Sights zoom to the same FOV for everyone.
   */
  updateZoom(aimFov: number | null, widening: number, deltaSeconds: number): void {
    this.isAiming = aimFov !== null;
    const blend = Math.min(1, Math.max(0, deltaSeconds) * 14);
    this.standardFov = approach(
      this.standardFov,
      aimFov ?? STANDARD_FOV + widening,
      blend
    );
    this.setCameraFov(
      approach(this.camera.fov, aimFov ?? this.hipFov + widening, blend)
    );
  }

  /** Back to the player's own FOV at once, after something else used the camera. */
  resetZoom(): void {
    this.isAiming = false;
    this.standardFov = STANDARD_FOV;
    this.setCameraFov(this.hipFov);
  }

  /**
   * Depth scale that keeps the gun the same size on screen at any FOV. Scaling
   * it sideways would look the same, but push it into walls next to the player.
   */
  getViewModelScale(): number {
    const halfTan = (fov: number) => Math.tan(THREE.MathUtils.degToRad(fov / 2));
    return halfTan(this.standardFov) / halfTan(this.camera.fov);
  }

  private setCameraFov(fov: number): void {
    if (this.camera.fov !== fov) {
      this.camera.fov = fov;
      this.camera.updateProjectionMatrix();
    }
  }

  applyRecoil(pitchRadians: number, yawRadians: number): void {
    this.yaw += yawRadians * 0.3;
    this.pitch = Math.max(
      MIN_PITCH,
      Math.min(MAX_PITCH, this.pitch + pitchRadians * 0.3)
    );
    this.recoilYawOffset += yawRadians * 0.7;
    this.recoilPitchOffset = Math.min(
      0.35,
      this.recoilPitchOffset + pitchRadians * 0.7
    );
    this.applyRotation();
  }

  updateRecoil(deltaSeconds: number): void {
    if (this.recoilPitchOffset === 0 && this.recoilYawOffset === 0) {
      return;
    }
    // Exponential, so a gun kicks the same at any frame rate.
    const recovery = 1 - Math.exp(-11 * Math.max(0, deltaSeconds));
    this.recoilPitchOffset += (0 - this.recoilPitchOffset) * recovery;
    this.recoilYawOffset += (0 - this.recoilYawOffset) * recovery;

    if (Math.abs(this.recoilPitchOffset) < 0.0001) {
      this.recoilPitchOffset = 0;
    }
    if (Math.abs(this.recoilYawOffset) < 0.0001) {
      this.recoilYawOffset = 0;
    }
    this.applyRotation();
  }

  updatePosition(
    feetPosition: THREE.Vector3,
    eyeHeight: number,
    peek: number
  ): void {
    const lean = getPeekOffset(peek, eyeHeight, this.yaw);
    this.camera.position.set(
      feetPosition.x + lean.x,
      feetPosition.y + eyeHeight + lean.y,
      feetPosition.z + lean.z
    );
    this.roll = -PEEK_ROLL * getPeekAngle(peek, eyeHeight);
    this.applyRotation();
  }

  getHorizontalVectors(
    outForward: THREE.Vector3,
    outRight: THREE.Vector3
  ): void {
    outForward.set(-Math.sin(this.yaw), 0, -Math.cos(this.yaw)).normalize();
    outRight.set(Math.cos(this.yaw), 0, -Math.sin(this.yaw)).normalize();
  }

  private applyRotation(): void {
    const totalPitch = Math.max(
      MIN_PITCH,
      Math.min(MAX_PITCH, this.pitch + this.recoilPitchOffset)
    );
    this.euler.set(totalPitch, this.yaw + this.recoilYawOffset, this.roll, "YXZ");
    this.camera.quaternion.setFromEuler(this.euler);
  }
}
