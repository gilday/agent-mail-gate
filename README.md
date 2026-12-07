# agent-mail-gate

A small MCP server that sits between an AI agent and an IMAP mailbox and enforces a folder policy in code. The agent can read the folders you list and save reply drafts. It cannot send, delete, move, flag, or see any other folder.

The IMAP credential lives only on the host running the gate. The agent talks to the gate over MCP with a bearer token.

## Policy

```yaml
folders:
  Triage: [read, draft-reply]
```

See `config.example.yaml`. `draft-reply` requires `read`. The drafts folder is write-only and cannot appear under `folders`.

## Guarantees

- Folder names an agent supplies are compared against configured names; only the configured spelling reaches IMAP.
- Reads use `EXAMINE` and `BODY.PEEK`, so messages are never marked read.
- Draft recipients come from the original message, and `From` is pinned in config.
- No SMTP or mutating IMAP code exists. `npm run check:forbidden` fails the build if it appears.

## Development

```
npm install
npm run verify
```

## Image

Pushes to `main` run `npm run verify` in GitHub Actions, then publish a multi-architecture (amd64, arm64) image to `ghcr.io/gilday/agent-mail-gate` tagged `latest` and with the commit SHA. The package is private; pulling it requires a token with `read:packages`.

## Running

The image runs as any non-root user and expects two read-only mounts:

| Path in container | Contents |
|---|---|
| `/etc/agent-mail-gate/config.yaml` | Policy and account settings, see `config.example.yaml` |
| `/run/secrets/` | One file per secret named in the config: `imap-user`, `imap-pass`, `bridge-token` |

The server listens on port 8787 and writes its audit log to stdout as JSON lines.

```
docker run -d --read-only --cap-drop ALL \
  -p 127.0.0.1:8787:8787 \
  -v "$PWD/config.yaml:/etc/agent-mail-gate/config.yaml:ro" \
  -v "$PWD/secrets:/run/secrets:ro" \
  ghcr.io/gilday/agent-mail-gate:latest
```

The server speaks plain HTTP. Put it behind a reverse proxy or tunnel that restricts who can reach it, and register it in an MCP client as a streamable HTTP server with `Authorization: Bearer <bridge-token>`.

## Command-line client

Clients without MCP support can use `cli/amg.mjs`, a dependency-free Node script (Node 18 or later) that calls the same endpoint:

```
export AGENT_MAIL_GATE_URL=https://gate.example.ts.net:8443/mcp
export AGENT_MAIL_GATE_TOKEN=...
node cli/amg.mjs folders
node cli/amg.mjs list Triage --limit 10
node cli/amg.mjs search Triage "invoice"
node cli/amg.mjs get Triage 42
echo "Thanks, I will take a look." | node cli/amg.mjs draft Triage 42
```

Output is the tool result text. The exit code is 1 when the gate refuses a request and 2 for usage or connection errors.
