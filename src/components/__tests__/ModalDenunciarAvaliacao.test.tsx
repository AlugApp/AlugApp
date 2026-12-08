import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';

jest.mock('../../lib/supabaseClient', () => ({ supabase: { rpc: jest.fn() } }));

const mockDenunciar = jest.fn();
jest.mock('../../lib/avaliacoes', () => ({
  ...jest.requireActual('../../lib/avaliacoes'),
  denunciarAvaliacao: (...args: unknown[]) => mockDenunciar(...args),
}));

import ModalDenunciarAvaliacao from '../ModalDenunciarAvaliacao';

// RF055 — Denúncia de avaliação
describe('Modal de denúncia de avaliação (RF055)', () => {
  beforeEach(() => mockDenunciar.mockReset());

  test('[AUT-238] "Outro motivo" exige detalhe e o detalhe para em 500 caracteres', async () => {
    mockDenunciar.mockResolvedValue({ ok: true, mensagem: 'Denúncia enviada. A equipe do AlugApp vai analisar.' });
    const { rerender } = render(<ModalDenunciarAvaliacao idavaliacao={8} aberto={false} onFechar={jest.fn()} />);
    expect(screen.queryByRole('dialog')).toBeNull();

    rerender(<ModalDenunciarAvaliacao idavaliacao={8} aberto onFechar={jest.fn()} />);
    expect(screen.getByRole('dialog', { name: 'Denunciar avaliação' })).toBeInTheDocument();

    const enviar = screen.getByRole('button', { name: 'Enviar denúncia' });
    expect(enviar).toBeDisabled();

    fireEvent.click(screen.getByRole('radio', { name: 'Outro motivo' }));
    const detalhe = screen.getByRole('textbox');
    expect(detalhe).toHaveAttribute('maxLength', '500');
    expect(enviar).toBeDisabled();

    fireEvent.change(detalhe, { target: { value: '   ' } });
    expect(enviar).toBeDisabled();

    fireEvent.change(detalhe, { target: { value: 'Fala do meu endereço' } });
    expect(enviar).toBeEnabled();

    fireEvent.click(enviar);
    expect(await screen.findByText('Denúncia enviada. A equipe do AlugApp vai analisar.')).toBeInTheDocument();
    expect(mockDenunciar).toHaveBeenCalledWith(8, 'outro', 'Fala do meu endereço');
  });
});
