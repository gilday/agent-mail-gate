import { describe, expect, it, vi } from "vitest";
import { parseConfig } from "../src/config.js";
import { flagColor } from "../src/flags.js";
import { Policy } from "../src/policy.js";
import type { MailStore, MessageDetail } from "../src/store.js";
import { Tools } from "../src/tools.js";

describe("flagColor", () => {
  it.each([
    [["\\Flagged"], "red"],
    [["\\Flagged", "$MailFlagBit0"], "orange"],
    [["\\Flagged", "$MailFlagBit1"], "yellow"],
    [["\\Flagged", "$MailFlagBit0", "$MailFlagBit1"], "green"],
    [["\\Flagged", "$MailFlagBit2"], "blue"],
    [["\\Flagged", "$MailFlagBit0", "$MailFlagBit2"], "purple"],
    [["\\Flagged", "$MailFlagBit1", "$MailFlagBit2"], "gray"],
    [["\\flagged", "$mailflagbit0"], "orange"],
  ])("decodes %j as %s", (flags, color) => {
    expect(flagColor(flags)).toBe(color);
  });

  it.each([
    [[]],
    [["\\Seen"]],
    [["$MailFlagBit0"]],
    [["\\Flagged", "$MailFlagBit0", "$MailFlagBit1", "$MailFlagBit2"]],
  ])("finds no color in %j", (flags) => {
    expect(flagColor(flags)).toBeNull();
  });
});

const base = `
account: { host: imap.example.com, user_file: /u, pass_file: /p }
identity: { from: "Me <me@example.com>" }
auth: { token_file: /t }
drafts_folder: Drafts
folders:
  Triage: [read, draft-reply]
`;

describe("flag config", () => {
  it("defaults to no flags", () => {
    expect(parseConfig(base).flags).toEqual({});
  });

  it("accepts flags without any folder", () => {
    expect(() => parseConfig(base.replace(/folders:[\s\S]*$/, "folders: {}\nflags:\n  orange: [read]\n"))).not.toThrow();
  });

  it("rejects unknown colors and draft-reply without read", () => {
    expect(() => parseConfig(`${base}flags:\n  pink: [read]\n`)).toThrow();
    expect(() => parseConfig(`${base}flags:\n  orange: [draft-reply]\n`)).toThrow();
  });
});

const orange = ["\\Flagged", "$MailFlagBit0"];
const message = (flags: string[]): MessageDetail => ({
  uid: 9,
  subject: "Hello",
  from: [{ address: "rae@sender.example" }],
  to: [{ address: "me@example.com" }],
  replyTo: [],
  date: "2026-12-01T12:00:00.000Z",
  messageId: "<m@sender.example>",
  references: [],
  flags,
  text: "body",
  attachments: [],
});

function setup(flagsYaml: string, flags: string[] = orange, folders = ["INBOX", "Drafts", "Triage", "Café"]) {
  const store: MailStore = {
    listFolders: vi.fn(async () => folders),
    listFlagged: vi.fn(async () => []),
    listMessages: vi.fn(async () => []),
    searchMessages: vi.fn(async () => []),
    getMessage: vi.fn(async () => message(flags)),
    appendDraft: vi.fn(async () => undefined),
  };
  const tools = new Tools(new Policy(parseConfig(base + flagsYaml)), store, () => undefined);
  return { store, tools };
}

describe("flag access at the tool layer", () => {
  const orangeRead = "flags:\n  orange: [read]\n";

  it("reads an orange message in a folder outside the allow-list", async () => {
    const { store, tools } = setup(orangeRead);
    const result = await tools.getMessage({ folder: "INBOX", uid: 9 });
    expect(result.isError).toBe(false);
    expect(store.getMessage).toHaveBeenCalledWith("INBOX", 9);
  });

  it.each([
    ["a message with another color", ["\\Flagged", "$MailFlagBit1"]],
    ["an unflagged message", ["\\Seen"]],
    ["a red flag", ["\\Flagged"]],
  ])("refuses %s", async (_name, flags) => {
    const { tools } = setup(orangeRead, flags);
    const result = await tools.getMessage({ folder: "INBOX", uid: 9 });
    expect(result.isError).toBe(true);
    expect(result.text).not.toContain("Hello");
  });

  it.each(["Drafts", "Nope", "inbox", "INBOX/../Drafts"])("never reaches an unlisted or drafts folder %s", async (folder) => {
    const { store, tools } = setup(orangeRead);
    const result = await tools.getMessage({ folder, uid: 9 });
    expect(result.isError).toBe(true);
    expect(store.getMessage).not.toHaveBeenCalled();
  });

  it("does not let a read-only flag draft a reply", async () => {
    const { store, tools } = setup(orangeRead);
    const result = await tools.createReplyDraft({ folder: "INBOX", uid: 9, body: "hi" });
    expect(result.isError).toBe(true);
    expect(store.appendDraft).not.toHaveBeenCalled();
  });

  it("drafts a reply when the flag grants draft-reply", async () => {
    const { store, tools } = setup("flags:\n  orange: [read, draft-reply]\n");
    const result = await tools.createReplyDraft({ folder: "INBOX", uid: 9, body: "hi" });
    expect(result.isError).toBe(false);
    expect(store.appendDraft).toHaveBeenCalledOnce();
  });

  it("lists flagged messages for the granted colors, excluding the drafts folder", async () => {
    const { store, tools } = setup("flags:\n  orange: [read]\n  blue: [read]\n  green: [draft-reply, read]\n");
    expect((await tools.listFlagged({ limit: 5 })).isError).toBe(false);
    expect(store.listFlagged).toHaveBeenCalledWith(["orange", "blue", "green"], ["Drafts"], 5);
  });

  it("offers no flag tools and refuses when no flags are configured", async () => {
    const { store, tools } = setup("");
    expect(tools.flagsEnabled).toBe(false);
    expect((await tools.listFlagged({})).isError).toBe(true);
    expect((await tools.getMessage({ folder: "INBOX", uid: 9 })).isError).toBe(true);
    expect(store.listFlagged).not.toHaveBeenCalled();
    expect(store.getMessage).not.toHaveBeenCalled();
  });

  it("still serves allow-listed folders without consulting flags", async () => {
    const { store, tools } = setup(orangeRead, ["\\Seen"]);
    expect((await tools.getMessage({ folder: "Triage", uid: 9 })).isError).toBe(false);
    expect(store.listFolders).not.toHaveBeenCalled();
  });
});
