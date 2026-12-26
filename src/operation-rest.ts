import { z } from 'zod';
import { schemaError } from './schema-error.ts';
import type { Context } from 'hono';
import type { Env } from './types.ts';
import type { OperationDefinition } from './operations.ts';
import { conditionalOperation } from './conditional-operation.ts';
import { failure, type MediaInput, type OperationInput } from './operation-types.ts';

export async function multipartInput(form: FormData): Promise<MediaInput> {
  const file = form.get('file'), poster = form.get('poster');
  return {
    ...(file instanceof File ? { file: { bytes: new Uint8Array(await file.arrayBuffer()), mime: file.type, name: file.name } } : {}),
    ...(typeof form.get('itemId') === 'string' ? { itemId: form.get('itemId') as string } : {}),
    ...(typeof form.get('alt') === 'string' ? { alt: form.get('alt') as string } : {}),
    ...(typeof form.get('expectedRevision') === 'string' ? { expectedRevision: Number(form.get('expectedRevision')) } : {}),
    inline: form.get('inline') === 'true',
    ...(poster instanceof File ? { poster: { bytes: new Uint8Array(await poster.arrayBuffer()), mime: poster.type } } : {}),
  };
}
export async function executeRest(definition: OperationDefinition, c: Context<{ Bindings: Env }>) {
  // Hono 5 types absent keys as undefined; query() only returns keys that are present.
  const query = Object.fromEntries(Object.entries(c.req.query()).filter((entry): entry is [string, string] => entry[1] !== undefined));
  const input: OperationInput = { path: c.req.param(), query };
  const type = c.req.header('content-type');
  if (definition.route.request?.body) {
    // Preserve the declared JSON/form media gate used by Hono OpenAPI.
    const json = /^application\/([a-z-\.]+\+)?json(;\s*[a-zA-Z0-9\-]+\=([^;]+))*$/i;
    const form = /^(?:multipart\/form-data(;\s?boundary=[a-zA-Z0-9'"()+_,\-./:=?]+)?|application\/x-www-form-urlencoded(;\s*[a-zA-Z0-9\-]+\=([^;]+))*)$/i;
    const supported = type ? (definition.route.operationId === 'uploadMedia' ? form : json).test(type) : await c.req.raw.clone().text() === '';
    if (!supported) {
      input.inputFailure = failure('unsupported-media', { error: 'Unsupported Media Type' });
      // Conditional permission rules still inspect valid JSON before encoding denial.
      try { input.body = JSON.parse(await c.req.text()); } catch { /* not JSON */ }
    }
  }
  if (!input.inputFailure && definition.route.operationId === 'uploadMedia') {
    const form = await c.req.formData().catch(() => new FormData());
    const media = definition.route.request?.body?.content['multipart/form-data'];
    const schema = media && 'schema' in media ? media.schema : undefined;
    if (schema instanceof z.ZodType) {
      const parsed = schema.safeParse(Object.fromEntries(form));
      if (!parsed.success) input.inputFailure = failure('invalid-input', schemaError(parsed.error));
    }
    if (!input.inputFailure) input.media = await multipartInput(form);
  } else if (!input.inputFailure && definition.route.request?.body) {
    if (/^application\/(?:[\w.-]+\+)?json(?:;|$)/i.test(c.req.header('content-type') ?? '')) {
      const text = await c.req.text();
      if (text || definition.route.request.body.required) {
        try { input.body = JSON.parse(text); } catch { input.inputFailure = failure('invalid-input', { error: 'Malformed JSON in request body' }); }
      }
    }
  }
  const encoded = await conditionalOperation(definition, input, { env: c.env, url: c.req.url, access: c.get('apiAccess'), extensions: c.get('apiExtensions'), defer: task => c.executionCtx.waitUntil(task) }, c.req.header('if-none-match'));
  for (const [name, value] of Object.entries(encoded.headers)) c.header(name, value);
  if (encoded.status === 304) return c.body(null, 304);
  return c.json(encoded.body as Record<string, unknown>, encoded.status);
}
