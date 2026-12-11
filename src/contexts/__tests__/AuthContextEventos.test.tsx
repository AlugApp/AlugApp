import React, { useState } from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';

// Ouvinte registrado pelo AuthProvider em onAuthStateChange.
let mockOuvinte: (evento: string, sessao: any) => void = () => undefined;
let mockSessaoInicial: any = null;
const mockLeiturasPerfil = { total: 0 };

jest.mock('../../lib/supabaseClient', () => ({
  supabase: {
    auth: {
      getSession: () => Promise.resolve({ data: { session: mockSessaoInicial } }),
      onAuthStateChange: (ao: any) => {
        mockOuvinte = ao;
        return { data: { subscription: { unsubscribe: () => undefined } } };
      },
      signOut: () => Promise.resolve({ error: null }),
    },
    rpc: (nome: string) => Promise.resolve({ data: nome === 'meu_cpf' ? '52998224725' : false, error: null }),
    from: () => {
      const c: any = {};
      ['select', 'eq', 'maybeSingle'].forEach((m) => { c[m] = () => c; });
      c.then = (ok: any, ko: any) => {
        mockLeiturasPerfil.total += 1;
        return Promise.resolve({
          data: { id: 7, auth_id: 'uuid-ana', fullName: 'Ana Souza', cpf: 'enc:abc', is_banned: false },
          error: null,
        }).then(ok, ko);
      };
      return c;
    },
  },
}));

import { AuthProvider, useAuth } from '../AuthContext';

const sessao = (email = 'ana@exemplo.com') => ({ access_token: 'token', user: { id: 'uuid-ana', email } });

/** Estado local que se perde se a tela for remontada (como o modal de "Alterar senha"). */
function Contador() {
  const [cliques, setCliques] = useState(0);
  return <button onClick={() => setCliques((n) => n + 1)}>Cliques: {cliques}</button>;
}

function Tela() {
  const { loading, user, profile, session } = useAuth();
  if (loading) return <p>Carregando a conta</p>;
  return (
    <div>
      <p>Usuário: {user?.email ?? 'nenhum'}</p>
      <p>Sessão: {session ? 'aberta' : 'fechada'}</p>
      <p>Perfil: {profile?.fullName ?? 'nenhum'}</p>
      <Contador />
    </div>
  );
}

const renderizar = () =>
  render(
    <AuthProvider>
      <Tela />
    </AuthProvider>,
  );

beforeEach(() => {
  mockLeiturasPerfil.total = 0;
  mockSessaoInicial = null;
});

// RF005 / varredura do front-end, lote 2 (A10): app aberto sem rede, a rede
// volta e o token renova: a conta carrega como num login.
describe('Renovação do token sem conta carregada (A10)', () => {
  test('[AUT-289] TOKEN_REFRESHED sem perfil lido carrega o usuário e o perfil; a renovação comum só troca o token', async () => {
    // Sem rede na abertura, o getSession não devolve sessão.
    renderizar();
    expect(await screen.findByText('Sessão: fechada')).toBeInTheDocument();
    expect(mockLeiturasPerfil.total).toBe(0);

    await act(async () => { mockOuvinte('TOKEN_REFRESHED', sessao()); });

    expect(await screen.findByText('Perfil: Ana Souza')).toBeInTheDocument();
    expect(screen.getByText('Usuário: ana@exemplo.com')).toBeInTheDocument();
    expect(screen.getByText('Sessão: aberta')).toBeInTheDocument();
    expect(mockLeiturasPerfil.total).toBe(1);

    // Renovação seguinte (~1 h): não relê o perfil nem remonta a tela.
    fireEvent.click(screen.getByRole('button', { name: 'Cliques: 0' }));
    await act(async () => { mockOuvinte('TOKEN_REFRESHED', sessao()); });
    expect(screen.getByRole('button', { name: 'Cliques: 1' })).toBeInTheDocument();
    expect(mockLeiturasPerfil.total).toBe(1);
  });
});

// RF005 / varredura do front-end, lote 2 (M15): alterar senha, trocar e-mail e
// confirmar o código de duas etapas não remontam a tela.
describe('Atualização da conta já carregada (M15)', () => {
  test('[AUT-290] USER_UPDATED e MFA_CHALLENGE_VERIFIED só atualizam sessão e usuário, sem spinner nem remontar a tela', async () => {
    mockSessaoInicial = sessao();
    renderizar();
    expect(await screen.findByText('Perfil: Ana Souza')).toBeInTheDocument();
    expect(mockLeiturasPerfil.total).toBe(1);

    fireEvent.click(screen.getByRole('button', { name: 'Cliques: 0' }));
    expect(screen.getByRole('button', { name: 'Cliques: 1' })).toBeInTheDocument();

    await act(async () => { mockOuvinte('USER_UPDATED', sessao('ana.nova@exemplo.com')); });
    expect(screen.queryByText('Carregando a conta')).not.toBeInTheDocument();
    expect(screen.getByText('Usuário: ana.nova@exemplo.com')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Cliques: 1' })).toBeInTheDocument();

    await act(async () => { mockOuvinte('MFA_CHALLENGE_VERIFIED', sessao('ana.nova@exemplo.com')); });
    expect(screen.queryByText('Carregando a conta')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Cliques: 1' })).toBeInTheDocument();
    expect(screen.getByText('Perfil: Ana Souza')).toBeInTheDocument();

    // Nenhuma releitura do perfil por esses eventos.
    expect(mockLeiturasPerfil.total).toBe(1);
  });
});
