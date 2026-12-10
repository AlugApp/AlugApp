import React from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';

(Element.prototype as any).scrollIntoView = () => undefined;

const HASH = 'e'.repeat(64);
const mockOrdem: string[] = [];
const mockTabelas: Record<string, any[]> = {};
// Respostas das RPCs por nome (sem resposta: null, como a de quem não tem nada).
const mockRpc: Record<string, unknown> = {};
// Canais Realtime abertos pelo Chat: "tabela:evento" -> funções que tratam o evento.
const mockOuvintes: Record<string, Array<(payload: any) => any>> = {};

const RESTRITA = { restrito: true, desde: '2027-01-03T10:00:00Z', reclamacoes: [11], estornos: [], alugueis: [77] };
const LIVRE = { restrito: false, desde: null, reclamacoes: [], estornos: [], alugueis: [] };

/**
 * Pedido 30 pendente, com contrato v3, entre Ana (id 2, quem usa o app) e
 * Bruno (id 5). Ana é a locadora; com locataria, quem pediu. Com aluguelPago,
 * há também o aluguel 41, pago, entre os dois (Ana locadora).
 */
function mockCenario({ locataria = false, aluguelPago = false, restricao = LIVRE as object | null } = {}) {
  mockOrdem.length = 0;
  Object.keys(mockOuvintes).forEach((k) => delete mockOuvintes[k]);
  Object.keys(mockRpc).forEach((k) => delete mockRpc[k]);
  mockRpc.minha_restricao = restricao;
  mockRpc.pedido_pode_ser_aceito = true;
  const pedido = (idsolicitacao: number, status: string) => ({
    idsolicitacao, iditem: 9, idlocador: locataria ? 5 : 2, idlocatario: locataria ? 2 : 5, status,
    data_inicio_prevista: '2027-01-10', data_fim_prevista: '2027-01-12', valor_total_previsto: 100,
    eh_moderacao: false, hash_contrato_visto: HASH,
  });
  const contrato = (idsolicitacao: number) => ({
    idsolicitacao, texto: 'CONTRATO DE ALUGUEL DE ITEM', hash_sha256: HASH, versao_modelo: 'v3', versao_numero: 3,
    valor_aluguel_centavos: 10000, valor_reposicao_centavos: 150000, diaria_atraso_centavos: 2000, exige_video: false,
    aceite_locatario_em: '2027-01-01T10:00:00Z', aceite_locador_em: null, anexo_identificacao: null,
  });
  Object.assign(mockTabelas, {
    estorno_automatico: [],
    reclamacao: [],
    solicitacao_aluguel: aluguelPago ? [pedido(41, 'aprovado'), pedido(30, 'pendente')] : [pedido(30, 'pendente')],
    contrato_aluguel: aluguelPago ? [contrato(30), contrato(41)] : [contrato(30)],
    conversa_item: [],
    item: [{ iditem: 9, nome: 'Furadeira' }],
    perfil_publico: [{ id: 5, fullName: 'Bruno Lima', avatar_url: null }],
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
      let unico = false;
      ['select', 'or', 'order', 'in', 'eq', 'neq', 'is', 'gt', 'limit', 'single'].forEach((m) => { c[m] = () => c; });
      c.maybeSingle = () => { unico = true; return c; };
      c.update = (valores: any) => { mockOrdem.push(`update ${tabela} ${JSON.stringify(valores)}`); return c; };
      c.then = (ok: any, ko: any) => {
        if (tabela === 'contrato_aluguel' && unico) mockOrdem.push('ler contrato_aluguel');
        const linhas = mockTabelas[tabela] ?? [];
        return Promise.resolve({ data: unico ? linhas[0] ?? null : linhas, error: null }).then(ok, ko);
      };
      return c;
    },
    rpc: (nome: string) => {
      mockOrdem.push(`rpc ${nome}`);
      return Promise.resolve({ data: mockRpc[nome] ?? null, error: null });
    },
    channel: () => {
      const ch: any = {
        on: (_tipo: string, filtro: any, ao: (payload: any) => any) => {
          const chave = `${filtro.table}:${filtro.event}`;
          mockOuvintes[chave] = [...(mockOuvintes[chave] ?? []), ao];
          return ch;
        },
        subscribe: () => ch,
      };
      return ch;
    },
    removeChannel: () => undefined,
  },
}));
jest.mock('../../lib/pagamentos', () => ({
  ...jest.requireActual('../../lib/pagamentos'),
  buscarMinhaContaRecebedor: () => {
    mockOrdem.push('buscarMinhaContaRecebedor');
    return Promise.resolve({ conectada: true, gateway: 'mercadopago', status: 'ativa', resumo: {}, expira_em: null });
  },
}));
jest.mock('../../contexts/AuthContext', () => ({
  useAuth: () => ({ profile: { id: 2, fullName: 'Ana' }, isAdmin: false }),
}));
jest.mock('../../lib/dialogo', () => ({
  avisar: () => Promise.resolve(),
  confirmar: () => Promise.resolve(true),
}));
jest.mock('../../components/Cabecalho', () => () => null);

import Chat from '../Chat';
import {
  DETALHE_RESTRICAO_LOCADOR,
  DETALHE_RESTRICAO_LOCATARIO,
  MENSAGEM_CONTA_RESTRITA,
  MENSAGEM_PEDIDO_NAO_ACEITAVEL,
} from '../../lib/restricao';

async function abrirConversa(locataria = false) {
  const tela = render(<Chat onGoBack={jest.fn()} onGoToPerfil={jest.fn()} onGoToMyAnnouncements={jest.fn()} />);
  if (locataria) fireEvent.click(screen.getByRole('button', { name: /Minhas Requisições/ }));
  fireEvent.click(await screen.findByText('Bruno Lima'));
  return tela.unmount;
}

/** Aviso novo para Ana, como chega pelo Realtime. */
async function chegaAviso(tipo: string, idsolicitacao: number | null = null) {
  await act(async () => {
    (mockOuvintes['notificacoes_app:INSERT'] ?? []).forEach((ao) =>
      ao({ new: { id: Date.now(), idusuario: 2, idsolicitacao, tipo, titulo: tipo, mensagem: '' } })
    );
  });
}

const faixa = () => screen.queryByText(MENSAGEM_CONTA_RESTRITA);
const aceitar = () => screen.getByRole('button', { name: 'Aceitar' });

// RF052 — Restrição da conta por acordo descumprido, no Chat
describe('Chat: conta restrita (RF052)', () => {
  test('[AUT-253] a faixa "Conta restrita" e o Aceitar acompanham a restrição com o Chat aberto (avisos, volta ao app e releitura das reclamações)', async () => {
    mockCenario({ aluguelPago: true, restricao: RESTRITA });
    await abrirConversa();
    await waitFor(() => expect(faixa()).toBeInTheDocument());
    expect(aceitar()).toBeDisabled();

    // Restrição removida (quitação ou Admin): o aviso relê a restrição.
    mockRpc.minha_restricao = LIVRE;
    await chegaAviso('restricao_removida');
    await waitFor(() => expect(faixa()).toBeNull());
    expect(aceitar()).toBeEnabled();

    // Restrição aplicada de novo: o aviso relê.
    mockRpc.minha_restricao = RESTRITA;
    await chegaAviso('restricao_aplicada');
    await waitFor(() => expect(faixa()).toBeInTheDocument());
    expect(aceitar()).toBeDisabled();

    // Ao voltar para o app (outra aba), relê.
    mockRpc.minha_restricao = LIVRE;
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'visible' });
    await act(async () => {
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await waitFor(() => expect(faixa()).toBeNull());
    expect(aceitar()).toBeEnabled();

    // As reclamações do aluguel 41 são relidas (aviso do aluguel, sem ser de
    // restrição): a restrição é relida junto.
    mockRpc.minha_restricao = RESTRITA;
    const leituras = mockOrdem.filter((o) => o === 'rpc minha_restricao').length;
    await chegaAviso('por_fora_oferecido', 41);
    await waitFor(() => expect(faixa()).toBeInTheDocument());
    expect(mockOrdem.filter((o) => o === 'rpc minha_restricao').length).toBeGreaterThan(leituras);
    expect(aceitar()).toBeDisabled();
  });

  test('[AUT-254] conta restrita: o locador vê a faixa e o Aceitar desabilitado; quem pediu vê a faixa no pedido parado', async () => {
    mockCenario({ restricao: RESTRITA });
    const sair = await abrirConversa();
    await waitFor(() => expect(faixa()).toBeInTheDocument());
    expect(screen.getByText(DETALHE_RESTRICAO_LOCADOR)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Abrir o aluguel do acordo' })).toBeInTheDocument();
    expect(aceitar()).toBeDisabled();
    expect(aceitar()).toHaveAttribute('title', MENSAGEM_CONTA_RESTRITA);
    expect(screen.getByRole('button', { name: 'Rejeitar' })).toBeEnabled();
    mockOrdem.length = 0;
    fireEvent.click(aceitar());
    expect(
      mockOrdem.filter((o) => o === 'rpc pedido_pode_ser_aceito' || o === 'ler contrato_aluguel' || o.startsWith('update'))
    ).toEqual([]);
    expect(screen.queryByRole('dialog', { name: 'Contrato do aluguel' })).toBeNull();
    sair();

    // Locatária restrita com pedido pendente: o pedido feito antes da restrição fica parado.
    mockCenario({ locataria: true, restricao: RESTRITA });
    await abrirConversa(true);
    await waitFor(() => expect(faixa()).toBeInTheDocument());
    expect(screen.getByText(DETALHE_RESTRICAO_LOCATARIO)).toBeInTheDocument();
    expect(screen.queryByText(DETALHE_RESTRICAO_LOCADOR)).toBeNull();
    expect(screen.queryByRole('button', { name: 'Aceitar' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Cancelar Solicitação' })).toBeEnabled();
  });

  test('[AUT-255] quem pediu ficou restrito (pedidoPodeSerAceito = false): o Chat avisa antes de abrir o contrato e não aceita', async () => {
    mockCenario();
    await abrirConversa();
    const botao = await screen.findByRole('button', { name: 'Aceitar' });
    await waitFor(() => expect(mockOrdem).toContain('rpc minha_restricao'));
    expect(faixa()).toBeNull();
    mockRpc.pedido_pode_ser_aceito = false;
    mockOrdem.length = 0;
    fireEvent.click(botao);

    expect(await screen.findByText(MENSAGEM_PEDIDO_NAO_ACEITAVEL)).toBeInTheDocument();
    expect(mockOrdem).toContain('rpc pedido_pode_ser_aceito');
    // Nem a conta Mercado Pago, nem o contrato, nem o status.
    expect(mockOrdem).not.toContain('buscarMinhaContaRecebedor');
    expect(mockOrdem).not.toContain('ler contrato_aluguel');
    expect(mockOrdem.some((o) => o.startsWith('update') || o === 'rpc aceitar_contrato')).toBe(false);
    expect(screen.queryByRole('dialog', { name: 'Contrato do aluguel' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Aceitar' })).toBeEnabled();
  });
});
