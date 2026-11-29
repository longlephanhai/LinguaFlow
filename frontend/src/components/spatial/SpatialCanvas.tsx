import React, { useEffect, useRef, useState, useCallback } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import {
  ActionIcon,
  Badge,
  Box,
  Button,
  Group,
  Paper,
  Slider,
  Stack,
  Text,
  Tooltip,
} from '@mantine/core';
import {
  IconPlayerPlay,
  IconPlayerPause,
  IconRotateClockwise,
  IconView360,
  IconGauge,
  IconZoomReset,
} from '@tabler/icons-react';
import type { SpatialScenario } from '../../types/spatial.types';
import { createGround, createPropsForScenario } from './ProceduralProps';
import { ProceduralMannequin } from './ProceduralMannequin';
import { createTrajectoryVisual } from './SpatialTrajectory';

interface SpatialCanvasProps {
  scenario: SpatialScenario;
  height?: number | string;
  autoPlay?: boolean;
  showControls?: boolean;
}

export const SpatialCanvas: React.FC<SpatialCanvasProps> = ({
  scenario,
  height = 420,
  autoPlay = true,
  showControls = true,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const canvasMountRef = useRef<HTMLDivElement>(null);
  const [isPlaying, setIsPlaying] = useState<boolean>(autoPlay);
  const [speed, setSpeed] = useState<number>(1.0); // 0.5x or 1.0x
  const [progress, setProgress] = useState<number>(0); // 0 to 1

  // Three.js internal references
  const animFrameRef = useRef<number | null>(null);
  const rendererRef = useRef<THREE.WebGLRenderer | null>(null);
  const sceneRef = useRef<THREE.Scene | null>(null);
  const cameraRef = useRef<THREE.PerspectiveCamera | null>(null);
  const controlsRef = useRef<OrbitControls | null>(null);
  const mannequinRef = useRef<ProceduralMannequin | null>(null);
  const progressRef = useRef<number>(0);
  const isPlayingRef = useRef<boolean>(autoPlay);
  const speedRef = useRef<number>(1.0);

  // Sync refs for the 60fps render loop
  useEffect(() => {
    isPlayingRef.current = isPlaying;
  }, [isPlaying]);

  useEffect(() => {
    speedRef.current = speed;
  }, [speed]);

  const resetCamera = useCallback(() => {
    if (!cameraRef.current || !controlsRef.current) return;
    const [cx, cy, cz] = scenario.cameraPreset.position;
    const [tx, ty, tz] = scenario.cameraPreset.target;
    cameraRef.current.position.set(cx, cy, cz);
    controlsRef.current.target.set(tx, ty, tz);
    controlsRef.current.update();
  }, [scenario]);

  useEffect(() => {
    const container = containerRef.current;
    const canvasMount = canvasMountRef.current;
    if (!container || !canvasMount) return;

    // Check if WebGL context can be initialized (fallback for headless test environments)
    try {
      const testCanvas = document.createElement('canvas');
      const gl = testCanvas.getContext('webgl') || testCanvas.getContext('experimental-webgl');
      if (!gl) {
        return;
      }
    } catch {
      return;
    }

    const width = container.clientWidth || 640;
    const canvasHeight = typeof height === 'number' ? height : 420;

    // 1. Scene setup
    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x1a1b1e);
    sceneRef.current = scene;

    // 2. Camera setup
    const camera = new THREE.PerspectiveCamera(45, width / canvasHeight, 0.1, 100);
    const [cx, cy, cz] = scenario.cameraPreset.position;
    const [tx, ty, tz] = scenario.cameraPreset.target;
    camera.position.set(cx, cy, cz);
    cameraRef.current = camera;

    // 3. Renderer setup
    const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'high-performance' });
    renderer.setSize(width, canvasHeight);
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.shadowMap.enabled = true;
    canvasMount.appendChild(renderer.domElement);
    rendererRef.current = renderer;

    // 4. OrbitControls
    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.dampingFactor = 0.05;
    controls.maxPolarAngle = Math.PI / 2 - 0.02; // Prevent going beneath ground
    controls.minDistance = 2;
    controls.maxDistance = 25;
    controls.target.set(tx, ty, tz);
    controls.update();
    controlsRef.current = controls;

    // 5. Lighting
    const hemiLight = new THREE.HemisphereLight(0xffffff, 0x444444, 1.2);
    hemiLight.position.set(0, 20, 0);
    scene.add(hemiLight);

    const dirLight = new THREE.DirectionalLight(0xffffff, 1.5);
    dirLight.position.set(10, 15, 10);
    dirLight.castShadow = true;
    scene.add(dirLight);

    // 6. Environment & Props
    const ground = createGround();
    scene.add(ground);

    const props = createPropsForScenario(scenario.id);
    scene.add(props);

    // 7. Vector Trajectory Spline & Markers
    const trajectoryVisual = createTrajectoryVisual(scenario.spatialVectors);
    scene.add(trajectoryVisual);

    // 8. Procedural Mannequin
    const mannequin = new ProceduralMannequin();
    mannequinRef.current = mannequin;
    scene.add(mannequin.root);
    mannequin.update(progressRef.current, scenario.spatialVectors, scenario.id);

    // 9. Resize Observer
    const resizeObserver = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const { width: newW, height: newH } = entry.contentRect;
        if (newW > 0 && newH > 0 && cameraRef.current && rendererRef.current) {
          cameraRef.current.aspect = newW / newH;
          cameraRef.current.updateProjectionMatrix();
          rendererRef.current.setSize(newW, newH);
        }
      }
    });
    resizeObserver.observe(container);

    // 10. Animation Loop
    let lastTime = performance.now();
    const duration = 4000; // 4 seconds full traversal at 1.0x

    const animate = (currentTime: number) => {
      animFrameRef.current = requestAnimationFrame(animate);
      const delta = currentTime - lastTime;
      lastTime = currentTime;

      if (isPlayingRef.current) {
        const step = (delta / duration) * speedRef.current;
        let nextP = progressRef.current + step;
        if (nextP > 1) {
          nextP = 0; // loop
        }
        progressRef.current = nextP;
        setProgress(nextP);
      }

      if (mannequinRef.current) {
        mannequinRef.current.update(progressRef.current, scenario.spatialVectors, scenario.id);
      }

      controls.update();
      renderer.render(scene, camera);
    };

    animFrameRef.current = requestAnimationFrame(animate);

    // Cleanup on scenario change / unmount
    return () => {
      resizeObserver.disconnect();
      if (animFrameRef.current !== null) {
        cancelAnimationFrame(animFrameRef.current);
      }
      controls.dispose();
      mannequin.dispose();

      scene.traverse((object) => {
        if ((object as THREE.Mesh).isMesh) {
          const mesh = object as THREE.Mesh;
          mesh.geometry?.dispose();
          if (Array.isArray(mesh.material)) {
            mesh.material.forEach((mat) => mat.dispose());
          } else {
            mesh.material?.dispose();
          }
        }
      });

      renderer.dispose();
      if (renderer.domElement && renderer.domElement.parentNode) {
        renderer.domElement.parentNode.removeChild(renderer.domElement);
      }
    };
  }, [scenario, height]);

  const handlePlayPause = () => {
    setIsPlaying((prev) => !prev);
  };

  const handleReplay = () => {
    progressRef.current = 0;
    setProgress(0);
    setIsPlaying(true);
    if (mannequinRef.current) {
      mannequinRef.current.update(0, scenario.spatialVectors, scenario.id);
    }
  };

  const handleScrub = (val: number) => {
    const norm = val / 100;
    progressRef.current = norm;
    setProgress(norm);
    if (mannequinRef.current) {
      mannequinRef.current.update(norm, scenario.spatialVectors, scenario.id);
    }
  };

  const toggleSpeed = () => {
    setSpeed((s) => (s === 1.0 ? 0.5 : 1.0));
  };

  return (
    <Stack gap="xs" style={{ width: '100%', position: 'relative' }}>
      {/* 3D WebGL Canvas Viewport */}
      <Box
        ref={containerRef}
        style={{
          width: '100%',
          height: height,
          borderRadius: 8,
          overflow: 'hidden',
          position: 'relative',
          backgroundColor: '#1a1b1e',
          border: '1px solid #2c2e33',
        }}
      >
        {/* Dedicated mount node for Three.js WebGL canvas */}
        <Box
          ref={canvasMountRef}
          data-testid="spatial-canvas-mount"
          style={{
            position: 'absolute',
            inset: 0,
          }}
        />

        {/* Fallback indicator for headless/unit test environments */}
        <Box p="md" style={{ color: '#909296', display: 'none' }} className="spatial-canvas-fallback">
          3D Canvas Viewport ({scenario.targetLemma})
        </Box>

        {/* HUD Overlay Pill */}
        <Box
          style={{
            position: 'absolute',
            top: 12,
            left: 12,
            zIndex: 10,
            pointerEvents: 'none',
          }}
        >
          <Group gap="xs">
            <Badge size="lg" variant="filled" color="indigo" leftSection={<IconView360 size={14} />}>
              {scenario.targetLemma}
            </Badge>
            <Badge size="sm" variant="light" color="teal">
              {scenario.preposition.toUpperCase()}
            </Badge>
          </Group>
        </Box>

        {/* Camera Reset button */}
        <Box
          style={{
            position: 'absolute',
            top: 12,
            right: 12,
            zIndex: 10,
          }}
        >
          <Tooltip label="Reset Camera Angle" withArrow>
            <ActionIcon
              variant="light"
              color="gray"
              size="md"
              onClick={resetCamera}
              aria-label="Reset Camera Angle"
            >
              <IconZoomReset size={16} />
            </ActionIcon>
          </Tooltip>
        </Box>
      </Box>

      {/* Playback Controls & Scrubber */}
      {showControls && (
        <Paper p="xs" withBorder radius="md" bg="dark.7">
          <Group justify="space-between" align="center" gap="md">
            <Group gap="xs">
              <Tooltip label={isPlaying ? 'Pause' : 'Play'}>
                <ActionIcon
                  variant="filled"
                  color={isPlaying ? 'orange' : 'teal'}
                  size="lg"
                  onClick={handlePlayPause}
                  aria-label={isPlaying ? 'Pause 3D animation' : 'Play 3D animation'}
                >
                  {isPlaying ? <IconPlayerPause size={18} /> : <IconPlayerPlay size={18} />}
                </ActionIcon>
              </Tooltip>

              <Tooltip label="Replay from start">
                <ActionIcon
                  variant="light"
                  color="blue"
                  size="lg"
                  onClick={handleReplay}
                  aria-label="Replay 3D animation"
                >
                  <IconRotateClockwise size={18} />
                </ActionIcon>
              </Tooltip>

              <Tooltip label={`Playback speed: ${speed}x`}>
                <Button
                  variant="subtle"
                  size="xs"
                  leftSection={<IconGauge size={14} />}
                  onClick={toggleSpeed}
                >
                  {speed}x
                </Button>
              </Tooltip>
            </Group>

            {/* Trajectory Scrubber */}
            <Box style={{ flex: 1, minWidth: 120 }}>
              <Group gap="xs" mb={4} justify="space-between">
                <Text size="xs" c="dimmed">
                  Vector Trajectory Progress
                </Text>
                <Text size="xs" fw={600} c="teal">
                  {Math.round(progress * 100)}%
                </Text>
              </Group>
              <Slider
                value={Math.round(progress * 100)}
                onChange={handleScrub}
                min={0}
                max={100}
                step={1}
                size="sm"
                color="teal"
                aria-label="Trajectory progress scrubber"
              />
            </Box>
          </Group>
        </Paper>
      )}
    </Stack>
  );
};
