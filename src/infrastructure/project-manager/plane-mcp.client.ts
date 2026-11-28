import { ConfigService } from '@nestjs/config';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { planeSettings } from '@infrastructure/project-manager/tracker';

// The bot's connection to Plane's MCP server (Streamable HTTP, the same
// server an IDE connects to). The server's tools take an `action`, and most
// of them can also create, change and delete. The PM mode can look, never
// change: only the tool + action pairs listed here are ever sent, whatever
// the caller asks for — the model never talks to the server directly.
const READ_ONLY: Record<string, ReadonlySet<string>> = {
  project: new Set(['list', 'retrieve']),
  state: new Set(['list', 'retrieve']),
  label: new Set(['list', 'retrieve']),
  member: new Set(['list_project', 'list_workspace']),
  workitem: new Set([
    'list',
    'retrieve',
    'retrieve_by_identifier',
    'search',
    'count',
  ]),
  workitem_activity: new Set(['list', 'retrieve']),
  workitem_comment: new Set(['list', 'retrieve']),
  workitem_link: new Set(['list', 'retrieve']),
  cycle: new Set(['list', 'retrieve']),
  module: new Set(['list', 'retrieve']),
};

const CALL_TIMEOUT_MS = 20_000;

export const isReadOnlyCall = (tool: string, action: unknown): boolean =>
  typeof action === 'string' && Boolean(READ_ONLY[tool]?.has(action));

export interface PlaneMcpSession {
  // The tool's JSON answer, unwrapped from its "result" envelope
  call<T>(tool: string, args: Record<string, unknown>): Promise<T>;
  // How many calls this session has made (each is one or more API requests
  // on the server's side, which has its own rate limit)
  readonly calls: number;
}

export const planeMcpSettings = (config: ConfigService) => {
  const plane = planeSettings(config);
  const raw = (config.get<string>('PLANE_MCP_URL') ?? '').trim();
  let url = '';
  try {
    // Only https: the key travels in a header
    const parsed = new URL(
      raw || (plane.baseUrl ? `${plane.baseUrl}/mcp` : ''),
    );
    if (parsed.protocol === 'https:') url = parsed.toString();
  } catch {
    url = '';
  }
  return { url, apiKey: plane.apiKey, workspace: plane.workspace };
};

type Connect = (
  url: string,
  headers: Record<string, string>,
) => Promise<{
  callTool(
    request: { name: string; arguments: Record<string, unknown> },
    timeoutMs: number,
  ): Promise<{ isError?: boolean; content?: unknown }>;
  close(): Promise<void>;
}>;

const connectHttp: Connect = async (url, headers) => {
  const client = new Client({ name: 'nest-pm-bot', version: '1.0.0' });
  const transport = new StreamableHTTPClientTransport(new URL(url), {
    requestInit: { headers },
  });
  await client.connect(transport, { timeout: CALL_TIMEOUT_MS });
  return {
    callTool: (request, timeoutMs) =>
      client.callTool(request, undefined, { timeout: timeoutMs }) as Promise<{
        isError?: boolean;
        content?: unknown;
      }>,
    close: () => client.close(),
  };
};

const textOf = (content: unknown): string =>
  (Array.isArray(content) ? content : [])
    .map((c) =>
      c && typeof c === 'object' && (c as { type?: string }).type === 'text'
        ? String((c as { text?: unknown }).text ?? '')
        : '',
    )
    .join('');

export class PlaneMcpClient {
  constructor(
    private readonly settings: {
      url: string;
      apiKey: string;
      workspace: string;
    },
    // Injected in tests: no network, no SDK
    private readonly connect: Connect = connectHttp,
  ) {}

  isConfigured(): boolean {
    const { url, apiKey, workspace } = this.settings;
    return Boolean(url && apiKey && workspace);
  }

  // One connection for a batch of reads; always closed. Serverless: nothing
  // is kept between requests.
  async session<T>(work: (mcp: PlaneMcpSession) => Promise<T>): Promise<T> {
    if (!this.isConfigured()) throw new Error('Plane MCP is not configured');
    const host = new URL(this.settings.url).host;
    let connection: Awaited<ReturnType<Connect>>;
    try {
      connection = await this.connect(this.settings.url, {
        Authorization: `Bearer ${this.settings.apiKey}`,
        'X-Workspace-slug': this.settings.workspace,
      });
    } catch (error) {
      // Never the URL or headers: only the host and what went wrong
      throw new Error(
        `${host} MCP did not connect (${
          error instanceof Error ? error.message.slice(0, 120) : 'error'
        })`,
      );
    }
    let calls = 0;
    const session: PlaneMcpSession = {
      get calls() {
        return calls;
      },
      call: async <R>(tool: string, args: Record<string, unknown>) => {
        if (!isReadOnlyCall(tool, args.action))
          throw new Error(
            `Plane MCP: ${tool} ${String(args.action)} is not a read-only call`,
          );
        calls += 1;
        const result = await connection.callTool(
          { name: tool, arguments: args },
          CALL_TIMEOUT_MS,
        );
        const text = textOf(result.content);
        if (result.isError)
          throw new Error(
            `Plane MCP ${tool}: ${text.slice(0, 200) || 'error'}`,
          );
        let data: unknown;
        try {
          data = JSON.parse(text);
        } catch {
          throw new Error(`Plane MCP ${tool}: unreadable answer`);
        }
        const envelope = data as { result?: unknown } | null;
        return (
          envelope &&
          typeof envelope === 'object' &&
          !Array.isArray(envelope) &&
          'result' in envelope
            ? envelope.result
            : data
        ) as R;
      },
    };
    try {
      return await work(session);
    } finally {
      await connection.close().catch(() => undefined);
    }
  }
}

interface Page<T> {
  results?: T[];
  next_cursor?: string;
  next_page_results?: boolean;
}

// Every page of a list action, up to `limit` rows. Some actions answer with
// a bare array.
export const listAll = async <T>(
  mcp: PlaneMcpSession,
  tool: string,
  args: Record<string, unknown>,
  limit = 500,
): Promise<T[]> => {
  const rows: T[] = [];
  let cursor = '';
  for (;;) {
    const page = await mcp.call<Page<T> | T[]>(tool, {
      ...args,
      per_page: 100,
      ...(cursor ? { cursor } : {}),
    });
    if (Array.isArray(page)) return page.slice(0, limit);
    rows.push(...(page.results ?? []));
    const more = Boolean(page.next_page_results && page.next_cursor);
    if (
      rows.length >= limit ||
      !more ||
      page.next_cursor === cursor ||
      !page.results?.length
    )
      return rows.slice(0, limit);
    cursor = page.next_cursor as string;
  }
};
