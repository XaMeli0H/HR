import { describe, expect, it } from 'vitest';
import { deployedVersion } from './version';

const sha = '6af6c16d0c0ffee0123456789abcdef012345678';

describe('deployedVersion', () => {
  it('is the first seven characters of the commit a Vercel deployment was built from', () => {
    expect(deployedVersion({ VERCEL: '1', VERCEL_ENV: 'production', VERCEL_GIT_COMMIT_SHA: sha })).toBe('6af6c16');
    expect(deployedVersion({ VERCEL: '1', VERCEL_ENV: 'preview', VERCEL_GIT_COMMIT_SHA: sha })).toBe('6af6c16');
    expect(deployedVersion({ VERCEL: '1', VERCEL_GIT_COMMIT_SHA: ` ${sha.toUpperCase()}\n` })).toBe('6af6c16');
    expect(deployedVersion({ VERCEL: '1', VERCEL_GIT_COMMIT_SHA: 'a'.repeat(64) })).toBe('aaaaaaa');
    expect(deployedVersion({ VERCEL: '1', VERCEL_GIT_COMMIT_SHA: '6af6c16' })).toBe('6af6c16');
  });

  it('is unknown off Vercel, also on a computer that merely holds the project variables', () => {
    expect(deployedVersion({})).toBeNull();
    expect(deployedVersion({ VERCEL_GIT_COMMIT_SHA: sha })).toBeNull();
    expect(deployedVersion({ VERCEL: '1', VERCEL_ENV: 'development', VERCEL_GIT_COMMIT_SHA: sha })).toBeNull();
  });

  it('is unknown for a deployment not made from a commit, and is never anything but a commit number', () => {
    expect(deployedVersion({ VERCEL: '1' })).toBeNull();
    expect(deployedVersion({ VERCEL: '1', VERCEL_GIT_COMMIT_SHA: '' })).toBeNull();
    expect(deployedVersion({ VERCEL: '1', VERCEL_GIT_COMMIT_SHA: '6af6c1' })).toBeNull();
    expect(deployedVersion({ VERCEL: '1', VERCEL_GIT_COMMIT_SHA: 'a'.repeat(65) })).toBeNull();
    expect(deployedVersion({ VERCEL: '1', VERCEL_GIT_COMMIT_SHA: '<b>main</b>' })).toBeNull();
    expect(deployedVersion({ VERCEL: '1', VERCEL_GIT_COMMIT_SHA: `${sha} extra` })).toBeNull();
  });
});
