import { z } from 'zod';
import { RigSpecSchema, type RigSpec } from './rigSpec.js';

/**
 * A rig.yaml as AppyRig reads it: a key this mirror does not know is a warning, not a refusal, so a
 * newer OpenRig's field never turns a working rig into an invalid one. OpenRig itself refuses a key
 * it does not know, so the warning still matters when it is a typo.
 */

export const SPEC_WARNINGS_MAX = 20;
export const SPEC_WARNING_MAX = 200;

/** A parsed rig.yaml as plain data; anything that is not (`.nan`, say) reads as null. */
export const RigDocumentSchema = z.json().catch(null);
export type RigDocument = z.infer<typeof RigDocumentSchema>;

export interface RigSpecRead {
  /** null = the file is wrong in some other way than an unknown key. */
  spec: RigSpec | null;
  warnings: string[];
}

type Issue = z.core.$ZodIssue;
type Unknown = z.core.$ZodIssueUnrecognizedKeys;

const isUnknownKey = (issue: Issue): issue is Unknown => issue.code === 'unrecognized_keys';

/** One step down the document; null where there is nothing. */
function child(node: RigDocument, step: PropertyKey): RigDocument {
  if (Array.isArray(node)) {
    return node[Number(step)] ?? null;
  }

  return typeof node === 'object' && node !== null ? (node[String(step)] ?? null) : null;
}

/** Removes the issue's keys from `doc` and words one warning for each. */
function takeOut(doc: RigDocument, { path, keys }: Unknown): string[] {
  const at = path.reduce<RigDocument>(child, doc);

  return keys.map((key) => {
    Reflect.deleteProperty(Object(at), key);

    return `unknown key ${[...path, key].join('.')}`.slice(0, SPEC_WARNING_MAX);
  });
}

export function readRigSpec(doc: RigDocument): RigSpecRead {
  const first = RigSpecSchema.safeParse(doc);

  if (first.success) {
    return { spec: first.data, warnings: [] };
  }

  const unknown = first.error.issues.filter(isUnknownKey);

  if (unknown.length !== first.error.issues.length) {
    return { spec: null, warnings: [] };
  }

  const known = structuredClone(doc);
  const warnings = unknown.flatMap((issue) => takeOut(known, issue));
  const again = RigSpecSchema.safeParse(known);

  return {
    spec: again.success ? again.data : null,
    warnings: warnings.slice(0, SPEC_WARNINGS_MAX),
  };
}
