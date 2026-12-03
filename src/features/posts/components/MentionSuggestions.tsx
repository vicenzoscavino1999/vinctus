import { Fragment } from 'react';
import type { MentionComposer } from '@/features/posts/hooks/useMentionComposer';
import { splitMentions } from '@/features/posts/model/mentions';

/** The people that match the "@" being typed; a tap or Enter mentions one. */
export function MentionSuggestions({
  composer,
  className = '',
}: {
  composer: MentionComposer;
  className?: string;
}) {
  if (!composer.open) return null;
  return (
    <ul
      id={composer.listId}
      role="listbox"
      aria-label="Personas para mencionar"
      className={`z-30 max-h-60 w-full max-w-sm overflow-y-auto rounded-xl border border-white/10 bg-neutral-900 py-1 shadow-2xl ${className}`}
    >
      {composer.results.map((person, index) => {
        const name = person.displayName?.trim() || 'Usuario';
        const selected = index === composer.highlighted;
        return (
          <li
            key={person.uid}
            id={`${composer.listId}-${index}`}
            role="option"
            aria-selected={selected}
          >
            <button
              type="button"
              // Keeps the focus (and the caret) in the text while picking.
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => composer.pick(person)}
              className={`flex w-full items-center gap-2.5 px-3 py-2 text-left text-sm transition-colors ${
                selected ? 'bg-white/[0.08] text-white' : 'text-neutral-200 hover:bg-white/[0.05]'
              }`}
            >
              {person.photoURL ? (
                <img src={person.photoURL} alt="" className="h-7 w-7 rounded-full object-cover" />
              ) : (
                <span
                  aria-hidden="true"
                  className="flex h-7 w-7 items-center justify-center rounded-full bg-gradient-to-br from-amber-400 to-amber-600 text-xs font-semibold text-black"
                >
                  {name.charAt(0).toUpperCase()}
                </span>
              )}
              <span className="min-w-0 truncate">{name}</span>
              {person.username && (
                <span className="truncate text-xs text-neutral-400">@{person.username}</span>
              )}
            </button>
          </li>
        );
      })}
    </ul>
  );
}

/** Text with its "@Name" mentions drawn in the accent color. */
export function MentionText({ text }: { text: string }) {
  return (
    <>
      {splitMentions(text).map((part, index) =>
        part.mention ? (
          <span key={index} className="font-medium text-brand-gold">
            {part.text}
          </span>
        ) : (
          <Fragment key={index}>{part.text}</Fragment>
        ),
      )}
    </>
  );
}
