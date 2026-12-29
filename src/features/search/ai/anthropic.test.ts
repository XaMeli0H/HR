import { inspect } from 'node:util';
import Anthropic, { APIConnectionError, APIConnectionTimeoutError, APIError, APIUserAbortError } from '@anthropic-ai/sdk';
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest';
import { z } from 'zod';
import { AI_TIMEOUT_MS } from '../const';
import { createAnthropicAi, type AnthropicLike } from './anthropic';
import type { AiCall } from './types';

const schema = z.object({ answer: z.string() });
const call: AiCall<{ answer: string }> = {
  model: 'claude-opus-5-6',
  effort: 'medium',
  system: ['rules', 'request'],
  user: 'adverts',
  schema,
  maxTokens: 1234,
};
const USAGE = { inputTokens: 10, cacheWriteTokens: 20, cacheReadTokens: 30, outputTokens: 40 };

const text = (value: string): Anthropic.TextBlock => ({ type: 'text', text: value, citations: null });
const thinking: Anthropic.ThinkingBlock = { type: 'thinking', thinking: 'hm', signature: 's' };

function message(over: Partial<Anthropic.Message> = {}, usage: Partial<Anthropic.Usage> = {}): Anthropic.Message {
  return {
    id: 'msg_1',
    type: 'message',
    role: 'assistant',
    model: 'claude-answered',
    container: null,
    diagnostics: null,
    content: [text('{"answer":"yes"}')],
    stop_reason: 'end_turn',
    stop_details: null,
    stop_sequence: null,
    usage: {
      input_tokens: 10,
      cache_creation_input_tokens: 20,
      cache_read_input_tokens: 30,
      output_tokens: 40,
      cache_creation: null,
      inference_geo: null,
      output_tokens_details: null,
      server_tool_use: null,
      service_tier: null,
      speed: null,
      ...usage,
    },
    ...over,
  };
}

type Sent = Parameters<AnthropicLike['messages']['create']>;

function stub(answer: () => Anthropic.Message) {
  const sent: Sent[] = [];
  const client: AnthropicLike = {
    messages: {
      create: async (...args: Sent) => {
        sent.push(args);
        return answer();
      },
    },
  };
  return { sent, ai: createAnthropicAi({ client }) };
}

const answering = (over: Partial<Anthropic.Message> = {}) => stub(() => message(over)).ai.call(call);

const failing = (error: unknown) =>
  stub(() => {
    throw error;
  }).ai.call(call);

// The failures are written to the log of the server: kept out of the output of the tests.
let log: MockInstance<typeof console.error>;
beforeEach(() => {
  log = vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe('the request', () => {
  it('has the asked shape', async () => {
    const { ai, sent } = stub(() => message());
    await ai.call(call);
    expect(sent).toHaveLength(1);
    const [body, options] = sent[0];
    expect(body).toEqual({
      model: 'claude-opus-5-6',
      max_tokens: 1234,
      thinking: { type: 'adaptive' },
      output_config: {
        effort: 'medium',
        format: { type: 'json_schema', schema: expect.objectContaining({ type: 'object' }) },
      },
      system: [
        { type: 'text', text: 'rules' },
        { type: 'text', text: 'request', cache_control: { type: 'ephemeral' } },
      ],
      messages: [{ role: 'user', content: 'adverts' }],
      // the price list counts the global price; a workspace set to `us` is dearer
      inference_geo: 'global',
    });
    expect(Object.keys(body.output_config?.format ?? {}).sort()).toEqual(['schema', 'type']);
    expect(options).toEqual({ timeout: AI_TIMEOUT_MS, maxRetries: 0 });
  });

  it('has no system field without system blocks', async () => {
    const { ai, sent } = stub(() => message());
    await ai.call({ ...call, system: [] });
    expect(sent[0][0]).not.toHaveProperty('system');
  });

  it('opens the message with the context, which has a cache mark of its own', async () => {
    const { ai, sent } = stub(() => message());
    await ai.call({ ...call, context: 'examples' });
    const [body] = sent[0];
    expect(body.messages).toEqual([
      {
        role: 'user',
        content: [
          { type: 'text', text: 'examples', cache_control: { type: 'ephemeral' } },
          { type: 'text', text: 'adverts' },
        ],
      },
    ]);
    expect(body.system).toEqual([
      { type: 'text', text: 'rules' },
      { type: 'text', text: 'request', cache_control: { type: 'ephemeral' } },
    ]);
    // nowhere else: the service takes four marks at most
    expect(JSON.stringify(body).match(/"cache_control"/g)).toHaveLength(2);
  });

  // The service turns down an empty block.
  it.each([undefined, ''])('is the same to the byte with the context %j as without one', async (context) => {
    const { ai, sent } = stub(() => message());
    await ai.call(call);
    await ai.call({ ...call, context });
    expect(JSON.stringify(sent[1][0])).toBe(JSON.stringify(sent[0][0]));
  });

  it('is not sent when the schema cannot be described to the service', async () => {
    const { ai, sent } = stub(() => message());
    const result = await ai.call({ ...call, schema: z.object({ when: z.date() }) });
    expect(result).toEqual({ ok: false, reason: 'failed', spent: 'nothing' });
    expect(sent).toHaveLength(0);
  });
});

describe('the answer', () => {
  it('gives the parsed data, the usage and the model', async () => {
    expect(await answering()).toEqual({ ok: true, data: { answer: 'yes' }, usage: USAGE, model: 'claude-answered' });
  });

  it('counts missing cache fields as zero', async () => {
    const { ai } = stub(() => message({}, { cache_creation_input_tokens: null, cache_read_input_tokens: null }));
    expect(await ai.call(call)).toMatchObject({ usage: { ...USAGE, cacheWriteTokens: 0, cacheReadTokens: 0 } });
  });

  it('reads the last text block and skips the rest', async () => {
    const result = await answering({ content: [thinking, text('Checking.'), text('{"answer":"yes"}'), thinking] });
    expect(result).toMatchObject({ ok: true, data: { answer: 'yes' } });
  });

  // What the library hands over for a 200 that is not the message it should be.
  const broken: Array<[string, unknown]> = [
    ['an HTML page', '<html></html>'],
    ['an empty body', null],
    ['no body at all', undefined],
    ['no usage', { ...message(), usage: undefined }],
    ['an empty usage', { ...message(), usage: {} }],
    ['no output count', { ...message(), usage: { input_tokens: 1 } }],
    ['a count that is not a number', { ...message(), usage: { input_tokens: '1', output_tokens: 2 } }],
  ];

  it.each(broken)('is badOutput of unknown cost for %s', async (_name, value) => {
    // `as`: the point is an answer that breaks the declared type
    const { ai } = stub(() => value as Anthropic.Message);
    expect(await ai.call(call)).toEqual({ ok: false, reason: 'badOutput', spent: 'unknown' });
  });

  it('is badOutput, with the usage, for a message without content', async () => {
    const { ai } = stub(() => ({ ...message(), content: undefined }) as Partial<Anthropic.Message> as Anthropic.Message);
    expect(await ai.call(call)).toEqual({ ok: false, reason: 'badOutput', spent: USAGE });
  });

  it('accepts stop_sequence as a finished answer', async () => {
    expect(await answering({ stop_reason: 'stop_sequence' })).toMatchObject({ ok: true });
  });

  it.each([
    ['text that is not JSON', 'not json'],
    ['JSON of another shape', '{"answer":1}'],
    ['no text at all', ''],
  ])('is badOutput for %s', async (_name, value) => {
    expect(await answering({ content: [text(value)] })).toEqual({ ok: false, reason: 'badOutput', spent: USAGE });
  });

  it('is badOutput, still with the usage, when checking the answer throws', async () => {
    const throwing = z.object({
      answer: z.string().refine(() => {
        throw new Error('boom');
      }),
    });
    const { ai } = stub(() => message());
    expect(await ai.call({ ...call, schema: throwing })).toEqual({ ok: false, reason: 'badOutput', spent: USAGE });
  });

  it.each([
    ['refusal', 'refusal'],
    ['max_tokens', 'cutOff'],
    ['model_context_window_exceeded', 'cutOff'],
    ['schema_enforcement_failed', 'badOutput'],
    ['pause_turn', 'badOutput'],
    ['tool_use', 'badOutput'],
    [null, 'badOutput'],
  ] as const)('maps the stop reason %s to %s', async (stopReason, reason) => {
    expect(await answering({ stop_reason: stopReason })).toEqual({ ok: false, reason, spent: USAGE });
  });
});

/** An error as the library makes it from a response of this status. */
const httpError = (status: number, errorCode?: string) =>
  APIError.generate(
    status,
    { type: 'error', error: { type: 'x', message: 'x', details: errorCode ? { error_code: errorCode } : null } },
    'x',
    new Headers(),
  );

describe('errors', () => {
  it.each([
    [400, 'refused', 'nothing'],
    [404, 'refused', 'nothing'],
    [409, 'refused', 'nothing'],
    [412, 'refused', 'nothing'],
    [413, 'refused', 'nothing'],
    [422, 'refused', 'nothing'],
    [431, 'refused', 'nothing'],
    [401, 'auth', 'nothing'],
    [403, 'auth', 'nothing'],
    [402, 'spendLimit', 'nothing'],
    [429, 'rateLimited', 'nothing'],
    [529, 'overloaded', 'nothing'],
    [503, 'overloaded', 'unknown'],
    [408, 'failed', 'unknown'],
    [499, 'failed', 'unknown'],
    [500, 'failed', 'unknown'],
    [501, 'failed', 'unknown'],
    [502, 'failed', 'unknown'],
    [504, 'failed', 'unknown'],
    [418, 'failed', 'unknown'],
  ] as const)('maps status %i to %s, spent %s', async (status, reason, spent) => {
    expect(await failing(httpError(status))).toEqual({ ok: false, reason, spent });
  });

  /** As the service words a refusal: a type and a message, without a code. */
  const worded = (status: number, message: string, type = 'invalid_request_error') =>
    APIError.generate(status, { type: 'error', error: { type, message } }, undefined, new Headers());

  it.each([
    'Your credit balance is too low to access the Anthropic API. Please go to Plans & Billing.',
    'CREDIT BALANCE is too low',
  ])('reads an empty account in a 400 that says "%s"', async (words) => {
    expect(await failing(worded(400, words))).toEqual({ ok: false, reason: 'spendLimit', spent: 'nothing' });
  });

  // The limit the owner sets in the console of the service, for the account or for a workspace of it.
  it.each([
    'You have reached your specified API usage limits. You will regain access on 2027-01-01 at 00:00 UTC.',
    'You have reached your specified workspace API usage limits. You will regain access on 2027-01-01 at 00:00 UTC.',
    'YOU HAVE REACHED YOUR SPECIFIED API USAGE LIMITS.',
  ])('reads a limit set by the owner in a 400 that says "%s"', async (words) => {
    expect(await failing(worded(400, words))).toEqual({ ok: false, reason: 'spendLimit', spent: 'nothing' });
  });

  it.each([
    [400, 'You have reached your specified API usage limits.', 'x'],
    [413, 'You have reached your specified API usage limits.', 'invalid_request_error'],
    [400, 'max_tokens: must be at least 1', 'invalid_request_error'],
    [400, 'Your credit balance is too low', 'x'],
    [413, 'Your credit balance is too low', 'invalid_request_error'],
  ])('takes a %i saying "%s" of type %s for a plain refusal', async (status, words, type) => {
    expect(await failing(worded(status, words, type))).toEqual({ ok: false, reason: 'refused', spent: 'nothing' });
  });

  it.each([
    ['enforced_spend_limit_reached', 'spendLimit'],
    ['contract_spend_limit_reached', 'spendLimit'],
    ['something_else', 'rateLimited'],
  ])('reads the code %s of a 429 as %s', async (code, reason) => {
    expect(await failing(httpError(429, code))).toEqual({ ok: false, reason, spent: 'nothing' });
  });

  it.each([
    ['an abort', new APIUserAbortError(), 'failed'],
    ['a broken connection', new APIConnectionError({ message: 'x' }), 'network'],
    ['a timeout', new APIConnectionTimeoutError(), 'network'],
    ['an error without a status', new APIError(undefined, undefined, 'x', undefined), 'failed'],
    ['any other error', new Error('x'), 'failed'],
  ])('treats %s as possibly charged', async (_name, error, reason) => {
    expect(await failing(error)).toEqual({ ok: false, reason, spent: 'unknown' });
  });
});

describe('the log of the server', () => {
  const secret: AiCall<{ answer: string }> = {
    ...call,
    system: ['secret rules', 'secret condition'],
    context: 'secret examples',
    user: 'secret advert',
  };
  const failingSecret = (error: unknown) =>
    stub(() => {
      throw error;
    }).ai.call(secret);
  /** The fields of the only line written. */
  const line = () => {
    expect(log).toHaveBeenCalledTimes(1);
    const [words, fields] = log.mock.calls[0];
    expect(words).toBe('search: ai call failed');
    // as `console.error` would print it: with the words and causes of nested errors
    expect(inspect(log.mock.calls, { depth: null })).not.toContain('secret');
    return fields;
  };

  it('tells what the service turned down', async () => {
    const body = {
      type: 'error',
      error: { type: 'invalid_request_error', message: 'm'.repeat(400), details: { error_code: 'some_code' } },
    };
    await failingSecret(APIError.generate(400, body, undefined, new Headers({ 'request-id': 'req_1' })));
    expect(line()).toEqual({
      reason: 'refused',
      status: 400,
      type: 'invalid_request_error',
      code: 'some_code',
      requestId: 'req_1',
      message: 'm'.repeat(300),
    });
  });

  // The library does not check what the body holds: a proxy may answer with anything.
  it.each([
    ['a message that is an object', { type: 'x', message: { text: 'x' } }, { type: 'x' }],
    ['a message that is a list', { type: 'x', message: ['x'] }, { type: 'x' }],
    ['a very long type', { type: 't'.repeat(400), message: 'x' }, { type: 't'.repeat(300), message: 'x' }],
    ['a type that is not a string', { type: { name: 'x' }, message: 'x' }, { message: 'x' }],
  ])('keeps the outcome of a body with %s', async (_name, error, written) => {
    const made = APIError.generate(400, { type: 'error', error }, undefined, new Headers());
    expect(await failingSecret(made)).toEqual({ ok: false, reason: 'refused', spent: 'nothing' });
    expect(line()).toEqual({ reason: 'refused', status: 400, ...written });
  });

  // A proxy's error page may repeat the request, so only the words of the service are written.
  it('leaves out a body that is not an error of the service', async () => {
    await failingSecret(APIError.generate(502, undefined, '<html>secret advert</html>', new Headers()));
    expect(line()).toEqual({ reason: 'failed', status: 502, type: 'InternalServerError' });
  });

  it('gives the code of the cause when no answer came', async () => {
    const cause = fetchFailed(Object.assign(new Error('secret advert'), { code: 'ECONNRESET', syscall: 'read' }));
    await failingSecret(new APIConnectionError({ message: 'Connection error.', cause }));
    expect(line()).toEqual({ reason: 'network', type: 'APIConnectionError', code: 'ECONNRESET', message: 'Connection error.' });
  });

  it('keeps to the name of an error that is not of the library', async () => {
    await failingSecret(new SyntaxError('Unexpected token in "secret answer"'));
    expect(line()).toEqual({ reason: 'failed', type: 'SyntaxError' });
  });

  it('tells of an answer that cannot be used, without its words', async () => {
    const answer = { ...message({ content: [text('secret answer')] }), _request_id: 'req_2' };
    await stub(() => answer).ai.call(secret);
    expect(line()).toEqual({ reason: 'badOutput', model: 'claude-answered', requestId: 'req_2', ...USAGE });
  });

  it.each([
    ['refusal', 'refusal'],
    ['max_tokens', 'cutOff'],
  ] as const)('tells of the stop reason %s', async (stopReason, reason) => {
    await stub(() => message({ stop_reason: stopReason })).ai.call(secret);
    expect(line()).toEqual({ reason, model: 'claude-answered', ...USAGE });
  });

  it('tells of a 200 that is no message', async () => {
    // `as`: the point is an answer that breaks the declared type
    await stub(() => '<html></html>' as unknown as Anthropic.Message).ai.call(secret);
    expect(line()).toEqual({ reason: 'badOutput', model: secret.model });
  });

  it('is silent about an answer', async () => {
    await stub(() => message()).ai.call(secret);
    expect(log).not.toHaveBeenCalled();
  });
});

/** An error of Node's network layer. */
const netError = (code: string, syscall?: string) => Object.assign(new Error(`${syscall ?? 'x'} ${code}`), { code, syscall });
/** As `fetch` reports it: the reason is in `cause`. */
const fetchFailed = (cause: unknown) => new TypeError('fetch failed', { cause });
/** An abort as `fetch` words it: the same name and code whether or not anything had left. */
const aborted = (words: string) => Object.assign(new Error(words), { name: 'AbortError', code: 'UND_ERR_ABORTED' });
const proxyWords = (status: number) => `Proxy response (${status}) !== 200 when HTTP Tunneling`;
/** As seen from `fetch` when a proxy turns the CONNECT down: the abort lies one cause further. */
const cancelled = (words: string) => Object.assign(new Error('Request was cancelled.', { cause: aborted(words) }), { code: 0 });
const proxyRefused = (status = 403) => cancelled(proxyWords(status));

/** Codes of a secure connection that was not set up, as Node names them. */
const BAD_CERTIFICATES = [
  'DEPTH_ZERO_SELF_SIGNED_CERT',
  'SELF_SIGNED_CERT_IN_CHAIN',
  'UNABLE_TO_VERIFY_LEAF_SIGNATURE',
  'UNABLE_TO_GET_ISSUER_CERT',
  'UNABLE_TO_GET_ISSUER_CERT_LOCALLY',
  'CERT_HAS_EXPIRED',
  'CERT_NOT_YET_VALID',
  'CERT_REVOKED',
  'CERT_UNTRUSTED',
  'CERT_REJECTED',
  'CERT_SIGNATURE_FAILURE',
  'CERT_CHAIN_TOO_LONG',
  'INVALID_CA',
  'INVALID_PURPOSE',
  'PATH_LENGTH_EXCEEDED',
  'HOSTNAME_MISMATCH',
  'ERR_TLS_CERT_ALTNAME_INVALID',
];

describe('a connection that was never made', () => {
  const looped: Error = new Error('loop');
  looped.cause = looped;

  it.each([
    ['an unknown name', netError('ENOTFOUND', 'getaddrinfo')],
    ['a name that could not be looked up', netError('EAI_AGAIN', 'getaddrinfo')],
    ['a refused connection', netError('ECONNREFUSED', 'connect')],
    ['a connect timeout of fetch', netError('UND_ERR_CONNECT_TIMEOUT')],
    ['any other failure to connect', netError('ENETUNREACH', 'connect')],
    ['several addresses, with a code of their own', Object.assign(new AggregateError([]), { code: 'ECONNREFUSED' })],
    ['several addresses, without one', new AggregateError([netError('ENETUNREACH', 'connect'), netError('ETIMEDOUT', 'connect')])],
    ['a proxy that turned the CONNECT down with 403', proxyRefused(403)],
    ['a proxy that turned the CONNECT down with 407', proxyRefused(407)],
    ['a proxy that turned the CONNECT down with 502', proxyRefused(502)],
    ...BAD_CERTIFICATES.map((code): [string, Error] => [`the certificate error ${code}`, netError(code)]),
  ])('costs nothing: %s', async (_name, cause) => {
    const error = new APIConnectionError({ message: 'x', cause: fetchFailed(cause) });
    expect(await failing(error)).toEqual({ ok: false, reason: 'network', spent: 'nothing' });
  });

  it.each([
    ['a reset connection', netError('ECONNRESET', 'read')],
    ['a timeout while reading', netError('ETIMEDOUT', 'read')],
    ['a slow answer', netError('UND_ERR_HEADERS_TIMEOUT')],
    ['several errors, not all of connecting', new AggregateError([netError('ECONNREFUSED', 'connect'), netError('ECONNRESET', 'read')])],
    ['no errors at all', new AggregateError([])],
    ['a cause that points at itself', looped],
    ['an abort with the code of a refusing proxy and other words', cancelled('Request aborted')],
  ])('may have been charged after %s', async (_name, cause) => {
    const error = new APIConnectionError({ message: 'x', cause: fetchFailed(cause) });
    expect(await failing(error)).toEqual({ ok: false, reason: 'network', spent: 'unknown' });
  });
});

describe('the real client', () => {
  /** The library over a stand-in for `fetch`: nothing leaves the process. */
  function real(answer: () => Promise<Response>) {
    const fetch = vi.fn<typeof globalThis.fetch>(() => answer());
    vi.stubGlobal('fetch', fetch);
    vi.stubEnv('ANTHROPIC_API_KEY', '  sk-test-invented\n');
    vi.stubEnv('ANTHROPIC_AUTH_TOKEN', '');
    vi.stubEnv('ANTHROPIC_BASE_URL', '');
    vi.stubEnv('ANTHROPIC_CUSTOM_HEADERS', '');
    return { fetch, ai: createAnthropicAi() };
  }

  const json = (body: unknown, status = 200) => async () =>
    new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

  it('sends the request to the service with the key and reads the answer', async () => {
    const { ai, fetch } = real(json(message()));
    expect(await ai.call(call)).toEqual({ ok: true, data: { answer: 'yes' }, usage: USAGE, model: 'claude-answered' });
    expect(fetch).toHaveBeenCalledTimes(1);
    const [url, init] = fetch.mock.calls[0];
    expect(String(url)).toBe('https://api.anthropic.com/v1/messages');
    expect(init?.method?.toUpperCase()).toBe('POST');
    expect(new Headers(init?.headers).get('authorization')).toBe('Bearer sk-test-invented');
    expect(JSON.parse(String(init?.body))).toMatchObject({ model: 'claude-opus-5-6', inference_geo: 'global' });
  });

  it.each([
    [500, 'failed', 'unknown'],
    [529, 'overloaded', 'nothing'],
  ] as const)('tries once when the service answers %i', async (status, reason, spent) => {
    const { ai, fetch } = real(json({ type: 'error', error: { type: 'x', message: 'x' } }, status));
    expect(await ai.call(call)).toEqual({ ok: false, reason, spent });
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['the name is unknown', netError('ENOTFOUND', 'getaddrinfo'), 'nothing'],
    ['the connection is refused', netError('ECONNREFUSED', 'connect'), 'nothing'],
    // the library reads these two as its own timeout and drops their cause
    ['connecting takes too long', Object.assign(new Error('Connect Timeout Error'), { code: 'UND_ERR_CONNECT_TIMEOUT', syscall: undefined }), 'nothing'],
    ['the system gives up connecting', netError('ETIMEDOUT timed out', 'connect'), 'nothing'],
    ['the connection breaks', netError('ECONNRESET', 'read'), 'unknown'],
    ['reading takes too long', netError('ETIMEDOUT', 'read'), 'unknown'],
    ['the certificate is self-signed', netError('DEPTH_ZERO_SELF_SIGNED_CERT'), 'nothing'],
    ['the certificate is for another name', netError('ERR_TLS_CERT_ALTNAME_INVALID'), 'nothing'],
  ])('reports the cost when %s', async (_name, cause, spent) => {
    const { ai, fetch } = real(async () => {
      throw fetchFailed(cause);
    });
    expect(await ai.call(call)).toEqual({ ok: false, reason: 'network', spent });
    expect(fetch).toHaveBeenCalledTimes(1);
    // the words and the code name the same cause; a timeout after connecting loses it inside the library
    const lost = cause.code === 'ETIMEDOUT' && cause.syscall === 'read';
    expect(log.mock.calls[0][1]).toEqual({
      reason: 'network',
      ...(lost
        ? { type: 'APIConnectionTimeoutError', message: 'Request to api.anthropic.com timed out' }
        : { type: 'APIConnectionError', code: cause.code, message: `Connection to api.anthropic.com failed: ${cause.code}` }),
    });
  });

  // The code alone says "aborted": only the words tell the host that a proxy did it.
  it('costs nothing and names the proxy in the log when it turns the CONNECT down', async () => {
    const { ai } = real(async () => {
      throw fetchFailed(proxyRefused());
    });
    expect(await ai.call(call)).toEqual({ ok: false, reason: 'network', spent: 'nothing' });
    expect(log.mock.calls[0][1]).toEqual({
      reason: 'network',
      type: 'APIConnectionError',
      code: 'UND_ERR_ABORTED',
      message: proxyWords(403),
    });
  });
});

describe('configured', () => {
  it('follows the key in the environment', () => {
    const ai = createAnthropicAi();
    vi.stubEnv('ANTHROPIC_API_KEY', '   ');
    expect(ai.configured).toBe(false);
    vi.stubEnv('ANTHROPIC_API_KEY', 'test');
    expect(ai.configured).toBe(true);
  });

  it.each([
    ['typographic quotes', '“sk-test”'],
    ['a space inside', 'sk- test'],
    ['an invisible space', 'sk-\u200btest'],
    ['a Russian letter', 'sk-te\u0441t'],
  ])('is false for a key with %s, and asks nothing', async (_name, key) => {
    const fetch = vi.fn();
    vi.stubGlobal('fetch', fetch);
    vi.stubEnv('ANTHROPIC_API_KEY', key);
    const ai = createAnthropicAi();
    expect(ai.configured).toBe(false);
    expect(await ai.call(call)).toEqual({ ok: false, reason: 'auth', spent: 'nothing' });
    expect(fetch).not.toHaveBeenCalled();
  });

  it('is true with a client of its own', () => {
    vi.stubEnv('ANTHROPIC_API_KEY', '');
    expect(stub(() => message()).ai.configured).toBe(true);
  });

  it('asks nothing without a key', async () => {
    vi.stubEnv('ANTHROPIC_API_KEY', '');
    expect(await createAnthropicAi().call(call)).toEqual({ ok: false, reason: 'auth', spent: 'nothing' });
  });
});
