import React from 'react';
import { act, render, screen, waitFor } from '@testing-library/react';

// Canais Realtime abertos pelo App: "tabela:evento" → função que trata o evento.
const mockOuvintes: Record<string, (payload: any) => any> = {};
// Escolha salva na conta (Perfil → Notificações).
let mockPrefs: any = null;

const mockDados: Record<string, any> = {
  conversa_item: { iditem: 3, idlocador: 9, idinteressado: 7 },
  mensagem_conversa: [],
  conversa_preferencia: null,
  perfil_publico: { fullName: 'Bruno Lima' },
  item: { nome: 'Furadeira' },
};

jest.mock('./lib/supabaseClient', () => {
  const noop = () => undefined;
  return {
    supabase: {
      auth: {
        onAuthStateChange: () => ({ data: { subscription: { unsubscribe: noop } } }),
        mfa: {
          getAuthenticatorAssuranceLevel: () => Promise.resolve({ data: { currentLevel: 'aal1', nextLevel: 'aal1' } }),
        },
      },
      channel: () => {
        const canal: any = {
          on: (_tipo: string, filtro: any, ao: (payload: any) => any) => {
            mockOuvintes[`${filtro.table}:${filtro.event}`] = ao;
            return canal;
          },
          subscribe: () => canal,
        };
        return canal;
      },
      removeChannel: noop,
      from: (tabela: string) => {
        const c: any = {};
        ['select', 'eq', 'neq', 'is', 'in', 'order', 'limit', 'maybeSingle', 'single'].forEach((m) => { c[m] = () => c; });
        c.then = (ok: any, ko: any) => {
          const data = tabela === 'notificacao_preferencia' ? mockPrefs : mockDados[tabela] ?? [];
          return Promise.resolve({ data, error: null }).then(ok, ko);
        };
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
    signOut: () => Promise.resolve(),
    profile: { id: 7, fullName: 'Ana Souza', cpf: '00000000000', aceite_termos_versao: '2026-12-v1' },
    isAdmin: false,
  }),
}));
jest.mock('./pages/Home', () => () => <p>Início</p>);
jest.mock('./components/BottomNav', () => () => null);

import App from './App';

const esperarCanais = async () => {
  await waitFor(() => expect(mockOuvintes['mensagem_conversa:INSERT']).toBeDefined());
  // deixa a escolha da conta chegar
  await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
};

// RF046 — Configurar as notificações no Perfil (issue #202)
test('[AUT-136] o aviso na tela segue a escolha do Perfil e a resposta na conversa antes do aluguel avisa', async () => {
  mockPrefs = { pedidos: true, pagamentos: true, mensagens: true, favoritos: false };
  sessionStorage.clear();
  render(<App />);
  await esperarCanais();

  // Resposta do anunciante (9) na conversa antes do aluguel: avisa a interessada (7)
  await act(async () => {
    await mockOuvintes['mensagem_conversa:INSERT']({
      new: { idmensagem: 50, idconversa: 4, idremetente: 9, conteudo: 'Pode retirar amanhã?' },
    });
  });
  expect(screen.getByText('Mensagem de Bruno Lima')).toBeInTheDocument();
  expect(screen.getByText('Sobre "Furadeira": Pode retirar amanhã?')).toBeInTheDocument();

  // Favoritos desligado: o sino guarda, mas não aparece aviso
  await act(async () => {
    await mockOuvintes['notificacoes_app:INSERT']({
      new: { idusuario: 7, idsolicitacao: null, tipo: 'favorito_preco', titulo: 'Baixou a diária de "Bicicleta"', mensagem: 'Agora R$ 30,00.' },
    });
  });
  expect(screen.queryByText('Baixou a diária de "Bicicleta"')).not.toBeInTheDocument();

  // Pedidos ligado: aparece
  await act(async () => {
    await mockOuvintes['notificacoes_app:INSERT']({
      new: { idusuario: 7, idsolicitacao: 80, tipo: 'solicitacao_aceita', titulo: 'Pedido de "Barraca" aceito', mensagem: 'Pague pelo Chat.' },
    });
  });
  expect(screen.getByText('Pedido de "Barraca" aceito')).toBeInTheDocument();
});
