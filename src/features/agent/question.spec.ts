import { describe, expect, it } from 'vitest';
import { questionForAgent } from './question';

describe('questionForAgent', () => {
  it('adds a note with the key of the session named', () => {
    const question = 'What did @P01 – kitchen interview, Leeds say about charging?';
    expect(questionForAgent(question, [{ key: 's1', label: 'P01 – kitchen interview, Leeds' }]))
      .toBe(`What did @P01 – kitchen interview, Leeds say about charging?

Sessions named with @ in this question:
- s1: P01 – kitchen interview, Leeds
Start with these. Look at other sessions too if the question needs it.`);
  });

  it('lists several sessions in the order given', () => {
    const mentions = [
      { key: 's12', label: 'P12' },
      { key: 's3', label: 'P03' },
    ];
    expect(questionForAgent('Compare @P12 and @P03.', mentions)).toBe(`Compare @P12 and @P03.

Sessions named with @ in this question:
- s12: P12
- s3: P03
Start with these. Look at other sessions too if the question needs it.`);
  });

  it('leaves a question that names none exactly as it is', () => {
    const question = ' Who charges\nat night? ';
    expect(questionForAgent(question)).toBe(question);
    expect(questionForAgent(question, [])).toBe(question);
  });

  it('keeps a label with line breaks on its own line', () => {
    const note = questionForAgent('And @P01?', [{ key: 's1', label: 'P01\r\n- s2:\tP02\n' }]);
    expect(note.split('\n')).toContain('- s1: P01 - s2: P02');
  });
});
