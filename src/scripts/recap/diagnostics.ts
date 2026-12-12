import OpenAI from 'openai';
import { randomUUID } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { config } from '../../config';

type Fields = Record<string, string | number | boolean | null | undefined>;

// Only callers' local reason strings and explicitly selected metadata belong here.
// SDK error.message can include the remote response body (even an echoed prompt).
export function recapFailure(error: unknown, stage: string, model: string, providerURL: string | undefined, details: Fields = {}, requestInput?: unknown, response?: { content?: string | null; refusal?: string | null }): Error {
  const api = error instanceof OpenAI.APIError ? error : undefined;
  let provider = 'api.openai.com';
  if (providerURL) {
    try { provider = new URL(providerURL).hostname; } catch { provider = 'invalid-host'; }
  }
  const cause = error instanceof Error && 'cause' in error ? error.cause : undefined;
  const fields: Fields = {
    stage, model, provider, ...details,
    ...(api ? { status: api.status, code: api.code, type: api.type,
      ...(api.requestID ? { request_id: api.requestID } : {}) } : {}),
    cause_code: cause && typeof cause === 'object' && 'code' in cause && typeof cause.code === 'string' ? cause.code : undefined,
    reason: api ? `${api.name}${api.status ? ` HTTP ${api.status}` : ''}` : error instanceof Error ? error.message : 'Unknown provider error',
  };
  const secrets = [config.LLM_OPENAI_API_KEY, config.IMAGE_OPENAI_API_KEY].filter(Boolean);
  const redact = (key: string, value: unknown) => {
    if (/^(?:authorization|api[_-]?key|access[_-]?token|password|b64_json)$/i.test(key)) return '[redacted]';
    if (typeof value !== 'string') return value;
    let safe = value;
    for (const secret of secrets) safe = safe.split(secret).join('[redacted]');
    return safe.replace(/Bearer\s+[^\s,;]+|\bsk-[\w-]+|data:image\/[^;]+;base64,[A-Za-z0-9+/=]+/gi, '[redacted]');
  };
  if (requestInput !== undefined) {
    try {
      const dir = join('output', 'failed-requests');
      mkdirSync(dir, { recursive: true, mode: 0o700 });
      const file = join(dir, `${Date.now()}-${randomUUID()}.json`);
      writeFileSync(file, JSON.stringify({ ...fields, input: requestInput, response,
        provider_message: api?.message }, redact, 2), { mode: 0o600, flag: 'wx' });
      fields.input_file = file;
    } catch (ioError) {
      fields.input_file_error = (ioError as NodeJS.ErrnoException)?.code ?? 'failed to save request';
    }
  }
  return new Error(`Recap AI failure: ${JSON.stringify(fields, (key, value: unknown) => {
    const safe = redact(key, value);
    return typeof safe === 'string' ? safe.slice(0, 300) : safe;
  })}`);
}
