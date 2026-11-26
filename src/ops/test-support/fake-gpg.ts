import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { decryptOpenPgp } from './openpgp-key';

/**
 * TEST ONLY: stands in for `gpg` where gpg-agent cannot run (no Unix sockets in the
 * sandbox). `--decrypt` is done in Node with the test key (integrity-checked, exit 2 on
 * failure, like gpg); every other call goes to the real gpg unchanged.
 */
const args = process.argv.slice(2);
if (!args.includes('--decrypt')) {
  const r = spawnSync(process.env.FAKE_GPG_REAL ?? 'gpg', args, { stdio: 'inherit' });
  process.exit(r.status ?? 2);
}
for (const required of ['--batch', '--output']) {
  if (!args.includes(required)) {
    process.stderr.write(`fake-gpg: missing ${required}\n`);
    process.exit(2);
  }
}
const out = args.indexOf('--output');
const input = args[args.length - 1];
try {
  const secret = JSON.parse(readFileSync(process.env.FAKE_GPG_SECRET ?? '', 'utf8'));
  const plain = decryptOpenPgp(readFileSync(input), secret);
  if (out < 0) process.stdout.write(plain);
  else writeFileSync(args[out + 1], plain, { flag: 'wx', mode: 0o600 });
} catch (error) {
  process.stderr.write(`gpg: decryption failed: ${(error as Error).message}\n`);
  process.exit(2);
}
