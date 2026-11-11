import * as THREE from 'three';
import type { SpatialVectors } from '../../types/spatial.types';

export class ProceduralMannequin {
  public root: THREE.Group;
  private torso: THREE.Mesh;
  private head: THREE.Mesh;
  private leftArm: THREE.Group;
  private rightArm: THREE.Group;
  private leftLeg: THREE.Group;
  private rightLeg: THREE.Group;

  constructor() {
    this.root = new THREE.Group();

    const skinMat = new THREE.MeshStandardMaterial({
      color: 0x228be6, // vibrant blue character
      roughness: 0.5,
      metalness: 0.1,
    });
    const jointMat = new THREE.MeshStandardMaterial({
      color: 0x1864ab,
      roughness: 0.4,
    });

    // Torso
    const torsoGeo = new THREE.CylinderGeometry(0.24, 0.2, 0.7, 12);
    this.torso = new THREE.Mesh(torsoGeo, skinMat);
    this.torso.position.y = 0.85;
    this.root.add(this.torso);

    // Head
    const headGeo = new THREE.SphereGeometry(0.18, 16, 16);
    this.head = new THREE.Mesh(headGeo, skinMat);
    this.head.position.y = 0.55;
    this.torso.add(this.head);

    // Visor / eyes to indicate forward direction
    const visorGeo = new THREE.BoxGeometry(0.18, 0.08, 0.12);
    const visorMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
    const visor = new THREE.Mesh(visorGeo, visorMat);
    visor.position.set(0, 0.02, 0.14);
    this.head.add(visor);

    // Left Arm
    this.leftArm = new THREE.Group();
    this.leftArm.position.set(-0.32, 0.28, 0);
    const armL = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.06, 0.55, 8), jointMat);
    armL.position.y = -0.25;
    this.leftArm.add(armL);
    this.torso.add(this.leftArm);

    // Right Arm
    this.rightArm = new THREE.Group();
    this.rightArm.position.set(0.32, 0.28, 0);
    const armR = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.06, 0.55, 8), jointMat);
    armR.position.y = -0.25;
    this.rightArm.add(armR);
    this.torso.add(this.rightArm);

    // Left Leg
    this.leftLeg = new THREE.Group();
    this.leftLeg.position.set(-0.14, -0.35, 0);
    const legL = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.06, 0.65, 8), jointMat);
    legL.position.y = -0.3;
    this.leftLeg.add(legL);
    this.torso.add(this.leftLeg);

    // Right Leg
    this.rightLeg = new THREE.Group();
    this.rightLeg.position.set(0.14, -0.35, 0);
    const legR = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.06, 0.65, 8), jointMat);
    legR.position.y = -0.3;
    this.rightLeg.add(legR);
    this.torso.add(this.rightLeg);
  }

  /**
   * Update character position, orientation, and limb kinematics based on normalized progress t in [0, 1]
   */
  public update(progress: number, vectors: SpatialVectors, scenarioId: string): void {
    const t = Math.max(0, Math.min(1, progress));
    const [sx, sy, sz] = vectors.start;
    const [ex, ey, ez] = vectors.end;

    let posX = sx + (ex - sx) * t;
    let posY = sy + (ey - sy) * t;
    let posZ = sz + (ez - sz) * t;

    // Trajectory customizations
    if (vectors.trajectory === 'arc_y') {
      // Jump parabola
      const jumpHeight = 1.6;
      posY += Math.sin(Math.PI * t) * jumpHeight;
    }

    // Crawl under posture
    const isCrawl = scenarioId === 'crawl-under';
    if (isCrawl) {
      // Lower root height to crawl under beam
      posY = Math.max(0.1, posY - 0.45);
      this.torso.rotation.x = -Math.PI / 3.5; // crawl forward tilt
      this.head.rotation.x = Math.PI / 4; // look up slightly while crawling
    } else {
      this.torso.rotation.x = 0;
      this.head.rotation.x = 0;
    }

    this.root.position.set(posX, posY, posZ);

    // Orient character along direction vector
    const dx = ex - sx;
    const dz = ez - sz;
    if (Math.abs(dx) > 0.001 || Math.abs(dz) > 0.001) {
      const angle = Math.atan2(dx, dz);
      this.root.rotation.y = angle;
    }

    // Parametric limb swing (walk cycle)
    const walkCycles = 6;
    const swing = Math.sin(t * Math.PI * 2 * walkCycles) * 0.7;

    if (vectors.trajectory === 'arc_y') {
      // Jump pose: tuck legs up, arms back
      this.leftLeg.rotation.x = 0.8;
      this.rightLeg.rotation.x = 0.8;
      this.leftArm.rotation.x = -1.0;
      this.rightArm.rotation.x = -1.0;
    } else if (isCrawl) {
      // Crawling alternating stride
      this.leftLeg.rotation.x = swing * 0.5 + 0.3;
      this.rightLeg.rotation.x = -swing * 0.5 + 0.3;
      this.leftArm.rotation.x = -swing * 0.6;
      this.rightArm.rotation.x = swing * 0.6;
    } else {
      // Standard walking gait
      this.leftLeg.rotation.x = swing;
      this.rightLeg.rotation.x = -swing;
      this.leftArm.rotation.x = -swing * 0.8;
      this.rightArm.rotation.x = swing * 0.8;
    }
  }

  public dispose(): void {
    this.root.traverse((obj) => {
      if ((obj as THREE.Mesh).isMesh) {
        const mesh = obj as THREE.Mesh;
        mesh.geometry?.dispose();
        if (Array.isArray(mesh.material)) {
          mesh.material.forEach((m) => m.dispose());
        } else {
          mesh.material?.dispose();
        }
      }
    });
  }
}
