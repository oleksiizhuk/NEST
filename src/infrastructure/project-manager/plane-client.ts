import { DEFAULT_TIMEOUT_MS } from '@infrastructure/project-manager/http-json';

// Read-only client for Plane's REST API v1 (self-hosted or cloud). GET only:
// the PM mode can look, never change. Bodies are never logged.
//
// The API allows 60 requests a minute per key. A refresh makes about a dozen,
// so the limit is only met when something else shares the key; then one short
// wait is worth it, a long one is not (the refresh has its own deadline).

const PAGE_SIZE = 100;
const MAX_RATE_WAIT_MS = 15_000;

export interface PlaneList<T> {
  items: T[];
  // The list was cut at `limit`; counts from it are lower bounds
  capped: boolean;
}

interface Page<T> {
  results?: T[];
  next_cursor?: string;
  next_page_results?: boolean;
}

const sleep = (ms: number) =>
  new Promise<void>((resolve) => setTimeout(resolve, ms));

export class PlaneClient {
  constructor(
    private readonly baseUrl: string,
    private readonly apiKey: string,
    private readonly workspace: string,
    // Injected in tests so a rate-limit wait takes no real time
    private readonly wait: (ms: number) => Promise<void> = sleep,
  ) {}

  isConfigured(): boolean {
    return Boolean(this.baseUrl && this.apiKey && this.workspace);
  }

  // `path` is relative to the workspace: "projects/", "projects/<id>/states/"
  async get<T>(path: string, params: Record<string, string> = {}): Promise<T> {
    const url = new URL(
      `${this.baseUrl}/api/v1/workspaces/${this.workspace}/${path}`,
    );
    for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
    let response = await this.request(url);
    if (response.status === 429) {
      const waitMs = this.rateWait(response.headers);
      if (waitMs === null)
        throw new Error(`${url.host} rate limit reached (60 requests/min)`);
      await this.wait(waitMs);
      response = await this.request(url);
    }
    if (!response.ok)
      throw new Error(`${url.host} responded ${response.status}`);
    return (await response.json()) as T;
  }

  // Every page up to `limit` items. Some endpoints (members) answer with a
  // bare array instead of a page.
  async list<T>(
    path: string,
    params: Record<string, string> = {},
    limit = 1000,
  ): Promise<PlaneList<T>> {
    const items: T[] = [];
    let cursor: string | undefined;
    for (;;) {
      const data = await this.get<Page<T> | T[]>(path, {
        ...params,
        per_page: String(PAGE_SIZE),
        ...(cursor ? { cursor } : {}),
      });
      if (Array.isArray(data)) return { items: data, capped: false };
      items.push(...(data.results ?? []));
      const more = Boolean(data.next_page_results && data.next_cursor);
      if (items.length >= limit)
        return {
          items: items.slice(0, limit),
          capped: more || items.length > limit,
        };
      // A page that repeats its cursor or comes back empty would loop forever
      if (!more || data.next_cursor === cursor || !data.results?.length)
        return { items, capped: false };
      cursor = data.next_cursor;
    }
  }

  private request(url: URL): Promise<Response> {
    return fetch(url.toString(), {
      method: 'GET',
      headers: { Accept: 'application/json', 'X-API-Key': this.apiKey },
      signal: AbortSignal.timeout(DEFAULT_TIMEOUT_MS),
    });
  }

  // X-RateLimit-Reset is UTC epoch seconds; null when the reset is too far
  // away to wait for (or the header is missing)
  private rateWait(headers: Headers): number | null {
    const reset = Number(headers.get('X-RateLimit-Reset'));
    if (!Number.isFinite(reset) || reset <= 0) return null;
    const ms = reset * 1000 - Date.now();
    return ms <= MAX_RATE_WAIT_MS ? Math.max(ms, 0) + 250 : null;
  }
}
