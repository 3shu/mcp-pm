import { z } from 'zod';
import { getProjectInsights } from '../pm-client/insights.js';
import type { InsightsPayload, MetricKey } from '../pm-client/insights.js';
import { PmApiError } from '../pm-client/tasks.js';

// Reused from create-task.ts — kept inline to stay self-contained.
const MAX_INLINE_OPTIONS = 4;

function numberedOptions<T>(
  items: T[],
  label: (item: T) => string,
): string[] {
  const shown = items.slice(0, MAX_INLINE_OPTIONS);
  const lines = shown.map((item, i) => `  ${i + 1}. ${label(item)}`);
  if (items.length > MAX_INLINE_OPTIONS)
    lines.push(`  ${shown.length + 1}. Other (type the exact name)`);
  return lines;
}

export const getProjectInsightsShape = {
  project: z
    .string()
    .optional()
    .describe(
      'Project name to scope the report to a single project (partial match, case-insensitive). ' +
      'Omit to get a summary across all projects the current user can access.',
    ),

  team_member: z
    .string()
    .optional()
    .describe(
      'First name of a team member to scope the report to their tasks only. ' +
      'Use when the user asks about a specific developer — e.g. "how many blocked tasks does Jorge have?"',
    ),

  period: z
    .enum(['this_week', 'last_week', 'this_month', 'last_month', 'custom'])
    .optional()
    .default('this_month')
    .describe(
      'Time window for all metrics in this report.\n' +
      '  "this_week"   — Monday of the current week through today\n' +
      '  "last_week"   — the previous full Mon–Sun week\n' +
      '  "this_month"  — 1st of the current month through today (default)\n' +
      '  "last_month"  — the previous full calendar month\n' +
      '  "custom"      — use the from/to fields to set an explicit range',
    ),

  from: z
    .string()
    .optional()
    .describe(
      'Start date in ISO 8601 format (YYYY-MM-DD). ' +
      'Only used when period = "custom". Both from and to are required together.',
    ),

  to: z
    .string()
    .optional()
    .describe(
      'End date in ISO 8601 format (YYYY-MM-DD). ' +
      'Only used when period = "custom". Both from and to are required together.',
    ),

  metrics: z
    .array(
      z.enum(['critical_bugs', 'tech_debt', 'velocity_trend', 'blocked_by_member']),
    )
    .optional()
    .describe(
      'Which metrics to include. Omit to return all four. Each metric targets a distinct question:\n' +
      '  "critical_bugs"     — Count of open critical-priority bug tasks, broken down by project and assignee. ' +
                              'Use to answer: "Which team has the most critical bugs right now?"\n' +
      '  "tech_debt"         — Ratio of bugs + chores created versus features completed, trended vs the prior period. ' +
                              'A rising ratio means more defects and maintenance work relative to output. ' +
                              'Use to answer: "Which project is accumulating technical debt?"\n' +
      '  "velocity_trend"    — Tasks completed this period vs the equivalent prior period, with % change and direction. ' +
                              'Use to answer: "Are we closing tasks faster or slower than last month?"\n' +
      '  "blocked_by_member" — Count of currently blocked tasks per team member, with the projects affected. ' +
                              'Use to answer: "Which developer has the most blocked tasks?"',
    ),
} as const;

type GetProjectInsightsArgs = z.infer<z.ZodObject<typeof getProjectInsightsShape>>;

function formatInsightsError(err: PmApiError): string {
  const d = err.data as any;

  switch (d?.error) {
    case 'project_not_found':
      return (
        `Project not found: ${d.message}\n` +
        `Please provide the exact project name and try again.`
      );

    case 'ambiguous_project': {
      const lines = numberedOptions(
        d.matches as { id: number; name: string }[],
        (m) => m.name,
      );
      return (
        `${d.message}\n\n${lines.join('\n')}\n\n` +
        `Reply with the number or type the exact name.`
      );
    }

    case 'member_not_found':
      return (
        `Team member not found: ${d.message}\n` +
        `Please check the spelling and try again.`
      );

    default:
      return `PM API error ${err.status}: ${JSON.stringify(err.data, null, 2)}`;
  }
}

export async function handleGetProjectInsights(args: GetProjectInsightsArgs) {
  const userEmail = process.env.USER_EMAIL;
  if (!userEmail) {
    return {
      content: [{
        type: 'text' as const,
        text: JSON.stringify({ success: false, error: 'USER_EMAIL env var is not set' }),
      }],
      isError: true,
    };
  }

  if (args.period === 'custom' && (!args.from || !args.to)) {
    return {
      content: [{
        type: 'text' as const,
        text: 'When period is "custom", both from and to dates are required (YYYY-MM-DD).',
      }],
      isError: true,
    };
  }

  try {
    const payload: InsightsPayload = {
      user_email: userEmail,
      period: args.period ?? 'this_month',
      ...(args.project && { project: args.project }),
      ...(args.team_member && { team_member: args.team_member }),
      ...(args.from && { from: args.from }),
      ...(args.to && { to: args.to }),
      ...(args.metrics?.length && { metrics: args.metrics as MetricKey[] }),
    };

    const insights = await getProjectInsights(payload);

    return {
      content: [{
        type: 'text' as const,
        text: JSON.stringify(insights, null, 2),
      }],
    };
  } catch (err) {
    if (err instanceof PmApiError) {
      return {
        content: [{
          type: 'text' as const,
          text: formatInsightsError(err),
        }],
      };
    }

    const message = err instanceof Error ? err.message : String(err);
    return {
      content: [{
        type: 'text' as const,
        text: JSON.stringify({ success: false, error: message }, null, 2),
      }],
      isError: true,
    };
  }
}
