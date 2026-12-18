import { CcdvfQuestion } from '../ccdvf-question.entity';

const create = (correct = ['A']) =>
  new CcdvfQuestion(
    'q1',
    'agents',
    'Runtime selection',
    'A sufficiently detailed scenario for the candidate.',
    'Which option is best?',
    ['A', 'B', 'C', 'D'].map((id) => ({ id, text: id })),
    correct,
    'A detailed explanation.',
    '1.1',
    new Date('2026-12-18'),
  );

describe('CcdvfQuestion', () => {
  it('never exposes fewer fields than the practice client needs', () => {
    expect(create().toPublic()).toMatchObject({
      id: 'q1',
      selectCount: 1,
      correctOptionIds: ['A'],
    });
  });
  it('rejects invalid answer contracts', () => {
    expect(() => create([])).toThrow('one or two');
    expect(() => create(['Z'])).toThrow('Unknown correct option');
  });
});
