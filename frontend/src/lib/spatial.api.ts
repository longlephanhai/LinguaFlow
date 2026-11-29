import { api } from './api';
import type { SpatialScenario } from '../types/spatial.types';
import { SPATIAL_SCENARIOS } from '../data/spatial-scenarios.data';

export const spatialApi = {
  getScenarios: async (): Promise<SpatialScenario[]> => {
    try {
      const response = (await api.get<{ scenarios: SpatialScenario[] }>(
        '/spatial/scenarios',
      )) as unknown as { scenarios: SpatialScenario[] } | undefined;
      if (Array.isArray(response?.scenarios) && response.scenarios.length > 0) {
        return response.scenarios;
      }
      return SPATIAL_SCENARIOS;
    } catch {
      // Offline fallback
      return SPATIAL_SCENARIOS;
    }
  },

  getScenarioById: async (id: string): Promise<SpatialScenario | undefined> => {
    try {
      const response = (await api.get<SpatialScenario>(
        `/spatial/scenarios/${id}`,
      )) as unknown as SpatialScenario | undefined;
      if (response && response.id) {
        return response;
      }
    } catch {
      // Fallback to static catalog
    }
    return SPATIAL_SCENARIOS.find((s) => s.id === id);
  },
};
