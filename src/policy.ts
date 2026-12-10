import type { Config, Permission } from "./config.js";
import { flagColor, type FlagColor } from "./flags.js";

export class PolicyError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PolicyError";
  }
}

/**
 * The single source of truth for what an agent may touch. Agent-supplied
 * strings are only ever compared against configured names; the value handed
 * to IMAP is always the configured name, never the agent's string.
 */
export class Policy {
  private readonly byNormalizedName = new Map<string, { name: string; perms: ReadonlySet<Permission> }>();

  constructor(private readonly config: Config) {
    for (const [name, perms] of Object.entries(config.folders)) {
      this.byNormalizedName.set(name.normalize("NFC"), { name, perms: new Set(perms) });
    }
  }

  get draftsFolder(): string {
    return this.config.drafts_folder;
  }

  get fromAddress(): string {
    return this.config.identity.from;
  }

  /** Configured folder names with the given permission, safe to show an agent. */
  folderNames(permission: Permission = "read"): string[] {
    return [...this.byNormalizedName.values()].filter((f) => f.perms.has(permission)).map((f) => f.name);
  }

  /** Flag colors that grant the permission. */
  flagColors(permission: Permission = "read"): FlagColor[] {
    return (Object.entries(this.config.flags) as [FlagColor, Permission[]][])
      .filter(([, perms]) => perms.includes(permission))
      .map(([color]) => color);
  }

  /** True when the message's flag color grants the permission. */
  flagsGrant(flags: Iterable<string>, permission: Permission): boolean {
    const color = flagColor(flags);
    return color !== null && this.flagColors(permission).includes(color);
  }

  /** Returns the configured folder name, or throws. Matching is exact. */
  resolve(requested: unknown, permission: Permission): string {
    if (typeof requested !== "string") {
      throw new PolicyError("folder must be a string");
    }
    const entry = this.byNormalizedName.get(requested.normalize("NFC"));
    if (!entry || !entry.perms.has(permission)) {
      throw new PolicyError(`folder is not available for ${permission}`);
    }
    return entry.name;
  }
}
