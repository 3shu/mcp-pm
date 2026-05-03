import axios from 'axios';
import { buildMtlsAgent } from './http.js';
import { PmApiError } from './tasks.js';

export type MetricKey = 'critical_bugs' | 'tech_debt' | 'velocity_trend' | 'blocked_by_member';

export interface InsightsPayload {
  user_email: string;
  project?: string;
  team_member?: string;
  period: string;
  from?: string;
  to?: string;
  metrics?: MetricKey[];
}

export interface CriticalBugEntry {
  project: string;
  assignee: string;
  open_count: number;
}

export interface TechDebtEntry {
  project: string;
  bugs_created: number;
  chores_created: number;
  features_completed: number;
  /** (bugs + chores) / max(features_completed, 1) — higher = more debt accumulation */
  debt_ratio: number;
  trend: 'rising' | 'stable' | 'improving';
}

export interface VelocityEntry {
  project: string;
  completed_this_period: number;
  completed_prior_period: number;
  change_pct: number;
  trend: 'faster' | 'same' | 'slower';
}

export interface BlockedByMemberEntry {
  member: string;
  blocked_count: number;
  projects: string[];
}

export interface InsightsResponse {
  period: {
    label: string;
    from: string;
    to: string;
  };
  project?: string;
  team_member?: string;
  metrics: {
    critical_bugs?: {
      total: number;
      breakdown: CriticalBugEntry[];
    };
    tech_debt?: {
      summary: string;
      breakdown: TechDebtEntry[];
    };
    velocity_trend?: {
      summary: string;
      breakdown: VelocityEntry[];
    };
    blocked_by_member?: {
      total_blocked: number;
      breakdown: BlockedByMemberEntry[];
    };
  };
}

export async function getProjectInsights(
  payload: InsightsPayload,
): Promise<InsightsResponse> {
  const pmApiUrl = process.env.PM_API_URL;
  if (!pmApiUrl) throw new Error('PM_API_URL env var is not set');

  const agent = buildMtlsAgent(payload.user_email);

  const params: Record<string, unknown> = {
    user_email: payload.user_email,
    period: payload.period,
  };
  if (payload.project) params.project = payload.project;
  if (payload.team_member) params.team_member = payload.team_member;
  if (payload.from) params.from = payload.from;
  if (payload.to) params.to = payload.to;
  if (payload.metrics?.length) params.metrics = payload.metrics;

  process.stderr.write(
    `[mcp-pm] → GET ${pmApiUrl}/api/projects/insights params: ${JSON.stringify(params)}\n`,
  );

  try {
    const { data } = await axios.get<InsightsResponse>(
      `${pmApiUrl}/api/mcp/projects/insights`,
      {
        params,
        ...(agent ? { httpsAgent: agent } : {}),
        headers: { Accept: 'application/json' },
        maxRedirects: 0,
      },
    );

    return data;
  } catch (err) {
    if (axios.isAxiosError(err) && err.response) {
      const { status, data } = err.response;
      const code = (data as any)?.error ?? 'unknown';
      throw new PmApiError(status, code, data);
    }
    throw err;
  }
}
