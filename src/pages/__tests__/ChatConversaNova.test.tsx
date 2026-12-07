import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';

(Element.prototype as any).scrollIntoView = () => undefined;

// Banco de mentira com estado: a RPC cria a conversa e o insert grava a mensagem.
const mockDb: Record<string, any[]> = {};
const mockRpc = jest.fn();
const mockInserts: Array<{ tabela: string; linha: any }> = [];

function mockZerarBanco() {
  mockInserts.length = 0;
  Object.assign(mockDb, {
    solicitacao_aluguel: [],
    // Conversa vazia de antes da mudança (aberta e abandonada): não pode aparecer.
    conversa_item: [
      { idconversa: 40, iditem: 11, idinteressado: 2, idlocador: 7, criado_em: '2026-12-01T10:00:00Z', encerrada_em: null },
    ],
    item: [{ iditem: 9, nome: 'Furadeira' }, { iditem: 11, nome: 'Barraca' }],
    perfil_publico: [
      { id: 5, fullName: 'Bruno Lima', avatar_url: null },
      { id: 7, fullName: 'Carla Dias', avatar_url: null },
    ],
    fotoitem: [],
    avaliacao: [],
    mensagem: [],
    mensagem_conversa: [],
    mensagem_moderacao: [],
    conversa_preferencia: [],
  });
}

jest.mock('../../lib/supabaseClient', () => ({
  supabase: {
    from: (tabela: string) => {
      const c: any = {};
      let inserido: any = null;
      let unico = false;
      ['select', 'or', 'order', 'in', 'eq', 'neq', 'is', 'gt', 'limit'].forEach((m) => { c[m] = () => c; });
      c.single = () => { unico = true; return c; };
      c.maybeSingle = () => { unico = true; return c; };
      c.insert = (linha: any) => {
        inserido = { idmensagem: 500 + mockDb[tabela].length, criado_em: '2026-12-07T12:00:00Z', ...linha };
        mockDb[tabela].push(inserido);
        mockInserts.push({ tabela, linha });
        return c;
      };
      c.then = (ok: any, ko: any) => {
        const linhas = mockDb[tabela] ?? [];
        const data = inserido ?? (unico ? linhas[0] ?? null : linhas);
        return Promise.resolve({ data, error: null }).then(ok, ko);
      };
      return c;
    },
    rpc: (...args: any[]) => mockRpc(...args),
    channel: () => { const ch: any = { on: () => ch, subscribe: () => ch }; return ch; },
    removeChannel: () => undefined,
  },
}));
jest.mock('../../contexts/AuthContext', () => ({
  useAuth: () => ({ profile: { id: 2, fullName: 'Ana' }, isAdmin: false }),
}));
jest.mock('../../lib/dialogo', () => ({
  avisar: jest.fn(() => Promise.resolve()),
  confirmar: jest.fn(() => Promise.resolve(true)),
}));
jest.mock('../../components/Cabecalho', () => () => null);

import Chat from '../Chat';
import { CHAVE_NOVA_CONVERSA } from '../../lib/conversas';

const AVISO_RASCUNHO = /A conversa só fica no seu Chat depois que você enviar a primeira mensagem/;

function abrirPeloItem() {
  sessionStorage.setItem(
    CHAVE_NOVA_CONVERSA,
    JSON.stringify({ iditem: 9, idlocador: 5, nomeItem: 'Furadeira', nomeLocador: 'Bruno Lima' })
  );
  render(<Chat onGoBack={jest.fn()} onGoToPerfil={jest.fn()} onGoToMyAnnouncements={jest.fn()} />);
}

// RF028 — conversa antes do aluguel só existe depois da primeira mensagem (issue #210)
describe('Chat: conversa nova pelo "Conversar" da tela do item (#210)', () => {
  beforeEach(() => {
    mockZerarBanco();
    mockRpc.mockReset();
    mockRpc.mockImplementation((nome: string, args: any) => {
      if (nome === 'abrir_conversa_item') {
        mockDb.conversa_item.push({
          idconversa: 77, iditem: args.p_iditem, idinteressado: 2, idlocador: 5,
          criado_em: '2026-12-07T12:00:00Z', encerrada_em: null,
        });
        return Promise.resolve({ data: 77, error: null });
      }
      return Promise.resolve({ data: null, error: null });
    });
  });

  test('[AUT-148] abre a conversa sem criar nada no banco, e sair sem escrever não deixa conversa na lista', async () => {
    abrirPeloItem();

    expect(await screen.findByText(AVISO_RASCUNHO)).toBeInTheDocument();
    expect(screen.getByText('Conversa antes do aluguel · nova')).toBeInTheDocument();
    expect(screen.getByPlaceholderText('Digite uma mensagem...')).toBeEnabled();
    expect(mockRpc).not.toHaveBeenCalledWith('abrir_conversa_item', expect.anything());

    fireEvent.click(screen.getByRole('button', { name: 'Voltar' }));

    expect(await screen.findByText('Nenhuma requisição enviada ainda.')).toBeInTheDocument();
    expect(screen.queryByText('Bruno Lima')).toBeNull();
    // A conversa vazia que já estava no banco também não aparece.
    expect(screen.queryByText('Carla Dias')).toBeNull();
    expect(mockDb.conversa_item).toHaveLength(1);
    expect(mockInserts).toHaveLength(0);
  });

  test('[AUT-149] a primeira mensagem cria a conversa e ela passa a aparecer na lista', async () => {
    abrirPeloItem();
    await screen.findByText(AVISO_RASCUNHO);

    fireEvent.change(screen.getByPlaceholderText('Digite uma mensagem...'), { target: { value: 'Ainda está disponível?' } });
    fireEvent.click(screen.getByRole('button', { name: 'Enviar mensagem' }));

    await waitFor(() => expect(mockRpc).toHaveBeenCalledWith('abrir_conversa_item', { p_iditem: 9 }));
    expect(await screen.findByText('Ainda está disponível?')).toBeInTheDocument();
    expect(mockInserts).toEqual([
      { tabela: 'mensagem_conversa', linha: expect.objectContaining({ idconversa: 77, idremetente: 2 }) },
    ]);
    // O rascunho deu lugar à conversa real.
    await waitFor(() => expect(screen.queryByText(AVISO_RASCUNHO)).toBeNull());
    expect(screen.getByText('Ainda está disponível?')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Voltar' }));

    expect(await screen.findByText('Bruno Lima')).toBeInTheDocument();
    expect(screen.queryByText('Carla Dias')).toBeNull();
    expect(mockRpc.mock.calls.filter(([nome]) => nome === 'abrir_conversa_item')).toHaveLength(1);
  });
});
