import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import Anthropic from '@anthropic-ai/sdk';
import {
  FALLBACK_PLAN,
  PLAN_MAX_ITEMS,
  PLAN_MIN_ITEMS,
  PLAN_PROMPT,
  SYSTEM_PROMPT,
} from '@infrastructure/anthropic/code-assistant.prompts';
import {
  ASSISTANT_MODELS,
  AssistantModel,
  DEFAULT_ASSISTANT_MODEL,
  IAskRequest,
  IAskResult,
  IAskTask,
  ICodeAssistantService,
  IPlanRequest,
} from '@application/mcp/code-assistant.service.interface';

// The short names an IDE picks from, resolved to Anthropic model ids.
// Bump the ids here when a new generation ships.
const MODEL_IDS: Record<AssistantModel, string> = {
  opus: 'claude-opus-5-6',
  sonnet: 'claude-sonnet-5-6',
  fable: 'claude-fable-5-2',
};

// The answer is relayed back into an IDE chat, so it has to finish inside
// one HTTP request: Vercel cuts the function at 300s. Thinking is on by
// default on these models and its tokens count against max_tokens, so the
// budget must leave room for both the reasoning and the visible answer.
// The window is what really limits a reply: at the one speed measured
// (Opus, 8k tokens in 110s) REQUEST_TIMEOUT_MS is about 19k tokens, and a
// reply cut by the clock keeps what was streamed (see send). So this is the
// cost ceiling of one call for a model fast enough to pass that, not the
// working limit; at 16k it was the working limit, and hard questions came
// back empty.
const MAX_TOKENS = 24576;
// Give up on Anthropic before Vercel gives up on us, so the IDE gets a
// readable error instead of a 504 from the edge. This must be the whole
// wall-clock budget: the SDK retries timeouts and 429/5xx, and each retry
// costs another full timeout, so with retries the real ceiling is
// REQUEST_TIMEOUT_MS * (maxRetries + 1). We run with maxRetries = 0 so a
// single attempt can never overrun Vercel's 300s limit.
const REQUEST_TIMEOUT_MS = 250_000;
const MAX_RETRIES = 0;
// Our own single retry instead: an overloaded or rate-limited API usually
// answers within seconds, so one more try fits when the failure came fast.
// The retry gets only what is left of REQUEST_TIMEOUT_MS, never a fresh one.
// An error event in the middle of a stream carries no status, only its type.
const RETRY_STATUSES = [429, 500, 502, 503, 529];
const RETRY_TYPES = ['overloaded_error', 'rate_limit_error', 'api_error'];
const RETRY_WINDOW_MS = 30_000;
const RETRY_DELAY_MS = 2_000;

type Effort = 'low' | 'medium' | 'high' | 'xhigh' | 'max';
const EFFORT_LEVELS: Effort[] = ['low', 'medium', 'high', 'xhigh', 'max'];
const DEFAULT_EFFORT: Effort = 'high';
// The window cannot grow (it is Vercel's), so a model that thinks longer
// at the same level gets a lower ceiling instead. Fable at high spent 16k
// tokens thinking on an ordinary typing question, twice in a row, and an
// instruction to think less does not hold on it at medium and above.
const EFFORT_CEILING: Record<string, Effort> = {
  [MODEL_IDS.fable]: 'medium',
};

// HYPOTHESIS is looked for among this many last non-blank, non-fence lines
// (How to verify may end with a command or a note after it)
const HYPOTHESIS_TAIL_LINES = 6;
const PLAN_MODEL: AssistantModel = 'sonnet';
// Room for adaptive thinking plus a short list
const PLAN_MAX_TOKENS = 4096;

@Injectable()
export class AnthropicCodeAssistantService implements ICodeAssistantService {
  private readonly logger = new Logger(AnthropicCodeAssistantService.name);
  private readonly client: Anthropic;
  private readonly defaultModel: string;
  private readonly effort: Effort;

  constructor(configService: ConfigService) {
    this.client = new Anthropic({
      apiKey: configService.get<string>('ANTHROPIC_KEY'),
      timeout: REQUEST_TIMEOUT_MS,
      maxRetries: MAX_RETRIES,
    });
    this.defaultModel = AnthropicCodeAssistantService.resolveModel(
      configService.get<string>('MCP_AI_MODEL'),
    );
    this.effort = AnthropicCodeAssistantService.parseEffort(
      configService.get<string>('MCP_AI_EFFORT'),
    );
  }

  async ask({
    prompt,
    context,
    model,
    task,
  }: IAskRequest): Promise<IAskResult> {
    const modelId = model ? MODEL_IDS[model] : this.defaultModel;

    const content: Anthropic.ContentBlockParam[] = [];
    if (task) {
      content.push({
        type: 'text',
        text: AnthropicCodeAssistantService.taskBlock(task),
      });
    }
    if (context) {
      content.push({ type: 'text', text: `<context>\n${context}\n</context>` });
    }
    content.push({ type: 'text', text: prompt });

    const effort = this.effortFor(modelId, task?.overruns ?? 0);
    const startedAt = Date.now();
    this.logger.log(`ask_advice via ${modelId} (effort ${effort})`);

    const { message: response, timedOut } = await this.send(
      {
        model: modelId,
        max_tokens: MAX_TOKENS,
        // Plain string, not cached: about 1.5k tokens, small next to the
        // context, and calls come minutes apart, so a cache write would
        // rarely be read back.
        system: SYSTEM_PROMPT,
        thinking: { type: 'adaptive' },
        output_config: { effort },
        messages: [{ role: 'user', content }],
      },
      startedAt,
    );

    this.logger.log(
      `ask_advice done: ${modelId} ${
        timedOut ? 'deadline' : response.stop_reason
      } ` +
        `in=${response.usage?.input_tokens ?? '?'} out=${
          response.usage?.output_tokens ?? '?'
        } ${((Date.now() - startedAt) / 1000).toFixed(1)}s`,
    );

    if (response.stop_reason === 'refusal') {
      const why = response.stop_details?.explanation;
      // Log only the fact, never the explanation: it can quote the user's
      // prompt or context, and the privacy note promises we do not log those.
      this.logger.warn('The model declined the request');
      return {
        text: `Claude declined to answer this request${why ? `: ${why}` : '.'}`,
        needInfo: false,
        noAnswer: true,
      };
    }

    const reply = AnthropicCodeAssistantService.parseReply(
      this.extractText(response),
    );
    // Out of room either way: the token ceiling, or the clock first
    if (timedOut || response.stop_reason === 'max_tokens') {
      const limit = timedOut
        ? `${REQUEST_TIMEOUT_MS / 1000}-second window`
        : `${MAX_TOKENS}-token budget`;
      if (!reply.text) {
        // What to do next is the protocol's call (it knows the task): the
        // footer under this text says whether to repeat or to narrow
        return {
          text:
            `Claude spent the whole ${limit} thinking and produced no ` +
            `answer (${modelId}, effort ${effort}).`,
          needInfo: false,
          noAnswer: true,
          overrun: true,
        };
      }
      return {
        ...reply,
        text: `${reply.text}\n\n[answer cut off at the end of the ${limit}]`,
        cut: true,
      };
    }
    return reply;
  }

  async plan({ goal, context }: IPlanRequest): Promise<string[]> {
    const content: Anthropic.ContentBlockParam[] = [
      { type: 'text', text: `<goal>\n${goal}\n</goal>` },
    ];
    if (context) {
      content.push({ type: 'text', text: `<context>\n${context}\n</context>` });
    }
    try {
      const { message: response } = await this.send(
        {
          model: MODEL_IDS[PLAN_MODEL],
          max_tokens: PLAN_MAX_TOKENS,
          system: PLAN_PROMPT,
          output_config: { effort: 'low' },
          messages: [{ role: 'user', content }],
        },
        Date.now(),
      );
      const items = this.extractText(response)
        .split('\n')
        .map((l) => l.trim())
        .filter((l) => /^([-*•]|\d+[.)])\s+/.test(l))
        .map((l) => l.replace(/^([-*•]|\d+[.)])\s+/, '').trim())
        .filter(Boolean)
        .slice(0, PLAN_MAX_ITEMS);
      return items.length >= PLAN_MIN_ITEMS ? items : FALLBACK_PLAN;
    } catch (error) {
      // A checklist is a help, not a gate: start with the fixed RN list
      this.logger.warn(`plan failed: ${(error as Error).message}`);
      return FALLBACK_PLAN;
    }
  }

  // A first line NEED_INFO marks a request for material (text after the
  // marker is kept); a HYPOTHESIS: line among the last few is kept on the
  // task. Markdown around the markers is tolerated; both lines are stripped.
  static parseReply(raw: string): IAskResult {
    const lines = raw.split('\n');
    // Detection looks at the line without markdown; what is kept comes from
    // the raw line with only the marker removed, so `__init__.py` survives
    const bare = (l: string) =>
      l
        .trim()
        .replace(/^(?:```\w*|[#>*_`\-\s])+/, '')
        // Bold, code and _emphasis_ marks, but not the _ inside NEED_INFO
        .replace(/[*`]+/g, '')
        .replace(/(^|\W)_+|_+(?=\W|$)/g, '$1');
    const afterMarker = (line: string, marker: string) =>
      line
        .trim()
        .replace(
          new RegExp(
            `^(?:\`\`\`\\w*|[#>*_\`\\-\\s])*${marker}[*_\`]*\\s*[:.\\-—]?[*_\`]*\\s*`,
            'i',
          ),
          '',
        )
        .trim();
    const isFence = (l: string) => /^```\w*\s*$/.test(l.trim());

    let needInfo = false;
    const first = lines.findIndex((l) => !isFence(l) && bare(l));
    if (first >= 0 && /^NEED_INFO\b/i.test(bare(lines[first]))) {
      needInfo = true;
      const rest = afterMarker(lines[first], 'NEED_INFO');
      if (rest) lines[first] = rest;
      else lines.splice(first, 1);
      // A reply wrapped in a code fence: drop the fence pair around it
      const open = lines.findIndex((l) => l.trim());
      if (open >= 0 && open < first && isFence(lines[open])) {
        lines.splice(open, 1);
        for (let i = lines.length - 1; i >= 0; i--) {
          if (!lines[i].trim()) continue;
          if (isFence(lines[i])) lines.splice(i, 1);
          break;
        }
      }
    }
    let hypothesis: string | undefined;
    let seen = 0;
    for (
      let i = lines.length - 1;
      i >= 0 && seen < HYPOTHESIS_TAIL_LINES;
      i--
    ) {
      if (!lines[i].trim() || isFence(lines[i])) continue;
      seen += 1;
      if (/^HYPOTHESIS\s*:\s*\S/i.test(bare(lines[i]))) {
        hypothesis = afterMarker(lines[i], 'HYPOTHESIS');
        lines.splice(i, 1);
        break;
      }
    }
    return {
      text: lines.join('\n').trim(),
      needInfo,
      ...(hypothesis ? { hypothesis } : {}),
    };
  }

  private static taskBlock(task: IAskTask): string {
    const parts = [
      `goal: ${task.goal}`,
      `round: ${task.round} of ${task.maxRounds}`,
    ];
    if (task.round >= task.maxRounds) {
      parts.push(
        'this is the last round: answer with your best fix and what is ' +
          'still uncertain; do not reply NEED_INFO',
      );
    }
    if (task.unreported) {
      parts.push(
        'the previous answer was never reported on, so it is unverified: ' +
          'do not build on it as if it worked, and say so in one line',
      );
    }
    if (task.checklist.length) {
      parts.push('checklist:', ...task.checklist.map((c) => `- ${c}`));
    }
    if (task.history.length) {
      parts.push(
        'earlier rounds:',
        ...task.history.map(
          (h) => `- [${h.kind}${h.outcome ? `: ${h.outcome}` : ''}] ${h.note}`,
        ),
      );
    }
    return `<task>\n${parts.join('\n')}\n</task>`;
  }

  // Streaming so a long answer cannot trip the SDK's request timeout;
  // finalMessage() collects it into one Message
  private async send(
    body: Anthropic.MessageStreamParams,
    startedAt: number,
  ): Promise<{ message: Anthropic.Message; timedOut: boolean }> {
    for (let attempt = 0; ; attempt++) {
      const left = startedAt + REQUEST_TIMEOUT_MS - Date.now();
      // The SDK timeout only covers the wait for the response headers; our
      // own timer holds the whole stream to the budget
      const deadline = new AbortController();
      const stream = this.client.messages.stream(body, {
        timeout: left,
        signal: deadline.signal,
      });
      const timer = setTimeout(() => deadline.abort(), left);
      try {
        return { message: await stream.finalMessage(), timedOut: false };
      } catch (error) {
        // Our deadline, not a failure: what was streamed until then is paid
        // for, so it is kept, the way a reply cut at max_tokens is
        const partial = deadline.signal.aborted
          ? stream.currentMessage
          : undefined;
        if (partial) return { message: partial, timedOut: true };
        const { status, type } = error as { status?: unknown; type?: unknown };
        const transient =
          (typeof status === 'number' && RETRY_STATUSES.includes(status)) ||
          (typeof type === 'string' && RETRY_TYPES.includes(type));
        const retry =
          attempt === 0 &&
          transient &&
          Date.now() - startedAt < RETRY_WINDOW_MS;
        if (!retry) throw error;
        this.logger.warn(`Anthropic answered ${status ?? type}, retrying once`);
        await new Promise((r) => setTimeout(r, RETRY_DELAY_MS));
      } finally {
        clearTimeout(timer);
      }
    }
  }

  private extractText(response: Anthropic.Message): string {
    return response.content
      .filter((block) => block.type === 'text')
      .map((block) => ('text' in block ? block.text : ''))
      .join('\n\n')
      .trim();
  }

  // MCP_AI_MODEL is either one of the short names (opus, sonnet, fable) or a
  // raw Anthropic model id for anything not in the list
  private static resolveModel(raw?: string): string {
    // Trimmed like the daily-limit guard reads it, so both agree on the model
    const value = raw?.trim();
    if (!value) {
      return MODEL_IDS[DEFAULT_ASSISTANT_MODEL];
    }
    return ASSISTANT_MODELS.includes(value as AssistantModel)
      ? MODEL_IDS[value as AssistantModel]
      : value;
  }

  // The configured effort, held under the model's ceiling, one level lower
  // for every attempt of the task that already ran out of budget: a retry
  // must not buy the same empty answer again
  private effortFor(modelId: string, overruns: number): Effort {
    const ceiling = EFFORT_CEILING[modelId] ?? this.effort;
    const level = Math.min(
      EFFORT_LEVELS.indexOf(this.effort),
      EFFORT_LEVELS.indexOf(ceiling),
    );
    return EFFORT_LEVELS[Math.max(0, level - overruns)];
  }

  private static parseEffort(value?: string): Effort {
    return EFFORT_LEVELS.includes(value as Effort)
      ? (value as Effort)
      : DEFAULT_EFFORT;
  }
}
