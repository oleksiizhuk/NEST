import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import Anthropic from '@anthropic-ai/sdk';
import { z } from 'zod';
import { ICcdvfGenerator } from '@application/ccdvf/ccdvf-generator.interface';
import {
  CCDVF_DOMAINS,
  CcdvfQuestion,
} from '@domain/ccdvf/ccdvf-question.entity';

const draftSchema = z.object({
  questions: z
    .array(
      z.object({
        domain: z.enum(CCDVF_DOMAINS),
        objective: z.string().min(3),
        scenario: z.string().min(30),
        question: z.string().min(10),
        options: z.array(z.string().min(2)).length(4),
        correctIndexes: z.array(z.number().int().min(0).max(3)).min(1).max(2),
        explanation: z.string().min(20),
      }),
    )
    .length(8),
});

const SYSTEM = `You write original practice questions for Claude Certified Developer – Foundations (CCDV-F), blueprint v1.1.
Return JSON only. Write exactly eight English scenario-based multiple-choice questions, one per domain: agents, applications, claude-code, evals, models, prompt-context, security, tools-mcp.
Every item has exactly four plausible options and one or two unambiguously correct answers. State no proprietary or recalled live-exam content. Test applied judgement, documented API behavior, failure diagnosis, trade-offs, and secure production practice. Avoid trivia, vague wording, trick wording, and answer-position patterns. The explanation must justify the correct choice and reject the closest distractor.
Schema: {"questions":[{"domain":"agents","objective":"...","scenario":"...","question":"...","options":["...","...","...","..."],"correctIndexes":[0],"explanation":"..."}]}`;

@Injectable()
export class AnthropicCcdvfGenerator implements ICcdvfGenerator {
  constructor(private readonly config: ConfigService) {}
  async generate(now: Date) {
    const client = new Anthropic({
      apiKey: this.config.getOrThrow<string>('ANTHROPIC_KEY'),
      maxRetries: 1,
    });
    const response = await client.messages.create({
      model: this.config.get<string>('CCDVF_MODEL') || 'claude-sonnet-5-5',
      max_tokens: 12000,
      system: SYSTEM,
      messages: [
        {
          role: 'user',
          content: `Generate the weekly set for ${now
            .toISOString()
            .slice(0, 10)}. Use blueprint version 1.1.`,
        },
      ],
    });
    const text = response.content
      .filter((block): block is Anthropic.TextBlock => block.type === 'text')
      .map((block) => block.text)
      .join('');
    const raw = JSON.parse(text.replace(/^```json\s*|\s*```$/g, '')) as unknown;
    const parsed = draftSchema.parse(raw);
    return parsed.questions.map((draft, index) => {
      const optionIds = ['A', 'B', 'C', 'D'];
      return new CcdvfQuestion(
        `gen-${now.toISOString().slice(0, 10)}-${draft.domain}-${index + 1}`,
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
