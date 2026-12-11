// app/api/memory/metrics/route.ts
// API endpoint for retrieval metrics (Phase 1: Baseline Audit)

import { requireUser } from '@/app/lib/auth/guard';
import { NextRequest, NextResponse } from 'next/server';
import { getMetricsSummary, getDailyMetrics, cleanupOldMetrics } from '@/app/lib/memory/metrics';
import { getMemoryConfig } from '@/app/lib/memory/config';
import { getStorage, initializeStorage } from '@/app/lib/memory';
import { resolveMemoryPreferences } from '@/app/lib/memory/preferences';
import { readJsonBody } from '@/app/lib/http/body';
import { metricsActionRequest } from '@/app/lib/http/schemas';

export const runtime = 'nodejs';

/**
 * GET /api/memory/metrics
 * Returns retrieval metrics summary
 *
 * Query params:
 * - days: number of days to include (default: 7)
 * - type: 'summary' | 'daily' | 'config' (default: 'summary')
 */
export async function GET(req: NextRequest) {
  const auth = await requireUser(req, { roles: ['clinician'] });
  if (!auth.ok) return auth.response;
  try {
    const { searchParams } = new URL(req.url);
    const type = searchParams.get('type') || 'summary';
    const days = parseInt(searchParams.get('days') || '7', 10);

    if (type === 'config') {
      // Return current memory configuration, with the saved settings applied
      await initializeStorage();
      const saved = resolveMemoryPreferences(getStorage());
      return NextResponse.json({
        config: {
          ...getMemoryConfig(),
          ragHybrid: saved.rag_hybrid,
          ragChunking: saved.rag_chunking,
          ragTokenBudget: saved.rag_token_budget,
          ragSummaryFrequency: saved.rag_summary_frequency,
        },
      });
    }

    if (type === 'daily') {
      // Return daily metrics for visualization
      const dailyMetrics = await getDailyMetrics(days);
      return NextResponse.json({
        type: 'daily',
        days,
        metrics: dailyMetrics
      });
    }

    // Default: return summary
    const startDate = new Date();
    startDate.setDate(startDate.getDate() - days);
    const endDate = new Date();

    const summary = await getMetricsSummary(startDate, endDate);

    return NextResponse.json({
      type: 'summary',
      period: {
        startDate: startDate.toISOString(),
        endDate: endDate.toISOString(),
        days,
      },
      summary,
    });
  } catch (error) {
    console.error('[API] Error fetching metrics:', error);
    return NextResponse.json(
      { error: 'Failed to fetch metrics', details: (error as Error).message },
      { status: 500 }
    );
  }
}

/**
 * POST /api/memory/metrics/cleanup
 * Cleanup old metrics based on retention policy
 */
export async function POST(req: NextRequest) {
  const auth = await requireUser(req, { roles: ['clinician'] });
  if (!auth.ok) return auth.response;
  try {
    const parsed = await readJsonBody(req, metricsActionRequest);
    if (!parsed.ok) return parsed.response;

    // `cleanup` is the only action the schema allows.
    const deleted = await cleanupOldMetrics();
    return NextResponse.json({
      success: true,
      deletedCount: deleted,
    });
  } catch (error) {
    console.error('[API] Error in metrics action:', error);
    return NextResponse.json(
      { error: 'Failed to execute action', details: (error as Error).message },
      { status: 500 }
    );
  }
}
