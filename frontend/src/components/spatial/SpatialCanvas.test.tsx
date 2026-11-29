import { render, screen, fireEvent } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { MantineProvider } from '@mantine/core';
import { SpatialCanvas } from './SpatialCanvas';
import { SPATIAL_SCENARIOS } from '../../data/spatial-scenarios.data';

const {
  mockRendererDispose,
  mockControlsDispose,
  mockControlsUpdate,
  mockMannequinDispose,
  mockCanvasElement,
} = vi.hoisted(() => ({
  mockRendererDispose: vi.fn(),
  mockControlsDispose: vi.fn(),
  mockControlsUpdate: vi.fn(),
  mockMannequinDispose: vi.fn(),
  mockCanvasElement: document.createElement('canvas'),
}));

vi.mock('three', () => {
  class MockScene {
    background: unknown = null;
    add = vi.fn();
    traverse = vi.fn();
  }
  class MockColor {
    constructor(_hex: number) {}
  }
  class MockPerspectiveCamera {
    aspect = 1;
    position = { set: vi.fn() };
    updateProjectionMatrix = vi.fn();
  }
  class MockWebGLRenderer {
    domElement = mockCanvasElement;
    shadowMap = { enabled: false };
    setSize = vi.fn();
    setPixelRatio = vi.fn();
    render = vi.fn();
    dispose = mockRendererDispose;
  }
  class MockHemisphereLight {
    position = { set: vi.fn() };
  }
  class MockDirectionalLight {
    position = { set: vi.fn() };
    castShadow = false;
  }
  return {
    Scene: MockScene,
    Color: MockColor,
    PerspectiveCamera: MockPerspectiveCamera,
    WebGLRenderer: MockWebGLRenderer,
    HemisphereLight: MockHemisphereLight,
    DirectionalLight: MockDirectionalLight,
  };
});

vi.mock('three/examples/jsm/controls/OrbitControls.js', () => ({
  OrbitControls: class MockOrbitControls {
    enableDamping = false;
    dampingFactor = 0;
    maxPolarAngle = 0;
    minDistance = 0;
    maxDistance = 0;
    target = { set: vi.fn() };
    update = mockControlsUpdate;
    dispose = mockControlsDispose;
  },
}));

vi.mock('./ProceduralProps', () => ({
  createGround: vi.fn(() => ({})),
  createPropsForScenario: vi.fn(() => ({})),
}));

vi.mock('./ProceduralMannequin', () => ({
  ProceduralMannequin: class MockProceduralMannequin {
    root = {};
    update = vi.fn();
    dispose = mockMannequinDispose;
  },
}));

vi.mock('./SpatialTrajectory', () => ({
  createTrajectoryVisual: vi.fn(() => ({})),
}));

describe('SpatialCanvas', () => {
  let originalGetContext: typeof HTMLCanvasElement.prototype.getContext;
  let originalRaf: typeof window.requestAnimationFrame;
  let originalCancelRaf: typeof window.cancelAnimationFrame;

  beforeEach(() => {
    vi.clearAllMocks();
    originalGetContext = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = vi.fn(() => ({}) as unknown as RenderingContext) as unknown as typeof HTMLCanvasElement.prototype.getContext;

    originalRaf = window.requestAnimationFrame;
    originalCancelRaf = window.cancelAnimationFrame;
    window.requestAnimationFrame = vi.fn(() => 42);
    window.cancelAnimationFrame = vi.fn();
  });

  afterEach(() => {
    HTMLCanvasElement.prototype.getContext = originalGetContext;
    window.requestAnimationFrame = originalRaf;
    window.cancelAnimationFrame = originalCancelRaf;
  });

  it('mounts WebGL canvas inside dedicated mount node without destroying React HUD, fallback, or camera reset', () => {
    const scenario = SPATIAL_SCENARIOS[0];
    const { container, unmount } = render(
      <MantineProvider>
        <SpatialCanvas scenario={scenario} />
      </MantineProvider>,
    );

    const mountNode = screen.getByTestId('spatial-canvas-mount');
    expect(mountNode).toContainElement(mockCanvasElement);

    // Fallback element and React HUD overlays must remain intact
    const fallbackEl = container.querySelector('.spatial-canvas-fallback');
    expect(fallbackEl).toBeInTheDocument();

    const lemmaBadge = screen.getByText(scenario.targetLemma);
    expect(lemmaBadge).toBeInTheDocument();
    const prepBadge = screen.getByText(scenario.preposition.toUpperCase());
    expect(prepBadge).toBeInTheDocument();

    const hudContainer = lemmaBadge.closest('[style]')?.parentElement;
    expect(hudContainer).toBeTruthy();

    const resetButton = screen.getByRole('button', { name: 'Reset Camera Angle' });
    expect(resetButton).toBeInTheDocument();
    expect(resetButton.closest('[style]')?.parentElement).toHaveStyle({ zIndex: '10' });

    fireEvent.click(resetButton);
    expect(mockControlsUpdate).toHaveBeenCalled();

    // Unmount cleans up renderer.domElement and disposes Three.js resources
    unmount();
    expect(mockCanvasElement.parentNode).toBeNull();
    expect(mockRendererDispose).toHaveBeenCalledTimes(1);
    expect(mockControlsDispose).toHaveBeenCalledTimes(1);
    expect(mockMannequinDispose).toHaveBeenCalledTimes(1);
  });
});
