import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useState,
  type KeyboardEvent,
  type RefObject,
} from 'react';
import { searchMentionCandidates, type MentionCandidate } from '@/features/posts/api';
import {
  activeMention,
  insertMention,
  pickMention,
  mentionedUids,
  type MentionPick,
} from '@/features/posts/model/mentions';

const SEARCH_DELAY_MS = 180;

export type MentionComposer = ReturnType<typeof useMentionComposer>;

/**
 * Typing "@" and a few letters in a composer lists people to mention; picking one writes
 * "@Name" and remembers who it is. `mentions` are the uids still mentioned in the text.
 */
export function useMentionComposer({
  text,
  setText,
  editor,
  selfUid,
  savedPicks,
  onPick,
}: {
  text: string;
  setText: (value: string) => void;
  editor: RefObject<HTMLTextAreaElement | null>;
  selfUid?: string | null;
  savedPicks?: MentionPick[];
  onPick?: (text: string, picks: MentionPick[]) => void;
}) {
  const listId = useId();
  const [caret, setCaret] = useState<number | null>(null);
  const [localPicks, setPicks] = useState<MentionPick[]>([]);
  const picks = savedPicks ?? localPicks;
  const [found, setFound] = useState<{ query: string; people: MentionCandidate[] } | null>(null);
  const [highlighted, setHighlighted] = useState(0);
  /** Escape closes the list for the "@" it was open for. */
  const [dismissedAt, setDismissedAt] = useState<number | null>(null);

  const active = caret === null ? null : activeMention(text, caret);
  const query = active && active.start !== dismissedAt && active.query ? active.query : null;

  useEffect(() => {
    if (!query) return;
    let cancelled = false;
    const timer = window.setTimeout(() => {
      searchMentionCandidates(query)
        .then((people) => {
          if (cancelled) return;
          setFound({ query, people: people.filter((person) => person.uid !== selfUid) });
          setHighlighted(0);
        })
        .catch(() => {
          if (!cancelled) setFound({ query, people: [] });
        });
    }, SEARCH_DELAY_MS);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [query, selfUid]);

  const results = query && found?.query === query ? found.people : [];
  const open = results.length > 0;
  const current = Math.min(highlighted, Math.max(0, results.length - 1));

  /** Call after typing, clicking or moving in the text, so the list follows the caret. */
  const track = useCallback(() => {
    setCaret(editor.current?.selectionStart ?? null);
  }, [editor]);

  /** Leaving the text closes the list. */
  const close = useCallback(() => setCaret(null), []);

  const pick = (person: MentionCandidate) => {
    if (!active) return;
    const name = person.displayName?.trim() || 'Usuario';
    const picked = pickMention(person.uid, name, person.username, picks);
    const next = insertMention(text, active, picked.name);
    const nextPicks = picks.includes(picked) ? picks : [...picks, picked];
    if (onPick) onPick(next.text, nextPicks);
    else {
      setText(next.text);
      setPicks(nextPicks);
    }
    setCaret(next.caret);
    window.requestAnimationFrame(() => {
      const element = editor.current;
      if (!element) return;
      element.focus();
      element.setSelectionRange(next.caret, next.caret);
    });
  };

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (!open || !active) return;
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      const step = event.key === 'ArrowDown' ? 1 : -1;
      setHighlighted((current + step + results.length) % results.length);
    } else if (event.key === 'Enter' || event.key === 'Tab') {
      event.preventDefault();
      pick(results[current]);
    } else if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      setDismissedAt(active.start);
    }
  };

  const mentions = useMemo(() => mentionedUids(text, picks, selfUid), [text, picks, selfUid]);

  /** After sending: the next text starts with nobody picked. */
  const reset = useCallback(() => {
    setPicks([]);
    setDismissedAt(null);
  }, []);

  return {
    listId,
    open,
    results,
    highlighted: current,
    pick,
    onKeyDown,
    track,
    close,
    mentions,
    reset,
    /** Props for the textarea, for screen readers. */
    inputProps: {
      'aria-autocomplete': 'list' as const,
      'aria-controls': open ? listId : undefined,
      'aria-expanded': open,
      'aria-activedescendant': open ? `${listId}-${current}` : undefined,
    },
  };
}
