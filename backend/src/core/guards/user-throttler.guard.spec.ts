import { describe, it, expect } from 'vitest';
import { UserThrottlerGuard } from './user-throttler.guard.js';

describe('UserThrottlerGuard', () => {
  const guard = new UserThrottlerGuard(
    { throttlers: [{ name: 'default', limit: 10, ttl: 60000 }] } as any,
    {} as any,
    {} as any,
  );

  it('tracks by req.user.userId when present', async () => {
    const tracker = await (guard as any).getTracker({
      user: { userId: 'user-123' },
      ip: '127.0.0.1',
    });
    expect(tracker).toBe('user-123');
  });

  it('falls back to req.user.id when userId is absent', async () => {
    const tracker = await (guard as any).getTracker({
      user: { id: 'user-456' },
      ip: '127.0.0.1',
    });
    expect(tracker).toBe('user-456');
  });

  it('falls back to req.ip when user is unauthenticated', async () => {
    const tracker = await (guard as any).getTracker({
      ip: '10.0.0.5',
    });
    expect(tracker).toBe('10.0.0.5');
  });
});
