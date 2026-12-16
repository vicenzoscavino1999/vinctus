import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import type { ReactElement } from 'react';
import { formatLegalDate } from '@/features/legal/legalFormat';
import CommunityGuidelinesPage from './CommunityGuidelinesPage';
import PrivacyPolicyPage from './PrivacyPolicyPage';
import TermsOfServicePage from './TermsOfServicePage';

const mockNavigate = vi.fn();

vi.mock('react-router-dom', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react-router-dom')>();
  return { ...actual, useNavigate: () => mockNavigate };
});

const renderPage = (page: ReactElement) => render(<MemoryRouter>{page}</MemoryRouter>);

describe('formatLegalDate', () => {
  it('writes the date in Spanish', () => {
    expect(formatLegalDate('2026-11-21')).toBe('21 de noviembre de 2026');
  });

  it('leaves anything else as it is', () => {
    expect(formatLegalDate('pronto')).toBe('pronto');
  });
});

describe('legal pages', () => {
  afterEach(() => {
    cleanup();
    mockNavigate.mockReset();
  });

  it.each([
    [<PrivacyPolicyPage key="p" />, 'Política de privacidad', 'Datos que recopilamos'],
    [<TermsOfServicePage key="t" />, 'Términos de servicio', 'Edad mínima y uso aceptable'],
    [<CommunityGuidelinesPage key="c" />, 'Normas de la comunidad', 'Respeto y seguridad'],
  ])('shows %#: its title, date, index and five sections', (page, title, firstSection) => {
    renderPage(page);
    expect(screen.getByRole('heading', { level: 1, name: title })).toBeInTheDocument();
    expect(screen.getByText(/^Actualizado el \d+ de \p{L}+ de \d{4}$/u)).toBeInTheDocument();

    const index = screen.getByRole('navigation', { name: 'En esta página' });
    expect(within(index).getAllByRole('listitem')).toHaveLength(5);
    expect(within(index).getByRole('link', { name: new RegExp(firstSection) })).toHaveAttribute(
      'href',
      expect.stringMatching(/^#/),
    );
    expect(screen.getByRole('heading', { level: 2, name: firstSection })).toBeInTheDocument();
  });

  it('keeps the privacy text and its contact emails', () => {
    renderPage(<PrivacyPolicyPage />);
    expect(screen.getByRole('link', { name: /Privacidad de Google/ })).toHaveAttribute(
      'href',
      'https://policies.google.com/privacy',
    );
    expect(screen.getByRole('link', { name: /privacidad de Firebase/ })).toHaveAttribute(
      'href',
      'https://firebase.google.com/support/privacy',
    );
    expect(
      screen.getByText(/No vendemos tus datos ni rastreamos tu actividad en otras apps\./),
    ).toBeInTheDocument();
    expect(screen.getAllByRole('link', { name: /@/ }).length).toBeGreaterThanOrEqual(2);
  });

  it('links to the other two documents', () => {
    renderPage(<TermsOfServicePage />);
    expect(screen.getByRole('link', { name: /Servicio de YouTube/ })).toHaveAttribute(
      'href',
      'https://www.youtube.com/t/terms',
    );
    const others = screen.getByRole('heading', { name: 'Otros documentos' }).closest('section');
    expect(others).not.toBeNull();
    expect(within(others as HTMLElement).queryByText('Términos de servicio')).toBeNull();
    fireEvent.click(within(others as HTMLElement).getByRole('button', { name: /Normas/ }));
    expect(mockNavigate).toHaveBeenCalledWith('/legal/community-guidelines');
  });

  it('opens the public version in a new tab', () => {
    renderPage(<CommunityGuidelinesPage />);
    expect(screen.getByRole('link', { name: /Ver versión pública/ })).toHaveAttribute(
      'target',
      '_blank',
    );
  });
});
