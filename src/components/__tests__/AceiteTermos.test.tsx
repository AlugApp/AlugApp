import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';

jest.mock('../../lib/termos', () => ({
  ...jest.requireActual('../../lib/termos'),
  aceitarTermos: jest.fn(),
}));

import AceiteTermos from '../AceiteTermos';
import { aceitarTermos } from '../../lib/termos';

const aceitar = aceitarTermos as jest.Mock;

// RF047 — Termos de Uso versionados com aceite obrigatório
describe('Tela de aceite dos Termos de Uso (RF047)', () => {
  beforeEach(() => jest.clearAllMocks());

  test('[AUT-152] botão só habilita com a caixa marcada, chama a RPC e depois onAceito', async () => {
    aceitar.mockResolvedValue({ ok: true });
    const onAceito = jest.fn().mockResolvedValue(undefined);
    render(<AceiteTermos onAceito={onAceito} />);

    expect(screen.getByRole('link', { name: 'Termos de Uso' }))
      .toHaveAttribute('href', 'https://alugapp.vercel.app/termos-de-uso.html');

    const botao = screen.getByRole('button', { name: 'Continuar' });
    expect(botao).toBeDisabled();

    fireEvent.click(screen.getByRole('checkbox', { name: /Li e aceito os Termos de Uso/ }));
    expect(botao).toBeEnabled();

    fireEvent.click(botao);
    await waitFor(() => expect(onAceito).toHaveBeenCalledTimes(1));
    expect(aceitar).toHaveBeenCalledTimes(1);
  });

  test('[AUT-152] erro no aceite aparece na tela, não chama onAceito e libera o botão', async () => {
    aceitar.mockResolvedValue({ ok: false, erro: 'Não foi possível registrar o aceite. Tente novamente.' });
    const onAceito = jest.fn();
    render(<AceiteTermos onAceito={onAceito} />);

    fireEvent.click(screen.getByRole('checkbox', { name: /Li e aceito os Termos de Uso/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Continuar' }));

    expect(await screen.findByRole('alert'))
      .toHaveTextContent('Não foi possível registrar o aceite. Tente novamente.');
    expect(onAceito).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Continuar' })).toBeEnabled();
  });

  test('[AUT-152] se recarregar o perfil falhar, mostra o erro e o botão volta a funcionar', async () => {
    aceitar.mockResolvedValue({ ok: true });
    const onAceito = jest.fn().mockRejectedValue(new Error('rede'));
    render(<AceiteTermos onAceito={onAceito} />);

    fireEvent.click(screen.getByRole('checkbox', { name: /Li e aceito os Termos de Uso/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Continuar' }));

    await waitFor(() => expect(screen.getByRole('button', { name: 'Continuar' })).toBeEnabled());
    expect(screen.getByRole('alert')).toHaveTextContent('Não foi possível registrar o aceite. Tente novamente.');
    expect(onAceito).toHaveBeenCalledTimes(1);
  });
});
