import { readFileSync } from "node:fs";
import { parse } from "yaml";
import { z } from "zod";
import { FLAG_COLORS } from "./flags.js";

export const PermissionSchema = z.enum(["read", "draft-reply"]);
export type Permission = z.infer<typeof PermissionSchema>;

export const ConfigSchema = z
  .object({
    account: z
      .object({
        host: z.string().min(1),
        port: z.number().int().positive().default(993),
        user_file: z.string().min(1),
        pass_file: z.string().min(1),
      })
      .strict(),
    identity: z.object({ from: z.string().min(3) }).strict(),
    auth: z.union([
      z.object({ mode: z.literal("token").default("token"), token_file: z.string().min(1) }).strict(),
      z.object({ mode: z.literal("tailscale"), capability: z.string().regex(/^[^/\s]+\/cap\/[^/\s]+$/) }).strict(),
    ]),
    listen_host: z.string().min(1).default("127.0.0.1"),
    listen_port: z.number().int().positive().default(8787),
    drafts_folder: z.string().min(1),
    folders: z.record(z.string().min(1), z.array(PermissionSchema).min(1)),
    flags: z.partialRecord(z.enum(FLAG_COLORS), z.array(PermissionSchema).min(1)).default({}),
  })
  .strict()
  .superRefine((cfg, ctx) => {
    if (Object.keys(cfg.folders).length === 0 && Object.keys(cfg.flags).length === 0) {
      ctx.addIssue({ code: "custom", message: "at least one folder or flag must be configured", path: ["folders"] });
    }
    for (const [color, perms] of Object.entries(cfg.flags)) {
      if (perms.includes("draft-reply") && !perms.includes("read")) {
        ctx.addIssue({
          code: "custom",
          message: "draft-reply requires read, since the reply is derived from a message the agent can read",
          path: ["flags", color],
        });
      }
    }
    for (const [name, perms] of Object.entries(cfg.folders)) {
      if (name === cfg.drafts_folder) {
        ctx.addIssue({
          code: "custom",
          message: "the drafts folder is write-only and cannot be listed under folders",
          path: ["folders", name],
        });
      }
      if (perms.includes("draft-reply") && !perms.includes("read")) {
        ctx.addIssue({
          code: "custom",
          message: "draft-reply requires read, since the reply is derived from a message the agent can read",
          path: ["folders", name],
        });
      }
    }
  });

export type Config = z.infer<typeof ConfigSchema>;

export function parseConfig(text: string): Config {
  return ConfigSchema.parse(parse(text));
}

export function loadConfig(path: string): Config {
  return parseConfig(readFileSync(path, "utf8"));
}

export function readSecret(path: string): string {
  return readFileSync(path, "utf8").trim();
}
