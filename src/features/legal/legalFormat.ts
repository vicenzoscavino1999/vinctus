/** "2026-11-21" → "21 de noviembre de 2026"; anything else is shown as it is. */
export const formatLegalDate = (isoDate: string): string => {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoDate.trim());
  if (!match) return isoDate;
  const [, year, month, day] = match;
  const date = new Date(Date.UTC(Number(year), Number(month) - 1, Number(day)));
  if (Number.isNaN(date.getTime())) return isoDate;
  return new Intl.DateTimeFormat('es', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(date);
};

/** The link style inside a document's text. */
export const legalLinkClass =
  'text-brand-gold underline decoration-brand-gold/40 underline-offset-2 hover:decoration-brand-gold';

/** The style of the security email inside a document's text. */
export const legalSecurityLinkClass =
  'text-red-300 underline decoration-red-300/40 underline-offset-2 hover:decoration-red-300';
