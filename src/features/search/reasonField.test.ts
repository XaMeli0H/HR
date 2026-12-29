import { describe, expect, it } from 'vitest';
import { openReason, reasonAfterMark, reasonAnswered, reasonSent, reasonToSend, typeReason } from './reasonField';

const empty = openReason('bad', null);
const saved = openReason('bad', 'посредник');

describe('reasonToSend', () => {
  it.each(['leaving', 'button'] as const)('sends nothing by %s while the words are as they were saved', (by) => {
    expect(reasonToSend(empty, 'bad', by)).toBeNull();
    expect(reasonToSend(typeReason(empty, '  \n', 'bad'), 'bad', by)).toBeNull();
    expect(reasonToSend(saved, 'bad', by)).toBeNull();
    expect(reasonToSend(typeReason(saved, 'посредник ', 'bad'), 'bad', by)).toBeNull();
  });

  it('sends the words when the field is left, without the spaces around them', () => {
    expect(reasonToSend(typeReason(empty, ' посредник\n', 'bad'), 'bad', 'leaving')).toBe('посредник');
  });

  it('sends an empty reason when the saved one is erased', () => {
    expect(reasonToSend(typeReason(saved, '', 'bad'), 'bad', 'leaving')).toBe('');
  });

  it('sends the words once when it is the save button that took the person off the field', () => {
    const left = reasonSent(typeReason(empty, 'посредник', 'bad'), 'посредник', 'bad');
    expect(reasonToSend(left, 'bad', 'button')).toBeNull();
    expect(reasonToSend(reasonAnswered(left, 'посредник', true), 'bad', 'button')).toBeNull();
  });

  it('sends what is typed on while the first words are on their way', () => {
    const left = reasonSent(typeReason(saved, 'дорого', 'bad'), 'дорого', 'bad');
    expect(reasonToSend(typeReason(left, 'дорого и далеко', 'bad'), 'bad', 'leaving')).toBe('дорого и далеко');
    // Saved before, but the words on their way are about to replace it.
    expect(reasonToSend(typeReason(left, 'посредник', 'bad'), 'bad', 'leaving')).toBe('посредник');
  });

  it('sends nothing for a finding without a mark', () => {
    const typed = typeReason(openReason('none', null), 'посредник', 'none');
    expect(reasonToSend(typed, 'none', 'leaving')).toBeNull();
    expect(reasonToSend(typed, 'none', 'button')).toBeNull();
  });

  it('gives words typed for one mark to another only by the button', () => {
    const typed = typeReason(empty, 'посредник', 'bad');
    expect(reasonToSend(typed, 'good', 'leaving')).toBeNull();
    expect(reasonToSend(typed, 'good', 'button')).toBe('посредник');
  });

  it('takes words given to another mark by the button for typed for it', () => {
    const given = reasonSent(typeReason(empty, 'посредник', 'bad'), 'посредник', 'good');
    expect(reasonToSend(reasonAnswered(given, 'посредник', false), 'good', 'leaving')).toBe('посредник');
  });
});

describe('reasonAnswered', () => {
  it('keeps the words after a failure and has them sent again', () => {
    const typed = typeReason(saved, 'дорого', 'bad');
    const failed = reasonAnswered(reasonSent(typed, 'дорого', 'bad'), 'дорого', false);
    expect(failed).toEqual(typed);
    expect(reasonToSend(failed, 'bad', 'leaving')).toBe('дорого');
  });

  it('does not take the words sent last for answered with the ones before them', () => {
    const first = reasonSent(typeReason(empty, 'дорого', 'bad'), 'дорого', 'bad');
    const second = reasonSent(typeReason(first, 'далеко', 'bad'), 'далеко', 'bad');
    const answered = reasonAnswered(second, 'дорого', true);
    expect(answered).toMatchObject({ typed: 'далеко', saved: 'дорого', sent: 'далеко' });
    expect(reasonToSend(answered, 'bad', 'leaving')).toBeNull();
  });
});

describe('reasonAfterMark', () => {
  it('takes a saved reason out of the field with the mark it was given for', () => {
    expect(reasonAfterMark(saved, 'good')).toEqual(openReason('good', null));
  });

  it('takes out words saved on the way to the button of the new mark', () => {
    const left = reasonSent(typeReason(empty, 'посредник', 'bad'), 'посредник', 'bad');
    expect(reasonAfterMark(reasonAnswered(left, 'посредник', true), 'good')).toEqual(openReason('good', null));
  });

  it('leaves words not saved yet in the field, but not to be saved by themselves', () => {
    const marked = reasonAfterMark(typeReason(saved, 'дорого', 'bad'), 'good');
    expect(marked.typed).toBe('дорого');
    expect(reasonToSend(marked, 'good', 'leaving')).toBeNull();
    expect(reasonToSend(marked, 'good', 'button')).toBe('дорого');
  });

  it('has words typed for the new mark before its answer saved like any others', () => {
    const marked = reasonAfterMark(typeReason(saved, 'недорого', 'good'), 'good');
    expect(reasonToSend(marked, 'good', 'leaving')).toBe('недорого');
  });
});
