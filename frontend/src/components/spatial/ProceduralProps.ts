import * as THREE from 'three';

export function createGround(): THREE.Group {
  const group = new THREE.Group();

  // Grass / Ground Base
  const groundGeo = new THREE.PlaneGeometry(24, 24);
  const groundMat = new THREE.MeshStandardMaterial({
    color: 0x3d4f40,
    roughness: 0.8,
    metalness: 0.1,
  });
  const groundMesh = new THREE.Mesh(groundGeo, groundMat);
  groundMesh.rotation.x = -Math.PI / 2;
  groundMesh.position.y = -0.01;
  groundMesh.receiveShadow = true;
  group.add(groundMesh);

  // Subtle coordinate grid
  const grid = new THREE.GridHelper(24, 24, 0x5a7560, 0x475e4b);
  grid.position.y = 0;
  group.add(grid);

  return group;
}

export function createPropsForScenario(scenarioId: string): THREE.Group {
  const group = new THREE.Group();

  switch (scenarioId) {
    case 'walk-along': {
      // Long Asphalt Road running along X axis
      const roadGeo = new THREE.PlaneGeometry(20, 3.6);
      const roadMat = new THREE.MeshStandardMaterial({ color: 0x222629, roughness: 0.9 });
      const road = new THREE.Mesh(roadGeo, roadMat);
      road.rotation.x = -Math.PI / 2;
      road.position.set(0, 0.01, 0);
      group.add(road);

      // Sidewalk path
      const pathGeo = new THREE.PlaneGeometry(20, 1.2);
      const pathMat = new THREE.MeshStandardMaterial({ color: 0x8a9299, roughness: 0.7 });
      const path = new THREE.Mesh(pathGeo, pathMat);
      path.rotation.x = -Math.PI / 2;
      path.position.set(0, 0.02, 2.4);
      group.add(path);

      // Road dividing stripes
      for (let x = -8; x <= 8; x += 3) {
        const stripeGeo = new THREE.PlaneGeometry(1.4, 0.18);
        const stripeMat = new THREE.MeshBasicMaterial({ color: 0xe0e6ed });
        const stripe = new THREE.Mesh(stripeGeo, stripeMat);
        stripe.rotation.x = -Math.PI / 2;
        stripe.position.set(x, 0.02, 0);
        group.add(stripe);
      }

      // Decorative trees along pathway
      for (let x = -7; x <= 7; x += 4.5) {
        const trunkGeo = new THREE.CylinderGeometry(0.12, 0.16, 1.2, 8);
        const trunkMat = new THREE.MeshStandardMaterial({ color: 0x6e4a2e });
        const trunk = new THREE.Mesh(trunkGeo, trunkMat);
        trunk.position.set(x, 0.6, 3.5);

        const foliageGeo = new THREE.ConeGeometry(0.7, 1.5, 8);
        const foliageMat = new THREE.MeshStandardMaterial({ color: 0x2e6b3b, roughness: 0.6 });
        const foliage = new THREE.Mesh(foliageGeo, foliageMat);
        foliage.position.set(x, 1.8, 3.5);

        group.add(trunk, foliage);
      }
      break;
    }

    case 'walk-across': {
      // Road running along X axis, crosswalk across Z
      const roadGeo = new THREE.PlaneGeometry(16, 5);
      const roadMat = new THREE.MeshStandardMaterial({ color: 0x24282b });
      const road = new THREE.Mesh(roadGeo, roadMat);
      road.rotation.x = -Math.PI / 2;
      road.position.set(0, 0.01, 0);
      group.add(road);

      // Zebra crosswalk stripes across the street (from Z = -2.2 to Z = 2.2)
      for (let z = -2.0; z <= 2.0; z += 0.8) {
        const stripeGeo = new THREE.PlaneGeometry(2.2, 0.45);
        const stripeMat = new THREE.MeshBasicMaterial({ color: 0xf5f7fa });
        const stripe = new THREE.Mesh(stripeGeo, stripeMat);
        stripe.rotation.x = -Math.PI / 2;
        stripe.position.set(0, 0.02, z);
        group.add(stripe);
      }

      // Sidewalks on both sides
      const sideMat = new THREE.MeshStandardMaterial({ color: 0x7c858c });
      const sideNorth = new THREE.Mesh(new THREE.BoxGeometry(16, 0.15, 2), sideMat);
      sideNorth.position.set(0, 0.075, 3.5);
      const sideSouth = new THREE.Mesh(new THREE.BoxGeometry(16, 0.15, 2), sideMat);
      sideSouth.position.set(0, 0.075, -3.5);
      group.add(sideNorth, sideSouth);
      break;
    }

    case 'walk-into': {
      // House structure with doorway opening at Z = 0
      const houseMat = new THREE.MeshStandardMaterial({ color: 0xd9c5b2, roughness: 0.6 });
      const roofMat = new THREE.MeshStandardMaterial({ color: 0x9c3d28, roughness: 0.5 });

      // Left Wall
      const leftWall = new THREE.Mesh(new THREE.BoxGeometry(2.5, 3, 4), houseMat);
      leftWall.position.set(-2, 1.5, -2);
      // Right Wall
      const rightWall = new THREE.Mesh(new THREE.BoxGeometry(2.5, 3, 4), houseMat);
      rightWall.position.set(2, 1.5, -2);
      // Back Wall
      const backWall = new THREE.Mesh(new THREE.BoxGeometry(6.5, 3, 0.4), houseMat);
      backWall.position.set(0, 1.5, -4);
      // Front Door Header
      const doorHeader = new THREE.Mesh(new THREE.BoxGeometry(1.6, 0.8, 0.4), houseMat);
      doorHeader.position.set(0, 2.6, 0);

      // Roof
      const roofGeo = new THREE.ConeGeometry(4.8, 1.6, 4);
      const roof = new THREE.Mesh(roofGeo, roofMat);
      roof.rotation.y = Math.PI / 4;
      roof.position.set(0, 3.8, -2);

      // Interior floor mat (target)
      const floorMat = new THREE.MeshStandardMaterial({ color: 0xa87c53 });
      const interiorFloor = new THREE.Mesh(new THREE.PlaneGeometry(3, 3), floorMat);
      interiorFloor.rotation.x = -Math.PI / 2;
      interiorFloor.position.set(0, 0.02, -2);

      group.add(leftWall, rightWall, backWall, doorHeader, roof, interiorFloor);
      break;
    }

    case 'walk-through': {
      // Tunnel / Archway passage from Z = -2.5 to Z = 2.5
      const tunnelMat = new THREE.MeshStandardMaterial({
        color: 0x4a4e54,
        roughness: 0.7,
        side: THREE.DoubleSide,
      });

      // Half-cylinder arched tunnel
      const tunnelGeo = new THREE.CylinderGeometry(2.2, 2.2, 5, 24, 1, true, 0, Math.PI);
      const tunnel = new THREE.Mesh(tunnelGeo, tunnelMat);
      tunnel.rotation.x = Math.PI / 2;
      tunnel.rotation.z = Math.PI / 2;
      tunnel.position.set(0, 1.1, 0);

      // Stone portal frames at south and north entrances
      const portalMat = new THREE.MeshStandardMaterial({ color: 0x697078 });
      const southPortal = new THREE.Mesh(new THREE.TorusGeometry(2.2, 0.25, 8, 16, Math.PI), portalMat);
      southPortal.rotation.z = Math.PI;
      southPortal.position.set(0, 0, 2.5);

      const northPortal = new THREE.Mesh(new THREE.TorusGeometry(2.2, 0.25, 8, 16, Math.PI), portalMat);
      northPortal.rotation.z = Math.PI;
      northPortal.position.set(0, 0, -2.5);

      group.add(tunnel, southPortal, northPortal);
      break;
    }

    case 'walk-past': {
      // Monument / Landmark Pillar placed at (0, 0, 0)
      const baseMat = new THREE.MeshStandardMaterial({ color: 0x7a8288, roughness: 0.6 });
      const pillarMat = new THREE.MeshStandardMaterial({ color: 0x3d6cb9, metalness: 0.2, roughness: 0.4 });

      const base = new THREE.Mesh(new THREE.BoxGeometry(2, 0.6, 2), baseMat);
      base.position.set(0, 0.3, 0);

      const pillar = new THREE.Mesh(new THREE.CylinderGeometry(0.5, 0.7, 3, 8), pillarMat);
      pillar.position.set(0, 2.1, 0);

      const statueHead = new THREE.Mesh(new THREE.SphereGeometry(0.65, 12, 12), pillarMat);
      statueHead.position.set(0, 3.9, 0);

      // Walkway passing in front at Z = 2
      const pathGeo = new THREE.PlaneGeometry(12, 1.8);
      const pathMat = new THREE.MeshStandardMaterial({ color: 0x9ba2a8 });
      const path = new THREE.Mesh(pathGeo, pathMat);
      path.rotation.x = -Math.PI / 2;
      path.position.set(0, 0.02, 2);

      group.add(base, pillar, statueHead, path);
      break;
    }

    case 'jump-over': {
      // Low Stone Wall at X = 0, height = 1.0m
      const wallMat = new THREE.MeshStandardMaterial({ color: 0xb5653b, roughness: 0.8 });
      const wall = new THREE.Mesh(new THREE.BoxGeometry(0.5, 1.0, 4), wallMat);
      wall.position.set(0, 0.5, 0);

      // Top coping stone
      const copingMat = new THREE.MeshStandardMaterial({ color: 0x8a4522 });
      const coping = new THREE.Mesh(new THREE.BoxGeometry(0.7, 0.15, 4.2), copingMat);
      coping.position.set(0, 1.05, 0);

      group.add(wall, coping);
      break;
    }

    case 'crawl-under': {
      // Elevated bridge / barrier beam at height = 1.1m
      const beamMat = new THREE.MeshStandardMaterial({ color: 0x54433a, roughness: 0.7 });
      const beam = new THREE.Mesh(new THREE.BoxGeometry(4, 0.3, 0.6), beamMat);
      beam.position.set(0, 1.1, 0);

      // Left & right support pillars
      const pillarL = new THREE.Mesh(new THREE.CylinderGeometry(0.15, 0.15, 1.1, 8), beamMat);
      pillarL.position.set(-1.8, 0.55, 0);

      const pillarR = new THREE.Mesh(new THREE.CylinderGeometry(0.15, 0.15, 1.1, 8), beamMat);
      pillarR.position.set(1.8, 0.55, 0);

      // Clearance warning banner
      const bannerMat = new THREE.MeshBasicMaterial({ color: 0xffcc00 });
      const banner = new THREE.Mesh(new THREE.PlaneGeometry(1.6, 0.25), bannerMat);
      banner.position.set(0, 1.1, 0.31);

      group.add(beam, pillarL, pillarR, banner);
      break;
    }
  }

  return group;
}

