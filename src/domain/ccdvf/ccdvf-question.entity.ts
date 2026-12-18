export const CCDVF_DOMAINS = [
  'agents',
  'applications',
  'claude-code',
  'evals',
  'models',
  'prompt-context',
  'security',
  'tools-mcp',
] as const;

export type CcdvfDomain = (typeof CCDVF_DOMAINS)[number];

export type CcdvfOption = { id: string; text: string };

export class CcdvfQuestion {
  constructor(
    public readonly id: string,
    public readonly domain: CcdvfDomain,
    public readonly objective: string,
    public readonly scenario: string,
    public readonly question: string,
    public readonly options: CcdvfOption[],
    public readonly correctOptionIds: string[],
    public readonly explanation: string,
    public readonly blueprintVersion: '1.1',
    public readonly publishedAt: Date,
  ) {
    if (options.length !== 4)
      throw new Error('CCDV-F questions need four options');
    if (![1, 2].includes(correctOptionIds.length))
      throw new Error('CCDV-F questions need one or two answers');
    if (
      !correctOptionIds.every((id) =>
        options.some((option) => option.id === id),
      )
    )
      throw new Error('Unknown correct option');
  }

  toPublic() {
    return {
      id: this.id,
      domain: this.domain,
      objective: this.objective,
      scenario: this.scenario,
      question: this.question,
      options: this.options,
      selectCount: this.correctOptionIds.length,
      blueprintVersion: this.blueprintVersion,
      correctOptionIds: this.correctOptionIds,
      explanation: this.explanation,
    };
  }
}
