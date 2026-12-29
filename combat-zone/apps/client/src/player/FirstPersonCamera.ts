import {
  CAMERA_MAX_PITCH,
  CAMERA_MIN_PITCH,
  normalizeYawAngle,
} from "@combat-zone/shared";
import * as THREE from "three";

const MIN_PITCH = CAMERA_MIN_PITCH;
const MAX_PITCH = CAMERA_MAX_PITCH;
export const DEFAULT_CAMERA_FOV = 60;

export class FirstPersonCamera {
  readonly camera: THREE.PerspectiveCamera;
  private yaw = 0;
  private pitch = 0;
  private recoilPitchOffset = 0;
  private recoilYawOffset = 0;
  private sensitivity = 0.0022;
  private readonly euler = new THREE.Euler(0, 0, 0, "YXZ");

  constructor(camera: THREE.PerspectiveCamera) {
    this.camera = camera;
  }

  setSensitivity(sensitivity: number): void {
    this.sensitivity = Math.max(0.0002, Math.min(sensitivity, 0.02));
  }

  getSensitivity(): number {
    return this.sensitivity;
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
    const zoomScale = this.camera.fov / DEFAULT_CAMERA_FOV;
    const effectiveSens = this.sensitivity * zoomScale;
    this.yaw -= deltaX * effectiveSens;
    this.pitch = Math.max(
      MIN_PITCH,
      Math.min(MAX_PITCH, this.pitch - deltaY * effectiveSens)
    );
    this.applyRotation();
  }

  updateZoom(targetFov: number, deltaSeconds: number): void {
    const diff = targetFov - this.camera.fov;
    if (Math.abs(diff) < 0.05) {
      if (this.camera.fov !== targetFov) {
        this.camera.fov = targetFov;
        this.camera.updateProjectionMatrix();
      }
      return;
    }
    const blend = Math.min(1, Math.max(0, deltaSeconds) * 14);
    this.camera.fov += diff * blend;
    this.camera.updateProjectionMatrix();
  }

  applyRecoil(pitchRadians: number, yawJitterRadians: number): void {
    this.yaw += yawJitterRadians * 0.3;
    this.pitch = Math.max(
      MIN_PITCH,
      Math.min(MAX_PITCH, this.pitch + pitchRadians * 0.3)
    );
    this.recoilYawOffset += yawJitterRadians * 0.7;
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
    const recovery = Math.min(1, Math.max(0, deltaSeconds) * 10);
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

  updatePosition(feetPosition: THREE.Vector3, eyeHeight: number): void {
    this.camera.position.set(
      feetPosition.x,
      feetPosition.y + eyeHeight,
      feetPosition.z
    );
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
    this.euler.set(totalPitch, this.yaw + this.recoilYawOffset, 0, "YXZ");
    this.camera.quaternion.setFromEuler(this.euler);
  }
}
