import { execFile } from "node:child_process";
import type { AddressInfo } from "node:net";
import { promisify } from "node:util";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { tokenAuth } from "../src/auth.js";
import { parseConfig } from "../src/config.js";
import { Policy } from "../src/policy.js";
import { createHttpServer } from "../src/server.js";
import type { MailStore } from "../src/store.js";
import { Tools } from "../src/tools.js";

const run = promisify(execFile);

const config = parseConfig(`
account: { host: imap.example.com, user_file: /u, pass_file: /p }
identity: { from: "Me <me@example.com>" }
auth: { token_file: /t }
drafts_folder: Drafts
folders:
  Triage: [read, draft-reply]
`);

const store: MailStore = {
  listFolders: vi.fn(async () => []),
  listFlagged: vi.fn(async () => []),
  listMessages: vi.fn(async () => []),
  searchMessages: vi.fn(async () => []),
  getMessage: vi.fn(async () => null),
  appendDraft: vi.fn(async () => undefined),
};

const server = createHttpServer(new Tools(new Policy(config), store, () => undefined), tokenAuth("s3cret"));
let env: NodeJS.ProcessEnv = {};

beforeAll(async () => {
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = (server.address() as AddressInfo).port;
  env = { ...process.env, AGENT_MAIL_GATE_URL: `http://127.0.0.1:${port}/mcp`, AGENT_MAIL_GATE_TOKEN: "s3cret" };
});
afterAll(() => new Promise<void>((resolve) => server.close(() => resolve())));

const amg = (...args: string[]) => run("node", ["cli/amg.mjs", ...args], { env });

describe("cli", () => {
  it("lists folders", async () => {
    const { stdout } = await amg("folders");
    expect(JSON.parse(stdout)).toEqual([{ name: "Triage", can_draft_reply: true }]);
  });

  it("passes list options to the store", async () => {
    await amg("list", "Triage", "--limit", "5", "--before", "9");
    expect(store.listMessages).toHaveBeenCalledWith("Triage", 5, 9);
  });

  it("exits non-zero when the gate denies a folder", async () => {
    await expect(amg("get", "INBOX", "1")).rejects.toMatchObject({ code: 1 });
  });

  it("exits non-zero with a wrong token", async () => {
    await expect(run("node", ["cli/amg.mjs", "folders"], { env: { ...env, AGENT_MAIL_GATE_TOKEN: "x" } })).rejects.toMatchObject({
      code: 2,
    });
  });
});
