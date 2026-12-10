import type { FlagColor } from "./flags.js";

export interface Address {
  name?: string;
  address: string;
}

export interface MessageSummary {
  uid: number;
  subject: string;
  from: Address[];
  date: string | null;
}

export interface FlaggedSummary extends MessageSummary {
  folder: string;
  flag: FlagColor;
}

export interface AttachmentInfo {
  filename: string | null;
  contentType: string;
  size: number;
}

export interface MessageDetail extends MessageSummary {
  messageId: string | null;
  to: Address[];
  replyTo: Address[];
  references: string[];
  flags: string[];
  text: string;
  attachments: AttachmentInfo[];
}

/**
 * Every folder argument is a name already resolved by Policy. The drafts
 * folder is fixed at construction, so appendDraft takes no folder.
 */
export interface MailStore {
  /** Every selectable mailbox on the account, as spelled by the server. */
  listFolders(): Promise<string[]>;
  /** Messages in any folder except `exclude` whose flag color is one of `colors`, newest first. */
  listFlagged(colors: readonly FlagColor[], exclude: readonly string[], limit: number): Promise<FlaggedSummary[]>;
  listMessages(folder: string, limit: number, beforeUid?: number): Promise<MessageSummary[]>;
  searchMessages(folder: string, text: string, limit: number): Promise<MessageSummary[]>;
  getMessage(folder: string, uid: number): Promise<MessageDetail | null>;
  appendDraft(raw: Buffer): Promise<void>;
}
