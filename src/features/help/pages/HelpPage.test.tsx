import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import HelpPage from './HelpPage';

const mockNavigate = vi.fn();

vi.mock('react-router-dom', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react-router-dom')>();
  return { ...actual, useNavigate: () => mockNavigate };
});

vi.mock('@/features/help/components/SupportModal', () => ({
  default: ({ isOpen }: { isOpen: boolean }) =>
    isOpen ? <div role="dialog" aria-label="Soporte" /> : null,
}));

const renderPage = () =>
  render(
    <MemoryRouter>
      <HelpPage />
    </MemoryRouter>,
  );

describe('HelpPage', () => {
  afterEach(() => {
    cleanup();
    mockNavigate.mockReset();
  });

  it('shows the topics and every question closed', () => {
    renderPage();
    expect(screen.getByRole('heading', { name: 'Centro de ayuda' })).toBeInTheDocument();
    const topics = screen.getByRole('navigation', { name: 'Temas' });
    expect(topics).toHaveTextContent('Tu cuenta');
    expect(topics).toHaveTextContent('3 preguntas');
    expect(topics).toHaveTextContent('1 pregunta');
    expect(screen.getByRole('button', { name: '¿Cómo recupero mi contraseña?' })).toHaveAttribute(
      'aria-expanded',
      'false',
    );
  });

  it('opens and closes an answer', () => {
    renderPage();
    const question = screen.getByRole('button', { name: '¿Cómo recupero mi contraseña?' });
    fireEvent.click(question);
    expect(question).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByText(/Olvidé mi contraseña/)).toBeInTheDocument();
    fireEvent.click(question);
    expect(question).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByText(/Olvidé mi contraseña/)).not.toBeInTheDocument();
  });

  it('searches without accents and shows few answers open', () => {
    renderPage();
    fireEvent.change(screen.getByRole('searchbox', { name: 'Buscar en la ayuda' }), {
      target: { value: 'contrasena' },
    });
    expect(screen.queryByRole('navigation', { name: 'Temas' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: '¿Cómo recupero mi contraseña?' })).toHaveAttribute(
      'aria-expanded',
      'true',
    );
    expect(screen.queryByText('¿Cómo borro una publicación?')).not.toBeInTheDocument();
  });

  it('offers support when nothing matches', () => {
    renderPage();
    fireEvent.change(screen.getByRole('searchbox', { name: 'Buscar en la ayuda' }), {
      target: { value: 'zzzz' },
    });
    expect(screen.getByText('No encontramos resultados para “zzzz”.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Contactar soporte' }));
    expect(screen.getByRole('dialog', { name: 'Soporte' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Borrar búsqueda' }));
    expect(screen.getByRole('navigation', { name: 'Temas' })).toBeInTheDocument();
  });

  it('opens the legal documents and links the contact emails', () => {
    renderPage();
    fireEvent.click(screen.getByRole('button', { name: /Términos de servicio/ }));
    expect(mockNavigate).toHaveBeenCalledWith('/legal/terms');
    expect(screen.getByRole('link', { name: /Escribir a soporte/ })).toHaveAttribute(
      'href',
      expect.stringMatching(/^mailto:/),
    );
    expect(screen.getByRole('link', { name: /Centro de soporte/ })).toHaveAttribute(
      'target',
      '_blank',
    );
  });
});
