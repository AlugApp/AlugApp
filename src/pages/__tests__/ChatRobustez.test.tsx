import React from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';

// Conta as rolagens até o fim da conversa (função comum: o resetMocks do CRA não a apaga).
const mockRolagens = { total: 0 };
(Element.prototype as any).scrollIntoView = function rolar() {
  mockRolagens.total += 1;
};

type Resposta = { data: any; error: any };

/**
 * Estado do banco falso. Leituras sem resposta segurada devolvem as linhas da
 * tabela (filtradas pelos .in() das colunas que a linha tem); a resposta
 * segurada (fila em "segurar") serve a próxima leitura daquela tabela ou RPC.
 */
const mockChat = {
  tabelas: {} as Record<string, any[]>,
  rpc: {} as Record<string, unknown>,
  rpcComErro: new Set<string>(),
  segurar: {} as Record<string, Array<Promise<Resposta>>>,
  leituras: {} as Record<string, number>,
  updates: [] as Array<{ tabela: string; campos: any; filtros: Array<[string, unknown]>; select: boolean }>,
  linhasDoUpdate: 1,
  aoAtualizar: null as null | (() => void),
  segurarUpdate: null as null | Promise<void>,
  inserts: [] as Array<{ tabela: string; campos: any }>,
  respostaInsert: null as null | (() => Promise<Resposta>),
  invocacoes: [] as Array<{ nome: string; body: any }>,
  respostaInvoke: null as null | (() => Promise<Resposta>),
  ouvintes: [] as Array<{ filtro: any; ao: (payload: any) => void }>,
  dialogos: [] as any[],
  responderDialogo: null as null | ((o: any) => Promise<boolean>),
  nativo: false,
};

jest.mock('../../lib/supabaseClient', () => ({
  supabase: {
    from: (tabela: string) => {
      const c: any = {};
      let unico = false;
      let op: 'select' | 'update' | 'insert' = 'select';
      let campos: any = null;
      let comSelect = false;
      const filtros: Array<[string, unknown]> = [];
      const filtrosIn: Array<[string, unknown[]]> = [];
      ['or', 'order', 'neq', 'is', 'gt', 'limit', 'single'].forEach((m) => {
        c[m] = () => c;
      });
      c.select = () => {
        comSelect = true;
        return c;
      };
      c.eq = (col: string, valor: unknown) => {
        filtros.push([col, valor]);
        return c;
      };
      c.in = (col: string, valores: unknown[]) => {
        filtrosIn.push([col, valores]);
        return c;
      };
      c.maybeSingle = () => {
        unico = true;
        return c;
      };
      c.update = (v: any) => {
        op = 'update';
        campos = v;
        return c;
      };
      c.insert = (v: any) => {
        op = 'insert';
        campos = v;
        return c;
      };
      c.then = (ok: any, ko: any) => {
        let p: Promise<Resposta>;
        if (op === 'update') {
          mockChat.updates.push({ tabela, campos, filtros, select: comSelect });
          const linhas = mockChat.linhasDoUpdate;
          const id = filtros.find((f) => f[0] === 'idsolicitacao')?.[1];
          p = (mockChat.segurarUpdate ?? Promise.resolve()).then(() => {
            mockChat.aoAtualizar?.();
            return { data: linhas > 0 ? [{ idsolicitacao: id }] : [], error: null };
          });
        } else if (op === 'insert') {
          mockChat.inserts.push({ tabela, campos });
          p = mockChat.respostaInsert
            ? mockChat.respostaInsert()
            : Promise.resolve({
                data: { idmensagem: 900 + mockChat.inserts.length, criado_em: '2026-12-11T12:00:00Z', ...campos },
                error: null,
              });
        } else {
          mockChat.leituras[tabela] = (mockChat.leituras[tabela] ?? 0) + 1;
          const fila = mockChat.segurar[tabela];
          if (fila && fila.length > 0) {
            p = fila.shift()!;
          } else {
            const linhas = (mockChat.tabelas[tabela] ?? []).filter((l) =>
              filtrosIn.every(([col, valores]) => !(col in l) || valores.includes(l[col]))
            );
            p = Promise.resolve({ data: unico ? linhas[0] ?? null : linhas, error: null });
          }
        }
        return p.then(ok, ko);
      };
      return c;
    },
    rpc: (nome: string) => {
      const chave = `rpc ${nome}`;
      mockChat.leituras[chave] = (mockChat.leituras[chave] ?? 0) + 1;
      const fila = mockChat.segurar[chave];
      if (fila && fila.length > 0) return fila.shift()!;
      if (mockChat.rpcComErro.has(nome)) return Promise.resolve({ data: null, error: { message: 'TypeError: Failed to fetch' } });
      return Promise.resolve({ data: nome in mockChat.rpc ? mockChat.rpc[nome] : null, error: null });
    },
    auth: { getSession: () => Promise.resolve({ data: { session: { access_token: 'sessao' } } }) },
    functions: {
      invoke: (nome: string, opcoes: { body: any }) => {
        mockChat.invocacoes.push({ nome, body: opcoes.body });
        return mockChat.respostaInvoke ? mockChat.respostaInvoke() : Promise.resolve({ data: null, error: null });
      },
    },
    channel: () => {
      const ch: any = {
        on: (_tipo: string, filtro: any, ao: (payload: any) => void) => {
          mockChat.ouvintes.push({ filtro, ao });
          return ch;
        },
        subscribe: () => ch,
      };
      return ch;
    },
    removeChannel: () => undefined,
  },
}));
jest.mock('../../contexts/AuthContext', () => ({
  useAuth: () => ({ profile: { id: 2, fullName: 'Ana' }, isAdmin: false }),
}));
jest.mock('../../lib/dialogo', () => ({
  avisar: () => Promise.resolve(),
  confirmar: (o: any) => {
    mockChat.dialogos.push(o);
    return mockChat.responderDialogo ? mockChat.responderDialogo(o) : Promise.resolve(true);
  },
}));
jest.mock('../../lib/deepLink', () => ({
  ...jest.requireActual('../../lib/deepLink'),
  isNativeApp: () => mockChat.nativo,
}));
jest.mock('../../components/Cabecalho', () => () => null);

import Chat, { MENSAGEM_ALUGUEL_MUDOU, MENSAGEM_ERRO_LISTA_CHAT } from '../Chat';
import ModeracaoChat from '../ModeracaoChat';
import { buscarMinhaContaRecebedor, locadorSolicitacaoTemContaMP } from '../../lib/pagamentos';

const pedido = (p: Record<string, unknown>) => ({
  data_inicio_prevista: '2099-01-10',
  data_fim_prevista: '2099-01-12',
  valor_total_previsto: 10,
  eh_moderacao: false,
  ...p,
});

/**
 * Ana (id 2) é a locadora da Furadeira (pedido 41, pendente, de Bruno), quem
 * alugou a Barraca de Carla (42, aguardando pagamento) e quem está com a
 * Bicicleta de Davi (43, em andamento, sem contrato: devolução com foto).
 */
function cenario() {
  mockChat.tabelas = {
    solicitacao_aluguel: [
      pedido({ idsolicitacao: 41, iditem: 9, idlocador: 2, idlocatario: 5, status: 'pendente' }),
      pedido({
        idsolicitacao: 42, iditem: 11, idlocador: 7, idlocatario: 2, status: 'aguardando_pagamento',
        pagamento_expira_em: '2099-01-09T12:00:00Z',
      }),
      pedido({ idsolicitacao: 43, iditem: 12, idlocador: 8, idlocatario: 2, status: 'em_andamento' }),
    ],
    conversa_item: [],
    item: [
      { iditem: 9, nome: 'Furadeira' },
      { iditem: 11, nome: 'Barraca' },
      { iditem: 12, nome: 'Bicicleta' },
    ],
    perfil_publico: [
      { id: 5, fullName: 'Bruno Lima', avatar_url: null },
      { id: 7, fullName: 'Carla Dias', avatar_url: null },
      { id: 8, fullName: 'Davi Souza', avatar_url: null },
    ],
    fotoitem: [],
    avaliacao: [],
    mensagem: [],
    mensagem_conversa: [],
    mensagem_moderacao: [],
    conversa_preferencia: [],
    config_tarifas_pagamento: [],
  };
  mockChat.rpc = {
    pedido_pode_ser_aceito: true,
    minha_conta_recebedor: { conectada: true, gateway: 'mercadopago', status: 'ativa', resumo: {} },
    locador_solicitacao_tem_conta_mp: true,
  };
}

beforeEach(() => {
  mockChat.rpcComErro.clear();
  mockChat.segurar = {};
  mockChat.leituras = {};
  mockChat.updates = [];
  mockChat.linhasDoUpdate = 1;
  mockChat.aoAtualizar = null;
  mockChat.segurarUpdate = null;
  mockChat.inserts = [];
  mockChat.respostaInsert = null;
  mockChat.invocacoes = [];
  mockChat.respostaInvoke = null;
  mockChat.ouvintes = [];
  mockChat.dialogos = [];
  mockChat.responderDialogo = null;
  mockChat.nativo = false;
  mockRolagens.total = 0;
  window.sessionStorage.clear();
  cenario();
});

const mostrarChat = () =>
  render(<Chat onGoBack={jest.fn()} onGoToPerfil={jest.fn()} onGoToMyAnnouncements={jest.fn()} />);

/** Abre a conversa com a pessoa (as de quem Ana alugou ficam em Minhas Requisições). */
async function abrirConversa(nome: string) {
  if (nome !== 'Bruno Lima') fireEvent.click(screen.getByRole('button', { name: /Minhas Requisições/ }));
  else fireEvent.click(screen.getByRole('button', { name: /Pedidos Recebidos/ }));
  fireEvent.click(await screen.findByText(nome));
}

const voltarParaLista = () => fireEvent.click(screen.getByRole('button', { name: 'Voltar' }));

/** Aba aberta pelo window.open('', '_blank') no toque (lib/janelaExterna). */
function abaFalsa() {
  const aba: any = {
    opener: window,
    closed: false,
    document: { title: '', body: { textContent: '' } },
    location: { replace: jest.fn() },
    close: jest.fn(() => {
      aba.closed = true;
    }),
  };
  return aba;
}

/** Mensagem nova de um aluguel, como chega pelo Realtime. */
async function chegaMensagem(msg: { idmensagem: number; idsolicitacao: number; idremetente: number; conteudo: string; criado_em: string }) {
  await act(async () => {
    mockChat.ouvintes
      .filter((o) => o.filtro.table === 'mensagem' && o.filtro.filter === `idsolicitacao=eq.${msg.idsolicitacao}`)
      .forEach((o) => o.ao({ new: msg }));
  });
}

const ficarVisivel = () =>
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'visible' });

describe('Chat: pagamento, janelas e respostas fora de ordem (lote 2)', () => {
  test('[AUT-264] "Pagar" abre a aba no toque (iPhone), trava enquanto gera, reaproveita o link do mesmo meio e, no app, abre o link no navegador do sistema', async () => {
    let entregar: (r: Resposta) => void = () => undefined;
    mockChat.respostaInvoke = () => new Promise((ok) => (entregar = ok));
    const aba = abaFalsa();
    const abrir = jest.spyOn(window, 'open').mockImplementation(() => aba);
    mostrarChat();
    await abrirConversa('Carla Dias');

    // A aba abre no próprio toque, antes da resposta, sem acesso ao AlugApp.
    fireEvent.click(await screen.findByRole('button', { name: 'Pagar R$ 10,10 (Pix)' }));
    expect(abrir).toHaveBeenCalledTimes(1);
    expect(abrir).toHaveBeenCalledWith('', '_blank');
    expect(aba.opener).toBeNull();
    // Enquanto gera, o botão e os meios travam: o segundo toque não cria outra preferência.
    const gerando = screen.getByRole('button', { name: 'Gerando checkout...' });
    expect(gerando).toBeDisabled();
    expect(screen.getByRole('button', { name: /Cartão de Crédito/ })).toBeDisabled();
    fireEvent.click(gerando);
    await waitFor(() => expect(mockChat.invocacoes).toHaveLength(1));
    expect(mockChat.invocacoes[0]).toEqual({
      nome: 'mp-criar-pagamento',
      body: { idsolicitacao: 42, metodo_escolhido: 'pix', origem: 'web' },
    });
    await act(async () => entregar({ data: { checkout_url: 'https://mp.example/pix' }, error: null }));
    expect(aba.location.replace).toHaveBeenCalledWith('https://mp.example/pix');

    // Mesmo meio: reabre o mesmo link, sem gerar outra preferência.
    const aba2 = abaFalsa();
    abrir.mockImplementation(() => aba2);
    fireEvent.click(screen.getByRole('button', { name: 'Pagar R$ 10,10 (Pix)' }));
    expect(aba2.location.replace).toHaveBeenCalledWith('https://mp.example/pix');
    expect(mockChat.invocacoes).toHaveLength(1);
    expect(screen.getByRole('link', { name: 'Abrir link do checkout novamente' })).toHaveAttribute(
      'href',
      'https://mp.example/pix'
    );

    // Outro meio: outro link.
    fireEvent.click(screen.getByRole('button', { name: /Cartão de Crédito/ }));
    expect(screen.queryByRole('link', { name: 'Abrir link do checkout novamente' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Pagar R$ 10,53 (Cartão de Crédito)' }));
    await waitFor(() => expect(mockChat.invocacoes).toHaveLength(2));
    expect(mockChat.invocacoes[1].body.metodo_escolhido).toBe('cartao_credito');
    await act(async () => entregar({ data: { checkout_url: 'https://mp.example/cartao' }, error: null }));

    // Pedido explícito: outro link do mesmo meio. Se a geração falha, a aba em branco fecha.
    const aba3 = abaFalsa();
    abrir.mockImplementation(() => aba3);
    fireEvent.click(screen.getByRole('button', { name: 'Gerar outro link de pagamento' }));
    await waitFor(() => expect(mockChat.invocacoes).toHaveLength(3));
    await act(async () => entregar({ data: { error: 'O Mercado Pago não respondeu.' }, error: null }));
    expect(aba3.close).toHaveBeenCalled();
    expect(screen.getByText('O Mercado Pago não respondeu.')).toBeInTheDocument();

    // O navegador bloqueou a aba: o link gerado vira o botão principal.
    abrir.mockImplementation(() => null);
    fireEvent.click(screen.getByRole('button', { name: 'Gerar outro link de pagamento' }));
    await waitFor(() => expect(mockChat.invocacoes).toHaveLength(4));
    await act(async () => entregar({ data: { checkout_url: 'https://mp.example/cartao-2' }, error: null }));
    expect(
      screen.getByText('O navegador não abriu o pagamento sozinho. Toque no botão abaixo para abrir.')
    ).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Abrir o pagamento (Cartão de Crédito)' })).toHaveAttribute(
      'href',
      'https://mp.example/cartao-2'
    );
    expect(screen.queryByRole('button', { name: /^Pagar/ })).toBeNull();
    cleanup();

    // No app Android: nada de aba em branco; o link vai para o navegador do sistema, como antes.
    window.sessionStorage.clear();
    mockChat.nativo = true;
    abrir.mockClear();
    abrir.mockImplementation(() => null);
    mostrarChat();
    await abrirConversa('Carla Dias');
    fireEvent.click(await screen.findByRole('button', { name: 'Pagar R$ 10,10 (Pix)' }));
    expect(abrir).not.toHaveBeenCalled();
    await waitFor(() => expect(mockChat.invocacoes).toHaveLength(5));
    expect(mockChat.invocacoes[4].body.origem).toBe('app');
    await act(async () => entregar({ data: { checkout_url: 'https://mp.example/app' }, error: null }));
    expect(abrir).toHaveBeenCalledWith('https://mp.example/app', '_blank', 'noopener,noreferrer');
    expect(
      screen.getByText('Checkout aberto no navegador. Ao concluir o pagamento, você volta automaticamente para o AlugApp.')
    ).toBeInTheDocument();
    abrir.mockRestore();
  });

  test('[AUT-267] a foto da devolução abre numa janela acessível; "Informar Devolução sem Foto" pede confirmação e nada fecha a janela enquanto a ação corre', async () => {
    let responder: (v: boolean) => void = () => undefined;
    mockChat.responderDialogo = () => new Promise((ok) => (responder = ok));
    mostrarChat();
    await abrirConversa('Davi Souza');

    // Esc fecha a janela parada.
    fireEvent.click(await screen.findByRole('button', { name: '↩ Informar Devolução' }));
    expect(screen.getByRole('dialog', { name: 'Registrar Devolução' })).toBeInTheDocument();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: '↩ Informar Devolução' }));
    const janela = screen.getByRole('dialog', { name: 'Registrar Devolução' });
    const cancelar = within(janela).getByRole('button', { name: 'Cancelar' });
    fireEvent.click(within(janela).getByRole('button', { name: 'Informar Devolução sem Foto' }));
    expect(mockChat.dialogos[0]).toMatchObject({ titulo: 'Informar a devolução sem foto?', textoConfirmar: 'Informar sem foto' });
    // Com a pergunta aberta, a janela não fecha nem por Cancelar nem por Esc.
    expect(cancelar).toBeDisabled();
    expect(within(janela).getByRole('button', { name: 'Fechar' })).toBeDisabled();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.getByRole('dialog', { name: 'Registrar Devolução' })).toBeInTheDocument();

    // "Voltar" na pergunta: nada muda no aluguel.
    await act(async () => responder(false));
    expect(mockChat.updates).toHaveLength(0);
    expect(cancelar).toBeEnabled();

    // Confirmado: o status só muda se ainda for "em andamento"; enquanto o banco responde, nada fecha.
    mockChat.responderDialogo = () => Promise.resolve(true);
    let liberar: () => void = () => undefined;
    mockChat.segurarUpdate = new Promise<void>((ok) => (liberar = ok));
    fireEvent.click(within(janela).getByRole('button', { name: 'Informar Devolução sem Foto' }));
    await waitFor(() => expect(mockChat.updates).toHaveLength(1));
    expect(mockChat.updates[0]).toEqual({
      tabela: 'solicitacao_aluguel',
      campos: { status: 'aguardando_devolucao' },
      filtros: [
        ['idsolicitacao', 43],
        ['status', 'em_andamento'],
      ],
      select: true,
    });
    expect(cancelar).toBeDisabled();
    expect(within(janela).getByRole('button', { name: 'Informando...' })).toBeDisabled();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.getByRole('dialog', { name: 'Registrar Devolução' })).toBeInTheDocument();
    await act(async () => liberar());
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  test('[AUT-268] com rede lenta, a resposta da conversa anterior não aparece na nova nem abre janela por cima dela', async () => {
    mockChat.tabelas.mensagem = [
      { idmensagem: 1, idsolicitacao: 41, idremetente: 5, conteudo: 'Mensagem do Bruno', criado_em: '2026-12-01T10:00:00Z' },
      { idmensagem: 2, idsolicitacao: 42, idremetente: 7, conteudo: 'Mensagem da Carla', criado_em: '2026-12-01T11:00:00Z' },
    ];
    let soltarBruno: () => void = () => undefined;
    mockChat.segurar.mensagem = [
      new Promise((ok) => (soltarBruno = () => ok({ data: [mockChat.tabelas.mensagem[0]], error: null }))),
    ];
    mostrarChat();
    await abrirConversa('Bruno Lima');
    await screen.findByRole('button', { name: 'Aceitar' });
    voltarParaLista();
    await abrirConversa('Carla Dias');
    expect(await screen.findByText('Mensagem da Carla')).toBeInTheDocument();
    await act(async () => soltarBruno());
    expect(screen.queryByText('Mensagem do Bruno')).toBeNull();
    expect(screen.getByText('Mensagem da Carla')).toBeInTheDocument();

    // "Aceitar" no pedido do Bruno; a conta do Mercado Pago (não conectada) só
    // responde depois que Ana já está na conversa da Carla: a janela de conexão não abre.
    voltarParaLista();
    await abrirConversa('Bruno Lima');
    let soltarConta: () => void = () => undefined;
    mockChat.segurar['rpc minha_conta_recebedor'] = [
      new Promise((ok) => (soltarConta = () => ok({ data: { conectada: false, gateway: 'mercadopago', status: 'nao_conectada' }, error: null }))),
    ];
    fireEvent.click(await screen.findByRole('button', { name: 'Aceitar' }));
    await waitFor(() => expect(mockChat.segurar['rpc minha_conta_recebedor']).toHaveLength(0));
    voltarParaLista();
    await abrirConversa('Carla Dias');
    await act(async () => soltarConta());
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(mockChat.updates).toHaveLength(0);
  });

  test('[AUT-269] erro na lista do Chat aparece em português com "Tentar novamente"; leitura atrasada não sobrescreve a nova; ao voltar para a aba, relê (no máximo uma vez a cada 5 s)', async () => {
    mockChat.segurar.solicitacao_aluguel = [
      Promise.resolve({ data: null, error: { message: 'TypeError: Failed to fetch' } }),
    ];
    mostrarChat();
    expect(await screen.findByText(MENSAGEM_ERRO_LISTA_CHAT)).toBeInTheDocument();
    expect(screen.queryByText(/Failed to fetch/)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Tentar novamente' }));
    expect(await screen.findByText('Bruno Lima')).toBeInTheDocument();
    expect(screen.queryByText(MENSAGEM_ERRO_LISTA_CHAT)).toBeNull();

    // Duas releituras pelo Realtime: a primeira (lenta) chega depois da segunda e é descartada.
    let soltarVelha: () => void = () => undefined;
    mockChat.segurar.solicitacao_aluguel = [new Promise((ok) => (soltarVelha = () => ok({ data: [], error: null })))];
    const mudouPedido = mockChat.ouvintes.find((o) => o.filtro.table === 'solicitacao_aluguel')!.ao;
    await act(async () => {
      mudouPedido({});
    });
    await act(async () => {
      mudouPedido({});
    });
    await act(async () => soltarVelha());
    expect(screen.getByText('Bruno Lima')).toBeInTheDocument();
    expect(screen.queryByText('Nenhum pedido recebido ainda.')).toBeNull();

    // Volta para a aba: relê; se a releitura em segundo plano falhar, a lista fica e não aparece erro.
    ficarVisivel();
    const antes = mockChat.leituras.solicitacao_aluguel;
    mockChat.segurar.solicitacao_aluguel = [Promise.resolve({ data: null, error: { message: 'Failed to fetch' } })];
    await act(async () => {
      document.dispatchEvent(new Event('visibilitychange'));
    });
    expect(mockChat.leituras.solicitacao_aluguel).toBe(antes + 1);
    expect(screen.getByText('Bruno Lima')).toBeInTheDocument();
    expect(screen.queryByText(MENSAGEM_ERRO_LISTA_CHAT)).toBeNull();

    // Voltas seguidas dentro de 5 s viram uma releitura só, no fim do intervalo.
    jest.useFakeTimers();
    try {
      await act(async () => {
        document.dispatchEvent(new Event('visibilitychange'));
        document.dispatchEvent(new Event('visibilitychange'));
      });
        expect(mockChat.leituras.solicitacao_aluguel).toBe(antes + 1);
      await act(async () => {
        jest.advanceTimersByTime(5000);
      });
      expect(mockChat.leituras.solicitacao_aluguel).toBe(antes + 2);
    } finally {
      jest.useRealTimers();
    }
  });

  test('[AUT-270] "Rejeitar" pede confirmação; se o pedido mudou no banco antes, a tela não mostra o status novo: relê e avisa', async () => {
    mostrarChat();
    await abrirConversa('Bruno Lima');

    // "Voltar" na confirmação: nada muda.
    mockChat.responderDialogo = () => Promise.resolve(false);
    fireEvent.click(await screen.findByRole('button', { name: 'Rejeitar' }));
    await waitFor(() => expect(mockChat.dialogos).toHaveLength(1));
    expect(mockChat.dialogos[0]).toMatchObject({ titulo: 'Rejeitar este pedido?', tom: 'perigo' });
    expect(mockChat.updates).toHaveLength(0);

    // Confirmado, mas Bruno cancelou antes: o update não pega nenhuma linha.
    mockChat.responderDialogo = () => Promise.resolve(true);
    mockChat.linhasDoUpdate = 0;
    mockChat.aoAtualizar = () => {
      mockChat.tabelas.solicitacao_aluguel[0].status = 'cancelado';
    };
    const leituras = mockChat.leituras.solicitacao_aluguel;
    fireEvent.click(screen.getByRole('button', { name: 'Rejeitar' }));
    expect(await screen.findByText(MENSAGEM_ALUGUEL_MUDOU)).toBeInTheDocument();
    expect(mockChat.updates[0]).toEqual({
      tabela: 'solicitacao_aluguel',
      campos: { status: 'rejeitado' },
      filtros: [
        ['idsolicitacao', 41],
        ['status', 'pendente'],
      ],
      select: true,
    });
    expect(mockChat.leituras.solicitacao_aluguel).toBeGreaterThan(leituras);
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Rejeitar' })).toBeNull());
    expect(screen.getAllByText('Cancelado').length).toBeGreaterThan(0);
    expect(screen.queryByText('Rejeitado')).toBeNull();
  });

  test('[AUT-271] enviar mensagem não fecha o teclado (no Chat e na Moderação) e mensagem nova só rola até o fim se a pessoa já está perto dele ou se é dela', async () => {
    mockChat.tabelas.mensagem = [
      { idmensagem: 2, idsolicitacao: 42, idremetente: 7, conteudo: 'Mensagem da Carla', criado_em: '2026-12-01T11:00:00Z' },
    ];
    mostrarChat();
    await abrirConversa('Carla Dias');
    await screen.findByText('Mensagem da Carla');
    // Ao abrir a conversa, vai para as mais recentes.
    expect(mockRolagens.total).toBeGreaterThan(0);

    // Ana rolou para cima (está no cartão do aluguel): mensagem da Carla não a tira de lá.
    const area = screen.getByText('Mensagem da Carla').closest('.overflow-y-auto') as HTMLElement;
    Object.defineProperty(area, 'scrollHeight', { configurable: true, value: 2000 });
    Object.defineProperty(area, 'clientHeight', { configurable: true, value: 500 });
    Object.defineProperty(area, 'scrollTop', { configurable: true, value: 0 });
    fireEvent.scroll(area);
    let rolagens = mockRolagens.total;
    await chegaMensagem({ idmensagem: 3, idsolicitacao: 42, idremetente: 7, conteudo: 'Outra da Carla', criado_em: '2026-12-01T11:05:00Z' });
    expect(screen.getByText('Outra da Carla')).toBeInTheDocument();
    expect(mockRolagens.total).toBe(rolagens);

    // Perto do fim: acompanha a mensagem nova.
    Object.defineProperty(area, 'scrollTop', { configurable: true, value: 1450 });
    fireEvent.scroll(area);
    await chegaMensagem({ idmensagem: 4, idsolicitacao: 42, idremetente: 7, conteudo: 'Mais uma da Carla', criado_em: '2026-12-01T11:06:00Z' });
    expect(mockRolagens.total).toBeGreaterThan(rolagens);
    Object.defineProperty(area, 'scrollTop', { configurable: true, value: 0 });
    fireEvent.scroll(area);

    // Durante o envio, só o botão trava: o campo segue ativo (o teclado não fecha) e recebe texto.
    const campo = screen.getByPlaceholderText('Digite uma mensagem...');
    const enviar = screen.getByRole('button', { name: 'Enviar mensagem' });
    let soltarEnvio: (r: Resposta) => void = () => undefined;
    mockChat.respostaInsert = () => new Promise((ok) => (soltarEnvio = ok));
    fireEvent.change(campo, { target: { value: 'Oi Carla' } });
    enviar.focus();
    fireEvent.click(enviar);
    expect(campo).toBeEnabled();
    expect(campo).toHaveValue('');
    expect(enviar).toBeDisabled();
    fireEvent.change(campo, { target: { value: 'tudo bem?' } });
    // O insert é lido pelo await num microtask: espera ele chegar ao banco falso.
    await waitFor(() => expect(mockChat.inserts).toHaveLength(1));
    // Falhou: o texto volta antes do que foi digitado depois, e o foco volta ao campo.
    await act(async () => soltarEnvio({ data: null, error: { message: 'Failed to fetch' } }));
    await waitFor(() => expect(campo).toHaveValue('Oi Carla tudo bem?'));
    expect(campo).toHaveFocus();

    // Mensagem da própria Ana: rola até o fim mesmo com a conversa lá em cima.
    mockChat.respostaInsert = null;
    rolagens = mockRolagens.total;
    fireEvent.change(campo, { target: { value: 'Chego às 10h' } });
    fireEvent.click(enviar);
    expect(await screen.findByText('Chego às 10h')).toBeInTheDocument();
    expect(mockRolagens.total).toBeGreaterThan(rolagens);
    expect(campo).toHaveFocus();
    cleanup();

    // Canal de moderação: o mesmo comportamento do campo.
    render(<ModeracaoChat canal={{ idusuario: 2, nome: 'Ana' }} onVoltar={jest.fn()} />);
    const campoModeracao = await screen.findByPlaceholderText('Escreva para a moderação...');
    const enviarModeracao = screen.getByRole('button', { name: 'Enviar' });
    mockChat.respostaInsert = () => new Promise((ok) => (soltarEnvio = ok));
    fireEvent.change(campoModeracao, { target: { value: 'Preciso de ajuda' } });
    enviarModeracao.focus();
    fireEvent.click(enviarModeracao);
    expect(campoModeracao).toBeEnabled();
    expect(enviarModeracao).toBeDisabled();
    fireEvent.change(campoModeracao, { target: { value: 'com o aluguel' } });
    await waitFor(() => expect(mockChat.inserts).toHaveLength(3));
    await act(async () => soltarEnvio({ data: null, error: { message: 'Failed to fetch' } }));
    await waitFor(() => expect(campoModeracao).toHaveValue('Preciso de ajuda com o aluguel'));
    expect(campoModeracao).toHaveFocus();
  });

  test('[AUT-273] falha de rede na consulta da conta do Mercado Pago não vira "conta não conectada" (nem no "Pagar" nem no "Aceitar")', async () => {
    // As consultas distinguem erro de "não conectada".
    mockChat.rpcComErro.add('locador_solicitacao_tem_conta_mp');
    mockChat.rpcComErro.add('minha_conta_recebedor');
    expect(await locadorSolicitacaoTemContaMP(42)).toBeNull();
    expect((await buscarMinhaContaRecebedor()).erro).toBe(true);

    // "Pagar": a checagem do locador falhou, o botão segue ativo (o servidor responde no toque).
    mostrarChat();
    await abrirConversa('Carla Dias');
    expect(await screen.findByRole('button', { name: 'Pagar R$ 10,10 (Pix)' })).toBeEnabled();
    expect(screen.queryByText(/O locador ainda precisa concluir a conexão/)).toBeNull();

    // "Aceitar": a consulta da minha conta falhou; não pede para conectar, segue para o servidor.
    voltarParaLista();
    await abrirConversa('Bruno Lima');
    fireEvent.click(await screen.findByRole('button', { name: 'Aceitar' }));
    await waitFor(() => expect(mockChat.updates).toHaveLength(1));
    expect(mockChat.updates[0].campos).toEqual({ status: 'aguardando_pagamento' });
    expect(screen.queryByRole('dialog')).toBeNull();
    cleanup();

    // Com resposta: locador sem conta trava o "Pagar"; minha conta não conectada abre a janela de conexão.
    mockChat.rpcComErro.clear();
    mockChat.updates = [];
    mockChat.rpc.locador_solicitacao_tem_conta_mp = false;
    mockChat.rpc.minha_conta_recebedor = { conectada: false, gateway: 'mercadopago', status: 'nao_conectada', resumo: {} };
    mostrarChat();
    await abrirConversa('Carla Dias');
    expect(await screen.findByText(/O locador ainda precisa concluir a conexão/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Pagar R$ 10,10 (Pix)' })).toBeDisabled();
    voltarParaLista();
    await abrirConversa('Bruno Lima');
    fireEvent.click(await screen.findByRole('button', { name: 'Aceitar' }));
    const janela = await screen.findByRole('dialog', { name: 'Conecte seu Mercado Pago' });
    expect(within(janela).getByRole('button', { name: 'Conectar Mercado Pago' })).toBeEnabled();
    expect(mockChat.updates).toHaveLength(0);
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});
