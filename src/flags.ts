export const FLAG_COLORS = ["red", "orange", "yellow", "green", "blue", "purple", "gray"] as const;
export type FlagColor = (typeof FLAG_COLORS)[number];

// RFC 9979 table 1: the three $MailFlagBit keywords form a bit pattern, bit 0 first.
const BITS: Record<FlagColor, readonly [number, number, number]> = {
  red: [0, 0, 0],
  orange: [1, 0, 0],
  yellow: [0, 1, 0],
  green: [1, 1, 0],
  blue: [0, 0, 1],
  purple: [1, 0, 1],
  gray: [0, 1, 1],
};

const BY_PATTERN = new Map<string, FlagColor>(FLAG_COLORS.map((c) => [BITS[c].join(""), c]));

/** The color of a message from its IMAP flags, or null when it is not flagged (or the bits are unassigned). */
export function flagColor(flags: Iterable<string>): FlagColor | null {
  const set = new Set([...flags].map((f) => f.toLowerCase()));
  if (!set.has("\\flagged")) return null;
  const pattern = [0, 1, 2].map((n) => (set.has(`$mailflagbit${n}`) ? 1 : 0)).join("");
  return BY_PATTERN.get(pattern) ?? null;
}
