import { beforeEach, describe, expect, it } from 'vitest';
import type { Db } from '@/db';
import { createTestDb } from '@/test/db';
import { createUser } from '../settings/service';
import { countryName } from './countries';
import { countryFromText, knownSource, parseLanguages } from './profile';
import { createCandidateSchema, updateCandidateSchema } from './schema';
import { createCandidate, getCandidate, listCandidates, updateCandidate } from './service';

const base = { firstName: 'Ion', lastName: 'Rusu' };

describe('candidate form fields', () => {
  it('turns a typed country into its code, or keeps the text', () => {
    expect(countryFromText(' индия ')).toBe('IN');
    expect(countryFromText('Turcia')).toBe('TR');
    expect(countryFromText('Приднестровье')).toBe('Приднестровье');
    expect(countryName('Приднестровье', 'ru')).toBe('Приднестровье');
  });

  it('reads the typed country and source', () => {
    const parsed = createCandidateSchema.parse({
      ...base, country: 'other', countryOther: 'Индия', source: 'other', sourceOther: 'Ярмарка', languageCodes: 'en,ru',
    });
    expect(parsed).toMatchObject({ country: 'IN', source: 'Ярмарка', languageCodes: 'ru,en' });
    expect(parsed).not.toHaveProperty('countryOther');
    expect(updateCandidateSchema.parse({ ...base, id: '1', country: 'NP', source: '999.md' })).toMatchObject({ country: 'NP', source: '999.md' });
  });

  it('asks for the name of another country and source', () => {
    const result = createCandidateSchema.safeParse({ ...base, country: 'other', countryOther: ' ', source: 'other' });
    expect(result.error?.issues.map((i) => i.path[0])).toEqual(['countryOther', 'sourceOther']);
  });

  it('recognises sources and languages written earlier', () => {
    expect(knownSource('Рекомендация')).toBe('referral');
    expect(knownSource('facebook')).toBe('Facebook');
    expect(knownSource('Агент в Дели')).toBeNull();
    expect(parseLanguages('en,xx,ru')).toEqual(['ru', 'en']);
  });
});

describe('candidate people and old values', () => {
  let db: Db;
  let finder: number;
  beforeEach(async () => {
    db = await createTestDb();
    finder = (await createUser(db, { login: 'finder', name: 'Finder', password: 'password1', isRecruiter: true })).id;
  });

  it('filters by who found the candidate and by another country', async () => {
    await createCandidate(db, { ...base, country: 'MD', attractedByUserId: finder }, finder);
    await createCandidate(db, { ...base, firstName: 'Anil', country: 'Приднестровье' }, finder);
    const names = async (filter: Parameters<typeof listCandidates>[1]) => (await listCandidates(db, filter)).map((c) => c.firstName);
    expect(await names({ attracted: finder })).toEqual(['Ion']);
    expect(await names({ attracted: 'none' })).toEqual(['Anil']);
    expect(await names({ country: 'other' })).toEqual(['Anil']);
    expect(await names({ direction: 'foreign' })).toEqual(['Anil']);
    await expect(createCandidate(db, { ...base, country: 'MD', attractedByUserId: 9999 }, finder)).rejects.toThrow();
  });

  it('keeps the old profession and languages when the form no longer sends them', async () => {
    const { id } = await createCandidate(db, { ...base, country: 'MD', profession: 'Повар', languages: 'English, Hindi' }, finder);
    await updateCandidate(db, id, { ...base, country: 'MD', languageCodes: 'en' });
    expect(await getCandidate(db, id)).toMatchObject({ profession: 'Повар', languages: 'English, Hindi', languageCodes: 'en' });
  });
});
