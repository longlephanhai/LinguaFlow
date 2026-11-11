import { describe, it, expect, beforeEach } from 'vitest';
import { NotFoundException } from '@nestjs/common';
import { SpatialService } from './spatial.service.js';

describe('SpatialService', () => {
  let service: SpatialService;

  beforeEach(() => {
    service = new SpatialService();
  });

  it('should return exactly 7 curated spatial scenarios', () => {
    const result = service.getScenarios();
    expect(result.scenarios).toHaveLength(7);
  });

  it('should include all required 7 core movement prepositions/lemmas', () => {
    const result = service.getScenarios();
    const lemmas = result.scenarios.map((s) => s.targetLemma);

    expect(lemmas).toContain('walk along');
    expect(lemmas).toContain('walk across');
    expect(lemmas).toContain('walk into');
    expect(lemmas).toContain('walk through');
    expect(lemmas).toContain('walk past');
    expect(lemmas).toContain('jump over');
    expect(lemmas).toContain('crawl under');
  });

  it('should structure each scenario with props, cameraPreset, spatialVectors, and quiz', () => {
    const { scenarios } = service.getScenarios();

    for (const scenario of scenarios) {
      expect(scenario.id).toBeDefined();
      expect(scenario.verb).toBeDefined();
      expect(scenario.preposition).toBeDefined();
      expect(scenario.title).toBeDefined();
      expect(scenario.description).toBeDefined();
      expect(Array.isArray(scenario.props)).toBe(true);
      expect(scenario.props.length).toBeGreaterThan(0);

      expect(scenario.cameraPreset.position).toHaveLength(3);
      expect(scenario.cameraPreset.target).toHaveLength(3);

      expect(scenario.spatialVectors.start).toHaveLength(3);
      expect(scenario.spatialVectors.end).toHaveLength(3);
      expect(scenario.spatialVectors.trajectory).toBeDefined();

      expect(scenario.quiz.question).toBeTruthy();
      expect(scenario.quiz.options).toHaveLength(4);
      expect(scenario.quiz.options).toContain(scenario.quiz.correctAnswer);
      expect(scenario.quiz.explanation).toBeTruthy();
    }
  });

  it('should find scenario by id', () => {
    const scenario = service.getScenarioById('walk-along');
    expect(scenario).toBeDefined();
    expect(scenario.id).toBe('walk-along');
    expect(scenario.preposition).toBe('along');
  });

  it('should throw NotFoundException if scenario does not exist', () => {
    expect(() => service.getScenarioById('walk-around-the-moon')).toThrow(
      NotFoundException,
    );
  });
});
