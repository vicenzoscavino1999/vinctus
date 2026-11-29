import { describe, expect, it } from 'vitest';
import { FAQ_TOPICS, filterFaq, normalizeForSearch } from './faq';

const questionIds = (query: string) =>
  filterFaq(FAQ_TOPICS, query).flatMap((topic) => topic.items.map((item) => item.id));

describe('help FAQ', () => {
  it('keeps every question, each once', () => {
    const ids = FAQ_TOPICS.flatMap((topic) => topic.items.map((item) => item.id));
    expect(ids).toHaveLength(9);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('returns every topic for an empty search', () => {
    expect(filterFaq(FAQ_TOPICS, '   ')).toBe(FAQ_TOPICS);
  });

  it('ignores accents and case', () => {
    expect(normalizeForSearch('  Contraseña ÉXITO ')).toBe('contrasena exito');
    expect(questionIds('CONTRASENA')).toEqual(['password']);
  });

  it('needs every word of the search', () => {
    expect(questionIds('borro publicación')).toEqual(['delete']);
    expect(questionIds('borro contraseña')).toEqual([]);
  });

  it('finds questions by their topic', () => {
    expect(questionIds('seguridad reportes')).toEqual(['report', 'report-followup']);
  });

  it('drops topics with no matching question', () => {
    const topics = filterFaq(FAQ_TOPICS, 'notificaciones');
    expect(topics.map((topic) => topic.id)).toEqual(['notifications']);
  });
});
