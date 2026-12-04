import 'server-only';
import Anthropic from '@anthropic-ai/sdk';

/*
 * The Claude plumbing every feature shares: one client, one streamed call, the
 * answer text, failure kinds and metadata-only logs. Each feature keeps its own
 * prompt, schema and the words staff see for each kind of failure.
 */

export const CLAUDE_MODEL = 'claude-opus-5-5';
// Anthropic's server-side fallback if the model declines, as one beta flag and `fallbacks: 'default'`.
export const FALLBACK_BETAS = ['server-side-fallback-2026-07-01'];
let client;

export const claudeConfigured = () => Boolean(process.env.ANTHROPIC_API_KEY);

/** A failed call, by kind: 'cancelled', 'timeout', 'unavailable', 'busy', 'tooLarge', 'badRequest' or 'failed'. */
export class ClaudeCallError extends Error {
    constructor(kind) {
        super(kind);
        this.kind = kind;
    }
}

// After a fallback the answer is the text written after the last switch, never a declined attempt's partial text.
export const answerText = content => {
    const lastSwitch = content.map(block => block.type).lastIndexOf('fallback');
    return content.slice(lastSwitch + 1).filter(block => block.type === 'text').map(block => block.text).join('');
};

// Account problems (on hold, spend limits, billing) must not look like a bad request. The SDK does
// not always raise the specific subclass, so the error code is checked too.
const ACCOUNT_CODES = new Set(['organization_on_hold', 'enforced_spend_limit_reached', 'contract_spend_limit_reached', 'linked_organization_spend_limit_reached',
    'linked_organization_billing_unavailable', 'organization_type_not_supported', 'parent_organization_required']);
const ACCOUNT_ERRORS = ['OrganizationOnHoldError', 'EnforcedSpendLimitReachedError', 'ContractSpendLimitReachedError', 'LinkedOrganizationSpendLimitReachedError',
    'LinkedOrganizationBillingUnavailableError', 'OrganizationTypeNotSupportedError', 'ParentOrganizationRequiredError', 'AuthenticationError', 'PermissionDeniedError', 'PaymentRequiredError'];
// An error event part-way through a stream arrives as a plain APIError with no status, only a type.
const STREAM_BUSY = new Set(['overloaded_error', 'api_error', 'rate_limit_error']);
const isA = (error, names) => names.some(name => typeof Anthropic[name] === 'function' && error instanceof Anthropic[name]);

const failureKind = error => {
    if (isA(error, ['APIUserAbortError', 'APIConnectionTimeoutError'])) return 'timeout';
    if (ACCOUNT_CODES.has(error?.errorCode) || isA(error, ACCOUNT_ERRORS)) return 'unavailable';
    if (isA(error, ['APIConnectionError', 'RateLimitError', 'RequestTimeoutError', 'InternalServerError']) || STREAM_BUSY.has(error?.type ?? error?.error?.type)) return 'busy';
    if (isA(error, ['ContentTooLargeError'])) return 'tooLarge';
    if (isA(error, ['BadRequestError', 'UnprocessableEntityError'])) return 'badRequest';
    return 'failed';
};

/**
 * One streamed request; returns the final message. `label` names the feature in
 * the logs, which hold only the model, tokens, stop reason and time, or a failure's
 * kind, status, request id and error code: never the request, the answer or an
 * error's message. `signal` is the browser request's: if it goes away the call
 * stops quietly ('cancelled'). `deadline` is an AbortSignal that ends the call as
 * a 'timeout'.
 */
export async function callClaude(request, { label, signal, deadline }) {
    // Logging off and traces without content, whatever the environment says, so nothing sent or answered is recorded.
    client ||= new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY, maxRetries: 1, timeout: 100000,
        logLevel: 'off', openTelemetry: { traces: { contentMode: 'metadata_only' } } });
    const started = Date.now();
    let message;
    try {
        // Streamed, so a long answer never trips the HTTP timeout; only the final message is used.
        const stream = client.beta.messages.stream(request, { signal: signal ? AbortSignal.any([signal, deadline]) : deadline });
        message = await stream.finalMessage();
    } catch (error) {
        // Nobody is waiting for an answer, so this is neither an error nor a timeout.
        if (signal?.aborted) throw new ClaudeCallError('cancelled');
        const kind = failureKind(error);
        const details = { error: error?.constructor?.name, status: error?.status ?? null, requestId: error?.requestID ?? null, errorCode: error?.errorCode ?? null, ms: Date.now() - started };
        if (kind === 'timeout') console.warn(`${label} timed out`, details);
        else console.error(`${label} failed`, details);
        throw new ClaudeCallError(kind);
    }
    // How long a call takes and what it costs, without any content, so the time limits can be tuned.
    console.info(label, { model: message.model, inputTokens: message.usage?.input_tokens ?? null, outputTokens: message.usage?.output_tokens ?? null,
        stopReason: message.stop_reason, fallback: (message.usage?.iterations || []).some(item => item.type === 'fallback_message'), ms: Date.now() - started });
    return message;
}
