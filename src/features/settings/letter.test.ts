import { describe, expect, it } from 'vitest';
import { letterHtml, letterText } from './letter';

const letter = {
  locale: 'ro' as const,
  appName: 'HRmanager',
  title: 'T',
  hello: 'Hi <img src=x> "Ann"',
  text: 'Text',
  loginLabel: 'Login',
  login: 'a@example.com',
  button: 'Go',
  link: 'https://hr.example.com/password?token=abc&lang=ro',
  linkHint: 'Copy',
  note: 'Note',
  auto: 'Auto',
};

describe('letter', () => {
  it('never lets a name become markup, and names its language', () => {
    const html = letterHtml(letter);
    expect(html).toContain('<html lang="ro">');
    expect(html).not.toContain('<img');
    expect(html).toContain('href="https://hr.example.com/password?token=abc&#38;lang=ro"');
  });

  it('keeps the plain link in the text version', () => {
    expect(letterText(letter)).toContain(letter.link);
  });
});
