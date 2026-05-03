import axios from 'axios';
import { buildMtlsAgent } from './http.js';

export interface TaskPayload {
  project: string;
  task_name: string;
  overview: string;
  team_members: string[];
  priority?: string;
  status?: string;
  parent_task?: string | null;
  start_date?: string | null;
  due_date?: string | null;
}

export interface TaskResponse {
  task_id: number;
  task_url: string;
  project: string;
  created_by: string;
}

export class PmApiError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    public readonly data: unknown,
  ) {
    super(`PM API ${status}: ${code}`);
  }
}

export async function createTask(payload: TaskPayload): Promise<TaskResponse> {
  const pmApiUrl = process.env.PM_API_URL;
  if (!pmApiUrl) throw new Error('PM_API_URL env var is not set');

  const userEmail = process.env.USER_EMAIL;
  if (!userEmail) throw new Error('USER_EMAIL env var is not set');

  // userEmail is used only to load the matching .p12 cert — it is NOT sent in the body.
  // The Laravel side derives identity from the certificate CN, not from the request body.
  const agent = buildMtlsAgent(userEmail);

  process.stderr.write(`[mcp-pm] → POST ${pmApiUrl}/api/mcp/tasks { project: ${JSON.stringify(payload.project)}, task_name: ${JSON.stringify(payload.task_name)} }\n`);

  try {
    const { data } = await axios.post<TaskResponse>(
      `${pmApiUrl}/api/mcp/tasks`,
      payload,
      {
        ...(agent ? { httpsAgent: agent } : {}),
        headers: { 'Content-Type': 'application/json' },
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
