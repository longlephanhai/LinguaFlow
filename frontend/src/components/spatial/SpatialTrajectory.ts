import * as THREE from 'three';
import type { SpatialVectors } from '../../types/spatial.types';

export function createTrajectoryVisual(vectors: SpatialVectors): THREE.Group {
  const group = new THREE.Group();
  const [sx, sy, sz] = vectors.start;
  const [ex, ey, ez] = vectors.end;

  const points: THREE.Vector3[] = [];
  const segments = 32;

  for (let i = 0; i <= segments; i++) {
    const t = i / segments;
    let x = sx + (ex - sx) * t;
    let y = sy + (ey - sy) * t;
    let z = sz + (ez - sz) * t;

    if (vectors.trajectory === 'arc_y') {
      y += Math.sin(Math.PI * t) * 1.6;
    }

    points.push(new THREE.Vector3(x, y + 0.1, z));
  }

  // Spline tube for trajectory
  const curve = new THREE.CatmullRomCurve3(points);
  const tubeGeo = new THREE.TubeGeometry(curve, 32, 0.05, 8, false);
  const tubeMat = new THREE.MeshStandardMaterial({
    color: 0x40c057, // Neon green trajectory
    emissive: 0x2b8a3e,
    roughness: 0.3,
  });
  const tubeMesh = new THREE.Mesh(tubeGeo, tubeMat);
  group.add(tubeMesh);

  // Start Marker (Ring / Disc)
  const startGeo = new THREE.RingGeometry(0.2, 0.45, 16);
  const startMat = new THREE.MeshBasicMaterial({ color: 0x228be6, side: THREE.DoubleSide });
  const startMesh = new THREE.Mesh(startGeo, startMat);
  startMesh.rotation.x = -Math.PI / 2;
  startMesh.position.set(sx, sy + 0.03, sz);
  group.add(startMesh);

  // End Marker (Target Disc)
  const endGeo = new THREE.RingGeometry(0.2, 0.45, 16);
  const endMat = new THREE.MeshBasicMaterial({ color: 0xfa5252, side: THREE.DoubleSide });
  const endMesh = new THREE.Mesh(endGeo, endMat);
  endMesh.rotation.x = -Math.PI / 2;
  endMesh.position.set(ex, ey + 0.03, ez);
  group.add(endMesh);

  // Arrow Head at the end
  const dir = new THREE.Vector3(ex - sx, ey - sy, ez - sz).normalize();
  const arrowHelper = new THREE.ArrowHelper(
    dir,
    new THREE.Vector3(ex - dir.x * 0.8, ey + 0.1, ez - dir.z * 0.8),
    0.8,
    0xfa5252,
    0.4,
    0.25
  );
  group.add(arrowHelper);

  return group;
}
