import { Injectable } from '@nestjs/common';
import { ThrottlerGuard } from '@nestjs/throttler';

export function createUserThrottleOptions(envVar: string, defaultLimit: number) {
  return {
    default: {
      limit: () => {
        const parsed = Number(process.env[envVar]);
        return Number.isFinite(parsed) && parsed > 0 ? parsed : defaultLimit;
      },
      ttl: () => {
        const parsed = Number(process.env.THROTTLE_TTL_MS);
        return Number.isFinite(parsed) && parsed > 0 ? parsed : 86_400_000;
      },
    },
  };
}

@Injectable()
export class UserThrottlerGuard extends ThrottlerGuard {
  protected async getTracker(req: Record<string, any>): Promise<string> {
    return req.user?.userId || req.user?.id || req.ip || 'anonymous';
  }
}
