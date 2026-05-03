import { config } from 'dotenv';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

// Load .env relative to this file's location so Claude Desktop (which spawns
// the process from an arbitrary cwd) always finds the right .env.
config({ path: resolve(dirname(fileURLToPath(import.meta.url)), '../../.env') });

import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { createTaskShape, handleCreateTask } from './tools/create-task.js';
import { getProjectInsightsShape, handleGetProjectInsights } from './tools/get-project-insights.js';

function assertRequiredEnv() {
  const always = ['PM_API_URL', 'USER_EMAIL'];
  const prodOnly = ['CERTS_PATH', 'CERTS_PASSPHRASE'];

  const required = process.env.NODE_ENV === 'development'
    ? always
    : [...always, ...prodOnly];

  const missing = required.filter((k) => !process.env[k]);
  if (missing.length > 0) {
    throw new Error(`Missing required env vars: ${missing.join(', ')}`);
  }
}

async function main() {
  assertRequiredEnv();

  const server = new McpServer({
    name: 'mcp-pm',
    version: '1.0.0',
  });

  server.tool(
    'create_task',
    'Create a task in the PM application. ' +
      'Provide project, task_name, overview, and the team_members emails. ' +
      'The creator is identified automatically from the session.',
    createTaskShape,
    handleCreateTask,
  );

  server.tool(
    'get_project_insights',
    'Return health metrics and KPIs for one or all projects: critical bug counts, ' +
      'technical debt accumulation, velocity trends, and blocked-task breakdowns per developer. ' +
      'Use when the user asks about project status, team performance, delivery risk, or bottlenecks — ' +
      'not when they want a list of individual tasks.',
    getProjectInsightsShape,
    handleGetProjectInsights,
  );

  const transport = new StdioServerTransport();
  await server.connect(transport);

  process.stderr.write('[mcp-pm] Server ready (stdio). Listening for MCP messages.\n');
}

main().catch((err) => {
  process.stderr.write(`[mcp-pm] Fatal: ${err instanceof Error ? err.message : String(err)}\n`);
  process.exit(1);
});
