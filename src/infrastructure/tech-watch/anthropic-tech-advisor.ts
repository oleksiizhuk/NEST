import { Injectable, Logger, Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import Anthropic from '@anthropic-ai/sdk';
import {
  ITechAdvisor,
  TipDraft,
  TipRequest,
} from '@application/tech-watch/tech-advisor.interface';
import {
  TECH_TIP_SYSTEM_PROMPT,
  tipUserContent,
} from '@infrastructure/tech-watch/tech-tip.prompts';

// Anthropic's server-side web search: the API runs the searches itself and
// the results come back inside the same response. This version filters
// results in code before the model reads them, so no separate
// code-execution tool is declared.
export const WEB_SEARCH_TOOL = {
  type: 'web_search_20260209',
  name: 'web_search',
  // Enough to check one claim from two sides; each search is billed
  max_uses: 3,
} as const;

// The tip is short, but thinking counts against the budget too and comes
// first; a small budget can be spent before the answer starts
export const MAX_TOKENS = 16_000;
// Opus 5.5 defaults to medium when effort is omitted; choosing one thing
// worth the reader's time out of thirty is a judgement call
export const EFFORT = 'high' as const;
// The whole call, searches and resumes included, inside Vercel's 300 s with
// room for reading the feeds before it and sending after
const BUDGET_MS = 230_000;
const MIN_ATTEMPT_MS = 10_000;
// The API's own tool loop stops after 10 steps with pause_turn; with 3
// searches one resume is already unusual
const MAX_RESUMES = 2;
// One retry of our own instead of the SDK's, which would restart the full
// timeout: an overloaded API usually answers again within seconds
const RETRY_STATUSES = [429, 500, 502, 503, 529];
const RETRY_TYPES = ['overloaded_error', 'rate_limit_error', 'api_error'];
const RETRY_WINDOW_MS = 30_000;
const RETRY_DELAY_MS = 2_000;

// The answer is the text after the last tool step: what comes before it is
// the model talking to itself between searches. Text that cites search
// results arrives split into several blocks, pieces of one text, so they
// are joined as they are.
export const finalText = (content: Anthropic.ContentBlock[]): string => {
  let from = 0;
  content.forEach((block, index) => {
    const prose =
      block.type === 'text' ||
      block.type === 'thinking' ||
      block.type === 'redacted_thinking';
    if (!prose) from = index + 1;
  });
  return content
    .slice(from)
    .filter((block): block is Anthropic.TextBlock => block.type === 'text')
    .map((block) => block.text)
    .join('')
    .trim();
};

const searchesIn = (content: Anthropic.ContentBlock[]): number =>
  content.filter(
    (block) => block.type === 'server_tool_use' && block.name === 'web_search',
  ).length;

@Injectable()
export class AnthropicTechAdvisor implements ITechAdvisor {
  private readonly logger = new Logger(AnthropicTechAdvisor.name);
  private client?: Anthropic;

  // The client parameter exists for tests only; Nest leaves it undefined
  constructor(
    private readonly config: ConfigService,
    @Optional() client?: Anthropic,
  ) {
    this.client = client;
  }

  // Made on the first call: without a key the watch is off and never gets
  // here, and the SDK would go looking for other credentials on its own
  private anthropic(): Anthropic {
    this.client ??= new Anthropic({
      apiKey: this.config.get<string>('ANTHROPIC_KEY'),
      maxRetries: 0,
    });
    return this.client;
  }

  async advise(request: TipRequest): Promise<TipDraft> {
    const startedAt = Date.now();
    const messages: Anthropic.MessageParam[] = [
      { role: 'user', content: tipUserContent(request) },
    ];
    let searches = 0;
    for (let resumes = 0; ; resumes++) {
      const response = await this.send(
        {
          model: request.model,
          max_tokens: MAX_TOKENS,
          // Not cached: runs are days apart
          system: TECH_TIP_SYSTEM_PROMPT,
          // Thinking cannot be disabled on Opus 5.5; effort is the only dial
          thinking: { type: 'adaptive' },
          output_config: { effort: EFFORT },
          tools: [WEB_SEARCH_TOOL],
          messages,
        },
        startedAt,
      );
      searches += searchesIn(response.content);
      this.logger.log(
        `tech tip: ${request.model} ${response.stop_reason} in=${
          response.usage?.input_tokens ?? '?'
        } out=${response.usage?.output_tokens ?? '?'} searches=${searches} ${(
          (Date.now() - startedAt) /
          1000
        ).toFixed(1)}s`,
      );

      // The server paused its tool loop: sending the turn back as it is
      // makes it go on, no extra user message
      if (response.stop_reason === 'pause_turn' && resumes < MAX_RESUMES) {
        messages.push({ role: 'assistant', content: response.content });
        continue;
      }
      if (response.stop_reason === 'refusal') {
        return { text: '', problem: 'refused', searches };
      }
      // A tip cut off in the middle is not sent: better none than half
      if (response.stop_reason !== 'end_turn') {
        return { text: '', problem: 'truncated', searches };
      }
      return { text: finalText(response.content), searches };
    }
  }

  // Streaming, so a long turn with searches cannot trip the request timeout;
  // finalMessage() collects it into one Message
  private async send(
    body: Anthropic.MessageStreamParams,
    startedAt: number,
  ): Promise<Anthropic.Message> {
    for (let attempt = 0; ; attempt++) {
      const left = startedAt + BUDGET_MS - Date.now();
      if (left < MIN_ATTEMPT_MS) {
        throw new Error('tech tip: no time left for the model call');
      }
      try {
        // The SDK timeout covers only the wait for the response headers; the
        // signal holds the whole stream to the budget
        return await this.anthropic()
          .messages.stream(body, {
            timeout: left,
            signal: AbortSignal.timeout(left),
          })
          .finalMessage();
      } catch (error) {
        const { status, type } = error as { status?: unknown; type?: unknown };
        const transient =
          (typeof status === 'number' && RETRY_STATUSES.includes(status)) ||
          (typeof type === 'string' && RETRY_TYPES.includes(type));
        if (
          attempt > 0 ||
          !transient ||
          Date.now() - startedAt > RETRY_WINDOW_MS
        ) {
          throw error;
        }
        this.logger.warn(`Anthropic answered ${status ?? type}, retrying once`);
        await new Promise((resolve) => setTimeout(resolve, RETRY_DELAY_MS));
      }
    }
  }
}
