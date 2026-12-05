import os from 'os';
import { getStorage } from '@/app/lib/memory';
import { strategyManager } from '@/app/lib/strategy/manager';

type Percentiles = {
  p50: number;
  p90: number;
  p95: number;
  p99: number;
};

function percentile(sortedValues: number[], p: number): number {
  if (sortedValues.length === 0) return 0;
  const rank = (p / 100) * (sortedValues.length - 1);
  const lower = Math.floor(rank);
  const upper = Math.ceil(rank);
  if (lower === upper) return sortedValues[lower];
  const weight = rank - lower;
  return sortedValues[lower] * (1 - weight) + sortedValues[upper] * weight;
}

function buildPercentiles(values: number[]): Percentiles {
  const sorted = [...values].sort((a, b) => a - b);
  return {
    p50: Math.round(percentile(sorted, 50)),
    p90: Math.round(percentile(sorted, 90)),
    p95: Math.round(percentile(sorted, 95)),
    p99: Math.round(percentile(sorted, 99)),
  };
}

export async function getPerformanceSnapshot(hours: number): Promise<{
  windowHours: number;
  generatedAt: string;
  llmLatencyMs: Percentiles;
  retrievalLatencyMs: Percentiles;
  throughputPerHour: Array<{ hour: string; requests: number; messages: number }>;
  process: {
    rssMb: number;
    heapUsedMb: number;
    loadAvg1m: number;
    cpuCount: number;
    uptimeSec: number;
  };
}> {
  const storage = getStorage();
  const db = storage.getDatabase();
  const normalizedHours = Math.max(1, Math.min(168, hours));
  const sinceIso = new Date(Date.now() - normalizedHours * 60 * 60 * 1000).toISOString();

  // R1-23: outcomes are written to strategy_analytics.db, so speed is read from there.
  const answerRows = strategyManager.getAnswerOutcomesSince(sinceIso);
  const llmRows = answerRows
    .filter(row => row.response_time_ms !== null)
    .map(row => ({ value: row.response_time_ms as number }));
  const hourOf = (iso: string) => `${iso.slice(0, 13)}:00:00Z`;
  const requestCounts = new Map<string, number>();
  for (const row of answerRows) {
    const hour = hourOf(row.created_at);
    requestCounts.set(hour, (requestCounts.get(hour) ?? 0) + 1);
  }

  const retrievalRows = db.prepare(`
    SELECT latency_total_ms as value
    FROM retrieval_metrics
    WHERE created_at >= ?
  `).all(sinceIso) as Array<{ value: number }>;

  const messageRows = db.prepare(`
    SELECT strftime('%Y-%m-%dT%H:00:00Z', created_at) AS hour_bucket,
           COUNT(*) AS message_count
    FROM messages
    WHERE created_at >= ?
    GROUP BY hour_bucket
  `).all(sinceIso) as Array<{ hour_bucket: string; message_count: number }>;
  const messageCounts = new Map(messageRows.map(row => [row.hour_bucket, row.message_count]));
  const throughputRows = Array.from(new Set([...messageCounts.keys(), ...requestCounts.keys()]))
    .sort()
    .map(hour => ({
      hour_bucket: hour,
      request_count: requestCounts.get(hour) ?? 0,
      message_count: messageCounts.get(hour) ?? 0,
    }));

  const processMemory = process.memoryUsage();
  return {
    windowHours: normalizedHours,
    generatedAt: new Date().toISOString(),
    llmLatencyMs: buildPercentiles(llmRows.map(row => row.value).filter(value => Number.isFinite(value))),
    retrievalLatencyMs: buildPercentiles(
      retrievalRows.map(row => row.value).filter(value => Number.isFinite(value))
    ),
    throughputPerHour: throughputRows.map(row => ({
      hour: row.hour_bucket,
      requests: row.request_count,
      messages: row.message_count,
    })),
    process: {
      rssMb: Math.round(processMemory.rss / 1024 / 1024),
      heapUsedMb: Math.round(processMemory.heapUsed / 1024 / 1024),
      loadAvg1m: os.loadavg()[0] || 0,
      cpuCount: os.cpus().length,
      uptimeSec: process.uptime(),
    },
  };
}
