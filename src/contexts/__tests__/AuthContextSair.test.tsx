import React from 'react';
import { act, render, screen } from '@testing-library/react';

jest.mock('../../lib/supabaseClient', () => ({
  supabase: {
    rpc: jest.fn(),
    from: jest.fn(),
    auth: {
      getSession: jest.fn(),
      onAuthStateChange: jest.fn(),
      signOut: jest.fn(),
    },
  },
}));

import { AuthProvider, useAuth } from '../AuthContext';
import { supabase } from '../../lib/supabaseClient';

function BotaoSair() {
  const { signOut } = useAuth();
  return <button onClick={() => signOut()}>Sair</button>;
}

// RF005 — sessão / #205 — sair não deixa a tela da pessoa anterior guardada na aba
describe('Sair da conta (RF005)', () => {
  test('[AUT-142] sair encerra a sessão e limpa a tela e os ids guardados na aba', async () => {
    // O Jest do CRA zera os mocks antes de cada teste: as respostas vão aqui.
    (supabase.auth.getSession as jest.Mock).mockResolvedValue({ data: { session: null } });
    (supabase.auth.onAuthStateChange as jest.Mock).mockReturnValue({
      data: { subscription: { unsubscribe: jest.fn() } },
    });
    (supabase.auth.signOut as jest.Mock).mockResolvedValue({ error: null });

    sessionStorage.setItem('app_mode', 'chat');
    sessionStorage.setItem('open_chat_sol_id', '42');

    render(
      <AuthProvider>
        <BotaoSair />
      </AuthProvider>
    );

    await act(async () => {
      screen.getByText('Sair').click();
    });

    expect(supabase.auth.signOut).toHaveBeenCalled();
    expect(sessionStorage.getItem('app_mode')).toBeNull();
    expect(sessionStorage.getItem('open_chat_sol_id')).toBeNull();
  });
});
