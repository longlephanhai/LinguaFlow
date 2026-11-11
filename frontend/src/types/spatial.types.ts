export interface SpatialQuiz {
  question: string;
  options: string[];
  correctAnswer: string;
  explanation: string;
}

export interface SpatialCameraPreset {
  position: [number, number, number];
  target: [number, number, number];
}

export interface SpatialVectors {
  start: [number, number, number];
  end: [number, number, number];
  trajectory: 'linear_x' | 'linear_z' | 'arc_y' | 'tunnel_z';
}

export interface SpatialScenario {
  id: string;
  targetLemma: string;
  preposition: string;
  verb: string;
  title: string;
  description: string;
  props: string[];
  cameraPreset: SpatialCameraPreset;
  spatialVectors: SpatialVectors;
  quiz: SpatialQuiz;
}

