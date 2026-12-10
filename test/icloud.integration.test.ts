import { existsSync } from "node:fs";
import { ImapFlow } from "imapflow";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { parseConfig } from "../src/config.js";
import { ImapMailStore } from "../src/imap-store.js";
import { Policy } from "../src/policy.js";
import { Tools } from "../src/tools.js";

if (existsSync(".env")) process.loadEnvFile(".env");

const host = process.env.AMG_IT_IMAP_HOST ?? "imap.mail.me.com";
const user = process.env.AMG_IT_IMAP_USER;
const pass = process.env.AMG_IT_IMAP_PASS;
const drafts = process.env.AMG_IT_DRAFTS_FOLDER ?? "Drafts";
const enabled = Boolean(user && pass);

it("warns when the iCloud integration tests cannot run", () => {
  if (!enabled) {
    process.stderr.write(
      "\nWARNING: skipping iCloud integration tests; set AMG_IT_IMAP_USER and AMG_IT_IMAP_PASS (an app-specific password) in .env to run them\n\n",
    );
  }
});

const run = `amg-${Date.now()}`;
const folder = "AMG Integration Test";

function rfc822(subject: string): Buffer {
  return Buffer.from(
    [
      "From: Sender <sender@example.com>",
      "To: Test <test@example.com>",
      `Subject: ${subject}`,
      `Message-ID: <${subject.replace(/\W+/g, "-")}@example.com>`,
      "Date: Tue, 01 Dec 2026 12:00:00 +0000",
      "Content-Type: text/plain; charset=utf-8",
      "",
      "Integration test body.",
      "",
    ].join("\r\n"),
  );
}

const messages = {
  orange: { subject: `${run} orange`, flags: ["\\Flagged", "$MailFlagBit0"] },
  blue: { subject: `${run} blue`, flags: ["\\Flagged", "$MailFlagBit2"] },
  plain: { subject: `${run} plain`, flags: [] as string[] },
};
const uids: Record<keyof typeof messages, number> = { orange: 0, blue: 0, plain: 0 };

function raw(): ImapFlow {
  return new ImapFlow({ host, port: 993, secure: true, auth: { user: user!, pass: pass! }, logger: false });
}

const anyRun = /^(Re: )?amg-\d+ (orange|blue|plain)$/;
const thisRun = new RegExp(`^(Re: )?${run} (orange|blue|plain)$`);

async function sweep(client: ImapFlow, owned: RegExp): Promise<void> {
  for (const box of [folder, drafts]) {
    const lock = await client.getMailboxLock(box).catch(() => null);
    if (!lock) continue;
    try {
      const candidates = (await client.search({ subject: "amg-" }, { uid: true })) || [];
      const doomed: number[] = [];
      if (candidates.length > 0) {
        for await (const msg of client.fetch(candidates.join(","), { uid: true, envelope: true }, { uid: true })) {
          if (owned.test(msg.envelope?.subject ?? "")) doomed.push(msg.uid);
        }
      }
      if (doomed.length > 0) await client.messageDelete(doomed.join(","), { uid: true });
    } finally {
      lock.release();
    }
  }
}

function toolsFor(flags: string) {
  const config = parseConfig(`
account: { host: ${host}, user_file: /unused, pass_file: /unused }
identity: { from: "Test <test@example.com>" }
auth: { token_file: /unused }
drafts_folder: ${drafts}
folders: {}
${flags}
`);
  const store = new ImapMailStore(config, { user: user!, pass: pass! });
  return new Tools(new Policy(config), store, () => undefined);
}

describe.skipIf(!enabled)("iCloud: flag access against a real mailbox", { timeout: 60_000 }, () => {
  beforeAll(async () => {
    const client = raw();
    await client.connect();
    try {
      await sweep(client, anyRun);
      await client.mailboxDelete(folder).catch(() => undefined);
      await client.mailboxCreate(folder);
      for (const [key, m] of Object.entries(messages) as [keyof typeof messages, (typeof messages)[keyof typeof messages]][]) {
        const result = await client.append(folder, rfc822(m.subject), m.flags);
        if (!result || !result.uid) throw new Error(`append of ${key} message returned no uid`);
        uids[key] = result.uid;
      }
      const lock = await client.getMailboxLock(folder, { readOnly: true });
      try {
        const stored = await client.fetchOne(String(uids.orange), { flags: true }, { uid: true });
        expect(stored && [...stored.flags!], "iCloud must keep the $MailFlagBit0 keyword").toContain("$MailFlagBit0");
      } finally {
        lock.release();
      }
    } finally {
      await client.logout();
    }
  });

  afterAll(async () => {
    const client = raw();
    await client.connect();
    try {
      await sweep(client, thisRun);
      await client.mailboxDelete(folder).catch(() => undefined);
    } finally {
      await client.logout();
    }
  });

  it("lists only messages whose color is granted, from a folder that is not allow-listed", async () => {
    const found = JSON.parse((await toolsFor("flags: { orange: [read] }").listFlagged({ limit: 50 })).text) as {
      folder: string;
      uid: number;
      flag: string;
      subject: string;
    }[];
    const ours = found.filter((m) => m.subject.startsWith(run));
    expect(ours.map((m) => [m.subject, m.folder, m.flag])).toEqual([[messages.orange.subject, folder, "orange"]]);
    expect(found.every((m) => m.flag === "orange")).toBe(true);
    expect(found.some((m) => m.folder === drafts)).toBe(false);
  });

  it("reads the orange message and refuses the blue and unflagged ones", async () => {
    const tools = toolsFor("flags: { orange: [read] }");
    const ok = await tools.getMessage({ folder, uid: uids.orange });
    expect(ok.isError).toBe(false);
    expect(ok.text).toContain("Integration test body.");
    expect((await tools.getMessage({ folder, uid: uids.blue })).isError).toBe(true);
    expect((await tools.getMessage({ folder, uid: uids.plain })).isError).toBe(true);
    expect((await tools.getMessage({ folder: drafts, uid: 1 })).isError).toBe(true);
  });

  it("reads without marking the message seen", async () => {
    await toolsFor("flags: { orange: [read] }").getMessage({ folder, uid: uids.orange });
    const client = raw();
    await client.connect();
    try {
      const lock = await client.getMailboxLock(folder, { readOnly: true });
      try {
        const stored = await client.fetchOne(String(uids.orange), { flags: true }, { uid: true });
        expect([...(stored ? (stored.flags ?? []) : [])]).not.toContain("\\Seen");
      } finally {
        lock.release();
      }
    } finally {
      await client.logout();
    }
  });

  it("saves a reply draft to a flagged message only when the flag grants draft-reply", async () => {
    const denied = await toolsFor("flags: { orange: [read] }").createReplyDraft({ folder, uid: uids.orange, body: "hi" });
    expect(denied.isError).toBe(true);
    const saved = await toolsFor("flags: { orange: [read, draft-reply] }").createReplyDraft({
      folder,
      uid: uids.orange,
      body: "Thanks, I will take a look.",
    });
    expect(saved.isError).toBe(false);
  });
});
