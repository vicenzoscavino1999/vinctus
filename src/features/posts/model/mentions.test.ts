import { describe, expect, it } from 'vitest';
import {
  activeMention,
  insertMention,
  MENTION_JOINER,
  mentionedUids,
  mentionToken,
  pickMention,
  splitMentions,
} from './mentions';

describe('mentions', () => {
  it('finds the "@" being typed before the caret', () => {
    expect(activeMention('Hola @an', 8)).toEqual({ start: 5, end: 8, query: 'an' });
    expect(activeMention('@', 1)).toEqual({ start: 0, end: 1, query: '' });
    expect(activeMention('correo@ejemplo', 14)).toBeNull();
    expect(activeMention('Hola @ana y más', 15)).toBeNull();
    // Right after a picked name, the list doesn't open again.
    const picked = `${mentionToken('Ana María')}`;
    expect(activeMention(picked, picked.length)).toBeNull();
  });

  it('writes the picked name as one piece and moves the caret after it', () => {
    const text = 'Gracias @an por todo';
    const at = activeMention(text, 11)!;
    const next = insertMention(text, at, 'Ana  María ');
    expect(next.text).toBe(`Gracias @Ana${MENTION_JOINER}María por todo`);
    expect(next.caret).toBe(`Gracias @Ana${MENTION_JOINER}María `.length);
  });

  it('keeps only the people still mentioned, once, without the author, up to ten', () => {
    const picks = [
      { uid: 'ana', name: 'Ana María' },
      { uid: 'ana', name: 'Ana María' },
      { uid: 'beto', name: 'Beto' },
      { uid: 'me', name: 'Yo' },
    ];
    const text = `${mentionToken('Ana María')} y ${mentionToken('Yo')}`;
    expect(mentionedUids(text, picks, 'me')).toEqual(['ana']);

    const many = Array.from({ length: 12 }, (_, i) => ({ uid: `u${i}`, name: `P${i}` }));
    const all = many.map((pick) => mentionToken(pick.name)).join(' ');
    expect(mentionedUids(all, many)).toHaveLength(10);
  });

  it.each([undefined, 'rosa_dos'])(
    'keeps the selected namesake after removing either mention, with username %s',
    (username) => {
      const first = pickMention('one', 'Rosa', undefined, []);
      const second = pickMention('two', 'Rosa', username, [first]);
      const restored = JSON.parse(JSON.stringify([first, second]));
      const a = mentionToken(first.name);
      const b = mentionToken(second.name);
      expect(a).not.toBe(b);
      expect(mentionedUids(a + ' y ' + b, restored)).toEqual(['one', 'two']);
      expect(mentionedUids(a, restored)).toEqual(['one']);
      expect(mentionedUids(b, restored)).toEqual(['two']);
      expect(pickMention('two', 'Rosa', username, restored)).toEqual(second);
    },
  );

  it('only notifies for the complete selected name', () => {
    const picks = [{ uid: 'b', name: 'Bruno' }];
    expect(mentionedUids('@Brunotti y correo@Bruno', picks)).toEqual([]);
    expect(mentionedUids(mentionToken('Bruno Flores'), picks)).toEqual([]);
    expect(mentionedUids('Gracias, @Bruno!', picks)).toEqual(['b']);
  });

  it('splits text so mentions can be drawn, leaving e-mail addresses alone', () => {
    expect(splitMentions(`Hola @Ana${MENTION_JOINER}María, ¿vienes? ana@mail.com`)).toEqual([
      { text: 'Hola ', mention: false },
      { text: `@Ana${MENTION_JOINER}María`, mention: true },
      { text: ', ¿vienes? ana@mail.com', mention: false },
    ]);
    expect(splitMentions('Sin menciones')).toEqual([{ text: 'Sin menciones', mention: false }]);
  });
});
