import type { ChatMessage } from "./types.ts";

export interface TrimOptions {
  budget: number; // approximate token budget
  maxToolOutputChars?: number;
}

interface Unit {
  messages: ChatMessage[];
  tokens: number;
  pinned: boolean;
}

/** Rough token estimate: CJK ~1 token/char, ASCII ~1 token/4 chars. */
export function estimateTokens(text: string): number {
  let cjk = 0;
  let other = 0;
  for (const ch of text) {
    const code = ch.codePointAt(0) ?? 0;
    if (
      (code >= 0x2e80 && code <= 0x9fff) ||
      (code >= 0xac00 && code <= 0xd7af) ||
      (code >= 0xf900 && code <= 0xfaff) ||
      (code >= 0xff00 && code <= 0xffef)
    ) {
      cjk++;
    } else {
      other++;
    }
  }
  return cjk + Math.ceil(other / 4);
}

export function messageTokens(msg: ChatMessage): number {
  let tokens = 4; // per-message overhead
  if (msg.content) tokens += estimateTokens(msg.content);
  if (msg.tool_calls) {
    for (const call of msg.tool_calls) {
      tokens += 4 + estimateTokens(call.function.name) + estimateTokens(call.function.arguments);
    }
  }
  return tokens;
}

export function totalTokens(messages: ChatMessage[]): number {
  return messages.reduce((sum, m) => sum + messageTokens(m), 0);
}

/**
 * Group an assistant tool_calls message with all of its following tool results.
 * OpenAI-compatible APIs reject histories where a tool_call_id has no matching tool message,
 * so these must be dropped/kept atomically.
 */
function groupUnits(messages: ChatMessage[]): Unit[] {
  const units: Unit[] = [];
  let i = 0;
  while (i < messages.length) {
    const msg = messages[i]!;
    if (msg.role === "system") {
      units.push({ messages: [msg], tokens: messageTokens(msg), pinned: true });
      i++;
      continue;
    }
    if (msg.role === "assistant" && msg.tool_calls?.length) {
      const group: ChatMessage[] = [msg];
      const pending = new Set(msg.tool_calls.map((c) => c.id));
      let j = i + 1;
      while (j < messages.length && pending.size > 0) {
        const next = messages[j]!;
        group.push(next);
        if (next.role === "tool" && next.tool_call_id) pending.delete(next.tool_call_id);
        j++;
      }
      units.push({
        messages: group,
        tokens: group.reduce((sum, m) => sum + messageTokens(m), 0),
        pinned: false,
      });
      i = j;
      continue;
    }
    units.push({ messages: [msg], tokens: messageTokens(msg), pinned: false });
    i++;
  }
  return units;
}

/** Truncate oversized tool outputs and drop oldest whole turn-groups until within budget. */
export function trimMessages(messages: ChatMessage[], opts: TrimOptions): ChatMessage[] {
  const maxChars = opts.maxToolOutputChars ?? 12_000;
  const capped = messages.map((m) =>
    m.role === "tool" && m.content && m.content.length > maxChars
      ? { ...m, content: `${m.content.slice(0, maxChars)}\n...[truncated ${m.content.length - maxChars} chars]` }
      : m,
  );

  const units = groupUnits(capped);
  if (units.length === 0) return capped;

  const lastIndex = units.length - 1;
  const required = units.filter((u, idx) => u.pinned || idx === lastIndex);
  const requiredTokens = required.reduce((sum, u) => sum + u.tokens, 0);
  const droppable = units.filter((u, idx) => !u.pinned && idx !== lastIndex);

  // Keep the most recent complete turn-groups that fit the remaining budget.
  const keep = new Set<Unit>(required);
  let used = requiredTokens;
  for (let idx = droppable.length - 1; idx >= 0; idx--) {
    const unit = droppable[idx]!;
    if (used + unit.tokens <= opts.budget) {
      keep.add(unit);
      used += unit.tokens;
    }
  }

  return units.filter((u) => keep.has(u)).flatMap((u) => u.messages);
}
