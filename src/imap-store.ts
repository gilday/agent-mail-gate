import { ImapFlow } from "imapflow";
import mailparser from "mailparser";
import type { Config } from "./config.js";
import type { Address, MailStore, MessageDetail, MessageSummary } from "./store.js";

const { simpleParser } = mailparser;

const MAX_SOURCE_BYTES = 2_000_000;

interface Credentials {
  user: string;
  pass: string;
}

function toAddresses(list: { name?: string | undefined; address?: string | undefined }[] | undefined): Address[] {
  return (list ?? []).flatMap((a) => (a.address ? [{ ...(a.name ? { name: a.name } : {}), address: a.address }] : []));
}

export class ImapMailStore implements MailStore {
  constructor(
    private readonly config: Config,
    private readonly credentials: Credentials,
  ) {}

  private async withClient<T>(fn: (client: ImapFlow) => Promise<T>): Promise<T> {
    const client = new ImapFlow({
      host: this.config.account.host,
      port: this.config.account.port,
      secure: true,
      auth: this.credentials,
      logger: false,
    });
    await client.connect();
    try {
      return await fn(client);
    } finally {
      await client.logout().catch(() => undefined);
    }
  }

  private async withReadOnlyFolder<T>(folder: string, fn: (client: ImapFlow) => Promise<T>): Promise<T> {
    return this.withClient(async (client) => {
      const lock = await client.getMailboxLock(folder, { readOnly: true });
      try {
        return await fn(client);
      } finally {
        lock.release();
      }
    });
  }

  private async summaries(client: ImapFlow, uids: number[]): Promise<MessageSummary[]> {
    if (uids.length === 0) return [];
    const out: MessageSummary[] = [];
    for await (const msg of client.fetch(uids.join(","), { uid: true, envelope: true, internalDate: true }, { uid: true })) {
      const date = msg.envelope?.date ?? msg.internalDate;
      out.push({
        uid: msg.uid,
        subject: msg.envelope?.subject ?? "",
        from: toAddresses(msg.envelope?.from),
        date: date ? new Date(date).toISOString() : null,
      });
    }
    return out.sort((a, b) => b.uid - a.uid);
  }

  listMessages(folder: string, limit: number, beforeUid?: number): Promise<MessageSummary[]> {
    return this.withReadOnlyFolder(folder, async (client) => {
      const found = (await client.search({ all: true }, { uid: true })) || [];
      const uids = found
        .filter((uid) => beforeUid === undefined || uid < beforeUid)
        .sort((a, b) => b - a)
        .slice(0, limit);
      return this.summaries(client, uids);
    });
  }

  searchMessages(folder: string, text: string, limit: number): Promise<MessageSummary[]> {
    return this.withReadOnlyFolder(folder, async (client) => {
      const found = (await client.search({ text }, { uid: true })) || [];
      const uids = found.sort((a, b) => b - a).slice(0, limit);
      return this.summaries(client, uids);
    });
  }

  getMessage(folder: string, uid: number): Promise<MessageDetail | null> {
    return this.withReadOnlyFolder(folder, async (client) => {
      const msg = await client.fetchOne(String(uid), { uid: true, source: { maxLength: MAX_SOURCE_BYTES } }, { uid: true });
      if (!msg || !msg.source) return null;
      const parsed = await simpleParser(msg.source);
      const references = Array.isArray(parsed.references) ? parsed.references : parsed.references ? [parsed.references] : [];
      return {
        uid,
        subject: parsed.subject ?? "",
        from: toAddresses(parsed.from?.value),
        to: toAddresses([parsed.to].flat().flatMap((t) => t?.value ?? [])),
        replyTo: toAddresses(parsed.replyTo?.value),
        date: parsed.date ? parsed.date.toISOString() : null,
        messageId: parsed.messageId ?? null,
        references,
        text: parsed.text ?? "",
        attachments: parsed.attachments.map((a) => ({
          filename: a.filename ?? null,
          contentType: a.contentType,
          size: a.size,
        })),
      };
    });
  }

  async appendDraft(raw: Buffer): Promise<void> {
    await this.withClient(async (client) => {
      const result = await client.append(this.config.drafts_folder, raw, ["\\Draft", "\\Seen"]);
      if (!result) throw new Error("server refused the draft");
    });
  }
}
