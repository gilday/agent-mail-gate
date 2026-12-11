import { authenticatorFor } from "./auth.js";
import { loadConfig, readSecret } from "./config.js";
import { ImapMailStore } from "./imap-store.js";
import { Policy } from "./policy.js";
import { createHttpServer } from "./server.js";
import { Tools, type AuditEvent } from "./tools.js";

function configPath(argv: string[]): string {
  const i = argv.indexOf("--config");
  const path = i >= 0 ? argv[i + 1] : undefined;
  if (!path) throw new Error("usage: main --config <path>");
  return path;
}

function audit(event: AuditEvent): void {
  console.log(JSON.stringify({ ts: new Date().toISOString(), ...event }));
}

const config = loadConfig(configPath(process.argv.slice(2)));
const store = new ImapMailStore(config, {
  user: readSecret(config.account.user_file),
  pass: readSecret(config.account.pass_file),
});
const tools = new Tools(new Policy(config), store, audit);
const server = createHttpServer(tools, authenticatorFor(config.auth));

server.listen(config.listen_port, config.listen_host, () => {
  console.log(
    JSON.stringify({ ts: new Date().toISOString(), event: "listening", host: config.listen_host, port: config.listen_port }),
  );
});
