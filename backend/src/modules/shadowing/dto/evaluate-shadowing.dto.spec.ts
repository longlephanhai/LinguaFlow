import { describe, it, expect } from 'vitest';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { EvaluateShadowingDto } from './evaluate-shadowing.dto.js';

describe('EvaluateShadowingDto', () => {
  it('accepts valid payload with audio base64 and optional fields', async () => {
    const dto = plainToInstance(EvaluateShadowingDto, {
      targetText: 'The startup needs to scale its infrastructure.',
      userAudioBase64: 'data:audio/webm;codecs=opus;base64,GkXfo59ChoEB',
      videoId: 'dQw4w9WgXcQ',
      segmentIndex: 2,
    });

    const errors = await validate(dto);
    expect(errors).toHaveLength(0);
  });

  it('rejects empty targetText', async () => {
    const dto = plainToInstance(EvaluateShadowingDto, {
      targetText: '',
    });

    const errors = await validate(dto);
    expect(errors.some((e) => e.property === 'targetText')).toBe(true);
  });

  it('rejects targetText exceeding 2000 characters', async () => {
    const dto = plainToInstance(EvaluateShadowingDto, {
      targetText: 'a'.repeat(2001),
    });

    const errors = await validate(dto);
    expect(errors.some((e) => e.property === 'targetText')).toBe(true);
  });

  it('rejects userTranscript exceeding 2000 characters', async () => {
    const dto = plainToInstance(EvaluateShadowingDto, {
      targetText: 'Hello world',
      userTranscript: 'a'.repeat(2001),
    });

    const errors = await validate(dto);
    expect(errors.some((e) => e.property === 'userTranscript')).toBe(true);
  });

  it('rejects userAudioBase64 exceeding 5_000_000 characters', async () => {
    const dto = plainToInstance(EvaluateShadowingDto, {
      targetText: 'Hello world',
      userAudioBase64: 'A'.repeat(5_000_001),
    });

    const errors = await validate(dto);
    expect(errors.some((e) => e.property === 'userAudioBase64')).toBe(true);
  });

  it('rejects videoId exceeding 128 characters', async () => {
    const dto = plainToInstance(EvaluateShadowingDto, {
      targetText: 'Hello world',
      videoId: 'v'.repeat(129),
    });

    const errors = await validate(dto);
    expect(errors.some((e) => e.property === 'videoId')).toBe(true);
  });

  it('accepts segmentIndex of 0', async () => {
    const dto = plainToInstance(EvaluateShadowingDto, {
      targetText: 'Hello world',
      segmentIndex: 0,
    });

    const errors = await validate(dto);
    expect(errors).toHaveLength(0);
  });

  it('rejects negative segmentIndex', async () => {
    const dto = plainToInstance(EvaluateShadowingDto, {
      targetText: 'Hello world',
      segmentIndex: -1,
    });

    const errors = await validate(dto);
    expect(errors.some((e) => e.property === 'segmentIndex')).toBe(true);
  });

  it('rejects non-integer segmentIndex', async () => {
    const dto = plainToInstance(EvaluateShadowingDto, {
      targetText: 'Hello world',
      segmentIndex: 1.5,
    });

    const errors = await validate(dto);
    expect(errors.some((e) => e.property === 'segmentIndex')).toBe(true);
  });
});
