import { ConfigService } from '@nestjs/config';
import { Logger } from '@nestjs/common';
import { zodOutputFormat } from '@anthropic-ai/sdk/helpers/zod';
import { CCDVF_DOMAINS } from '@domain/ccdvf/ccdvf-question.entity';
import {
  AnthropicCcdvfGenerator,
  CCDVF_QUESTIONS_PER_DOMAIN,
  draftSchema,
  planBatches,
} from '../anthropic-ccdvf-generator';

const mockParse = jest.fn();
jest.mock('@anthropic-ai/sdk', () => ({
  __esModule: true,
  default: jest.fn(() => ({ messages: { parse: mockParse } })),
}));

const draft = (correctIndexes = [0]) => ({
  objective: 'Choose a workflow',
  scenario: 'A team ships a support bot that must escalate refunds to a human.',
  question: 'Which design fits best?',
  options: ['Option one', 'Option two', 'Option three', 'Option four'],
  correctIndexes,
  explanation: 'The first option keeps a human in the loop for refunds.',
});

describe('CCDV-F generator output format', () => {
  const format = zodOutputFormat(draftSchema);

  it('builds a JSON schema for structured outputs', () => {
    expect(format.type).toBe('json_schema');
    expect(format.schema).toHaveProperty('properties.questions');
  });

  it('rejects an empty set and repeated answers', () => {
    const parse = (questions: unknown[]) =>
      format.parse(JSON.stringify({ questions }));
    expect(parse([draft()]).questions).toHaveLength(1);
    expect(() => parse([])).toThrow();
    expect(() => parse([draft([1, 1])])).toThrow();
  });
});

describe('planBatches', () => {
  it('covers 70 questions in calls of at most 7', () => {
    const batches = planBatches();
    expect(batches.reduce((sum, batch) => sum + batch.count, 0)).toBe(70);
    expect(Math.max(...batches.map((batch) => batch.count))).toBe(7);
    for (const domain of CCDVF_DOMAINS) {
      const own = batches.filter((batch) => batch.domain === domain);
      expect(own.reduce((sum, batch) => sum + batch.count, 0)).toBe(
        CCDVF_QUESTIONS_PER_DOMAIN[domain],
      );
      expect(new Set(own.map((batch) => batch.angle)).size).toBe(own.length);
      if (own.length > 1) expect(own.every((batch) => batch.angle)).toBe(true);
    }
  });
});

describe('AnthropicCcdvfGenerator', () => {
  const now = new Date('2026-12-19T10:00:00.000Z');
  const generator = new AnthropicCcdvfGenerator(
    new ConfigService({ ANTHROPIC_KEY: 'test-key' }),
  );
  const reply = {
    parsed_output: { questions: Array.from({ length: 7 }, () => draft()) },
  };

  beforeEach(() => {
    mockParse.mockReset();
    jest.spyOn(Logger.prototype, 'error').mockImplementation();
  });
  afterEach(() => jest.restoreAllMocks());

  it('returns 70 questions with unique ids', async () => {
    mockParse.mockResolvedValue(reply);
    const questions = await generator.generate(now);
    expect(questions).toHaveLength(70);
    expect(new Set(questions.map((question) => question.id)).size).toBe(70);
  });

  it('keeps finished calls when one fails', async () => {
    mockParse.mockResolvedValue(reply);
    mockParse.mockRejectedValueOnce(new Error('overloaded'));
    const questions = await generator.generate(now);
    expect(questions).toHaveLength(70 - planBatches()[0].count);
  });

  it('throws when every call fails', async () => {
    mockParse.mockRejectedValue(new Error('overloaded'));
    await expect(generator.generate(now)).rejects.toThrow('All CCDV-F');
  });
});
