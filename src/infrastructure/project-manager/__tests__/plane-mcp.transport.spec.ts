import { createServer, IncomingMessage, Server } from 'http';
import { AddressInfo } from 'net';
import { z } from 'zod';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import {
  listAll,
  PlaneMcpClient,
} from '@infrastructure/project-manager/plane-mcp.client';

// The real transport, over a real socket: the client the bot uses talks to
// a small MCP server shaped like Plane's (tools that take an `action`,
// answers as JSON text). What the fakes in plane-mcp.spec.ts cannot show:
// the handshake, the headers and the call itself going through the SDK.
describe('Plane MCP client over streamable HTTP', () => {
  let http: Server;
  let url: string;
  const seen: Array<Record<string, string | string[] | undefined>> = [];
  const calls: Array<{ tool: string; action: string }> = [];

  const body = (req: IncomingMessage): Promise<unknown> =>
    new Promise((resolve, reject) => {
      let raw = '';
      req.on('data', (chunk) => (raw += chunk));
      req.on('end', () => {
        try {
          resolve(raw ? JSON.parse(raw) : undefined);
        } catch (error) {
          reject(error);
        }
      });
    });

  beforeAll(async () => {
    http = createServer(async (req, res) => {
      seen.push(req.headers);
      if (req.headers.authorization !== 'Bearer plane_api_test') {
        res.writeHead(401).end();
        return;
      }
      const server = new McpServer({ name: 'plane-like', version: '0.0.0' });
      server.registerTool(
        'state',
        {
          description: 'Workflow states',
          inputSchema: {
            action: z.string(),
            project_id: z.string().optional(),
          },
        },
        async ({ action }) => {
          calls.push({ tool: 'state', action });
          return {
            content: [
              {
                type: 'text',
                text: JSON.stringify({
                  result: {
                    results: [
                      { id: 's1', name: 'QA Failed', group: 'started' },
                    ],
                    next_page_results: false,
                  },
                }),
              },
            ],
          };
        },
      );
      server.registerTool(
        'cycle',
        { description: 'Cycles', inputSchema: { action: z.string() } },
        async () => ({
          isError: true,
          content: [{ type: 'text', text: 'HTTP 404: Not Found' }],
        }),
      );
      const transport = new StreamableHTTPServerTransport({
        sessionIdGenerator: undefined,
        enableJsonResponse: true,
      });
      res.on('close', () => void transport.close().catch(() => undefined));
      await server.connect(transport);
      await transport.handleRequest(req, res, await body(req));
    });
    await new Promise<void>((resolve) => http.listen(0, '127.0.0.1', resolve));
    url = `http://127.0.0.1:${(http.address() as AddressInfo).port}/mcp`;
  });

  afterAll(() => new Promise((resolve) => http.close(resolve)));

  const client = (apiKey = 'plane_api_test') =>
    new PlaneMcpClient({ url, apiKey, workspace: 'acme' });

  it('connects with the key and the workspace and reads a list', async () => {
    const rows = await client().session((mcp) =>
      listAll<{ name: string }>(mcp, 'state', {
        action: 'list',
        project_id: 'p',
      }),
    );
    expect(rows).toEqual([{ id: 's1', name: 'QA Failed', group: 'started' }]);
    expect(calls).toEqual([{ tool: 'state', action: 'list' }]);
    expect(seen[0]['x-workspace-slug']).toBe('acme');
    expect(seen.every((h) => h.authorization === 'Bearer plane_api_test')).toBe(
      true,
    );
  });

  it('reports a tool error from the server', async () => {
    await expect(
      client().session((mcp) => mcp.call('cycle', { action: 'list' })),
    ).rejects.toThrow('Plane MCP cycle: HTTP 404: Not Found');
  });

  it('refuses a write before it leaves the process', async () => {
    const before = calls.length;
    await expect(
      client().session((mcp) => mcp.call('state', { action: 'delete' })),
    ).rejects.toThrow('not a read-only call');
    expect(calls).toHaveLength(before);
  });

  it('fails with the host only when the key is refused', async () => {
    const error = await client('wrong-key')
      .session(async () => 1)
      .catch((e: Error) => e.message);
    expect(error).toMatch(/^127\.0\.0\.1:\d+ MCP did not connect \(/);
    expect(error).not.toContain('wrong-key');
  });
});
