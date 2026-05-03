import { config } from 'dotenv';
config();

import { randomUUID } from 'node:crypto';
import express from 'express';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { createTaskShape, handleCreateTask } from './tools/create-task.js';

function assertRequiredEnv() {
  const always = ['PM_API_URL', 'USER_EMAIL'];
  const prodOnly = ['CERTS_PATH', 'CERTS_PASSPHRASE'];
  const required = process.env.NODE_ENV === 'development' ? always : [...always, ...prodOnly];
  const missing = required.filter((k) => !process.env[k]);
  if (missing.length > 0) throw new Error(`Missing required env vars: ${missing.join(', ')}`);
}

type Session = {
  server: McpServer;
  transport: StreamableHTTPServerTransport;
};

const sessions = new Map<string, Session>();

function buildMcpServer(): McpServer {
  const server = new McpServer({ name: 'mcp-pm', version: '1.0.0' });
  server.tool(
    'create_task',
    'Create a task in the PM application. ' +
      'Provide project, task_name, overview, and team_members emails. ' +
      'The creator is identified automatically from the session.',
    createTaskShape,
    handleCreateTask,
  );
  return server;
}

const app = express();
app.use(express.json());

// ── MCP endpoint ───────────────────────────────────────────────────────────────

// POST: initialize new session OR forward message to existing session
app.post('/mcp', async (req, res) => {
  const sessionId = req.headers['mcp-session-id'] as string | undefined;

  if (sessionId) {
    const session = sessions.get(sessionId);
    if (!session) {
      res.status(404).json({ error: 'Session not found' });
      return;
    }
    await session.transport.handleRequest(req, res, req.body);
    return;
  }

  const server = buildMcpServer();
  const transport = new StreamableHTTPServerTransport({
    sessionIdGenerator: () => randomUUID(),
    onsessioninitialized: (id) => {
      sessions.set(id, { server, transport });
      process.stderr.write(`[mcp-pm] Session opened: ${id}\n`);
    },
  });

  transport.onclose = () => {
    const entry = [...sessions.entries()].find(([, s]) => s.transport === transport);
    if (entry) {
      sessions.delete(entry[0]);
      process.stderr.write(`[mcp-pm] Session closed: ${entry[0]}\n`);
    }
  };

  await server.connect(transport);
  await transport.handleRequest(req, res, req.body);
});

// GET: SSE stream for an existing session (server-to-client notifications)
app.get('/mcp', async (req, res) => {
  const sessionId = req.headers['mcp-session-id'] as string | undefined;
  if (!sessionId) {
    res.status(400).json({ error: 'mcp-session-id header is required' });
    return;
  }
  const session = sessions.get(sessionId);
  if (!session) {
    res.status(404).json({ error: 'Session not found' });
    return;
  }
  await session.transport.handleRequest(req, res);
});

// DELETE: close session
app.delete('/mcp', async (req, res) => {
  const sessionId = req.headers['mcp-session-id'] as string | undefined;
  if (sessionId) {
    const session = sessions.get(sessionId);
    if (session) {
      await session.transport.close();
      sessions.delete(sessionId);
    }
  }
  res.status(204).send();
});

// ── Start ──────────────────────────────────────────────────────────────────────

const PORT = Number(process.env.PORT ?? 3000);

assertRequiredEnv();

app.listen(PORT, () => {
  process.stderr.write(`[mcp-pm] HTTP server listening on http://localhost:${PORT}/mcp\n`);
  process.stderr.write(`[mcp-pm] NODE_ENV=${process.env.NODE_ENV ?? 'production'}, USER_EMAIL=${process.env.USER_EMAIL}\n`);
});
