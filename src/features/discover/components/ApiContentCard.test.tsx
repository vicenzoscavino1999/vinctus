import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { naturePhoto } from '@/shared/lib/naturePhoto';
import ApiContentCard from './ApiContentCard';

describe('Fuentes de Descubrir', () => {
  it('ignora extractos y archivos sin permisos incluso con respuestas antiguas', () => {
    const legacy = {
      id: '1',
      title: 'Roma',
      link: 'https://en.wikipedia.org/wiki/Rome',
      summary: 'Recorte externo',
      cover: 'https://example.com/book.jpg',
      thumbnail: 'https://example.com/wiki.jpg',
      photo: 'https://example.com/photo.jpg',
    };
    render(
      <>
        {['wikipedia', 'openlibrary', 'inaturalist'].map((type) => (
          <ApiContentCard key={type} item={legacy} type={type} />
        ))}
      </>,
    );
    expect(screen.queryByRole('img')).not.toBeInTheDocument();
    expect(screen.queryByText('Recorte externo')).not.toBeInTheDocument();
    expect(screen.getByText('Leer en Wikipedia')).toBeInTheDocument();
  });

  it('conserva el crédito y la licencia de una fotografía de dominio público', () => {
    const source = {
      url: 'https://inaturalist-open-data.s3.amazonaws.com/photos/56/square.jpg',
      license_code: 'cc0',
      attribution: 'Autor de prueba',
    };
    const eligible = naturePhoto(source);
    const item = {
      ...eligible,
      id: 56,
      species: 'Rosa',
      link: 'https://www.inaturalist.org/observations/42',
    };
    render(<ApiContentCard type="inaturalist" item={item} />);
    expect(screen.getByRole('img', { name: 'Rosa' })).toHaveAttribute(
      'src',
      source.url.replace('square', 'medium'),
    );
    expect(screen.getByText(/Autor de prueba · CC0 · iNaturalist/)).toBeInTheDocument();
    for (const patch of [
      { license_code: 'cc-by-nc' },
      { license_code: null },
      { hidden: true },
      { attribution: '' },
      { url: 'https://example.com/photos/56/square.jpg' },
    ]) {
      expect(naturePhoto({ ...source, ...patch }).photo).toBeNull();
    }
  });
});
