import { z } from 'zod';
import { marked } from 'marked';
import DOMPurify from 'isomorphic-dompurify';
import { createTask, PmApiError, type TaskPayload } from '../pm-client/tasks.js';

const ALLOWED_TAGS = [
  'p', 'br', 'strong', 'em', 'u', 's',
  'h2', 'h3', 'h4',
  'ul', 'ol', 'li',
  'a', 'code', 'pre', 'blockquote',
];

function toHtml(text: string): string {
  const raw = /^\s*</.test(text) ? text : marked.parse(text) as string;
  return DOMPurify.sanitize(raw, { ALLOWED_TAGS, ALLOWED_ATTR: ['href', 'target', 'rel'] });
}

// ZodRawShape registered with McpServer.tool() — drives both validation and the JSON Schema
// that MCP clients (e.g. Claude Desktop) present to the LLM.
// user_email is NOT here: injected server-side from the OAuth token (prod) or USER_EMAIL env (dev).
export const createTaskShape = {
  project: z
    .string()
    .describe('Project name or ID in the PM application'),
  task_name: z
    .string()
    .describe('Short title of the task'),
  overview: z
    .string()
    .describe('Full description of the task in HTML format for TinyMCE (use <p>, <strong>, <em>, <ul>, <li>, <h3>, etc. — never Markdown)'),
  team_members: z
    .array(z.string())
    .min(1)
    .describe('First names of the assigned team members as they appear in the PM (e.g. ["Mario", "Jorge"])'),
  priority: z
    .enum(['low', 'medium', 'high'])
    .optional()
    .default('low')
    .describe('Task priority (default: low)'),
  status: z
    .enum(['new', 'in_progress', 'blocked', 'done', 'cancelled'])
    .optional()
    .default('new')
    .describe('Task status (default: new)'),
  parent_task: z
    .string()
    .nullable()
    .optional()
    .describe('Parent task ID, if this is a sub-task'),
  start_date: z
    .string()
    .nullable()
    .optional()
    .describe('Start date in ISO 8601 format (YYYY-MM-DD)'),
  due_date: z
    .string()
    .nullable()
    .optional()
    .describe('Due date in ISO 8601 format (YYYY-MM-DD)'),
} as const;

type CreateTaskArgs = z.infer<z.ZodObject<typeof createTaskShape>>;

const MAX_INLINE_OPTIONS = 4;

function numberedOptions<T>(
  items: T[],
  label: (item: T) => string,
): { lines: string[]; hasMore: boolean } {
  const shown = items.slice(0, MAX_INLINE_OPTIONS);
  const hasMore = items.length > MAX_INLINE_OPTIONS;
  const lines = shown.map((item, i) => `  ${i + 1}. ${label(item)}`);
  if (hasMore) lines.push(`  ${shown.length + 1}. Other (type the exact name)`);
  return { lines, hasMore };
}

function formatPmError(err: PmApiError): string {
  const d = err.data as any;

  switch (d?.error) {
    case 'project_not_found':
      return (
        `Project not found: ${d.message}\n` +
        `Please provide the exact project name and try again.`
      );

    case 'ambiguous_project': {
      const { lines } = numberedOptions(
        d.matches as { id: number; name: string }[],
        (m) => m.name,
      );
      return (
        `${d.message}\n\n${lines.join('\n')}\n\n` +
        `Reply with the number or type the exact name.`
      );
    }

    case 'unresolved_members': {
      const sections: string[] = [];

      if (d.not_found?.names?.length) {
        sections.push(`Not found: ${d.not_found.names.join(', ')}`);
      }

      if (d.ambiguous?.length) {
        for (const a of d.ambiguous) {
          const { lines } = numberedOptions(
            a.matches as { id: number; name: string; lastname: string; email: string }[],
            (m) => `${m.name} ${m.lastname} (${m.email})`,
          );
          sections.push(`"${a.query}" matches multiple users:\n${lines.join('\n')}`);
        }
      }

      return (
        `Some team members could not be resolved:\n\n` +
        sections.join('\n\n') +
        `\n\nReply with the numbers or full names to retry.`
      );
    }

    default:
      return `PM API error ${err.status}: ${JSON.stringify(err.data, null, 2)}`;
  }
}

export async function handleCreateTask(args: CreateTaskArgs) {
  if (!process.env.USER_EMAIL) {
    return {
      content: [{
        type: 'text' as const,
        text: JSON.stringify({ success: false, error: 'USER_EMAIL env var is not set' }),
      }],
      isError: true,
    };
  }

  try {
    const payload: TaskPayload = {
      project: args.project,
      task_name: args.task_name,
      overview: toHtml(args.overview),
      team_members: args.team_members,
      priority: args.priority,
      status: args.status,
      parent_task: args.parent_task ?? null,
      start_date: args.start_date ?? null,
      due_date: args.due_date ?? null,
    };

    const task = await createTask(payload);

    return {
      content: [{
        type: 'text' as const,
        text:
          `Task created successfully.\n\n` +
          `Task: ${args.task_name}\n` +
          `Project: ${task.project}\n` +
          `Created by: ${task.created_by}\n` +
          `URL: ${task.task_url}`,
      }],
    };
  } catch (err) {
    if (err instanceof PmApiError) {
      // Return structured PM errors as plain text so Claude can ask for clarification.
      // These are not fatal — Claude should interpret them and retry with corrected data.
      return {
        content: [{
          type: 'text' as const,
          text: formatPmError(err),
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
