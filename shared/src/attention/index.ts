import { z } from 'zod';

/**
 * OpenRig's own "needs you" list (GET /api/attention): the requests waiting on a person (`action`) and
 * the things only told to them (`update`). One push per machine, on its own channel. Read-only: how a
 * request is answered never travels.
 */

export const ATTENTION_ITEMS_MAX = 500;
export const ATTENTION_TEXT_MAX = 500;
export const ATTENTION_NAME_MAX = 300;
export const ATTENTION_ABOUT_MAX = 100;
export const ATTENTION_NOTES_MAX = 20;
/** OpenRig's limits on a structured question: 1 to 4 questions, 2 to 4 options each. */
export const ATTENTION_CHOICES_MAX = 4;

const text = z.string().max(ATTENTION_TEXT_MAX);
const name = z.string().max(ATTENTION_NAME_MAX);
const isoDate = z.iso.datetime({ offset: true });

const AttentionQuestionSchema = z.strictObject({
  question: text,
  options: z
    .array(z.strictObject({ label: text, recommended: z.boolean() }))
    .max(ATTENTION_CHOICES_MAX),
});

export type AttentionQuestion = z.infer<typeof AttentionQuestionSchema>;

export const AttentionItemSchema = z.strictObject({
  /** OpenRig's item id, e.g. `queue:<qitemId>`. Unique on its machine, not across machines. */
  id: name.min(1),
  kind: z.enum(['action', 'update']),
  summary: text,
  unblocks: text.nullable(),
  urgency: name,
  at: isoDate.nullable(),
  /** The person it is for, as an OpenRig address. */
  recipient: name.nullable(),
  /** The session that asked. */
  asker: name.nullable(),
  /** The queue ids it is about. */
  about: z.array(name).max(ATTENTION_ABOUT_MAX),
  questions: z.array(AttentionQuestionSchema).max(ATTENTION_CHOICES_MAX),
});
export type AttentionItem = z.infer<typeof AttentionItemSchema>;

/** A part OpenRig (or the collector) could not read whole, so an absent item is not read as "none". */
export const AttentionNoteSchema = z.strictObject({ source: name, state: name, detail: text });

export const AttentionPushSchema = z.strictObject({
  machineId: name.min(1),
  collectedAt: isoDate,
  /** OpenRig's own id for this host; null when it does not say. */
  hostId: name.nullable(),
  /** `unsupported` = this OpenRig has no attention route, which is not the same as nothing waiting. */
  status: z.enum(['ok', 'unsupported']),
  items: z.array(AttentionItemSchema).max(ATTENTION_ITEMS_MAX),
  /** Items OpenRig sent, including any not carried here. */
  total: z.number().int().nonnegative(),
  notes: z.array(AttentionNoteSchema).max(ATTENTION_NOTES_MAX),
});
export type AttentionPush = z.infer<typeof AttentionPushSchema>;

export const AttentionListInputSchema = z.strictObject({
  machine: z.string().min(1).optional().describe('only this machine'),
  kind: z.enum(['action', 'update']).optional().describe('only requests, or only updates'),
});

export const AttentionListOutputSchema = z.strictObject({
  machines: z.array(
    z.strictObject({
      machine: z.string(),
      /** `pending` = its collector has sent nothing (an older one, or not yet). */
      status: z.enum(['ok', 'unsupported', 'pending']),
      collectedAt: isoDate.nullable(),
      hostId: z.string().nullable(),
      total: z.number().int().nonnegative(),
      notes: z.array(AttentionNoteSchema),
    })
  ),
  items: z.array(AttentionItemSchema.extend({ machine: z.string() })),
});
export type AttentionListOutput = z.infer<typeof AttentionListOutputSchema>;
