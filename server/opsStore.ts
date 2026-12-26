import type { OpsTelemetrySnapshot } from '../src/types/domain.ts';

interface RateBucket {
  count: number;
  resetAt: number;
}

export interface RecentWebhookSummary {
  id: string;
  formName: string;
  eventType: string;
  legacyRiskBand: string;
  receivedAt: string;
}

const MAX_RECENT_WEBHOOKS = 25;
const rateBuckets = new Map<string, RateBucket>();

const counters = {
  totalRequests: 0,
  errorResponses: 0,
  aiCoachCalls: 0,
  rateLimitHits: 0,
  webhookEventsReceived: 0,
};

const recentWebhooks: RecentWebhookSummary[] = [];

function hasUpstashConfig(): boolean {
  return Boolean(
    process.env.UPSTASH_REDIS_REST_URL?.trim() &&
      process.env.UPSTASH_REDIS_REST_TOKEN?.trim(),
  );
}

export function getRateLimiterBackend(): 'redis_distributed' | 'in_memory' {
  return hasUpstashConfig() ? 'redis_distributed' : 'in_memory';
}

function pruneExpiredBuckets(now: number): void {
  if (rateBuckets.size < 2000) return;
  for (const [key, bucket] of rateBuckets.entries()) {
    if (now >= bucket.resetAt) {
      rateBuckets.delete(key);
    }
  }
}

function checkInMemoryRateLimit(key: string, limit: number, windowSeconds: number): boolean {
  const now = Date.now();
  pruneExpiredBuckets(now);
  const existing = rateBuckets.get(key);
  if (!existing || now >= existing.resetAt) {
    rateBuckets.set(key, { count: 1, resetAt: now + windowSeconds * 1000 });
    return true;
  }
  if (existing.count >= limit) {
    return false;
  }
  existing.count += 1;
  return true;
}

async function checkUpstashRateLimit(
  key: string,
  limit: number,
  windowSeconds: number,
): Promise<boolean> {
  const baseUrl = process.env.UPSTASH_REDIS_REST_URL!.trim().replace(/\/+$/, '');
  const token = process.env.UPSTASH_REDIS_REST_TOKEN!.trim();
  const safeKey = `fc:rl:${key.replace(/[^a-zA-Z0-9:_\-.]/g, '_')}`;
  const response = await fetch(`${baseUrl}/pipeline`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify([
      ['INCR', safeKey],
      ['EXPIRE', safeKey, windowSeconds, 'NX'],
    ]),
    signal: AbortSignal.timeout(2500),
  });

  if (!response.ok) {
    throw new Error(`Upstash REST rate limiter responded with HTTP ${response.status}`);
  }
  const results = (await response.json()) as Array<{ result?: number | string }>;
  const count = Number(results?.[0]?.result ?? 0);
  return Number.isFinite(count) && count <= limit;
}

export async function enforceRateLimit(
  key: string,
  limit: number,
  windowSeconds = 60,
): Promise<boolean> {
  let allowed = true;
  if (hasUpstashConfig()) {
    try {
      allowed = await checkUpstashRateLimit(key, limit, windowSeconds);
    } catch (err) {
      console.warn(
        'Distributed rate limiter unreachable; falling back to in-memory window:',
        err instanceof Error ? err.message : 'unknown error',
      );
      allowed = checkInMemoryRateLimit(key, limit, windowSeconds);
    }
  } else {
    allowed = checkInMemoryRateLimit(key, limit, windowSeconds);
  }

  if (!allowed) {
    counters.rateLimitHits += 1;
  }
  return allowed;
}

export function recordHttpRequest(statusCode: number): void {
  counters.totalRequests += 1;
  if (statusCode >= 400) {
    counters.errorResponses += 1;
  }
}

export function recordAiCoachCall(): void {
  counters.aiCoachCalls += 1;
}

export function recordVerifiedWebhook(entry: RecentWebhookSummary): void {
  counters.webhookEventsReceived += 1;
  recentWebhooks.unshift(entry);
  if (recentWebhooks.length > MAX_RECENT_WEBHOOKS) {
    recentWebhooks.length = MAX_RECENT_WEBHOOKS;
  }
}

export function buildOpsTelemetrySnapshot(): OpsTelemetrySnapshot {
  const mem = process.memoryUsage();
  return {
    ok: true,
    uptimeSeconds: Math.floor(process.uptime()),
    nodeVersion: process.version,
    memoryRssMb: Math.round((mem.rss / (1024 * 1024)) * 10) / 10,
    memoryHeapUsedMb: Math.round((mem.heapUsed / (1024 * 1024)) * 10) / 10,
    rateLimiterBackend: getRateLimiterBackend(),
    tallyWebhookConfigured: Boolean(process.env.TALLY_WEBHOOK_SECRET?.trim()),
    geminiConfigured: Boolean(process.env.GEMINI_API_KEY?.trim()),
    totalRequests: counters.totalRequests,
    errorResponses: counters.errorResponses,
    aiCoachCalls: counters.aiCoachCalls,
    rateLimitHits: counters.rateLimitHits,
    webhookEventsReceived: counters.webhookEventsReceived,
    recentWebhooks: [...recentWebhooks],
    timestamp: new Date().toISOString(),
  };
}
