import { describe, expect, it } from "vitest";
import { parseConfig } from "../src/config.js";
import { Policy, PolicyError } from "../src/policy.js";

const base = `
account: { host: imap.example.com, user_file: /run/secrets/u, pass_file: /run/secrets/p }
identity: { from: "Test <me@example.com>" }
auth: { token_file: /run/secrets/t }
drafts_folder: Drafts
folders:
  Triage: [read, draft-reply]
  Café: [read]
`;

const policy = new Policy(parseConfig(base));

describe("Policy.resolve", () => {
  it("returns the configured name for an allowed folder", () => {
    expect(policy.resolve("Triage", "read")).toBe("Triage");
    expect(policy.resolve("Triage", "draft-reply")).toBe("Triage");
  });

  it("enforces per-folder permissions", () => {
    expect(() => policy.resolve("Café", "draft-reply")).toThrow(PolicyError);
  });

  it.each([
    "INBOX",
    "Drafts",
    "triage",
    "TRIAGE",
    "Triage ",
    " Triage",
    "Triage/Sub",
    "Triage.Sub",
    "Triage/../INBOX",
    "../Triage",
    "Triage\r\nA1 DELETE INBOX",
    "Triage\0",
    "",
    "*",
    "%",
  ])("rejects %j", (name) => {
    expect(() => policy.resolve(name, "read")).toThrow(PolicyError);
  });

  it.each([undefined, null, 5, {}, ["Triage"]])("rejects non-string %j", (value) => {
    expect(() => policy.resolve(value, "read")).toThrow(PolicyError);
  });

  it("matches across Unicode normalization forms and returns the configured spelling", () => {
    const nfd = "Café".normalize("NFD");
    expect(policy.resolve(nfd, "read")).toBe("Café");
  });
});

describe("Policy.folderNames", () => {
  it("lists only configured folders, never the drafts folder", () => {
    expect(policy.folderNames("read")).toEqual(["Triage", "Café"]);
    expect(policy.folderNames("draft-reply")).toEqual(["Triage"]);
  });
});

describe("config validation", () => {
  it("rejects draft-reply without read", () => {
    expect(() => parseConfig(base.replace("[read, draft-reply]", "[draft-reply]"))).toThrow();
  });

  it("rejects the drafts folder under folders", () => {
    expect(() => parseConfig(base.replace("Café: [read]", "Drafts: [read]"))).toThrow();
  });

  it("rejects an empty folder list", () => {
    expect(() => parseConfig(base.replace(/folders:[\s\S]*$/, "folders: {}\n"))).toThrow();
  });

  it("listens on loopback unless configured otherwise", () => {
    expect(parseConfig(base).listen_host).toBe("127.0.0.1");
    expect(parseConfig(base + "listen_host: 0.0.0.0\n").listen_host).toBe("0.0.0.0");
  });

  it("rejects unknown keys", () => {
    expect(() => parseConfig(base + "extra: 1\n")).toThrow();
  });
});
