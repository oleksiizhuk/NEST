import { zodOutputFormat } from '@anthropic-ai/sdk/helpers/zod';
import { CCDVF_DOMAINS } from '@domain/ccdvf/ccdvf-question.entity';
import { draftSchema } from '../anthropic-ccdvf-generator';

const draft = (domain: string, correctIndexes = [0]) => ({
  domain,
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

  it('accepts one question per domain', () => {
    const json = JSON.stringify({
      questions: CCDVF_DOMAINS.map((d) => draft(d)),
    });
    expect(format.parse(json).questions).toHaveLength(8);
  });

  it('rejects a repeated domain and repeated answers', () => {
    const repeated = CCDVF_DOMAINS.map((d, i) => draft(i === 7 ? 'agents' : d));
    expect(() =>
      format.parse(JSON.stringify({ questions: repeated })),
    ).toThrow();
    const twice = CCDVF_DOMAINS.map((d) => draft(d, [1, 1]));
    expect(() => format.parse(JSON.stringify({ questions: twice }))).toThrow();
  });
});
