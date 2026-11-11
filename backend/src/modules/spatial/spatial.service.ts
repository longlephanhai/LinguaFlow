import { Injectable, NotFoundException } from '@nestjs/common';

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

@Injectable()
export class SpatialService {
  private readonly scenarios: SpatialScenario[] = [
    {
      id: 'walk-along',
      targetLemma: 'walk along',
      preposition: 'along',
      verb: 'walk',
      title: 'Walk along the road / riverbank',
      description:
        'Moving in a constant direction parallel to a line or long boundary (such as a street, wall, or riverbank).',
      props: ['road', 'pavement', 'trees'],
      cameraPreset: {
        position: [0, 5, 12],
        target: [0, 0, 0],
      },
      spatialVectors: {
        start: [-6, 0, 0],
        end: [6, 0, 0],
        trajectory: 'linear_x',
      },
      quiz: {
        question:
          'Which preposition describes moving alongside the pathway continuously from start to finish?',
        options: ['along', 'across', 'through', 'under'],
        correctAnswer: 'along',
        explanation:
          "'Along' is used for movement following the length or continuous line of a road, path, or river.",
      },
    },
    {
      id: 'walk-across',
      targetLemma: 'walk across',
      preposition: 'across',
      verb: 'walk',
      title: 'Walk across the street / bridge',
      description:
        'Moving from one side of an area, street, or boundary directly to the opposite side.',
      props: ['road', 'crosswalk', 'sidewalks'],
      cameraPreset: {
        position: [10, 6, 8],
        target: [0, 0, 0],
      },
      spatialVectors: {
        start: [0, 0, -5],
        end: [0, 0, 5],
        trajectory: 'linear_z',
      },
      quiz: {
        question:
          'Which preposition best describes crossing from one side of a road to the other?',
        options: ['across', 'along', 'into', 'past'],
        correctAnswer: 'across',
        explanation:
          "'Across' describes motion from one side of an open surface or barrier to the opposite side.",
      },
    },
    {
      id: 'walk-into',
      targetLemma: 'walk into',
      preposition: 'into',
      verb: 'walk',
      title: 'Walk into a house / room',
      description:
        'Moving from an exterior space into the interior of an enclosed structure.',
      props: ['house', 'doorway', 'porch'],
      cameraPreset: {
        position: [-6, 4, 10],
        target: [0, 1, 0],
      },
      spatialVectors: {
        start: [0, 0, 6],
        end: [0, 0, -2],
        trajectory: 'linear_z',
      },
      quiz: {
        question:
          'Which preposition describes entering an enclosed space like a room or building?',
        options: ['into', 'over', 'along', 'past'],
        correctAnswer: 'into',
        explanation:
          "'Into' signifies motion toward and through an entrance into an interior container or building.",
      },
    },
    {
      id: 'walk-through',
      targetLemma: 'walk through',
      preposition: 'through',
      verb: 'walk',
      title: 'Walk through a tunnel / archway',
      description:
        'Entering one end of a 3D enclosed passage or volume and exiting at the other end.',
      props: ['tunnel', 'archway', 'stone_pillars'],
      cameraPreset: {
        position: [8, 5, 8],
        target: [0, 0, 0],
      },
      spatialVectors: {
        start: [0, 0, -6],
        end: [0, 0, 6],
        trajectory: 'tunnel_z',
      },
      quiz: {
        question:
          'Which preposition describes passing in one side and out the other side of a tunnel?',
        options: ['through', 'across', 'under', 'over'],
        correctAnswer: 'through',
        explanation:
          "'Through' implies movement within a 3D channel, tunnel, forest, or substance from entrance to exit.",
      },
    },
    {
      id: 'walk-past',
      targetLemma: 'walk past',
      preposition: 'past',
      verb: 'walk',
      title: 'Walk past the landmark / monument',
      description:
        'Moving beyond a specific fixed landmark or object without stopping or entering.',
      props: ['monument', 'bench', 'streetlamp'],
      cameraPreset: {
        position: [0, 4, 10],
        target: [0, 0, 0],
      },
      spatialVectors: {
        start: [-5, 0, 2],
        end: [5, 0, 2],
        trajectory: 'linear_x',
      },
      quiz: {
        question:
          'Which preposition is used when you continue moving and pass alongside an object without stopping?',
        options: ['past', 'into', 'under', 'along'],
        correctAnswer: 'past',
        explanation:
          "'Past' indicates moving from behind or adjacent to an object until it is left behind.",
      },
    },
    {
      id: 'jump-over',
      targetLemma: 'jump over',
      preposition: 'over',
      verb: 'jump',
      title: 'Jump over a low wall / hurdle',
      description:
        'Propelling oneself into the air across and above an obstacle to the other side.',
      props: ['brick_wall', 'hurdle', 'grass'],
      cameraPreset: {
        position: [7, 3, 7],
        target: [0, 1, 0],
      },
      spatialVectors: {
        start: [-4, 0, 0],
        end: [4, 0, 0],
        trajectory: 'arc_y',
      },
      quiz: {
        question:
          'Which preposition describes clearing an obstacle by moving above it in an arc?',
        options: ['over', 'through', 'under', 'along'],
        correctAnswer: 'over',
        explanation:
          "'Over' describes motion above a physical obstacle or boundary to reach the opposite side.",
      },
    },
    {
      id: 'crawl-under',
      targetLemma: 'crawl under',
      preposition: 'under',
      verb: 'crawl',
      title: 'Crawl under a low beam / barrier',
      description:
        'Moving beneath a physical overhead obstruction with a lowered body posture.',
      props: ['wooden_beam', 'barrier', 'sand'],
      cameraPreset: {
        position: [6, 2, 6],
        target: [0, 0.5, 0],
      },
      spatialVectors: {
        start: [0, 0, -4],
        end: [0, 0, 4],
        trajectory: 'linear_z',
      },
      quiz: {
        question:
          'Which preposition refers to moving beneath an overhead barrier or ceiling?',
        options: ['under', 'across', 'past', 'into'],
        correctAnswer: 'under',
        explanation:
          "'Under' indicates positioning or movement beneath a physical object or canopy.",
      },
    },
  ];

  getScenarios(): { scenarios: SpatialScenario[] } {
    return { scenarios: this.scenarios };
  }

  getScenarioById(id: string): SpatialScenario {
    const scenario = this.scenarios.find((s) => s.id === id);
    if (!scenario) {
      throw new NotFoundException(`Spatial scenario '${id}' not found`);
    }
    return scenario;
  }
}
