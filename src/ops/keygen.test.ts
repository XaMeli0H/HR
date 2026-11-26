import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { Decrypter, Encrypter } from 'age-encryption';
import { beforeEach, describe, expect, it } from 'vitest';
import { classifyDecryptError, loadIdentity, MESSAGES, validateRecipient } from './age';
import { generateKeyFile, parseKeygenArgs } from './keygen';
import type { Log } from './log';

const quiet = (): Log & { lines: string[] } => {
  const lines: string[] = [];
  return { lines, info: (l) => lines.push(l), error: (l) => lines.push(`ERR ${l}`) };
};
const PASS = 'a long enough passphrase';

let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(path.join(os.tmpdir(), 'hr-keygen-'));
  return () => rm(dir, { recursive: true, force: true });
});

describe('backup:keygen', () => {
  it('writes a passphrase-protected key file with mode 0600 and prints the public key', async () => {
    const log = quiet();
    const out = path.join(dir, 'owner.age');
    const { recipient } = await generateKeyFile({ out, passphrase: PASS, log, scryptWorkFactor: 10 });
    expect(recipient).toMatch(/^age1[02-9ac-hj-np-z]{58}$/);
    expect((await stat(out)).mode & 0o777).toBe(0o600);
    const text = await readFile(out, 'utf8');
    expect(text.startsWith('-----BEGIN AGE ENCRYPTED FILE-----')).toBe(true);
    expect(text).not.toMatch(/AGE-SECRET-KEY/);
    expect(log.lines).toContain(recipient);
    expect(log.lines.join('\n')).toMatch(/никогда не копируйте/i);

    // The identity inside matches the printed recipient: a file encrypted to it opens.
    const identity = await loadIdentity(out, async () => PASS);
    const e = new Encrypter();
    e.addRecipient(recipient);
    const d = new Decrypter();
    d.addIdentity(identity);
    expect(await d.decrypt(await e.encrypt('hello'), 'text')).toBe('hello');
  });

  it('the wrong passphrase gives its own message', async () => {
    const out = path.join(dir, 'owner.age');
    await generateKeyFile({ out, passphrase: PASS, log: quiet(), scryptWorkFactor: 10 });
    await expect(loadIdentity(out, async () => 'wrong passphrase!')).rejects.toThrow(MESSAGES.wrongPassphrase);
  });

  it('--no-passphrase writes the plain identity, with a warning', async () => {
    const log = quiet();
    const out = path.join(dir, 'plain.txt');
    const { recipient } = await generateKeyFile({ out, passphrase: null, log });
    const text = await readFile(out, 'utf8');
    expect(text).toMatch(/^# created: /);
    expect(text).toContain(`# public key: ${recipient}`);
    expect(text).toMatch(/^AGE-SECRET-KEY-1[0-9A-Z]+$/m);
    expect(log.lines.some((l) => l.startsWith('ERR') && /не защищён/.test(l))).toBe(true);
    expect(await loadIdentity(out, async () => 'unused')).toMatch(/^AGE-SECRET-KEY-1/);
  });

  it('never overwrites an existing file', async () => {
    const out = path.join(dir, 'owner.age');
    await writeFile(out, 'the only copy of an old key');
    await expect(generateKeyFile({ out, passphrase: null, log: quiet() })).rejects.toThrow(/уже существует/);
    expect(await readFile(out, 'utf8')).toBe('the only copy of an old key');
  });

  it('refuses a short passphrase', async () => {
    await expect(generateKeyFile({ out: path.join(dir, 'k'), passphrase: 'short', log: quiet() })).rejects.toThrow(/короткая/);
  });

  it('parses its arguments', () => {
    expect(parseKeygenArgs(['--out', 'k.age'])).toEqual({ out: 'k.age', noPassphrase: false });
    expect(parseKeygenArgs(['--out', 'k.txt', '--no-passphrase'])).toEqual({ out: 'k.txt', noPassphrase: true });
    expect(parseKeygenArgs([])).toBeNull();
    expect(parseKeygenArgs(['--out'])).toBeNull();
    expect(parseKeygenArgs(['--out', 'k', '--force'])).toBeNull();
  });
});

describe('identity files', () => {
  it('missing, not a key, damaged: clear messages', async () => {
    await expect(loadIdentity(path.join(dir, 'none'), async () => '')).rejects.toThrow(/не найден/);
    await writeFile(path.join(dir, 'notes.txt'), 'hello');
    await expect(loadIdentity(path.join(dir, 'notes.txt'), async () => '')).rejects.toThrow(/нет ключа age/);
    const out = path.join(dir, 'owner.age');
    await generateKeyFile({ out, passphrase: PASS, log: quiet(), scryptWorkFactor: 10 });
    const text = await readFile(out, 'utf8');
    const lines = text.split('\n');
    lines[2] = lines[2].slice(0, 10) + (lines[2][10] === 'A' ? 'B' : 'A') + lines[2].slice(11);
    await writeFile(out, lines.join('\n'));
    await expect(loadIdentity(out, async () => PASS)).rejects.toThrow(/повреждён/);
  });
});

describe('recipients and errors', () => {
  it('validates the shape and the checksum of a recipient', async () => {
    const out = path.join(dir, 'k.txt');
    const { recipient } = await generateKeyFile({ out, passphrase: null, log: quiet() });
    expect(validateRecipient(` ${recipient} `)).toBe(recipient);
    const last = recipient.at(-1) === 'q' ? 'p' : 'q';
    for (const bad of ['', 'age1', recipient.toUpperCase(), recipient.slice(0, -1) + last, 'ssh-ed25519 AAAA', `${recipient}x`]) {
      expect(() => validateRecipient(bad), bad).toThrow(/HR_BACKUP_AGE_RECIPIENT/);
    }
  });

  it('classifies decryption errors', () => {
    expect(classifyDecryptError(new Error("no identity matched any of the file's recipients"))).toBe('wrongKey');
    for (const m of ['invalid header HMAC', 'invalid version line', 'invalid stanza', 'invalid tag', 'final chunk is empty']) {
      expect(classifyDecryptError(new Error(m))).toBe('damaged');
    }
  });
});
