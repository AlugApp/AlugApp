import React from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';

// Respostas das duas etapas, trocadas em cada teste (o CRA zera os mocks antes de cada um).
const mockMfa = {
  getAuthenticatorAssuranceLevel: jest.fn(),
  listFactors: jest.fn(),
  challenge: jest.fn(),
  verify: jest.fn(),
};
const mockSignOut = jest.fn();
const mockRefreshProfile = jest.fn();

jest.mock('./lib/supabaseClient', () => {
  const noop = () => undefined;
  return {
    supabase: {
      auth: {
        onAuthStateChange: () => ({ data: { subscription: { unsubscribe: noop } } }),
        mfa: {
          getAuthenticatorAssuranceLevel: (...a: any[]) => mockMfa.getAuthenticatorAssuranceLevel(...a),
          listFactors: (...a: any[]) => mockMfa.listFactors(...a),
          challenge: (...a: any[]) => mockMfa.challenge(...a),
          verify: (...a: any[]) => mockMfa.verify(...a),
        },
      },
      channel: () => {
        const canal: any = { on: () => canal, subscribe: () => canal };
        return canal;
      },
      removeChannel: noop,
      rpc: () => Promise.resolve({ data: null, error: null }),
      from: () => {
        const c: any = {};
        ['select', 'eq', 'neq', 'is', 'in', 'order', 'limit', 'maybeSingle', 'single'].forEach((m) => { c[m] = () => c; });
        c.then = (ok: any, ko: any) => Promise.resolve({ data: null, error: null }).then(ok, ko);
        return c;
      },
    },
  };
});
jest.mock('./contexts/AuthContext', () => ({
  AuthProvider: ({ children }: any) => children,
  useAuth: () => ({
    session: { user: { id: 'uuid-ana' } },
    loading: false,
    erroPerfil: false,
    signOut: mockSignOut,
    refreshProfile: mockRefreshProfile,
    profile: { id: 7, auth_id: 'uuid-ana', fullName: 'Ana Souza', cpf: '***.***.***-**', aceite_termos_versao: '2026-12-v4' },
    isAdmin: false,
  }),
}));
jest.mock('./pages/Home', () => () => <p>Início</p>);
jest.mock('./components/BottomNav', () => () => null);

import App from './App';

const PEDE_CODIGO = { data: { currentLevel: 'aal1', nextLevel: 'aal2' }, error: null };
const SO_SENHA = { data: { currentLevel: 'aal1', nextLevel: 'aal1' }, error: null };
const SEM_REDE = { name: 'AuthRetryableFetchError', status: 0, message: 'Failed to fetch' };

beforeEach(() => {
  sessionStorage.clear();
  mockSignOut.mockResolvedValue(undefined);
  mockRefreshProfile.mockResolvedValue(undefined);
});

// RF005 — login / varredura do front-end, lote 2 (A2): a tela nunca libera a
// conta antes de a checagem das duas etapas terminar, nem quando ela falha.
describe('Duas etapas: checagem ao entrar (A2)', () => {
  test('[AUT-286] enquanto a checagem roda nada da conta aparece, e quem tem duas etapas vai para o código', async () => {
    let responderNivel: (v: any) => void = () => undefined;
    mockMfa.getAuthenticatorAssuranceLevel.mockImplementation(
      () => new Promise((r) => { responderNivel = r; }),
    );

    render(<App />);
    await act(async () => { await Promise.resolve(); });
    expect(screen.queryByText('Início')).not.toBeInTheDocument();

    await act(async () => { responderNivel(PEDE_CODIGO); });
    expect(await screen.findByText('Verificação em Duas Etapas')).toBeInTheDocument();
    expect(screen.queryByText('Início')).not.toBeInTheDocument();
  });

  test('[AUT-286] se a checagem falha, mostra "Tentar novamente" e "Sair" em vez de liberar a conta', async () => {
    mockMfa.getAuthenticatorAssuranceLevel
      .mockRejectedValueOnce(new TypeError('Failed to fetch'))
      .mockResolvedValueOnce({ data: null, error: SEM_REDE })
      .mockResolvedValueOnce(SO_SENHA);

    render(<App />);
    expect(await screen.findByText(/Não foi possível confirmar a segurança da sua conta/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Sair' })).toBeInTheDocument();
    expect(screen.queryByText('Início')).not.toBeInTheDocument();

    // Erro devolvido (sem exceção) também não libera.
    fireEvent.click(screen.getByRole('button', { name: 'Tentar novamente' }));
    expect(await screen.findByText(/Não foi possível confirmar a segurança da sua conta/)).toBeInTheDocument();
    expect(screen.queryByText('Início')).not.toBeInTheDocument();

    // Com a rede de volta, a conta sem duas etapas abre.
    fireEvent.click(screen.getByRole('button', { name: 'Tentar novamente' }));
    expect(await screen.findByText('Início')).toBeInTheDocument();
    expect(mockMfa.getAuthenticatorAssuranceLevel).toHaveBeenCalledTimes(3);
  });
});

// RF005 / varredura do front-end, lote 2 (M20): tela do código com "Sair",
// desafio novo a cada tentativa e mensagem certa para cada falha.
describe('Duas etapas: tela do código (M20)', () => {
  test('[AUT-287] cada tentativa cria um desafio novo, cada falha tem a sua mensagem, "Sair" encerra e o código certo abre a conta', async () => {
    mockMfa.getAuthenticatorAssuranceLevel.mockResolvedValue(PEDE_CODIGO);
    mockMfa.listFactors
      .mockResolvedValueOnce({ data: null, error: SEM_REDE })
      .mockResolvedValue({ data: { totp: [{ id: 'fator-1' }] }, error: null });
    let desafios = 0;
    mockMfa.challenge.mockImplementation(() => {
      desafios += 1;
      return Promise.resolve({ data: { id: `desafio-${desafios}` }, error: null });
    });
    mockMfa.verify
      .mockResolvedValueOnce({ data: null, error: { code: 'mfa_verification_failed', status: 422, message: 'Invalid TOTP code entered' } })
      .mockResolvedValueOnce({ data: null, error: { code: 'mfa_challenge_expired', status: 422, message: 'MFA challenge desafio-2 has expired' } })
      .mockResolvedValueOnce({ data: null, error: SEM_REDE })
      .mockResolvedValueOnce({ data: { access_token: 'aal2' }, error: null });

    render(<App />);
    const campo = await screen.findByLabelText('Código de 6 dígitos');

    // "Sair" está na tela do código (antes, quem perdeu o autenticador ficava preso).
    fireEvent.click(screen.getByRole('button', { name: 'Sair' }));
    expect(mockSignOut).toHaveBeenCalledTimes(1);

    const enviarCodigo = async (codigo: string) => {
      fireEvent.change(campo, { target: { value: codigo } });
      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: 'VERIFICAR' }));
      });
    };

    // Sem rede para ler o autenticador: avisa e não libera.
    await enviarCodigo('111111');
    expect(screen.getByRole('alert')).toHaveTextContent('Sem conexão para conferir o código');
    expect(mockMfa.challenge).not.toHaveBeenCalled();

    await enviarCodigo('222222');
    expect(screen.getByRole('alert')).toHaveTextContent('Código incorreto');

    await enviarCodigo('333333');
    expect(screen.getByRole('alert')).toHaveTextContent('O tempo para usar este código acabou');

    await enviarCodigo('444444');
    expect(screen.getByRole('alert')).toHaveTextContent('Sem conexão para conferir o código');
    expect(screen.queryByText('Início')).not.toBeInTheDocument();

    await enviarCodigo('555555');
    expect(await screen.findByText('Início')).toBeInTheDocument();
    // O perfil é relido já no nível aal2 antes de liberar.
    expect(mockRefreshProfile).toHaveBeenCalledTimes(1);

    // Um desafio novo por tentativa (o antigo expirava e prendia a pessoa).
    expect(mockMfa.challenge).toHaveBeenCalledTimes(4);
    expect(mockMfa.verify.mock.calls.map(([p]) => [p.factorId, p.challengeId, p.code])).toEqual([
      ['fator-1', 'desafio-1', '222222'],
      ['fator-1', 'desafio-2', '333333'],
      ['fator-1', 'desafio-3', '444444'],
      ['fator-1', 'desafio-4', '555555'],
    ]);
  });
});
