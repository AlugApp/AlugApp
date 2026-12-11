import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';

// Leitura do perfil em users: falha de rede enquanto mockFalharPerfil for true.
let mockFalharPerfil = true;
const mockLeiturasPerfil = { total: 0 };

jest.mock('./lib/supabaseClient', () => {
  const noop = () => undefined;
  const cadeia = (resposta: () => any) => {
    const c: any = {};
    ['select', 'eq', 'neq', 'is', 'in', 'order', 'limit', 'maybeSingle', 'single'].forEach((m) => { c[m] = () => c; });
    c.then = (ok: any, ko: any) => Promise.resolve(resposta()).then(ok, ko);
    return c;
  };
  return {
    supabase: {
      auth: {
        getSession: () => Promise.resolve({ data: { session: { user: { id: 'uuid-ana', email: 'ana@exemplo.com' } } } }),
        onAuthStateChange: () => ({ data: { subscription: { unsubscribe: noop } } }),
        signOut: () => Promise.resolve({ error: null }),
        signInWithPassword: () => Promise.resolve({ error: null }),
        signInWithOAuth: () => Promise.resolve({ error: null }),
        mfa: {
          getAuthenticatorAssuranceLevel: () =>
            Promise.resolve({ data: { currentLevel: 'aal1', nextLevel: 'aal1' }, error: null }),
        },
      },
      rpc: (nome: string) => Promise.resolve({ data: nome === 'meu_cpf' ? '52998224725' : false, error: null }),
      from: (tabela: string) => cadeia(() => {
        if (tabela !== 'users') return { data: [], error: null };
        mockLeiturasPerfil.total += 1;
        return mockFalharPerfil
          ? { data: null, error: { message: 'TypeError: Failed to fetch', code: '' } }
          : {
            data: {
              id: 7, auth_id: 'uuid-ana', fullName: 'Ana Souza', email: 'ana@exemplo.com',
              cpf: 'enc:abc', aceite_termos_versao: '2026-12-v4', is_banned: false,
            },
            error: null,
          };
      }),
      channel: () => {
        const canal: any = { on: () => canal, subscribe: () => canal };
        return canal;
      },
      removeChannel: noop,
    },
  };
});
jest.mock('./pages/Home', () => () => <p>Início</p>);
jest.mock('./pages/CompletarPerfil', () => () => <p>Complete seu perfil</p>);
jest.mock('./components/BottomNav', () => () => null);

import App from './App';

beforeEach(() => {
  sessionStorage.clear();
  mockFalharPerfil = true;
  mockLeiturasPerfil.total = 0;
});

// RF005 / varredura do front-end, lote 2 (A10): falha de rede ao ler o perfil
// não manda quem já tem cadastro para o "Complete seu perfil" (o upsert regravaria os dados).
describe('Perfil que não carregou (A10)', () => {
  test('[AUT-288] mostra "Tentar novamente" e "Sair", nunca o "Complete seu perfil", e abre a conta quando a rede volta', async () => {
    render(<App />);

    expect(await screen.findByText('Não foi possível abrir sua conta')).toBeInTheDocument();
    expect(screen.getByText(/Seu perfil não carregou/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Sair' })).toBeInTheDocument();
    expect(screen.queryByText('Complete seu perfil')).not.toBeInTheDocument();
    expect(screen.queryByText('Início')).not.toBeInTheDocument();

    mockFalharPerfil = false;
    fireEvent.click(screen.getByRole('button', { name: 'Tentar novamente' }));

    expect(await screen.findByText('Início')).toBeInTheDocument();
    expect(screen.queryByText('Complete seu perfil')).not.toBeInTheDocument();
    expect(mockLeiturasPerfil.total).toBe(2);
  });

  test('[AUT-288] "Sair" na tela de erro volta para o login', async () => {
    render(<App />);

    fireEvent.click(await screen.findByRole('button', { name: 'Sair' }));

    expect((await screen.findAllByRole('heading', { name: /entrar/i })).length).toBeGreaterThan(0);
    expect(screen.queryByText('Complete seu perfil')).not.toBeInTheDocument();
  });
});
