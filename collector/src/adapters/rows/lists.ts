import type { z } from 'zod';

/** Parsing what OpenRig sends row by row, so that one odd row costs only itself. */

/** Hears about each row dropped: where it was and which field was wrong, never its value. */
export type OnBadRow = (why: string) => void;

/** Flattens a Zod error into messages that always name the field. */
export function issueMessages(error: z.ZodError): string[] {
  return error.issues.map((i) => {
    const path = i.path.join('.');

    if (i.code === 'unrecognized_keys') {
      return `${path || '(root)'}: unrecognized key ${i.keys.join(', ')}`;
    }

    return `${path || '(root)'}: ${i.message}`;
  });
}

/** A non-empty string cut to `max`, else undefined: the collector omits what it cannot say. */
export function optText(v: unknown, max: number): string | undefined {
  if (typeof v !== 'string') {
    return undefined;
  }

  const t = v.trim();

  return t ? t.slice(0, max) : undefined;
}

/** Each row that passes `schema`, and one line for each that does not. */
export function splitList<S extends z.ZodType>(
  schema: S,
  raw: unknown,
  what: string
): { good: z.infer<S>[]; bad: { row: unknown; why: string }[] } {
  if (!Array.isArray(raw)) {
    throw new Error(`${what}: expected a JSON array`);
  }

  const good: z.infer<S>[] = [];
  const bad: { row: unknown; why: string }[] = [];

  raw.forEach((row, i) => {
    const r = schema.safeParse(row);

    if (r.success) {
      good.push(r.data);
    } else {
      bad.push({ row, why: `${what}[${i}]: ${issueMessages(r.error).join('; ')}` });
    }
  });

  return { good, bad };
}

/**
 * The good rows; each bad one is dropped and reported. When EVERY row is bad the shape itself has
 * changed, and that throws, so it never reads as an empty list.
 */
export function parseList<S extends z.ZodType>(
  schema: S,
  raw: unknown,
  { what, onBad }: { what: string; onBad?: OnBadRow }
): z.infer<S>[] {
  const { good, bad } = splitList(schema, raw, what);

  if (bad.length > 0 && good.length === 0) {
    throw new Error(bad[0]!.why);
  }

  bad.forEach((b) => onBad?.(b.why));

  return good;
}
