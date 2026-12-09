import React from 'react';
import { render, screen, waitFor } from '@testing-library/react';

jest.mock('../../lib/supabaseClient', () => ({ supabase: { rpc: jest.fn() } }));

const mockBuscar = jest.fn();
jest.mock('../../lib/reputacao', () => ({
  ...jest.requireActual('../../lib/reputacao'),
  buscarReputacao: (...args: unknown[]) => mockBuscar(...args),
}));

import SeloReputacao from '../SeloReputacao';

// RF054 — Reputação factual
describe('Selo de reputação (RF054)', () => {
  beforeEach(() => mockBuscar.mockReset());

  test('[AUT-235] mostra as frases e o rodapé; com null não mostra nada', async () => {
    mockBuscar.mockResolvedValueOnce({ alugueisRealizados: 4, acordosDescumpridos: 1, acordosQuitadosDepois: 1, cpfInformado: true });
    const { unmount } = render(<SeloReputacao idUsuario={5} titulo="Sobre Bruno" />);

    const selo = await screen.findByRole('region', { name: 'Fatos do AlugApp' });
    expect(mockBuscar).toHaveBeenCalledWith(5);
    expect(selo).toHaveTextContent('Sobre Bruno');
    expect(screen.getByText('4 aluguéis realizados')).toBeInTheDocument();
    expect(screen.getByText('1 acordo não cumprido no prazo (quitado depois)')).toBeInTheDocument();
    expect(screen.getByText('CPF informado')).toBeInTheDocument();
    expect(
      screen.getByText('Fatos registrados no AlugApp. O AlugApp confere só os dígitos do CPF e não garante nenhum usuário.')
    ).toBeInTheDocument();
    unmount();

    // Conta inexistente, anonimizada ou erro: nada na tela.
    mockBuscar.mockResolvedValueOnce(null);
    const { container } = render(<SeloReputacao idUsuario={6} />);
    await waitFor(() => expect(mockBuscar).toHaveBeenCalledWith(6));
    expect(screen.queryByRole('region', { name: 'Fatos do AlugApp' })).toBeNull();
    expect(container).toBeEmptyDOMElement();
  });
});
