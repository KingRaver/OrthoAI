'use client';
import { useState, useEffect } from 'react';

interface ThemeAnalytics {
  theme: string;
  occurrences: number;
  avgQuality: number;
  topModel: string;
}

interface ParameterAnalytics {
  theme: string;
  avgTemperature: number;
  avgQuality: number;
  sampleSize: number;
}

interface QualityAnalytics {
  model: string;
  avgQuality: number;
  sampleCount: number;
  successRate: number;
}

interface StrategyAnalytics {
  strategy: string;
  totalDecisions: number;
  voteCount?: number;
  averageQuality: number | null; // null = no votes yet
  userSatisfaction: number | null;
  successRate: number | null;
  feedbackBreakdown?: {
    positive: number;
    negative: number;
    neutral: number;
    total: number;
    satisfactionTrend: number[];
  };
}

interface ModeAnalytics {
  mode: string;
  totalInteractions: number;
  voteCount?: number;
  averageQuality: number | null; // null = no votes yet
  userSatisfaction: number | null;
  successRate: number | null;
  feedbackBreakdown: {
    positive: number;
    negative: number;
    neutral: number;
    total: number;
    satisfactionTrend: number[];
  };
}

interface AnalyticsData {
  themes?: ThemeAnalytics[];
  parameters?: ParameterAnalytics[];
  quality?: QualityAnalytics[];
  strategies?: StrategyAnalytics[];
  modes?: ModeAnalytics[];
  performance?: {
    windowHours: number;
    llmLatencyMs: { p50: number; p90: number; p95: number; p99: number };
    retrievalLatencyMs: { p50: number; p90: number; p95: number; p99: number };
    throughputPerHour: Array<{ hour: string; requests: number; messages: number }>;
    process: {
      rssMb: number;
      heapUsedMb: number;
      loadAvg1m: number;
      uptimeSec: number;
    };
  };
}

// R1-25: a score is shown only when a vote backs it.
const NO_VOTES_LABEL = 'No votes yet';
const formatScore = (value: number | null | undefined): string =>
  typeof value === 'number' ? `${(value * 100).toFixed(0)}%` : NO_VOTES_LABEL;
const scoreClass = (value: number | null | undefined, color: string): string =>
  typeof value === 'number' ? `text-lg font-bold ${color}` : 'text-sm font-medium text-slate-400';

export default function LearningDashboard() {
  const [data, setData] = useState<AnalyticsData>({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  type TabId = 'themes' | 'parameters' | 'quality' | 'strategies' | 'modes' | 'performance';
  const [activeTab, setActiveTab] = useState<TabId>('themes');

  const requestAnalytics = () =>
    fetch('/api/analytics?type=all')
      .then(response => response.json())
      .then(result => {
        if (result.success) {
          setData(result.data);
        } else {
          setError('Failed to load analytics');
        }
      })
      .catch(err => {
        setError('Error fetching analytics');
        console.error(err);
      })
      .finally(() => setLoading(false));

  const fetchAnalytics = () => {
    setLoading(true);
    return requestAnalytics();
  };

  useEffect(() => {
    // Initial state is already loading
    void requestAnalytics();
  }, []);

  if (loading) {
    return (
      <div className="flex items-center justify-center p-12">
        <div className="text-slate-500 text-sm">Loading analytics...</div>
      </div>
    );
  }

  if (error) {
    return (
      <div className="flex items-center justify-center p-12">
        <div className="text-red-500 text-sm">{error}</div>
      </div>
    );
  }

  const activeStrategies = (data.strategies ?? []).filter(strategy => strategy.totalDecisions > 0);

  return (
    <div className="bg-white rounded-2xl shadow-xl border-2 border-slate-200 overflow-hidden">
      {/* Header */}
      <div className="bg-linear-to-r from-teal to-cyan-light p-6">
        <h2 className="text-2xl font-bold text-white">Continuous Learning Dashboard</h2>
        <p className="text-cyan-50 text-sm mt-1">Real-time adaptation metrics and performance insights</p>
      </div>

      {/* Tabs */}
      <div className="flex border-b border-slate-200 bg-slate-50">
        {([
          { id: 'themes', label: 'Theme Patterns', count: data.themes?.length || 0 },
          { id: 'parameters', label: 'Parameter Tuning', count: data.parameters?.length || 0 },
          { id: 'quality', label: 'Quality Prediction', count: data.quality?.length || 0 },
          { id: 'strategies', label: 'Strategy Performance', count: activeStrategies.length },
          { id: 'modes', label: 'Mode Performance', count: data.modes?.length || 0 },
          { id: 'performance', label: 'System Performance', count: data.performance ? 1 : 0 }
        ] as Array<{ id: TabId; label: string; count: number }>).map(tab => (
          <button
            key={tab.id}
            onClick={() => setActiveTab(tab.id)}
            className={`flex-1 px-6 py-4 text-sm font-medium transition-all ${
              activeTab === tab.id
                ? 'text-teal border-b-2 border-teal bg-white'
                : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100'
            }`}
          >
            {tab.label}
            <span className="ml-2 px-2 py-0.5 rounded-full bg-slate-200 text-xs">
              {tab.count}
            </span>
          </button>
        ))}
      </div>

      {/* Content */}
      <div className="p-6">
        {activeTab === 'themes' && (
          <div className="space-y-4">
            <h3 className="text-lg font-bold text-slate-900 mb-4">Conversation Theme Recognition</h3>
            {data.themes && data.themes.length > 0 ? (
              <div className="grid gap-3">
                {data.themes.map((theme, i) => (
                  <div key={i} className="flex items-center justify-between p-4 bg-slate-50 rounded-lg border border-slate-200">
                    <div className="flex-1">
                      <div className="font-semibold text-slate-900 capitalize">{theme.theme}</div>
                      <div className="text-xs text-slate-500 mt-1">
                        {theme.occurrences} occurrences • Best model: {theme.topModel.split(':')[0]}
                      </div>
                    </div>
                    <div className="text-right">
                      <div className="text-2xl font-bold text-teal">
                        {(theme.avgQuality * 100).toFixed(0)}%
                      </div>
                      <div className="text-xs text-slate-500">Avg Quality</div>
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <div className="text-center text-slate-400 py-8">
                No theme data yet. Patterns will appear as the system learns from interactions.
              </div>
            )}
          </div>
        )}

        {activeTab === 'parameters' && (
          <div className="space-y-4">
            <h3 className="text-lg font-bold text-slate-900 mb-4">Dynamic Parameter Optimization</h3>
            {data.parameters && data.parameters.length > 0 ? (
              <div className="grid gap-3">
                {data.parameters.map((param, i) => (
                  <div key={i} className="p-4 bg-slate-50 rounded-lg border border-slate-200">
                    <div className="flex items-center justify-between mb-2">
                      <div className="font-semibold text-slate-900 capitalize">{param.theme}</div>
                      <div className="text-xs text-slate-500">{param.sampleSize} samples</div>
                    </div>
                    <div className="grid grid-cols-2 gap-4 mt-3">
                      <div>
                        <div className="text-xs text-slate-500">Optimal Temperature</div>
                        <div className="text-lg font-bold text-teal">{param.avgTemperature.toFixed(2)}</div>
                      </div>
                      <div>
                        <div className="text-xs text-slate-500">Avg Quality</div>
                        <div className="text-lg font-bold text-cyan-light">
                          {(param.avgQuality * 100).toFixed(0)}%
                        </div>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <div className="text-center text-slate-400 py-8">
                No parameter data yet. The system learns optimal settings from your feedback.
              </div>
            )}
          </div>
        )}

        {activeTab === 'quality' && (
          <div className="space-y-4">
            <h3 className="text-lg font-bold text-slate-900 mb-4">Model Quality Predictions</h3>
            {data.quality && data.quality.length > 0 ? (
              <div className="grid gap-3">
                {data.quality.map((qual, i) => (
                  <div key={i} className="p-4 bg-slate-50 rounded-lg border border-slate-200">
                    <div className="flex items-center justify-between mb-3">
                      <div className="font-semibold text-slate-900">{qual.model.split(':')[0]}</div>
                      <div className="text-xs text-slate-500">{qual.sampleCount} predictions</div>
                    </div>
                    <div className="grid grid-cols-2 gap-4">
                      <div>
                        <div className="text-xs text-slate-500">Avg Quality</div>
                        <div className="text-2xl font-bold text-teal">
                          {(qual.avgQuality * 100).toFixed(0)}%
                        </div>
                      </div>
                      <div>
                        <div className="text-xs text-slate-500">Success Rate</div>
                        <div className="text-2xl font-bold text-cyan-light">
                          {(qual.successRate * 100).toFixed(0)}%
                        </div>
                      </div>
                    </div>
                    {/* Quality bar */}
                    <div className="mt-3 h-2 bg-slate-200 rounded-full overflow-hidden">
                      <div
                        className="h-full bg-linear-to-r from-teal to-cyan-light"
                        style={{ width: `${qual.avgQuality * 100}%` }}
                      />
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <div className="text-center text-slate-400 py-8">
                No quality data yet. Predictions improve as you provide feedback.
              </div>
            )}
          </div>
        )}

        {activeTab === 'strategies' && (
          <div className="space-y-4">
            <h3 className="text-lg font-bold text-slate-900 mb-4">Strategy Performance Comparison</h3>
            {/* R1-26: filter first, then decide whether there is anything to show */}
            {activeStrategies.length > 0 ? (
              <div className="grid gap-3">
                {activeStrategies
                  .map((strat, i) => (
                    <div key={i} className="p-4 bg-slate-50 rounded-lg border border-slate-200">
                      <div className="flex items-center justify-between mb-3">
                        <div className="font-semibold text-slate-900 capitalize">{strat.strategy}</div>
                        <div className="text-xs text-slate-500">{strat.totalDecisions} decisions</div>
                      </div>
                      <div className="grid grid-cols-3 gap-4 mb-3">
                        <div>
                          <div className="text-xs text-slate-500">Quality</div>
                          <div className={scoreClass(strat.averageQuality, 'text-teal')}>
                            {formatScore(strat.averageQuality)}
                          </div>
                        </div>
                        <div>
                          <div className="text-xs text-slate-500">Success</div>
                          <div className={scoreClass(strat.successRate, 'text-cyan-light')}>
                            {formatScore(strat.successRate)}
                          </div>
                        </div>
                        <div>
                          <div className="text-xs text-slate-500">Satisfaction</div>
                          <div className={scoreClass(strat.userSatisfaction, 'text-yellow')}>
                            {formatScore(strat.userSatisfaction)}
                          </div>
                        </div>
                      </div>

                      {/* Feedback Breakdown */}
                      {strat.feedbackBreakdown && strat.feedbackBreakdown.total > 0 && (
                        <div className="mt-4 pt-3 border-t border-slate-200">
                          <div className="text-xs font-semibold text-slate-700 mb-2">User Feedback</div>
                          <div className="flex gap-2 mb-2">
                            <div className="flex-1 text-center">
                              <div className="text-lg font-bold text-green-600">
                                {strat.feedbackBreakdown.positive}
                              </div>
                              <div className="text-xs text-slate-500">👍 Helpful</div>
                            </div>
                            <div className="flex-1 text-center">
                              <div className="text-lg font-bold text-red-600">
                                {strat.feedbackBreakdown.negative}
                              </div>
                              <div className="text-xs text-slate-500">👎 Not Helpful</div>
                            </div>
                            <div className="flex-1 text-center">
                              <div className="text-lg font-bold text-slate-400">
                                {strat.feedbackBreakdown.neutral}
                              </div>
                              <div className="text-xs text-slate-500">No Feedback</div>
                            </div>
                          </div>

                          {/* Satisfaction Trend Mini Chart */}
                          {strat.feedbackBreakdown.satisfactionTrend.length > 0 && (
                            <div className="mt-3">
                              <div className="text-xs text-slate-500 mb-1">Last 10 Responses</div>
                              <div className="flex gap-1 h-6">
                                {strat.feedbackBreakdown.satisfactionTrend.map((score, idx) => (
                                  <div
                                    key={idx}
                                    className="flex-1 rounded-sm transition-all"
                                    style={{
                                      backgroundColor:
                                        score >= 0.9 ? '#10b981' :  // green
                                        score <= 0.2 ? '#ef4444' :  // red
                                        '#94a3b8',  // slate
                                      opacity: 0.6 + (score * 0.4)
                                    }}
                                    title={`${(score * 100).toFixed(0)}%`}
                                  />
                                ))}
                              </div>
                              <div className="flex justify-between text-xs text-slate-400 mt-1">
                                <span>Older</span>
                                <span>Recent</span>
                              </div>
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  ))}
              </div>
            ) : (
              <div className="text-center text-slate-400 py-8">
                No strategy data yet. It appears after the combined workflow answers a question.
              </div>
            )}
          </div>
        )}

        {activeTab === 'modes' && (
          <div className="space-y-4">
            <h3 className="text-lg font-bold text-slate-900 mb-4">Interaction Mode Performance</h3>
            <p className="text-sm text-slate-600 mb-4">
              Track how well each mode (Auto, Clinical Consult, Treatment Decision, Surgical Planning, Complications/Risk, Imaging Dx, Rehab/RTP, Evidence Brief) performs based on your feedback.
            </p>
            {data.modes && data.modes.length > 0 ? (
              <div className="grid gap-3">
                {data.modes.map((mode, i) => {
                  const modeNames: Record<string, string> = {
                    'auto': '🤖 Auto Mode',
                    'clinical-consult': '🩺 Clinical Consult',
                    'treatment-decision': '🎯 Treatment Decision',
                    'surgical-planning': '🧰 Surgical Planning',
                    'complications-risk': '⚠️ Complications & Risk',
                    'imaging-dx': '🧠 Imaging Dx',
                    'rehab-rtp': '🏃 Rehab / RTP',
                    'evidence-brief': '📌 Evidence Brief'
                  };
                  const modeName = modeNames[mode.mode] || mode.mode;

                  return (
                    <div key={i} className="p-4 bg-slate-50 rounded-lg border border-slate-200">
                      <div className="flex items-center justify-between mb-3">
                        <div className="font-semibold text-slate-900">{modeName}</div>
                        <div className="text-xs text-slate-500">{mode.totalInteractions} interactions</div>
                      </div>
                      <div className="grid grid-cols-3 gap-4 mb-3">
                        <div>
                          <div className="text-xs text-slate-500">Quality</div>
                          <div className={scoreClass(mode.averageQuality, 'text-teal')}>
                            {formatScore(mode.averageQuality)}
                          </div>
                        </div>
                        <div>
                          <div className="text-xs text-slate-500">Success</div>
                          <div className={scoreClass(mode.successRate, 'text-cyan-light')}>
                            {formatScore(mode.successRate)}
                          </div>
                        </div>
                        <div>
                          <div className="text-xs text-slate-500">Satisfaction</div>
                          <div className={scoreClass(mode.userSatisfaction, 'text-yellow')}>
                            {formatScore(mode.userSatisfaction)}
                          </div>
                        </div>
                      </div>

                      {/* Feedback Breakdown */}
                      {mode.feedbackBreakdown && mode.feedbackBreakdown.total > 0 && (
                        <div className="mt-4 pt-3 border-t border-slate-200">
                          <div className="text-xs font-semibold text-slate-700 mb-2">User Feedback</div>
                          <div className="flex gap-2 mb-2">
                            <div className="flex-1 text-center">
                              <div className="text-lg font-bold text-green-600">
                                {mode.feedbackBreakdown.positive}
                              </div>
                              <div className="text-xs text-slate-500">👍 Helpful</div>
                            </div>
                            <div className="flex-1 text-center">
                              <div className="text-lg font-bold text-red-600">
                                {mode.feedbackBreakdown.negative}
                              </div>
                              <div className="text-xs text-slate-500">👎 Not Helpful</div>
                            </div>
                            <div className="flex-1 text-center">
                              <div className="text-lg font-bold text-slate-400">
                                {mode.feedbackBreakdown.neutral}
                              </div>
                              <div className="text-xs text-slate-500">No Feedback</div>
                            </div>
                          </div>

                          {/* Satisfaction Trend Mini Chart */}
                          {mode.feedbackBreakdown.satisfactionTrend.length > 0 && (
                            <div className="mt-3">
                              <div className="text-xs text-slate-500 mb-1">Last 10 Interactions</div>
                              <div className="flex gap-1 h-6">
                                {mode.feedbackBreakdown.satisfactionTrend.map((score, idx) => (
                                  <div
                                    key={idx}
                                    className="flex-1 rounded-sm transition-all"
                                    style={{
                                      backgroundColor:
                                        score >= 0.9 ? '#10b981' :
                                        score <= 0.2 ? '#ef4444' :
                                        '#94a3b8',
                                      opacity: 0.6 + (score * 0.4)
                                    }}
                                    title={`${(score * 100).toFixed(0)}%`}
                                  />
                                ))}
                              </div>
                              <div className="flex justify-between text-xs text-slate-400 mt-1">
                                <span>Older</span>
                                <span>Recent</span>
                              </div>
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            ) : (
              <div className="text-center text-slate-400 py-8">
                No mode data yet. Start using Auto or any OrthoAI clinical mode to see performance metrics.
              </div>
            )}
          </div>
        )}

        {activeTab === 'performance' && (
          <div className="space-y-4">
            <h3 className="text-lg font-bold text-slate-900 mb-4">Latency Percentiles & Throughput</h3>
            {data.performance ? (
              <div className="space-y-4">
                <div className="grid grid-cols-2 gap-4">
                  <div className="p-4 bg-slate-50 rounded-lg border border-slate-200">
                    <div className="text-xs text-slate-500 mb-2">LLM Latency (ms)</div>
                    <div className="text-sm text-slate-700">P50 {data.performance.llmLatencyMs.p50} • P95 {data.performance.llmLatencyMs.p95} • P99 {data.performance.llmLatencyMs.p99}</div>
                  </div>
                  <div className="p-4 bg-slate-50 rounded-lg border border-slate-200">
                    <div className="text-xs text-slate-500 mb-2">Retrieval Latency (ms)</div>
                    <div className="text-sm text-slate-700">P50 {data.performance.retrievalLatencyMs.p50} • P95 {data.performance.retrievalLatencyMs.p95} • P99 {data.performance.retrievalLatencyMs.p99}</div>
                  </div>
                </div>

                <div className="p-4 bg-slate-50 rounded-lg border border-slate-200">
                  <div className="text-xs text-slate-500 mb-2">Process Health</div>
                  <div className="text-sm text-slate-700">
                    RSS {data.performance.process.rssMb}MB • Heap {data.performance.process.heapUsedMb}MB • Load {data.performance.process.loadAvg1m.toFixed(2)} • Uptime {Math.round(data.performance.process.uptimeSec / 60)} min
                  </div>
                </div>

                <div className="p-4 bg-slate-50 rounded-lg border border-slate-200">
                  <div className="text-xs text-slate-500 mb-2">Hourly Throughput</div>
                  {data.performance.throughputPerHour.length === 0 ? (
                    <div className="text-sm text-slate-500">No recent throughput data yet.</div>
                  ) : (
                    <div className="space-y-1 max-h-64 overflow-y-auto pr-1">
                      {data.performance.throughputPerHour.slice(-24).map(row => (
                        <div key={row.hour} className="flex items-center justify-between text-xs border-b border-slate-200 py-1">
                          <span className="text-slate-600">{new Date(row.hour).toLocaleString()}</span>
                          <span className="text-slate-800 font-semibold">{row.requests} req • {row.messages} msg</span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            ) : (
              <div className="text-center text-slate-400 py-8">
                No performance telemetry available.
              </div>
            )}
          </div>
        )}
      </div>

      {/* Footer */}
      <div className="bg-slate-50 border-t border-slate-200 px-6 py-4">
        <button
          onClick={fetchAnalytics}
          className="text-sm text-teal hover:text-cyan-light font-medium transition-colors"
        >
          🔄 Refresh Data
        </button>
      </div>
    </div>
  );
}
