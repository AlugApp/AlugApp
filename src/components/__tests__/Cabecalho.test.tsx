import React from 'react';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import Cabecalho from '../Cabecalho';
import { NavegacaoProvider } from '../../contexts/NavegacaoContext';

// RNF002 — cabeçalho padrão com o logo que volta ao Início (issue #189)
describe('Cabeçalho padrão (#189)', () => {
  test('[AUT-089] logo e nome do AlugApp levam ao Início e as ações da tela ficam à direita', async () => {
    const irParaInicio = jest.fn();
    render(
      <NavegacaoProvider value={{ irParaInicio }}>
        <Cabecalho>
          <button type="button">Anunciar Item</button>
        </Cabecalho>
      </NavegacaoProvider>
    );

    const logo = screen.getByRole('button', { name: 'AlugApp: ir para o Início' });
    expect(logo).toHaveTextContent('AlugApp');
    await userEvent.click(logo);
    expect(irParaInicio).toHaveBeenCalledTimes(1);

    expect(screen.getByRole('button', { name: 'Anunciar Item' })).toBeInTheDocument();
  });

  test('[AUT-090] fora do App o logo aparece e não quebra a tela', async () => {
    render(<Cabecalho />);
    await userEvent.click(screen.getByRole('button', { name: /ir para o Início/ }));
    expect(screen.getByText('AlugApp')).toBeInTheDocument();
  });
});
