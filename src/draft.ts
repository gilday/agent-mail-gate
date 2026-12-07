import MailComposer from "nodemailer/lib/mail-composer/index.js";
import type { Address, MessageDetail } from "./store.js";

export const MAX_BODY_CHARS = 20_000;

export class DraftError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "DraftError";
  }
}

const SIMPLE_ADDRESS = /^[^\s@<>(),;:"\\[\]]+@[^\s@<>(),;:"\\[\]]+$/;
// eslint-disable-next-line no-control-regex
const CONTROL_CHARS = /[\u0000-\u001f\u007f]/g;

function replySubject(subject: string): string {
  const clean = subject.replace(CONTROL_CHARS, " ").replace(/\s+/g, " ").trim();
  const stripped = clean.replace(/^(re:\s*)+/i, "");
  return `Re: ${stripped}`;
}

function recipients(original: MessageDetail): Address[] {
  const source = original.replyTo.length > 0 ? original.replyTo : original.from;
  const valid = source.filter((a) => SIMPLE_ADDRESS.test(a.address));
  if (valid.length === 0) {
    throw new DraftError("the message has no usable Reply-To or From address");
  }
  return valid.map((a) => ({
    ...(a.name ? { name: a.name.replace(CONTROL_CHARS, " ") } : {}),
    address: a.address,
  }));
}

/**
 * Builds a reply draft. The agent supplies only the body; recipients, subject,
 * threading headers, and From all come from the original message and config.
 */
export async function buildReplyDraft(input: { original: MessageDetail; body: string; from: string }): Promise<Buffer> {
  const body = input.body.replace(/\0/g, "");
  if (body.trim().length === 0) throw new DraftError("the draft body is empty");
  if (body.length > MAX_BODY_CHARS) throw new DraftError(`the draft body exceeds ${MAX_BODY_CHARS} characters`);

  const to = recipients(input.original);
  const messageId = input.original.messageId;
  const references = [...input.original.references, ...(messageId ? [messageId] : [])];

  const composer = new MailComposer({
    from: input.from,
    to: to.map((a) => ({ name: a.name ?? "", address: a.address })),
    subject: replySubject(input.original.subject),
    text: body,
    date: new Date(),
    ...(messageId ? { inReplyTo: messageId } : {}),
    ...(references.length > 0 ? { references } : {}),
    headers: { "X-Agent-Mail-Gate": "draft" },
  });
  return composer.compile().build();
}
