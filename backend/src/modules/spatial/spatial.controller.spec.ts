import { describe, it, expect, beforeEach, vi } from 'vitest';
import { SpatialController } from './spatial.controller.js';
import { SpatialService } from './spatial.service.js';

describe('SpatialController', () => {
  let controller: SpatialController;
  let service: SpatialService;

  beforeEach(() => {
    service = new SpatialService();
    controller = new SpatialController(service);
  });

  it('should return all scenarios via getScenarios', async () => {
    const spy = vi.spyOn(service, 'getScenarios');
    const result = await controller.getScenarios();

    expect(spy).toHaveBeenCalledOnce();
    expect(result.scenarios).toHaveLength(7);
  });

  it('should return a specific scenario via getScenarioById', async () => {
    const spy = vi.spyOn(service, 'getScenarioById');
    const result = await controller.getScenarioById('jump-over');

    expect(spy).toHaveBeenCalledWith('jump-over');
    expect(result.id).toBe('jump-over');
    expect(result.preposition).toBe('over');
  });
});
