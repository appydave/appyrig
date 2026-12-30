import { z } from 'zod';
import {
  ATTENTION_ABOUT_MAX,
  ATTENTION_CHOICES_MAX,
  ATTENTION_ITEMS_MAX,
  ATTENTION_NAME_MAX,
  ATTENTION_NOTES_MAX,
  ATTENTION_TEXT_MAX,
  type AttentionItem,
  type AttentionPush,
  type AttentionQuestion,
} from '@appydave/shared';
import { splitList } from '@collector/adapters/rows/lists.js';
import { redactString } from '@collector/redact.js';

/** OpenRig's reply from GET /api/attention into AppyRig's items: redacted, cut, one bad item at a time. */

const Row = z.looseObject({
  id: z.string().min(1),
  kind: z.enum(['action', 'update']),
  summary: z.string(),
  unblocks: z.string().nullish(),
  urgency: z.string().nullish(),
  at: z.string().nullish(),
  recipient: z.string().nullish(),
  asker: z.string().nullish(),
  about: z.array(z.string()).nullish(),
  humanQuestions: z.unknown().optional(),
});

const Question = z.looseObject({
  question: z.string(),
  options: z.array(z.looseObject({ label: z.string(), recommended: z.boolean().optional() })),
});

const Source = z.looseObject({
  source: z.string(),
  state: z.string(),
  detail: z.string().nullish(),
});

const Reply = z.looseObject({
  items: z.array(z.unknown()),
  sources: z.array(z.unknown()).nullish(),
});

/** Redacted first, so a secret straddling the cut leaves no recognisable fragment. */
const clean = (v: string, max: number): string => redactString(v).slice(0, max);
const orNull = (v: string | null | undefined, max: number): string | null =>
  v ? clean(v, max) : null;

const isoOrNull = (v: string | null | undefined): string | null =>
  v && !Number.isNaN(Date.parse(v)) ? new Date(v).toISOString() : null;

/** A question AppyRig cannot read is left out: the item and its summary still show. */
function questionsOf(raw: unknown): AttentionQuestion[] {
  const list = Array.isArray(raw) ? raw.slice(0, ATTENTION_CHOICES_MAX) : [];

  return list.flatMap((entry) => {
    const q = Question.safeParse(entry).data;

    return q
      ? [
          {
            question: clean(q.question, ATTENTION_TEXT_MAX),
            options: q.options.slice(0, ATTENTION_CHOICES_MAX).map((o) => ({
              label: clean(o.label, ATTENTION_TEXT_MAX),
              recommended: o.recommended === true,
            })),
          },
        ]
      : [];
  });
}

function itemOf(r: z.infer<typeof Row>): AttentionItem {
  return {
    id: clean(r.id, ATTENTION_NAME_MAX),
    kind: r.kind,
    summary: clean(r.summary, ATTENTION_TEXT_MAX),
    unblocks: orNull(r.unblocks, ATTENTION_TEXT_MAX),
    urgency: clean(r.urgency ?? '', ATTENTION_NAME_MAX),
    at: isoOrNull(r.at),
    recipient: orNull(r.recipient, ATTENTION_NAME_MAX),
    asker: orNull(r.asker, ATTENTION_NAME_MAX),
    about: (r.about ?? []).slice(0, ATTENTION_ABOUT_MAX).map((a) => clean(a, ATTENTION_NAME_MAX)),
    questions: questionsOf(r.humanQuestions),
  };
}

const note = (source: string, state: string, detail: string) => ({
  source: clean(source, ATTENTION_NAME_MAX),
  state: clean(state, ATTENTION_NAME_MAX),
  detail: clean(detail, ATTENTION_TEXT_MAX),
});

/** OpenRig's own unread sources, and what this reader had to leave out. */
function notesOf(sources: unknown[], dropped: number, over: number) {
  const unread = sources.flatMap((s) => {
    const got = Source.safeParse(s).data;

    return got && got.state !== 'available' ? [note(got.source, got.state, got.detail ?? '')] : [];
  });
  const mine = [
    ...(dropped > 0 ? [note('appyrig', 'partial', `${dropped} item(s) unreadable, dropped`)] : []),
    ...(over > 0 ? [note('appyrig', 'partial', `${over} item(s) over the limit, not sent`)] : []),
  ];

  return [...mine, ...unread].slice(0, ATTENTION_NOTES_MAX);
}

export type AttentionBody = Pick<AttentionPush, 'items' | 'total' | 'notes'>;

/** Throws when the reply is not the shape, or when every item in it is unreadable. */
export function parseAttention(raw: unknown): AttentionBody {
  const reply = Reply.safeParse(raw).data;

  if (!reply) {
    throw new Error('/api/attention: expected {items: [...]}');
  }

  const { good, bad } = splitList(Row, reply.items, '/api/attention items');

  if (bad.length > 0 && good.length === 0) {
    throw new Error(bad[0]!.why);
  }

  // OpenRig lists requests ahead of updates, so a cut takes updates first
  const items = good.slice(0, ATTENTION_ITEMS_MAX).map(itemOf);

  return {
    items,
    total: reply.items.length,
    notes: notesOf(reply.sources ?? [], bad.length, good.length - items.length),
  };
}
