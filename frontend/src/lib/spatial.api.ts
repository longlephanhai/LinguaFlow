import { api } from './api';
import type { SpatialScenario } from '../types/spatial.types';
import { SPATIAL_SCENARIOS } from '../data/spatial-scenarios.data';

export const spatialApi = {
  getScenarios: async (): Promise<SpatialScenario[]> => {
    try {
      const response = await api.get<{ data: { scenarios: SpatialScenario[] } }>('/spatial/scenarios');
      if (response.data?.data?.scenarios?.length > 0) {
        return response.data.data.scenarios;
      }
      return SPATIAL_SCENARIOS;
    } catch {
      // Offline fallback
      return SPATIAL_SCENARIOS;
    }
  },

  getScenarioById: async (id: string): Promise<SpatialScenario | undefined> => {
    try {
      const response = await api.get<{ data: SpatialScenario }>(`/spatial/scenarios/${id}`);
      if (response.data?.data) {
        return response.data.data;
      }
    } catch {
      // Fallback to static catalog
    }
    return SPATIAL_SCENARIOS.find((s) => s.id === id);
  },
};
