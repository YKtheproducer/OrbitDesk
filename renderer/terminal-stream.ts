export type TerminalChunk = { offset: number; data: string };
export function taskPromptInput(title: string, description: string): string {
  const text = `${title}${description ? "\n\n" + description : ""}`
    .replace(/\r\n?/g, "\n")
    .replace(/[\x00-\x08\x0b-\x1f\x7f]/g, "");
  return `\x1b[200~${text}\x1b[201~\r`;
}

/** Return the unseen suffix, or null when the stream has a gap. Offsets count UTF-16 code units. */
export function unseenTerminalData(
  expected: number,
  chunk: TerminalChunk,
): string | null {
  if (chunk.offset > expected) return null;
  return chunk.data.slice(Math.min(chunk.data.length, expected - chunk.offset));
}
