import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { parseConfig } from "../src/config.js";
import { Policy } from "../src/policy.js";
import { createHttpServer } from "../src/server.js";
import type { MailStore } from "../src/store.js";
import { Tools } from "../src/tools.js";

const config = parseConfig(`
account: { host: imap.example.com, user_file: /u, pass_file: /p }
identity: { from: "Me <me@example.com>" }
auth: { token_file: /t }
drafts_folder: Drafts
folders:
  Triage: [read, draft-reply]
`);

const store: MailStore = {
  listMessages: vi.fn(async () => []),
  searchMessages: vi.fn(async () => []),
  getMessage: vi.fn(async () => null),
  appendDraft: vi.fn(async () => undefined),
};

const server = createHttpServer(new Tools(new Policy(config), store, () => undefined), "s3cret");
let url = "";

beforeAll(async () => {
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => new Promise<void>((resolve) => server.close(() => resolve())));

const headers = {
  "content-type": "application/json",
  accept: "application/json, text/event-stream",
};

async function rpc(method: string, params: unknown, token?: string) {
  const res = await fetch(`${url}/mcp`, {
    method: "POST",
    headers: { ...headers, ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  });
  const text = await res.text();
  const data = text.split("\n").find((line) => line.startsWith("data:"));
  return { status: res.status, body: data ? JSON.parse(data.slice(5)) : text };
}

describe("http server", () => {
  it("rejects requests without the bearer token", async () => {
    expect((await rpc("tools/list", {})).status).toBe(401);
    expect((await rpc("tools/list", {}, "wrong")).status).toBe(401);
  });

  it("exposes exactly the five tools", async () => {
    const { status, body } = await rpc("tools/list", {}, "s3cret");
    expect(status).toBe(200);
    expect(body.result.tools.map((t: { name: string }) => t.name).sort()).toEqual([
      "create_reply_draft",
      "get_message",
      "list_folders",
      "list_messages",
      "search_messages",
    ]);
  });

  it("denies a folder outside the policy through the protocol", async () => {
    const { body } = await rpc("tools/call", { name: "get_message", arguments: { folder: "INBOX", uid: 1 } }, "s3cret");
    expect(body.result.isError).toBe(true);
    expect(store.getMessage).not.toHaveBeenCalled();
  });

  it("only serves POST /mcp and /healthz", async () => {
    expect((await fetch(`${url}/healthz`)).status).toBe(200);
    expect((await fetch(`${url}/other`)).status).toBe(404);
    expect((await fetch(`${url}/mcp`, { headers: { authorization: "Bearer s3cret" } })).status).toBe(405);
  });
});
