import { createDecipheriv, createHash, generateKeyPairSync, sign } from 'node:crypto';

/**
 * TEST ONLY. A minimal OpenPGP v4 RSA key pair built with Node's crypto, plus a decryptor
 * for exactly what `gpg --encrypt --compress-algo none` produces for such a key.
 *
 * Why: in some sandboxes gpg cannot create keys or decrypt, because every secret-key
 * operation goes through gpg-agent, which needs a Unix socket the sandbox forbids.
 * Encrypting to a PUBLIC key needs no agent, so the backup's real `gpg --encrypt` runs
 * everywhere; this decryptor then proves the output is a genuine OpenPGP message that
 * opens with the matching private key and passes its integrity check (MDC).
 * Where gpg works fully, the tests also run a round trip with gpg's own key and decrypt.
 */

export type TestKeyPair = {
  /** Binary transferable public key: key packet, user id, positive self-certification. */
  publicKey: Buffer;
  fingerprint: string;
  /** RSA private parameters (hex), for `decryptOpenPgp`. */
  secret: { n: string; d: string };
};

function packet(tag: number, body: Buffer): Buffer {
  const len = body.length;
  let header: Buffer;
  if (len < 192) header = Buffer.from([0xc0 | tag, len]);
  else if (len < 8384) header = Buffer.from([0xc0 | tag, ((len - 192) >> 8) + 192, (len - 192) & 0xff]);
  else {
    header = Buffer.alloc(6);
    header[0] = 0xc0 | tag;
    header[1] = 0xff;
    header.writeUInt32BE(len, 2);
  }
  return Buffer.concat([header, body]);
}

function mpi(bytes: Buffer): Buffer {
  let i = 0;
  while (i < bytes.length - 1 && bytes[i] === 0) i++;
  const value = bytes.subarray(i);
  const bits = (value.length - 1) * 8 + (32 - Math.clz32(value[0]));
  const head = Buffer.alloc(2);
  head.writeUInt16BE(bits);
  return Buffer.concat([head, value]);
}

function u32(n: number): Buffer {
  const b = Buffer.alloc(4);
  b.writeUInt32BE(n);
  return b;
}

function subpacket(type: number, data: Buffer): Buffer {
  return Buffer.concat([Buffer.from([data.length + 1, type]), data]);
}

export function buildTestKeyPair(userId: string): TestKeyPair {
  const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const jwk = privateKey.export({ format: 'jwk' });
  const n = Buffer.from(jwk.n as string, 'base64url');
  const e = Buffer.from(jwk.e as string, 'base64url');
  const d = Buffer.from(jwk.d as string, 'base64url');
  void publicKey;
  const created = Math.floor(Date.now() / 1000) - 60;

  const keyBody = Buffer.concat([Buffer.from([4]), u32(created), Buffer.from([1]), mpi(n), mpi(e)]);
  const keyHashPrefix = Buffer.concat([Buffer.from([0x99, keyBody.length >> 8, keyBody.length & 0xff]), keyBody]);
  const fingerprintBytes = createHash('sha1').update(keyHashPrefix).digest();
  const uid = Buffer.from(userId, 'utf8');

  const hashed = Buffer.concat([
    subpacket(2, u32(created)),
    // certify (0x01), encrypt communications (0x04), encrypt storage (0x08)
    subpacket(27, Buffer.from([0x0d])),
    // preferred ciphers AES-256, AES-128; features: MDC only (no AEAD), so gpg uses SEIPD v1
    subpacket(11, Buffer.from([9, 7])),
    subpacket(30, Buffer.from([0x01])),
    subpacket(33, Buffer.concat([Buffer.from([4]), fingerprintBytes])),
  ]);
  const sigHead = Buffer.concat([Buffer.from([4, 0x13, 1, 8, hashed.length >> 8, hashed.length & 0xff]), hashed]);
  const trailer = Buffer.concat([Buffer.from([4, 0xff]), u32(sigHead.length)]);
  const toSign = Buffer.concat([keyHashPrefix, Buffer.from([0xb4]), u32(uid.length), uid, sigHead, trailer]);
  const digest = createHash('sha256').update(toSign).digest();
  const signature = sign('sha256', toSign, privateKey);
  const unhashed = subpacket(16, fingerprintBytes.subarray(12));
  const sigBody = Buffer.concat([
    sigHead,
    Buffer.from([unhashed.length >> 8, unhashed.length & 0xff]),
    unhashed,
    digest.subarray(0, 2),
    mpi(signature),
  ]);

  return {
    publicKey: Buffer.concat([packet(6, keyBody), packet(13, uid), packet(2, sigBody)]),
    fingerprint: fingerprintBytes.toString('hex').toUpperCase(),
    secret: { n: n.toString('hex'), d: d.toString('hex') },
  };
}

type Packet = { tag: number; body: Buffer };

/** Splits a packet sequence; supports old and new headers and partial body lengths. */
function readPackets(data: Buffer): Packet[] {
  const out: Packet[] = [];
  let pos = 0;
  while (pos < data.length) {
    const head = data[pos++];
    if (!(head & 0x80)) throw new Error('openpgp: bad packet header');
    if (head & 0x40) {
      const tag = head & 0x3f;
      const chunks: Buffer[] = [];
      for (;;) {
        const b0 = data[pos++];
        let len: number;
        let partial = false;
        if (b0 < 192) len = b0;
        else if (b0 < 224) len = ((b0 - 192) << 8) + data[pos++] + 192;
        else if (b0 === 255) {
          len = data.readUInt32BE(pos);
          pos += 4;
        } else {
          len = 1 << (b0 & 0x1f);
          partial = true;
        }
        if (pos + len > data.length) throw new Error('openpgp: truncated packet');
        chunks.push(data.subarray(pos, pos + len));
        pos += len;
        if (!partial) break;
      }
      out.push({ tag, body: Buffer.concat(chunks) });
    } else {
      const tag = (head >> 2) & 0x0f;
      const lt = head & 3;
      let len: number;
      if (lt === 0) len = data[pos++];
      else if (lt === 1) {
        len = data.readUInt16BE(pos);
        pos += 2;
      } else if (lt === 2) {
        len = data.readUInt32BE(pos);
        pos += 4;
      } else len = data.length - pos;
      if (pos + len > data.length) throw new Error('openpgp: truncated packet');
      out.push({ tag, body: data.subarray(pos, pos + len) });
      pos += len;
    }
  }
  return out;
}

function modPow(base: bigint, exp: bigint, mod: bigint): bigint {
  let result = 1n;
  base %= mod;
  while (exp > 0n) {
    if (exp & 1n) result = (result * base) % mod;
    base = (base * base) % mod;
    exp >>= 1n;
  }
  return result;
}

const CIPHERS: Record<number, { name: string; keyLen: number }> = {
  7: { name: 'aes-128-cfb', keyLen: 16 },
  8: { name: 'aes-192-cfb', keyLen: 24 },
  9: { name: 'aes-256-cfb', keyLen: 32 },
};

/** Decrypts an RSA + SEIPD v1 (MDC) message to the literal data; throws on any integrity failure. */
export function decryptOpenPgp(message: Buffer, secret: TestKeyPair['secret']): Buffer {
  const packets = readPackets(message);
  const pkesk = packets.find((p) => p.tag === 1);
  const seipd = packets.find((p) => p.tag === 18);
  if (!pkesk || !seipd) throw new Error('openpgp: not an encrypted message');
  if (pkesk.body[0] !== 3 || pkesk.body[9] !== 1) throw new Error('openpgp: unsupported session key packet');
  const cBits = pkesk.body.readUInt16BE(10);
  const c = BigInt('0x' + pkesk.body.subarray(12, 12 + Math.ceil(cBits / 8)).toString('hex'));
  const n = BigInt('0x' + secret.n);
  const k = secret.n.length / 2;
  const em = Buffer.from(modPow(c, BigInt('0x' + secret.d), n).toString(16).padStart(k * 2, '0'), 'hex');
  if (em[0] !== 0 || em[1] !== 2) throw new Error('openpgp: bad session key padding');
  const sep = em.indexOf(0, 2);
  const m = em.subarray(sep + 1);
  const cipher = CIPHERS[m[0]];
  if (!cipher || m.length !== 1 + cipher.keyLen + 2) throw new Error('openpgp: unsupported cipher');
  const key = m.subarray(1, 1 + cipher.keyLen);
  const sum = key.reduce((a, b) => (a + b) & 0xffff, 0);
  if (sum !== m.readUInt16BE(1 + cipher.keyLen)) throw new Error('openpgp: bad session key checksum');

  if (seipd.body[0] !== 1) throw new Error('openpgp: unsupported encrypted data version');
  const decipher = createDecipheriv(cipher.name, key, Buffer.alloc(16));
  const plain = Buffer.concat([decipher.update(seipd.body.subarray(1)), decipher.final()]);
  if (plain[14] !== plain[16] || plain[15] !== plain[17]) throw new Error('openpgp: bad prefix (wrong key)');
  const mdcAt = plain.length - 22;
  if (plain[mdcAt] !== 0xd3 || plain[mdcAt + 1] !== 0x14) throw new Error('openpgp: missing integrity check');
  const expected = createHash('sha1').update(plain.subarray(0, mdcAt + 2)).digest();
  if (!expected.equals(plain.subarray(mdcAt + 2))) throw new Error('openpgp: integrity check failed');

  const inner = readPackets(plain.subarray(18, mdcAt));
  const literal = inner.find((p) => p.tag === 11);
  if (!literal) throw new Error('openpgp: no literal data');
  const nameLen = literal.body[1];
  return literal.body.subarray(2 + nameLen + 4);
}
