import { MAX_MENTIONS } from '@/features/posts/api/types';

/**
 * "@Ana María" in a post or comment. The words of a picked name are joined with no-break spaces,
 * so the mention reads as one piece of text; the people picked travel apart, as `mentions` (uids),
 * and a Cloud Function lets them know.
 */
export const MENTION_JOINER = ' ';

export type MentionPick = { uid: string; name: string };

/** The "@query" being typed right before the caret. */
export type MentionQuery = { start: number; end: number; query: string };

const QUERY_PATTERN = /(^|[\s([{"“¡¿])@([^\s@]{0,30})$/u;

export function activeMention(text: string, caret: number): MentionQuery | null {
  const match = QUERY_PATTERN.exec(text.slice(0, caret));
  if (!match) return null;
  const query = match[2];
  return { start: caret - query.length - 1, end: caret, query };
}

export const mentionToken = (name: string): string =>
  `@${name.trim().split(/\s+/u).filter(Boolean).join(MENTION_JOINER)}`;

/** Keep a distinct, visible token for each selected account, including namesakes in old accounts without a username. */
export function pickMention(
  uid: string,
  name: string,
  username: string | undefined,
  picks: MentionPick[],
): MentionPick {
  const existing = picks.find((pick) => pick.uid === uid);
  if (existing) return existing;
  const taken = new Set(picks.map((pick) => mentionToken(pick.name)));
  let label = name;
  if (taken.has(mentionToken(label))) {
    let number = 2;
    label = name + '·' + (username || number++);
    while (taken.has(mentionToken(label))) label = name + '·' + number++;
  }
  return { uid, name: label };
}

/** Puts "@Name " in place of the "@query" being typed. */
export function insertMention(
  text: string,
  at: MentionQuery,
  name: string,
): { text: string; caret: number } {
  const token = `${mentionToken(name)} `;
  const after = text.slice(at.end);
  const next = text.slice(0, at.start) + token + (after.startsWith(' ') ? after.slice(1) : after);
  return { text: next, caret: at.start + token.length };
}

/** The people picked whose "@Name" is still in the text: once each, never the author, ten at most. */
export function mentionedUids(
  text: string,
  picks: MentionPick[],
  authorUid?: string | null,
): string[] {
  const uids: string[] = [];
  for (const pick of picks) {
    if (pick.uid === authorUid || uids.includes(pick.uid)) continue;
    const token = mentionToken(pick.name);
    let start = text.indexOf(token);
    while (start >= 0) {
      const end = start + token.length;
      const before = start === 0 || /[\s([{"“¡¿]/u.test(text[start - 1]);
      const after =
        end === text.length ||
        (text[end] !== MENTION_JOINER && /[\s,.;:!?()[\]{}"“”¡¿]/u.test(text[end]));
      if (before && after) break;
      start = text.indexOf(token, start + 1);
    }
    if (start < 0) continue;
    uids.push(pick.uid);
    if (uids.length >= MAX_MENTIONS) break;
  }
  return uids;
}

const TOKEN_PATTERN = /@[^ \t\r\n@,.;:!?()[\]{}"“”¡¿]+/gu;

/** Text split so "@Name" pieces can be drawn as mentions. */
export function splitMentions(text: string): Array<{ text: string; mention: boolean }> {
  const parts: Array<{ text: string; mention: boolean }> = [];
  let last = 0;
  for (const match of text.matchAll(TOKEN_PATTERN)) {
    const index = match.index ?? 0;
    // Only at the start or after a space, so an e-mail address isn't one.
    if (index > 0 && !/[\s([{"“¡¿]/u.test(text[index - 1])) continue;
    if (index > last) parts.push({ text: text.slice(last, index), mention: false });
    parts.push({ text: match[0], mention: true });
    last = index + match[0].length;
  }
  if (last < text.length) parts.push({ text: text.slice(last), mention: false });
  return parts;
}
