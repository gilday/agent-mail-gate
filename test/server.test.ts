import type { AddressInfo } from "node:net";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { tailscaleAuth, tokenAuth } from "../src/auth.js";
import { parseConfig } from "../src/config.js";
import { Policy } from "../src/policy.js";
import { buildMcpServer, createHttpServer } from "../src/server.js";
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
  listFolders: vi.fn(async () => []),
  listFlagged: vi.fn(async () => []),
  listMessages: vi.fn(async () => []),
  searchMessages: vi.fn(async () => []),
  getMessage: vi.fn(async () => null),
  appendDraft: vi.fn(async () => undefined),
};

const server = createHttpServer(new Tools(new Policy(config), store, () => undefined), tokenAuth("s3cret"));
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

describe("authenticators", () => {
  const cap = "example.com/cap/agent-mail-gate";
  const ts = tailscaleAuth(cap);

  it("accepts a granted capability", () => {
    expect(ts({ "tailscale-app-capabilities": JSON.stringify({ [cap]: [{}] }) })).toBeUndefined();
  });

  it("rejects missing, malformed, other, and empty capabilities", () => {
    expect(ts({})).toBe("missing-capabilities-header");
    expect(ts({ "tailscale-app-capabilities": "{" })).toBe("malformed-capabilities-header");
    expect(ts({ "tailscale-app-capabilities": JSON.stringify({ "example.com/cap/other": [{}] }) })).toBe("capability-not-granted");
    expect(ts({ "tailscale-app-capabilities": JSON.stringify({ [cap]: [] }) })).toBe("capability-not-granted");
  });

  it("ignores a bearer token in tailscale mode and the capability header in token mode", () => {
    expect(ts({ authorization: "Bearer s3cret" })).toBeDefined();
    expect(tokenAuth("s3cret")({ "tailscale-app-capabilities": JSON.stringify({ [cap]: [{}] }) })).toBe("missing-header");
  });
});

describe("flag tool registration", () => {
  const names = async (flags: string) => {
    const cfg = parseConfig(
      `account: { host: h, user_file: /u, pass_file: /p }\nidentity: { from: "Me <m@e.com>" }\ndrafts_folder: D\nfolders: { T: [read] }\nauth: { token_file: /t }\n${flags}`,
    );
    const mcp = buildMcpServer(new Tools(new Policy(cfg), store, () => undefined));
    const [a, b] = InMemoryTransport.createLinkedPair();
    const client = new Client({ name: "t", version: "0" });
    await Promise.all([mcp.connect(a), client.connect(b)]);
    const listed = (await client.listTools()).tools.map((t) => t.name);
    await client.close();
    return listed;
  };

  it("exposes list_flagged only when a flag grants read", async () => {
    expect(await names("")).not.toContain("list_flagged");
    expect(await names("flags: { orange: [read] }")).toContain("list_flagged");
  });
});

describe("config", () => {
  const base = "account: { host: h, user_file: /u, pass_file: /p }\nidentity: { from: \"Me <m@e.com>\" }\ndrafts_folder: D\nfolders: { T: [read] }\n";
  it("defaults to token mode and accepts tailscale mode", () => {
    expect(parseConfig(`${base}auth: { token_file: /t }`).auth.mode).toBe("token");
    expect(parseConfig(`${base}auth: { mode: tailscale, capability: example.com/cap/x }`).auth.mode).toBe("tailscale");
  });
  it("rejects mixed or malformed auth", () => {
    expect(() => parseConfig(`${base}auth: { mode: tailscale, token_file: /t }`)).toThrow();
    expect(() => parseConfig(`${base}auth: { mode: tailscale, capability: nope }`)).toThrow();
  });
});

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
