import { describe, expect, it } from 'vitest';
import { listAge } from './listAge';

describe('listAge', () => {
  it('finds no reading behind while nothing is marked', () => {
    const lists = listAge();
    expect(lists.isBehind(1)).toBe(false);
    expect(lists.isBehind(2)).toBe(false);
    expect(lists.isBehind(1)).toBe(false);
  });

  it('finds a reading made before a mark behind, and asks for it once', () => {
    const lists = listAge();
    lists.isBehind(10);
    lists.mark(20);
    expect(lists.isBehind(10)).toBe(true);
    expect(lists.isBehind(10)).toBe(false);
  });

  it('takes a reading made after a mark for fresh', () => {
    const lists = listAge();
    lists.mark(20);
    expect(lists.isBehind(30)).toBe(false);
  });

  it('still finds an older reading behind after a fresh one was shown', () => {
    const lists = listAge();
    lists.isBehind(10);
    lists.mark(20);
    expect(lists.isBehind(30)).toBe(false);
    expect(lists.isBehind(10)).toBe(true);
  });

  it('finds a reading made in the same instant as a mark behind', () => {
    const lists = listAge();
    lists.mark(20);
    expect(lists.isBehind(20)).toBe(true);
  });

  it('finds a new reading made before a mark behind when it is first shown', () => {
    const lists = listAge();
    lists.mark(20);
    expect(lists.isBehind(10)).toBe(true);
  });

  it('keeps a mark made while a refresh is on its way', () => {
    const lists = listAge();
    expect(lists.isBehind(10)).toBe(false);
    lists.mark(20);
    expect(lists.isBehind(10)).toBe(true);
    lists.mark(40);
    expect(lists.isBehind(30)).toBe(true);
    expect(lists.isBehind(50)).toBe(false);
  });

  // It is unknown whether anything was written.
  it.each([10, 20])('finds the reading %s, shown before an answer got lost, behind', (stamp) => {
    const lists = listAge();
    lists.isBehind(10);
    lists.isBehind(20);
    lists.mark();
    expect(lists.isBehind(stamp)).toBe(true);
  });

  it('takes a reading made after an answer got lost for fresh', () => {
    const lists = listAge();
    lists.isBehind(10);
    lists.isBehind(20);
    lists.mark();
    expect(lists.isBehind(30)).toBe(false);
  });

  it('finds the latest reading behind when an answer got lost on an older one', () => {
    const lists = listAge();
    lists.isBehind(20);
    lists.isBehind(10);
    lists.mark();
    expect(lists.isBehind(20)).toBe(true);
  });

  it('does not refresh over and over when the clock of the server is set back', () => {
    const lists = listAge();
    lists.mark(100);
    expect(lists.isBehind(50)).toBe(true);
    expect(lists.isBehind(60)).toBe(false);
  });

  it('does not move back for an earlier mark whose answer came later', () => {
    const lists = listAge();
    lists.mark(40);
    lists.mark(20);
    expect(lists.isBehind(30)).toBe(true);
  });
});
