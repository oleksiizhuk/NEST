import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import Anthropic from '@anthropic-ai/sdk';
import { zodOutputFormat } from '@anthropic-ai/sdk/helpers/zod';
import { z } from 'zod';
import { ICcdvfGenerator } from '@application/ccdvf/ccdvf-generator.interface';
import {
  CCDVF_DOMAINS,
  CcdvfQuestion,
} from '@domain/ccdvf/ccdvf-question.entity';

export const draftSchema = z.object({
  questions: z
    .array(
      z.object({
        domain: z.enum(CCDVF_DOMAINS),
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
    .length(8)
    // One question per domain: the schema cannot say it, so it is checked here
    // (the SDK validates the parsed output with this zod object).
    .refine(
      (questions) =>
        new Set(questions.map((question) => question.domain)).size ===
        CCDVF_DOMAINS.length,
      { message: 'Expected exactly one question per CCDV-F domain' },
    ),
});

const SYSTEM = `You write original practice questions for Claude Certified Developer – Foundations (CCDV-F), blueprint v1.1.
Write exactly eight English scenario-based multiple-choice questions, one per domain: agents, applications, claude-code, evals, models, prompt-context, security, tools-mcp.
Every item has exactly four plausible options and one or two unambiguously correct answers. State no proprietary or recalled live-exam content. Test applied judgement, documented API behavior, failure diagnosis, trade-offs, and secure production practice. Avoid trivia, vague wording, trick wording, and answer-position patterns. The explanation must justify the correct choice and reject the closest distractor.`;

@Injectable()
export class AnthropicCcdvfGenerator implements ICcdvfGenerator {
  constructor(private readonly config: ConfigService) {}
  async generate(now: Date) {
    const client = new Anthropic({
      apiKey: this.config.getOrThrow<string>('ANTHROPIC_KEY'),
      maxRetries: 1,
    });
    // Structured outputs: the API constrains the reply to this JSON schema and
    // the SDK parses it with draftSchema, so no hand-written JSON.parse.
    const response = await client.messages.parse({
      model: this.config.get<string>('CCDVF_MODEL') || 'claude-sonnet-5-5',
      max_tokens: 12000,
      system: SYSTEM,
      output_config: { format: zodOutputFormat(draftSchema) },
      messages: [
        {
          role: 'user',
          content: `Generate a new set for ${now
            .toISOString()
            .slice(0, 10)}. Use blueprint version 1.1.`,
        },
      ],
    });
    const parsed = response.parsed_output;
    if (!parsed)
      throw new Error(
        `CCDV-F generator returned no parsable output (stop_reason: ${response.stop_reason})`,
      );
    // Per-run stamp (to the minute): a manual regeneration on the same day
    // must not collide with the cron's ids, which insertMany would skip.
    const stamp = now.toISOString().slice(0, 16).replace(':', '');
    return parsed.questions.map((draft, index) => {
      const optionIds = ['A', 'B', 'C', 'D'];
      return new CcdvfQuestion(
        `gen-${stamp}-${draft.domain}-${index + 1}`,
        draft.domain,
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
}
