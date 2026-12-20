import * as z from 'zod/v4';

/**
 * A verb's arguments, or one object inside them (W5.7): strict, so an argument konnect doesn't know
 * is refused, never dropped, and the refusal names it and the arguments that are taken. `hint`
 * adds a sentence for a likely mistake, by the unknown key, e.g. create_node's `name`, which is `id`.
 */
export function args<T extends z.core.$ZodLooseShape>(shape: T, hints: Record<string, string> = {}) {
  const accepted = Object.keys(shape);
  return advertisedSlim(z.strictObject(shape, {
    error: (iss) => {
      if (iss.code !== 'unrecognized_keys') return undefined;
      const keys = (iss as { keys: string[] }).keys;
      const extra = keys.map((k) => hints[k]).filter(Boolean);
      return [
        `unknown argument${keys.length > 1 ? 's' : ''} ${keys.join(', ')}: ${accepted.length ? `it takes ${accepted.join(', ')}` : 'it takes no arguments'}`,
        ...extra,
      ].join('. ');
    },
  }));
}

/** The bounds zod gives every whole number (z.number().int()), which say nothing a client needs. */
const SAFE = { minimum: Number.MIN_SAFE_INTEGER, maximum: Number.MAX_SAFE_INTEGER };

/**
 * `schema`, whose JSON Schema, as tools/list advertises it, leaves out what says nothing to a
 * client (docs/plans/konnect-streamline.md, 1.7): its `$schema`, and a whole number's bounds when
 * they are the safe integers'. What it takes, and how it is checked, is the same.
 */
function advertisedSlim<S extends z.ZodType>(schema: S): S {
  type Std = { jsonSchema: { input(o: unknown): Record<string, unknown>; output(o: unknown): Record<string, unknown> } };
  const std = schema['~standard'] as unknown as Std & Record<string, unknown>;
  const jsonSchema = std.jsonSchema;
  (schema as unknown as { '~standard': unknown })['~standard'] = {
    ...std,
    jsonSchema: {
      input: (o: unknown) => slim(jsonSchema.input(o)),
      output: (o: unknown) => slim(jsonSchema.output(o)),
    },
  };
  return schema;
}

function slim(v: unknown): Record<string, unknown> {
  const walk = (x: unknown): unknown => {
    if (Array.isArray(x)) return x.map(walk);
    if (!x || typeof x !== 'object') return x;
    const out: Record<string, unknown> = {};
    for (const [k, y] of Object.entries(x)) {
      if (k === '$schema') continue;
      if ((k === 'minimum' || k === 'maximum') && y === SAFE[k]) continue;
      out[k] = walk(y);
    }
    return out;
  };
  return walk(v) as Record<string, unknown>;
}
