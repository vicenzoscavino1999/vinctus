import { act, renderHook, waitFor } from '@testing-library/react';
import { useRef, useState } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { MENTION_JOINER } from '@/features/posts/model/mentions';

const apiMock = vi.hoisted(() => ({ searchMentionCandidates: vi.fn() }));
vi.mock('@/features/posts/api', () => apiMock);

const { useMentionComposer } = await import('./useMentionComposer');

function setup(initial = '') {
  const textarea = document.createElement('textarea');
  document.body.appendChild(textarea);
  const view = renderHook(() => {
    const [text, setText] = useState(initial);
    const editor = useRef<HTMLTextAreaElement | null>(textarea);
    const composer = useMentionComposer({ text, setText, editor, selfUid: 'me' });
    return { text, setText, composer };
  });
  const type = (value: string) => {
    textarea.value = value;
    textarea.setSelectionRange(value.length, value.length);
    act(() => {
      view.result.current.setText(value);
      view.result.current.composer.track();
    });
  };
  return { view, type };
}

describe('useMentionComposer', () => {
  beforeEach(() => {
    apiMock.searchMentionCandidates.mockReset();
  });

  it('lists people for "@" and writes the picked one as a mention', async () => {
    apiMock.searchMentionCandidates.mockResolvedValue([
      { uid: 'me', displayName: 'Yo', photoURL: null },
      { uid: 'ana', displayName: 'Ana María', photoURL: null },
    ]);
    const { view, type } = setup();

    type('Hola @an');
    await waitFor(() => expect(view.result.current.composer.open).toBe(true));
    expect(apiMock.searchMentionCandidates).toHaveBeenCalledWith('an');
    expect(view.result.current.composer.results.map((person) => person.uid)).toEqual(['ana']);

    act(() => view.result.current.composer.pick(view.result.current.composer.results[0]));
    expect(view.result.current.text).toBe(`Hola @Ana${MENTION_JOINER}María `);
    expect(view.result.current.composer.mentions).toEqual(['ana']);
    expect(view.result.current.composer.open).toBe(false);

    // Deleting the name forgets the mention.
    type('Hola ');
    expect(view.result.current.composer.mentions).toEqual([]);
  });

  it('closes with Escape for that "@" and when leaving the text', async () => {
    apiMock.searchMentionCandidates.mockResolvedValue([
      { uid: 'ana', displayName: 'Ana', photoURL: null },
    ]);
    const { view, type } = setup();

    type('@a');
    await waitFor(() => expect(view.result.current.composer.open).toBe(true));
    const preventDefault = vi.fn();
    act(() =>
      view.result.current.composer.onKeyDown({
        key: 'Escape',
        preventDefault,
        stopPropagation: vi.fn(),
      } as never),
    );
    expect(preventDefault).toHaveBeenCalled();
    expect(view.result.current.composer.open).toBe(false);

    type('y @b');
    await waitFor(() => expect(view.result.current.composer.open).toBe(true));
    act(() => view.result.current.composer.close());
    expect(view.result.current.composer.open).toBe(false);
  });
});
