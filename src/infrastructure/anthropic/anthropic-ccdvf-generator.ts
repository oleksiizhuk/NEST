import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import Anthropic from '@anthropic-ai/sdk';
import { zodOutputFormat } from '@anthropic-ai/sdk/helpers/zod';
import { z } from 'zod';
import { ICcdvfGenerator } from '@application/ccdvf/ccdvf-generator.interface';
import {
  CCDVF_DOMAINS,
  CcdvfDomain,
  CcdvfQuestion,
} from '@domain/ccdvf/ccdvf-question.entity';

export const draftSchema = z.object({
  questions: z
    .array(
      z.object({
        objective: z.string().min(3),
        scenario: z.string().min(30),
        question: z.string().min(10),
        options: z.array(z.string().min(2)).length(4),
        correctIndexes: z
          .array(z.number().int().min(0).max(3))
          .min(1)
          .max(2)
          .refine((indexes) => new Set(indexes).size === indexes.length, {
            message: 'Correct indexes must be distinct',
          }),
        explanation: z.string().min(20),
      }),
    )
    .min(1),
});

/** A full 70-question exam, split by the blueprint v1.1 domain weights. */
export const CCDVF_QUESTIONS_PER_DOMAIN: Record<CcdvfDomain, number> = {
  agents: 12,
  applications: 14,
  'claude-code': 6,
  evals: 7,
  models: 8,
  'prompt-context': 10,
  security: 6,
  'tools-mcp': 7,
};

/** Small parallel calls: one call for all 70 would outlive Vercel's 300 s. */
const MAX_PER_CALL = 7;
/** Shared by all calls, retries included; leaves time to save the result. */
const DEADLINE_MS = 270_000;

// Calls for one domain do not see each other's output, so each gets its own
// angle to keep them from writing the same question.
const ANGLES = [
  'design and implementation choices: which approach, API feature or configuration fits the requirements',
  'failure diagnosis and trade-offs: why something breaks, limits, cost, latency and how to fix it',
];

export type CcdvfBatch = { domain: CcdvfDomain; count: number; angle?: string };

export const planBatches = (): CcdvfBatch[] =>
  CCDVF_DOMAINS.flatMap((domain) => {
    const total = CCDVF_QUESTIONS_PER_DOMAIN[domain];
    const calls = Math.ceil(total / MAX_PER_CALL);
    return Array.from({ length: calls }, (_, i) => ({
      domain,
      count: Math.floor(total / calls) + (i < total % calls ? 1 : 0),
      angle: calls > 1 ? ANGLES[i] : undefined,
    }));
  });

const SYSTEM = `You write original practice questions for Claude Certified Developer – Foundations (CCDV-F), blueprint v1.1.
Write English scenario-based multiple-choice questions for the one domain the user names, exactly as many as requested. Each question tests a different objective in a different scenario.
Every item has exactly four plausible options and one or two unambiguously correct answers. State no proprietary or recalled live-exam content. Test applied judgement, documented API behavior, failure diagnosis, trade-offs, and secure production practice. Avoid trivia, vague wording, trick wording, and answer-position patterns. The explanation must justify the correct choice and reject the closest distractor.`;

@Injectable()
export class AnthropicCcdvfGenerator implements ICcdvfGenerator {
  private readonly logger = new Logger(AnthropicCcdvfGenerator.name);

  constructor(private readonly config: ConfigService) {}

  async generate(now: Date) {
    const client = new Anthropic({
      apiKey: this.config.getOrThrow<string>('ANTHROPIC_KEY'),
      maxRetries: 1,
    });
    const signal = AbortSignal.timeout(DEADLINE_MS);
    const batches = planBatches();
    const settled = await Promise.allSettled(
      batches.map((batch) => this.generateBatch(client, batch, now, signal)),
    );
    // Finished calls are already paid for, so one failure must not drop them.
    const drafts = settled.flatMap((result, index) => {
      if (result.status === 'fulfilled') return result.value;
      this.logger.error(
        `CCDV-F batch ${batches[index].domain} failed: ${result.reason}`,
      );
      return [];
    });
    if (!drafts.length) throw new Error('All CCDV-F generator calls failed');
    // Per-run stamp (to the minute) keeps ids of different runs apart:
    // insertMany skips ids that already exist.
    const stamp = now.toISOString().slice(0, 16).replace(':', '');
    return drafts.map(({ domain, draft }, index) => {
      const optionIds = ['A', 'B', 'C', 'D'];
      return new CcdvfQuestion(
        `gen-${stamp}-${domain}-${index + 1}`,
        domain,
        draft.objective,
        draft.scenario,
        draft.question,
        draft.options.map((option, optionIndex) => ({
          id: optionIds[optionIndex],
          text: option,
        })),
        draft.correctIndexes.map((optionIndex) => optionIds[optionIndex]),
        draft.explanation,
        '1.1',
        now,
      );
    });
  }

  private async generateBatch(
    client: Anthropic,
    { domain, count, angle }: CcdvfBatch,
    now: Date,
    signal: AbortSignal,
  ) {
    // Structured outputs: the API constrains the reply to this JSON schema and
    // the SDK parses it with draftSchema, so no hand-written JSON.parse.
    const response = await client.messages.parse(
      {
        model: this.config.get<string>('CCDVF_MODEL') || 'claude-sonnet-5-5',
        max_tokens: 12000,
        system: SYSTEM,
        output_config: { format: zodOutputFormat(draftSchema) },
        messages: [
          {
            role: 'user',
            content: `Generate ${count} new questions for the domain "${domain}" on ${now
              .toISOString()
              .slice(0, 10)}. Use blueprint version 1.1.${
              angle ? ` Focus on ${angle}.` : ''
            }`,
          },
        ],
      },
      { signal },
    );
    const parsed = response.parsed_output;
    if (!parsed)
      throw new Error(
        `no parsable output (stop_reason: ${response.stop_reason})`,
      );
    return parsed.questions.slice(0, count).map((draft) => ({ domain, draft }));
  }
}
