const count = (value) => Number.isSafeInteger(value) && value > 0 ? value : 0;

// Pi separates cached input from uncached input. Reasoning is already part of output.
export function recordUsage(turn, usage, compaction = false) {
  const totals = turn.usage ??= {
    input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, compactionTokens: 0, missing: 0,
  };
  const input = count(usage?.input);
  const output = count(usage?.output);
  const cacheRead = count(usage?.cacheRead);
  const cacheWrite = count(usage?.cacheWrite);
  const total = input + output + cacheRead + cacheWrite || count(usage?.totalTokens);
  // Providers without usage reporting also produce a zero-filled Pi receipt.
  if (!total) {
    totals.missing++;
    return;
  }
  totals.input += input;
  totals.output += output;
  totals.cacheRead += cacheRead;
  totals.cacheWrite += cacheWrite;
  totals.totalTokens += total;
  if (compaction) totals.compactionTokens += total;
}

// A form continuation is a custom entry, so only actual user messages begin a turn.
export function restoreUsage({ turns, entries }) {
  if (!entries?.length || turns.every((turn) => turn.usage)) return;
  const starts = [];
  for (const [index, entry] of entries.entries()) {
    if (entry.message?.role === 'user') starts.push(index);
  }
  // Incomplete histories cannot be reliably aligned with the visible questions.
  if (starts.length !== turns.length) return;
  for (const [index, turn] of turns.entries()) {
    if (turn.usage) continue;
    const end = starts[index + 1] ?? entries.length;
    for (let i = starts[index] + 1; i < end; i++) {
      const entry = entries[i];
      if (entry.message?.role === 'assistant') recordUsage(turn, entry.message.usage);
      else if (entry.type === 'compaction') recordUsage(turn, entry.usage, true);
    }
  }
}
