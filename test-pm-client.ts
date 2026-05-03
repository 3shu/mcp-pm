/**
 * Quick smoke test for the PM HTTP client.
 * Run with: npx tsx test-pm-client.ts
 * Requires: .env file with PM_API_URL, CERTS_PATH, CERTS_PASSPHRASE
 */
import { config } from 'dotenv';
config();

import { createTask } from './mcp-server/pm-client/tasks.js';

const payload = {
  signal_username: process.argv[2] ?? 'mperez.78',
  project: 'SDC.com',
  task_name: 'Test mTLS connection',
  overview: 'Smoke test from the MCP server PM client',
  team_members: ['mperez.78'],
  priority: 'low' as const,
  status: 'new',
};

console.log('Sending payload:', JSON.stringify(payload, null, 2));

try {
  const result = await createTask(payload);
  console.log('\nSuccess:', JSON.stringify(result, null, 2));
} catch (err) {
  console.error('\nError:', err instanceof Error ? err.message : err);
  process.exit(1);
}
