#!/usr/bin/env node
const usage = `usage:
  amg folders
  amg flagged [--limit N]
  amg list <folder> [--limit N] [--before UID]
  amg search <folder> <query> [--limit N]
  amg get <folder> <uid>
  amg draft <folder> <uid>      (reply body on stdin)
env: AGENT_MAIL_GATE_URL (the /mcp endpoint); AGENT_MAIL_GATE_TOKEN when the gate uses token auth`;

function fail(message) {
  console.error(message);
  process.exit(2);
}

function flag(args, name) {
  const i = args.indexOf(name);
  if (i < 0) return undefined;
  const value = Number(args[i + 1]);
  if (!Number.isInteger(value)) fail(`${name} needs a number`);
  args.splice(i, 2);
  return value;
}

async function readStdin() {
  const chunks = [];
  for await (const chunk of process.stdin) chunks.push(chunk);
  return Buffer.concat(chunks).toString("utf8");
}

function uid(value) {
  const n = Number(value);
  if (!Number.isInteger(n) || n < 1) fail("uid must be a positive integer");
  return n;
}

async function call(name, args) {
  const url = process.env.AGENT_MAIL_GATE_URL;
  const token = process.env.AGENT_MAIL_GATE_TOKEN;
  if (!url) fail("set AGENT_MAIL_GATE_URL");
  const res = await fetch(url, {
    method: "POST",
    headers: {
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
    },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }),
  });
  const text = await res.text();
  if (!res.ok) fail(`gate returned ${res.status}`);
  const data = text.split("\n").find((line) => line.startsWith("data:"));
  const message = JSON.parse(data ? data.slice(5) : text);
  if (message.error) fail(message.error.message);
  const out = message.result.content.map((c) => c.text).join("\n");
  (message.result.isError ? console.error : console.log)(out);
  process.exit(message.result.isError ? 1 : 0);
}

const [command, ...rest] = process.argv.slice(2);
const limit = flag(rest, "--limit");
const before = flag(rest, "--before");
const optional = (key, value) => (value === undefined ? {} : { [key]: value });

switch (command) {
  case "folders":
    await call("list_folders", {});
    break;
  case "flagged":
    await call("list_flagged", optional("limit", limit));
    break;
  case "list":
    if (!rest[0]) fail(usage);
    await call("list_messages", { folder: rest[0], ...optional("limit", limit), ...optional("before_uid", before) });
    break;
  case "search":
    if (!rest[0] || !rest[1]) fail(usage);
    await call("search_messages", { folder: rest[0], query: rest[1], ...optional("limit", limit) });
    break;
  case "get":
    if (!rest[0] || !rest[1]) fail(usage);
    await call("get_message", { folder: rest[0], uid: uid(rest[1]) });
    break;
  case "draft":
    if (!rest[0] || !rest[1]) fail(usage);
    await call("create_reply_draft", { folder: rest[0], uid: uid(rest[1]), body: await readStdin() });
    break;
  default:
    fail(usage);
}
