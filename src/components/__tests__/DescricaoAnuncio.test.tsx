import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import DescricaoAnuncio from '../DescricaoAnuncio';

// O jsdom não calcula layout: a altura do texto é simulada. Fechado
// (line-clamp-3) mostra 54 px; o texto inteiro tem a altura informada.
function simularAltura(alturaTotal: number) {
  const scroll = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'scrollHeight');
  const client = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'clientHeight');
  Object.defineProperty(HTMLElement.prototype, 'scrollHeight', {
    configurable: true,
    get() {
      return alturaTotal;
    },
  });
  Object.defineProperty(HTMLElement.prototype, 'clientHeight', {
    configurable: true,
    get(this: HTMLElement) {
      return this.classList.contains('line-clamp-3') ? Math.min(alturaTotal, 54) : alturaTotal;
    },
  });
  return () => {
    if (scroll) Object.defineProperty(HTMLElement.prototype, 'scrollHeight', scroll);
    if (client) Object.defineProperty(HTMLElement.prototype, 'clientHeight', client);
  };
}

// Varredura do front-end: a descrição era cortada em 3 linhas e o resto não podia ser lido.
describe('Descrição do anúncio no detalhe', () => {
  let restaurar: () => void = () => undefined;
  afterEach(() => restaurar());

  test('[AUT-261] texto curto: sem botão "Ver mais"', () => {
    restaurar = simularAltura(36);
    render(<DescricaoAnuncio texto="Furadeira com maleta." />);

    expect(screen.getByText('Furadeira com maleta.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Ver mais' })).not.toBeInTheDocument();
  });

  test('[AUT-261] texto cortado: "Ver mais" abre o texto inteiro e "Ver menos" fecha', () => {
    restaurar = simularAltura(180);
    render(<DescricaoAnuncio texto={'Furadeira de impacto. '.repeat(20)} />);

    const texto = screen.getByText(/Furadeira de impacto/);
    expect(texto).toHaveClass('line-clamp-3');

    const verMais = screen.getByRole('button', { name: 'Ver mais' });
    expect(verMais).toHaveAttribute('aria-expanded', 'false');
    expect(verMais).toHaveAttribute('aria-controls', texto.id);

    fireEvent.click(verMais);
    expect(texto).not.toHaveClass('line-clamp-3');
    const verMenos = screen.getByRole('button', { name: 'Ver menos' });
    expect(verMenos).toHaveAttribute('aria-expanded', 'true');

    fireEvent.click(verMenos);
    expect(texto).toHaveClass('line-clamp-3');
    expect(screen.getByRole('button', { name: 'Ver mais' })).toBeInTheDocument();
  });

  test('[AUT-261] outro anúncio na mesma tela começa fechado', () => {
    restaurar = simularAltura(180);
    const { rerender } = render(<DescricaoAnuncio texto={'Texto A longo. '.repeat(20)} />);
    fireEvent.click(screen.getByRole('button', { name: 'Ver mais' }));
    expect(screen.getByText(/Texto A/)).not.toHaveClass('line-clamp-3');

    rerender(<DescricaoAnuncio texto={'Texto B longo. '.repeat(20)} />);
    expect(screen.getByText(/Texto B/)).toHaveClass('line-clamp-3');
    expect(screen.getByRole('button', { name: 'Ver mais' })).toBeInTheDocument();
  });
});
