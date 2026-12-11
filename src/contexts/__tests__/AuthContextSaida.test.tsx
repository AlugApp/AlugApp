import React from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';

// Ouvinte registrado pelo AuthProvider em onAuthStateChange.
let mockOuvinte: (evento: string, sessao: any) => void = () => undefined;
let mockSessaoInicial: any = null;
// Sem internet, o signOut do Supabase devolve erro e não emite SIGNED_OUT.
let mockSemRede = false;
const mockChamadas = { signOut: 0, leiturasPerfil: [] as string[] };
// Chaves apagadas do armazenamento da sessão (o localStorage, no navegador).
const mockApagadas: string[] = [];
// meu_cpf: respostas guardadas para o teste decidir quando cada uma chega.
let mockMeuCpf: Array<() => Promise<any>> = [];

const mockPerfis: Record<string, any> = {
  'uuid-ana': { id: 7, auth_id: 'uuid-ana', fullName: 'Ana Souza', cpf: 'enc:a', is_banned: false },
  'uuid-bruno': { id: 9, auth_id: 'uuid-bruno', fullName: 'Bruno Lima', cpf: 'enc:b', is_banned: false },
};

jest.mock('../../lib/supabaseClient', () => ({
  supabase: {
    auth: {
      storageKey: 'sb-teste-auth-token',
      storage: { removeItem: (chave: string) => { mockApagadas.push(chave); } },
      getSession: () => Promise.resolve({ data: { session: mockSessaoInicial } }),
      onAuthStateChange: (ao: any) => {
        mockOuvinte = ao;
        return { data: { subscription: { unsubscribe: () => undefined } } };
      },
      signOut: () => {
        mockChamadas.signOut += 1;
        if (mockSemRede) {
          return Promise.resolve({ error: { name: 'AuthRetryableFetchError', status: 0, message: 'Failed to fetch' } });
        }
        mockOuvinte('SIGNED_OUT', null);
        return Promise.resolve({ error: null });
      },
    },
    rpc: (nome: string) => {
      if (nome !== 'meu_cpf') return Promise.resolve({ data: false, error: null });
      const proxima = mockMeuCpf.shift();
      return proxima ? proxima() : Promise.resolve({ data: null, error: null });
    },
    from: () => {
      let authId = '';
      const c: any = {};
      c.select = () => c;
      c.eq = (_coluna: string, valor: string) => { authId = valor; return c; };
      c.maybeSingle = () => c;
      c.then = (ok: any, ko: any) => {
        mockChamadas.leiturasPerfil.push(authId);
        return Promise.resolve({ data: { ...mockPerfis[authId] }, error: null }).then(ok, ko);
      };
      return c;
    },
  },
}));

import { AuthProvider, useAuth } from '../AuthContext';

const sessao = (id: string, token: string) => ({ access_token: token, user: { id, email: `${id}@exemplo.com` } });

function Tela() {
  const { loading, user, profile, session, signOut } = useAuth();
  if (loading) return <p>Carregando a conta</p>;
  return (
    <div>
      <p>Sessão: {session ? `aberta (${user?.id})` : 'fechada'}</p>
      <p>Perfil: {profile?.fullName ?? 'nenhum'}</p>
      <button onClick={() => signOut()}>Sair</button>
    </div>
  );
}

const renderizar = () =>
  render(
    <AuthProvider>
      <Tela />
    </AuthProvider>,
  );

const esperarTimers = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });

beforeEach(() => {
  mockSessaoInicial = null;
  mockSemRede = false;
  mockChamadas.signOut = 0;
  mockChamadas.leiturasPerfil = [];
  mockApagadas.length = 0;
  mockMeuCpf = [];
});

// RF005 / revisão do lote 2: "Sair" nas telas de falha de rede (perfil que não
// carregou, código das duas etapas) acontece justamente sem internet.
describe('Sair sem internet', () => {
  test('[AUT-300] apaga a sessão do aparelho, e nem a volta à aba nem a renovação do token reabrem a conta de quem saiu', async () => {
    mockSessaoInicial = sessao('uuid-ana', 'token-ana-1');
    renderizar();
    expect(await screen.findByText('Perfil: Ana Souza')).toBeInTheDocument();

    mockSemRede = true;
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Sair' })); });
    expect(screen.getByText('Sessão: fechada')).toBeInTheDocument();
    // O signOut falhou: a cópia da sessão no aparelho é apagada mesmo assim.
    expect(mockApagadas).toEqual(['sb-teste-auth-token', 'sb-teste-auth-token-code-verifier', 'sb-teste-auth-token-user']);

    // Volta à aba: o Supabase repete o SIGNED_IN da sessão antiga.
    await act(async () => { mockOuvinte('SIGNED_IN', sessao('uuid-ana', 'token-ana-1')); });
    await esperarTimers();
    expect(screen.getByText('Sessão: fechada')).toBeInTheDocument();

    // A rede volta e a sessão antiga renova: não reabre; encerra de novo, agora com rede.
    mockSemRede = false;
    const saidasAntes = mockChamadas.signOut;
    await act(async () => { mockOuvinte('TOKEN_REFRESHED', sessao('uuid-ana', 'token-ana-2')); });
    expect(screen.getByText('Sessão: fechada')).toBeInTheDocument();
    await esperarTimers();
    expect(mockChamadas.signOut).toBe(saidasAntes + 1);
    expect(screen.getByText('Sessão: fechada')).toBeInTheDocument();
    expect(screen.getByText('Perfil: nenhum')).toBeInTheDocument();
    expect(mockChamadas.leiturasPerfil).toEqual(['uuid-ana']);
  });

  test('[AUT-300] depois de sair sem internet, o login seguinte entra em vez de ficar parado', async () => {
    mockSessaoInicial = sessao('uuid-ana', 'token-ana-1');
    renderizar();
    expect(await screen.findByText('Perfil: Ana Souza')).toBeInTheDocument();

    mockSemRede = true;
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Sair' })); });
    expect(screen.getByText('Sessão: fechada')).toBeInTheDocument();

    // A rede volta e a pessoa entra de novo com a senha: sessão nova, token novo.
    mockSemRede = false;
    await act(async () => { mockOuvinte('SIGNED_IN', sessao('uuid-ana', 'token-ana-novo')); });

    expect(await screen.findByText('Sessão: aberta (uuid-ana)')).toBeInTheDocument();
    expect(await screen.findByText('Perfil: Ana Souza')).toBeInTheDocument();
    expect(mockChamadas.leiturasPerfil).toEqual(['uuid-ana', 'uuid-ana']);
  });
});

// RF005 / revisão do lote 2: o perfil de uma conta não pode aparecer na sessão de outra.
describe('Troca de conta durante a leitura do perfil', () => {
  test('[AUT-301] o perfil de quem saiu, se chegar depois, não entra na sessão de quem entrou', async () => {
    // O meu_cpf da Ana fica pendente; o do Bruno responde na hora.
    let responderCpfAna: (v: any) => void = () => undefined;
    mockMeuCpf = [
      () => new Promise((r) => { responderCpfAna = r; }),
      () => Promise.resolve({ data: '11144477735', error: null }),
    ];
    mockSessaoInicial = sessao('uuid-ana', 'token-ana-1');
    renderizar();
    // A leitura da Ana chegou ao meu_cpf.
    await waitFor(() => expect(mockMeuCpf).toHaveLength(1));

    // Ana sai e Bruno entra antes de o meu_cpf da Ana responder.
    await act(async () => { mockOuvinte('SIGNED_OUT', null); });
    await act(async () => { mockOuvinte('SIGNED_IN', sessao('uuid-bruno', 'token-bruno-1')); });
    expect(await screen.findByText('Perfil: Bruno Lima')).toBeInTheDocument();

    // Agora chega a resposta atrasada da Ana.
    await act(async () => { responderCpfAna({ data: '52998224725', error: null }); });
    await esperarTimers();

    expect(screen.getByText('Perfil: Bruno Lima')).toBeInTheDocument();
    expect(screen.getByText('Sessão: aberta (uuid-bruno)')).toBeInTheDocument();
    expect(mockChamadas.leiturasPerfil).toEqual(['uuid-ana', 'uuid-bruno']);
  });
});
