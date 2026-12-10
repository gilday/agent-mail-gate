import { ImapFlow } from "imapflow";
import mailparser from "mailparser";
import type { Config } from "./config.js";
import { flagColor, type FlagColor } from "./flags.js";
import type { Address, FlaggedSummary, MailStore, MessageDetail, MessageSummary } from "./store.js";

const { simpleParser } = mailparser;

const MAX_SOURCE_BYTES = 2_000_000;
const MAX_FLAGGED_PER_FOLDER = 500;

interface Credentials {
  user: string;
  pass: string;
}

function toAddresses(list: { name?: string | undefined; address?: string | undefined }[] | undefined): Address[] {
  return (list ?? []).flatMap((a) => (a.address ? [{ ...(a.name ? { name: a.name } : {}), address: a.address }] : []));
}

async function selectable(client: ImapFlow) {
  return (await client.list()).filter((box) => !box.flags.has("\\Noselect") && !box.flags.has("\\NonExistent"));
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

  listFolders(): Promise<string[]> {
    return this.withClient(async (client) => (await selectable(client)).map((box) => box.path));
  }

  listFlagged(colors: readonly FlagColor[], exclude: readonly string[], limit: number): Promise<FlaggedSummary[]> {
    return this.withClient(async (client) => {
      const out: FlaggedSummary[] = [];
      for (const box of await selectable(client)) {
        if (exclude.includes(box.path)) continue;
        const lock = await client.getMailboxLock(box.path, { readOnly: true });
        try {
          const uids = ((await client.search({ flagged: true }, { uid: true })) || [])
            .sort((a, b) => b - a)
            .slice(0, MAX_FLAGGED_PER_FOLDER);
          if (uids.length === 0) continue;
          const query = { uid: true, envelope: true, internalDate: true, flags: true };
          for await (const msg of client.fetch(uids.join(","), query, { uid: true })) {
            const flag = flagColor(msg.flags ?? []);
            if (!flag || !colors.includes(flag)) continue;
            const date = msg.envelope?.date ?? msg.internalDate;
            out.push({
              folder: box.path,
              uid: msg.uid,
              flag,
              subject: msg.envelope?.subject ?? "",
              from: toAddresses(msg.envelope?.from),
              date: date ? new Date(date).toISOString() : null,
            });
          }
        } finally {
          lock.release();
        }
      }
      return out.sort((a, b) => (b.date ?? "").localeCompare(a.date ?? "")).slice(0, limit);
    });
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
      const msg = await client.fetchOne(String(uid), { uid: true, flags: true, source: { maxLength: MAX_SOURCE_BYTES } }, { uid: true });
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
        flags: [...(msg.flags ?? [])],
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
