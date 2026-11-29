import { describe, it, expect, vi, beforeEach } from 'vitest';
import { spatialApi } from './spatial.api';
import { api } from './api';
import { SPATIAL_SCENARIOS } from '../data/spatial-scenarios.data';
import type { SpatialScenario } from '../types/spatial.types';

vi.mock('./api', () => ({
  api: {
    get: vi.fn(),
  },
}));

const MOCK_BACKEND_SCENARIO: SpatialScenario = {
  id: 'backend-dive-into',
  targetLemma: 'dive into',
  preposition: 'into',
  verb: 'dive',
  title: 'Dive into the pool',
  description: 'Moving from outside directly toward the interior of an enclosed space.',
  props: ['pool', 'water'],
  cameraPreset: {
    position: [0, 4, 10],
    target: [0, 0, 0],
  },
  spatialVectors: {
    start: [-3, 2, 0],
    end: [2, -1, 0],
    trajectory: 'arc_y',
  },
  quiz: {
    question: 'Which preposition expresses entering an interior space?',
    options: ['into', 'along', 'over', 'past'],
    correctAnswer: 'into',
    explanation: "'Into' expresses motion toward the inside of something.",
  },
};

describe('spatialApi', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe('getScenarios', () => {
    it('returns unwrapped backend scenarios without falling back to static data', async () => {
      vi.mocked(api.get).mockResolvedValue({
        scenarios: [MOCK_BACKEND_SCENARIO],
      } as never);

      const result = await spatialApi.getScenarios();

      expect(api.get).toHaveBeenCalledWith('/spatial/scenarios');
      expect(result).toEqual([MOCK_BACKEND_SCENARIO]);
      expect(result).not.toEqual(SPATIAL_SCENARIOS);
    });

    it('falls back to static scenarios when backend returns empty scenarios array', async () => {
      vi.mocked(api.get).mockResolvedValue({ scenarios: [] } as never);

      const result = await spatialApi.getScenarios();

      expect(result).toEqual(SPATIAL_SCENARIOS);
    });

    it('falls back to static scenarios when backend payload lacks scenarios array', async () => {
      vi.mocked(api.get).mockResolvedValue(undefined as never);

      const result = await spatialApi.getScenarios();

      expect(result).toEqual(SPATIAL_SCENARIOS);
    });

    it('falls back to static scenarios when API request fails', async () => {
      vi.mocked(api.get).mockRejectedValue(new Error('Network Error'));

      const result = await spatialApi.getScenarios();

      expect(result).toEqual(SPATIAL_SCENARIOS);
    });
  });

  describe('getScenarioById', () => {
    it('returns unwrapped backend scenario without falling back to static data', async () => {
      const overriddenStaticScenario: SpatialScenario = {
        ...MOCK_BACKEND_SCENARIO,
        id: SPATIAL_SCENARIOS[0].id,
        title: 'Backend Overridden Title',
      };
      vi.mocked(api.get).mockResolvedValue(overriddenStaticScenario as never);

      const result = await spatialApi.getScenarioById(SPATIAL_SCENARIOS[0].id);

      expect(api.get).toHaveBeenCalledWith(`/spatial/scenarios/${SPATIAL_SCENARIOS[0].id}`);
      expect(result).toEqual(overriddenStaticScenario);
      expect(result?.title).toBe('Backend Overridden Title');
    });

    it('falls back to static scenario when API request fails and id exists in catalog', async () => {
      vi.mocked(api.get).mockRejectedValue(new Error('Network Error'));

      const result = await spatialApi.getScenarioById(SPATIAL_SCENARIOS[0].id);

      expect(result).toEqual(SPATIAL_SCENARIOS[0]);
    });

    it('falls back to undefined when API returns invalid payload and id is not in static catalog', async () => {
      vi.mocked(api.get).mockResolvedValue({} as never);

      const result = await spatialApi.getScenarioById('non-existent-id');

      expect(result).toBeUndefined();
    });
  });
});
