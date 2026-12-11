# agent-mail-gate

A small MCP server that sits between an AI agent and an IMAP mailbox and enforces a folder policy in code. The agent can read the folders you list and save reply drafts. It cannot send, delete, move, flag, or see any other folder.

The IMAP credential lives only on the host running the gate. The agent talks to the gate over MCP, authenticated by a bearer token or by a Tailscale grant.

## Policy

```yaml
folders:
  Triage: [read, draft-reply]
```

See `config.example.yaml`. `draft-reply` requires `read`. The drafts folder is write-only and cannot appear under `folders`.

### Flag access

Flags let you share a message without moving it into an allowed folder:

```yaml
flags:
  orange: [read]
```

A message in any folder except the drafts folder is readable (and, with `draft-reply`, repliable) when its flag color is listed. The color is whatever Apple Mail and other clients that follow RFC 9979 write: the standard `\Flagged` flag plus the `$MailFlagBit0`, `$MailFlagBit1` and `$MailFlagBit2` keywords. Colors are `red`, `orange`, `yellow`, `green`, `blue`, `purple` and `gray`. The agent finds flagged messages with `list_flagged`, which returns the folder and uid to pass to `get_message` and `create_reply_draft`.

Flag state is set by the mailbox owner's clients, so anything that can set flags on the mailbox can grant the agent access. The gate re-checks the flags on every read, so removing the flag revokes access immediately. `red` is plain `\Flagged`, which many clients set without a color; prefer another color.

## Guarantees

- Folder names an agent supplies are compared against configured names (or, for flagged messages, the server's own mailbox list); only that spelling reaches IMAP.
- Reads use `EXAMINE` and `BODY.PEEK`, so messages are never marked read.
- Draft recipients come from the original message, and `From` is pinned in config.
- No SMTP or mutating IMAP code exists. `npm run check:forbidden` fails the build if it appears.

## Development

```
npm install
npm run verify
```

### iCloud integration test

`test/icloud.integration.test.ts` exercises flag access against a real iCloud mailbox. Use a throwaway account. Create an app-specific password for it and put it in `.env` at the repository root:

```
AMG_IT_IMAP_USER=someone@icloud.com
AMG_IT_IMAP_PASS=xxxx-xxxx-xxxx-xxxx
```

Without these two variables the test prints a warning and skips. `AMG_IT_IMAP_HOST` (default `imap.mail.me.com`) and `AMG_IT_DRAFTS_FOLDER` (default `Drafts`) are optional. The test appends three messages to a temporary `AMG Integration Test` mailbox, saves one reply draft, and deletes everything it created afterward.

## Image

Every merge to `main` runs `npm run verify` in GitHub Actions, then cuts a release: a `vX.Y.Z` git tag, a GitHub release with generated notes, and a multi-architecture (amd64, arm64) image at `ghcr.io/gilday/agent-mail-gate` tagged `X.Y.Z`, `X.Y`, `X`, `latest`, and the commit SHA. Pin to `X.Y.Z` in production.

The version is derived from the merged PR title's gitmoji: 💥 bumps major, ✨ bumps minor, anything else bumps patch. The git tag is the source of truth; `version` in `package.json` is not kept in sync.

## Running

The image runs as any non-root user and expects two read-only mounts:

| Path in container | Contents |
|---|---|
| `/etc/agent-mail-gate/config.yaml` | Policy and account settings, see `config.example.yaml` |
| `/run/secrets/` | One file per secret named in the config: `imap-user`, `imap-pass`, and `bridge-token` in token mode |

The server listens on `listen_host` (default `127.0.0.1`) and `listen_port` (default 8787), so a containerized deployment sets `listen_host: 0.0.0.0` in its config. It writes its audit log to stdout as JSON lines.

```
docker run -d --read-only --cap-drop ALL \
  -p 127.0.0.1:8787:8787 \
  -v "$PWD/config.yaml:/etc/agent-mail-gate/config.yaml:ro" \
  -v "$PWD/secrets:/run/secrets:ro" \
  ghcr.io/gilday/agent-mail-gate:0.1.0
```

The server speaks plain HTTP. Put it behind a reverse proxy or tunnel that restricts who can reach it.

## Authentication

`auth.mode` selects how requests are authorized.

**`token`** (default): clients send `Authorization: Bearer <bridge-token>`, compared in constant time against `auth.token_file`.

**`tailscale`**: the gate runs behind `tailscale serve`, which adds a `Tailscale-App-Capabilities` header describing the grants that apply to the caller. A request is accepted when that header holds the capability named in `auth.capability`. Grant it in the tailnet policy to users or tags, and clients send no secret:

```
{
  "src": ["you@example.com", "tag:agent"],
  "dst": ["gate-host"],
  "ip":  ["tcp:8443"],
  "app": { "example.com/cap/agent-mail-gate": [{}] },
}
```

```
claude mcp add --transport http mail-gate https://gate-host.example.ts.net:8443/mcp
```

The gate trusts the header unconditionally, so in this mode the listener must be reachable only by `tailscale serve`. Publish the port on the host's loopback (`-p 127.0.0.1:8787:8787`), never on all interfaces. Anything that can reach the port directly can forge the header.

## Command-line client

Clients without MCP support can use `cli/amg.mjs`, a dependency-free Node script (Node 18 or later) that calls the same endpoint:

```
export AGENT_MAIL_GATE_URL=https://gate.example.ts.net:8443/mcp
export AGENT_MAIL_GATE_TOKEN=...
node cli/amg.mjs folders
node cli/amg.mjs flagged
node cli/amg.mjs list Triage --limit 10
node cli/amg.mjs search Triage "invoice"
node cli/amg.mjs get Triage 42
echo "Thanks, I will take a look." | node cli/amg.mjs draft Triage 42
```

Output is the tool result text. The exit code is 1 when the gate refuses a request and 2 for usage or connection errors.

## License

[MIT](LICENSE)
