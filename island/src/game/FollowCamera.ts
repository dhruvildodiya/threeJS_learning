import * as THREE from 'three';
import type { InputManager } from './InputManager';

export class FollowCamera {
  public readonly camera: THREE.PerspectiveCamera;
  public yaw = -2.2;
  public pitch = 0.28;
  public distance = 5.4;
  public baseDistance = 5.4;
  public targetHeightOffset = 1.6;

  private minDistance = 2.2;
  private maxDistance = 18.0;
  private minPitch = -0.15;
  private maxPitch = 1.25;

  private currentTarget = new THREE.Vector3();
  private idealPosition = new THREE.Vector3();
  private currentPosition = new THREE.Vector3();

  private raycaster = new THREE.Raycaster();
  private occluders: THREE.Object3D[] = [];

  constructor(
    camera: THREE.PerspectiveCamera,
    private readonly input: InputManager
  ) {
    this.camera = camera;
    this.currentPosition.copy(this.camera.position);
    (this.raycaster as THREE.Raycaster & { firstHitOnly?: boolean }).firstHitOnly = true;
  }

  public setOccluders(objects: THREE.Object3D[]): void {
    this.occluders = objects;
  }

  public snapToTarget(playerPos: THREE.Vector3): void {
    const targetOffset = new THREE.Vector3(0, this.targetHeightOffset, 0);
    this.currentTarget.copy(playerPos).add(targetOffset);

    const cosPitch = Math.cos(this.pitch);
    const offsetX = this.distance * cosPitch * Math.sin(this.yaw);
    const offsetZ = this.distance * cosPitch * Math.cos(this.yaw);
    const offsetY = this.distance * Math.sin(this.pitch);

    this.idealPosition.set(
      this.currentTarget.x + offsetX,
      Math.max(this.currentTarget.y + offsetY, 0.5),
      this.currentTarget.z + offsetZ
    );

    this.currentPosition.copy(this.idealPosition);
    this.camera.position.copy(this.currentPosition);
    this.camera.lookAt(this.currentTarget);
  }

  public update(playerPos: THREE.Vector3, delta: number): void {
    const sens = 0.0035;
    this.yaw -= this.input.mouseDeltaX * sens;
    this.pitch += this.input.mouseDeltaY * sens;
    this.pitch = THREE.MathUtils.clamp(this.pitch, this.minPitch, this.maxPitch);

    if (Math.abs(this.input.zoomDelta) > 0.001) {
      this.distance += this.input.zoomDelta;
      this.baseDistance = this.distance;
    } else {
      this.distance = THREE.MathUtils.lerp(this.distance, this.baseDistance, 3.0 * delta);
    }
    this.distance = THREE.MathUtils.clamp(this.distance, this.minDistance, this.maxDistance);

    this.input.resetDeltas();

    const targetOffset = new THREE.Vector3(0, this.targetHeightOffset, 0);
    const targetPos = playerPos.clone().add(targetOffset);
    this.currentTarget.lerp(targetPos, 14.0 * delta);

    const cosPitch = Math.cos(this.pitch);
    const offsetX = this.distance * cosPitch * Math.sin(this.yaw);
    const offsetZ = this.distance * cosPitch * Math.cos(this.yaw);
    const offsetY = this.distance * Math.sin(this.pitch);

    this.idealPosition.set(
      this.currentTarget.x + offsetX,
      Math.max(this.currentTarget.y + offsetY, 0.5),
      this.currentTarget.z + offsetZ
    );

    if (this.occluders.length > 0) {
      const camDir = this.idealPosition.clone().sub(this.currentTarget);
      const targetDist = camDir.length();
      if (targetDist > 0.01) {
        camDir.normalize();
        this.raycaster.set(this.currentTarget, camDir);
        this.raycaster.far = targetDist;

        const hits = this.raycaster.intersectObjects(this.occluders, true);
        if (hits.length > 0) {
          const safeHitDist = Math.max(0.65, hits[0].distance - 0.45);
          this.idealPosition.copy(this.currentTarget).addScaledVector(camDir, safeHitDist);
          this.idealPosition.y = Math.max(this.idealPosition.y, 0.45);

          const currentDist = this.currentPosition.distanceTo(this.currentTarget);
          if (currentDist > safeHitDist) {
            this.currentPosition.copy(this.currentTarget).addScaledVector(camDir, safeHitDist);
          }
        }
      }
    }

    this.currentPosition.lerp(this.idealPosition, 14.0 * delta);
    this.camera.position.copy(this.currentPosition);
    this.camera.lookAt(this.currentTarget);
  }
}
