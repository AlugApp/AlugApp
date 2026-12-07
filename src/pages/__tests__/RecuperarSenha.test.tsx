import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';

jest.mock('../../lib/supabaseClient', () => ({
  supabase: {
    rpc: jest.fn(),
    auth: { resetPasswordForEmail: jest.fn() },
  },
}));

import RecuperarSenha from '../RecuperarSenha';
import { supabase } from '../../lib/supabaseClient';

const reset = supabase.auth.resetPasswordForEmail as jest.Mock;

beforeEach(() => jest.clearAllMocks());

// RF009 — recuperar senha por e-mail / #205 — a tela não revela quais e-mails têm conta
describe('Tela Recuperar Senha (RF009)', () => {
  test('[AUT-141] responde igual com ou sem conta e não consulta se o e-mail está cadastrado', async () => {
    reset.mockResolvedValue({ data: {}, error: null });
    render(<RecuperarSenha onGoBack={jest.fn()} />);

    const email = screen.getByPlaceholderText('E-mail');
    fireEvent.change(email, { target: { value: '  quem@exemplo.com ' } });
    fireEvent.submit(email.closest('form') as HTMLFormElement);

    expect(await screen.findByText(/Se houver uma conta com este e-mail/)).toBeInTheDocument();
    expect(reset).toHaveBeenCalledWith('quem@exemplo.com', expect.any(Object));
    expect(supabase.rpc).not.toHaveBeenCalled();
    expect(screen.queryByText(/não encontrado/i)).not.toBeInTheDocument();
  });
});
