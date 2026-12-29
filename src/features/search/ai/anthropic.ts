import Anthropic, { AnthropicError, APIConnectionError, APIError, APIUserAbortError } from '@anthropic-ai/sdk';
import { zodOutputFormat } from '@anthropic-ai/sdk/helpers/zod';
import { AI_TIMEOUT_MS } from '../const';
import { cutText } from '../text';
import type { AiCall, AiFailure, AiResult, AiUsage, SearchAi } from './types';

/*
 * The real model, through the official library. What a call cost must survive every outcome,
 * because the money of the room is counted from it.
 */

/** The part of the library's client that is used here, so that tests can stand in for it. */
export type AnthropicLike = {
  messages: {
    create(
      body: Anthropic.MessageCreateParamsNonStreaming,
      options?: { timeout?: number; maxRetries?: number },
    ): PromiseLike<Anthropic.Message>;
  };
};

/** Statuses with which the service turns a request down before running the model. */
const REFUSED_REQUEST: readonly number[] = [400, 404, 409, 412, 413, 422, 431];
/** Codes of a 429 that mean the account's own cap, which waiting a minute does not lift. */
const SPEND_LIMIT_CODES: readonly string[] = ['enforced_spend_limit_reached', 'contract_spend_limit_reached'];
/** Words of a 400 that mean no money can be spent: an empty account, or a limit its owner has set. */
const NO_MONEY = /credit balance|reached your specified (workspace )?API usage limits/i;

type Failure = { ok: false; reason: AiFailure; spent: AiUsage | 'nothing' | 'unknown' };

const failure = (reason: AiFailure, spent: Failure['spent']): Failure => ({ ok: false, reason, spent });

/** Codes of Node and of its `fetch` that mean no connection was opened, so no request left. */
const NEVER_CONNECTED: readonly string[] = ['ENOTFOUND', 'EAI_AGAIN', 'ECONNREFUSED', 'UND_ERR_CONNECT_TIMEOUT'];
/**
 * Codes of a certificate that was not accepted. It is checked during the handshake, before a byte
 * of the request is written.
 */
const BAD_CERTIFICATE: readonly string[] = [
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
/**
 * What `fetch` says when a proxy turns the CONNECT down, so there is no way to the service. Its code
 * is that of any abort, after which the request may have left: only the words tell them apart.
 */
const PROXY_REFUSAL = /^Proxy response \(\d{3}\) !== 200 when HTTP Tunneling$/;
/** How far down the chain of causes to look; a chain may run in a circle. */
const MAX_CAUSES = 5;

function proxyRefusal(error: unknown, depth = 0): string | undefined {
  if (!(error instanceof Error) || depth > MAX_CAUSES) return undefined;
  if ('code' in error && error.code === 'UND_ERR_ABORTED' && PROXY_REFUSAL.test(error.message)) return error.message;
  return proxyRefusal(error.cause, depth + 1);
}

function neverConnected(error: unknown, depth = 0): boolean {
  if (!(error instanceof Error) || depth > MAX_CAUSES) return false;
  if ('code' in error && typeof error.code === 'string') {
    if (NEVER_CONNECTED.includes(error.code) || BAD_CERTIFICATE.includes(error.code)) return true;
  }
  if (proxyRefusal(error) !== undefined) return true;
  if ('syscall' in error && error.syscall === 'connect') return true;
  // one error per address tried: every one of them must have failed to connect
  if (error instanceof AggregateError && error.errors.length > 0) {
    return error.errors.every((inner) => neverConnected(inner, depth + 1));
  }
  return neverConnected(error.cause, depth + 1);
}

/** `nothing` only where the service surely did not run the model; `unknown` where it may have charged. */
function failureOf(error: unknown): Failure {
  // Both are kinds of `APIError`, so they are told apart first.
  if (error instanceof APIUserAbortError) return failure('failed', 'unknown');
  if (error instanceof APIConnectionError) return failure('network', neverConnected(error) ? 'nothing' : 'unknown');
  if (!(error instanceof APIError) || error.status === undefined) return failure('failed', 'unknown');
  const { status, errorCode } = error;
  // Neither has a code of its own, only the words, which the service may change. Then it reads
  // as `refused`, whose text for a person speaks of money too. The cap of the tier is a 429 below.
  if (status === 400 && error.type === 'invalid_request_error' && NO_MONEY.test(error.message)) {
    return failure('spendLimit', 'nothing');
  }
  if (REFUSED_REQUEST.includes(status)) return failure('refused', 'nothing');
  switch (status) {
    case 401:
    case 403:
      return failure('auth', 'nothing');
    case 402:
      return failure('spendLimit', 'nothing');
    case 429:
      return failure(errorCode !== null && SPEND_LIMIT_CODES.includes(errorCode) ? 'spendLimit' : 'rateLimited', 'nothing');
    case 529:
      return failure('overloaded', 'nothing');
    case 503:
      return failure('overloaded', 'unknown');
    default:
      return failure('failed', 'unknown');
  }
}

/** The code of the first cause that has one. */
function causeCode(error: unknown, depth = 0): string | undefined {
  if (!(error instanceof Error) || depth > MAX_CAUSES) return undefined;
  if ('code' in error && typeof error.code === 'string') return error.code;
  const inner: unknown = error instanceof AggregateError ? error.errors[0] : undefined;
  return causeCode(inner ?? error.cause, depth + 1);
}

/** Longer words are cut in the log. */
const LOG_TEXT_MAX = 300;

/** The library does not check what the body of an error holds: only a string is taken from it. */
const logText = (value: unknown) => (typeof value === 'string' ? cutText(value, LOG_TEXT_MAX) : undefined);

/*
 * The log of the server is where the host looks for the cause. Nothing of the request goes there:
 * no adverts, conditions or key, and no words of the model.
 */
const logFailure = (fields: Record<string, unknown>) => console.error('search: ai call failed', fields);

function logError(error: unknown, reason: AiFailure): void {
  const api = error instanceof APIError ? error : null;
  // With a status only the words of the service are taken: any other body may repeat the request.
  // An error that is not of the library may quote the answer, so only its name is written.
  const words = api?.status !== undefined ? api.apiMessage : error instanceof AnthropicError ? error.message : null;
  logFailure({
    reason,
    status: api?.status,
    type: api?.type != null ? logText(api.type) : error instanceof Error ? error.name : typeof error,
    code: api?.errorCode ?? causeCode(error),
    requestId: api?.requestID ?? undefined,
    message: logText(proxyRefusal(error) ?? words),
  });
}

/** An answer of the service that gave nothing. It may be no message at all (see `resultOf`). */
function logAnswer(message: Anthropic.Message, model: string, { reason, spent }: Failure): void {
  const id = typeof message === 'object' && message !== null && '_request_id' in message ? message._request_id : undefined;
  logFailure({
    reason,
    model: message?.model ?? model,
    requestId: id ?? undefined,
    ...(typeof spent === 'object' ? spent : {}),
  });
}

function usageOf(usage: Anthropic.Usage): AiUsage {
  return {
    inputTokens: usage.input_tokens,
    cacheWriteTokens: usage.cache_creation_input_tokens ?? 0,
    cacheReadTokens: usage.cache_read_input_tokens ?? 0,
    outputTokens: usage.output_tokens,
  };
}

/**
 * Reads the answer. Never throws: the service has answered, so what it cost must reach the caller.
 * A 200 need not be a message (a proxy's page, an empty body): then the cost is not known.
 */
function resultOf<T>(message: Anthropic.Message, schema: AiCall<T>['schema']): Extract<AiResult<T>, { ok: true }> | Failure {
  if (!Number.isFinite(message?.usage?.input_tokens) || !Number.isFinite(message.usage.output_tokens)) {
    return failure('badOutput', 'unknown');
  }
  const usage = usageOf(message.usage);
  switch (message.stop_reason) {
    case 'refusal':
      return failure('refusal', usage);
    case 'max_tokens':
    case 'model_context_window_exceeded':
      return failure('cutOff', usage);
    case 'end_turn':
    case 'stop_sequence':
      break;
    default:
      return failure('badOutput', usage);
  }
  try {
    // the answer is the last text block; what comes before it is not part of the JSON
    const last = message.content.filter((block) => block.type === 'text').at(-1);
    const parsed = schema.safeParse(JSON.parse(last?.text ?? ''));
    if (parsed.success) return { ok: true, data: parsed.data, usage, model: message.model };
  } catch {
    // not JSON, or the check itself failed: the same bad answer
  }
  return failure('badOutput', usage);
}

function bodyOf<T>(input: AiCall<T>, format: Anthropic.JSONOutputFormat): Anthropic.MessageCreateParamsNonStreaming {
  // The mark on the last block makes the whole constant part one cached prefix.
  const system = input.system.map(
    (text, index): Anthropic.TextBlockParam =>
      index === input.system.length - 1
        ? { type: 'text', text, cache_control: { type: 'ephemeral' } }
        : { type: 'text', text },
  );
  // The context has a mark of its own: when it changes, the rules before it are still read from the cache.
  // An empty one is left out: the service turns down an empty text block.
  const content: Anthropic.MessageContentParam = input.context
    ? [
        { type: 'text', text: input.context, cache_control: { type: 'ephemeral' } },
        { type: 'text', text: input.user },
      ]
    : input.user;
  return {
    model: input.model,
    max_tokens: input.maxTokens,
    thinking: { type: 'adaptive' },
    output_config: { effort: input.effort, format },
    // the price list is the global one; a workspace set to `us` would be billed dearer than counted
    inference_geo: 'global',
    ...(system.length > 0 ? { system } : {}),
    messages: [{ role: 'user', content }],
  };
}

/**
 * The library takes a connect timeout for its own timeout and drops the cause, and with it the
 * proof that nothing was sent. Such an error is renamed so that the cause survives.
 */
async function connectingFetch(url: string | URL | Request, init?: RequestInit): Promise<Response> {
  try {
    return await fetch(url, init);
  } catch (error) {
    // The library looks for "timed out" in the words only, so the code may stay: it names the cause
    // in the words the library makes and in the log. `syscall` keeps the proof for `neverConnected`.
    if (neverConnected(error)) {
      // The words of a proxy stay: its code alone does not say who aborted.
      throw Object.assign(new Error(proxyRefusal(error) ?? 'no connection'), { code: causeCode(error), syscall: 'connect' });
    }
    throw error;
  }
}

/** The real client. The library reads the key from the environment itself. */
function createClient(): AnthropicLike {
  const sdk = new Anthropic({ fetch: connectingFetch });
  return { messages: { create: (body, options) => sdk.messages.create(body, options) } };
}

export function createAnthropicAi(options: { client?: AnthropicLike } = {}): SearchAi {
  let client = options.client;
  // A key with a space or a foreign letter inside cannot be sent at all: the call would fail here,
  // yet be counted as possibly charged. So such a key is no key.
  const configured = () => options.client !== undefined || /^[\x21-\x7e]+$/.test(process.env.ANTHROPIC_API_KEY?.trim() ?? '');

  return {
    get configured() {
      return configured();
    },
    async call<T>(input: AiCall<T>): Promise<AiResult<T>> {
      if (!configured()) return failure('auth', 'nothing');

      let format: Anthropic.JSONOutputFormat;
      try {
        // Only these two fields go out: the library's object also carries its own parser.
        format = { type: 'json_schema', schema: zodOutputFormat(input.schema).schema };
      } catch (error) {
        logError(error, 'failed');
        return failure('failed', 'nothing');
      }

      let message: Anthropic.Message;
      try {
        client ??= createClient();
        // Not `messages.parse`: it throws on an answer it cannot read, and the usage is lost with it.
        // No retries here: a repeated request could be paid twice under one reservation.
        message = await client.messages.create(bodyOf(input, format), { timeout: AI_TIMEOUT_MS, maxRetries: 0 });
      } catch (error) {
        const failed = failureOf(error);
        logError(error, failed.reason);
        return failed;
      }
      const result = resultOf(message, input.schema);
      if (!result.ok) logAnswer(message, input.model, result);
      return result;
    },
  };
}
