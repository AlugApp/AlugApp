import React from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';

(Element.prototype as any).scrollIntoView = () => undefined;

const HASH = 'c'.repeat(64);
const mockOrdem: string[] = [];
const mockTabelas: Record<string, any[]> = {};
// Canais Realtime abertos pelo Chat: "tabela:evento" -> funções que tratam o evento.
const mockOuvintes: Record<string, Array<(payload: any) => any>> = {};
// Resposta do pedido de estorno; `antes` roda quando o servidor recebe o pedido.
const mockEstorno: { resposta: any; antes: (() => void) | null } = { resposta: null, antes: null };

/**
 * Aluguel 40, contrato v3, pago. Ana (id 2, quem usa o app) é a locadora e
 * Bruno (id 5) quem alugou; com locataria, os papéis se invertem e o aluguel
 * está aguardando a entrega.
 */
function mockCenario({ locataria = false } = {}) {
  mockOrdem.length = 0;
  Object.keys(mockOuvintes).forEach((k) => delete mockOuvintes[k]);
  mockEstorno.resposta = null;
  mockEstorno.antes = null;
  Object.assign(mockTabelas, {
    estorno_automatico: [],
    reclamacao: [],
    solicitacao_aluguel: [
      {
        idsolicitacao: 40, iditem: 9,
        idlocador: locataria ? 5 : 2, idlocatario: locataria ? 2 : 5,
        status: locataria ? 'aguardando_entrega' : 'aprovado',
        data_inicio_prevista: '2027-01-10', data_fim_prevista: '2027-01-12', valor_total_previsto: 100,
        eh_moderacao: false, hash_contrato_visto: HASH,
      },
    ],
    contrato_aluguel: [{
      idsolicitacao: 40, texto: 'CONTRATO', hash_sha256: HASH, versao_modelo: 'v3', versao_numero: 3,
      valor_aluguel_centavos: 10000, valor_reposicao_centavos: 150000, diaria_atraso_centavos: 2000, exige_video: false,
      aceite_locatario_em: '2027-01-01T10:00:00Z', aceite_locador_em: '2027-01-02T10:00:00Z', anexo_identificacao: null,
    }],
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
        if (tabela === 'estorno_automatico') mockOrdem.push('ler estorno_automatico');
        const linhas = mockTabelas[tabela] ?? [];
        return Promise.resolve({ data: unico ? linhas[0] ?? null : linhas, error: null }).then(ok, ko);
      };
      return c;
    },
    rpc: () => Promise.resolve({ data: null, error: null }),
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
  buscarMinhaContaRecebedor: () =>
    Promise.resolve({ conectada: true, gateway: 'mercadopago', status: 'ativa', resumo: {}, expira_em: null }),
  solicitarEstornoMercadoPago: () => {
    mockOrdem.push('pedir estorno');
    mockEstorno.antes?.();
    return Promise.resolve(mockEstorno.resposta);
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
jest.mock('../../components/RegistroProvas', () => ({
  __esModule: true,
  default: () => <div role="dialog" aria-label="Registro de provas" />,
}));

import Chat from '../Chat';
import { MENSAGEM_DESISTENCIA_EM_ABERTO } from '../../lib/reclamacoes';

/** Estorno automático da desistência do aluguel 40 que falhou na conta do locador. */
const estornoQueFalhou = {
  id: 71, idsolicitacao: 40, mp_payment_id: '456', origem: 'desistencia', status: 'falhou', tentativas: 1,
  prazo_em: '2027-01-08T10:00:00Z', por_fora_disponivel: true, por_fora_oferecido_em: null,
  recebido_confirmado_em: null, recebimento_negado_em: null, quitado_em: null,
  criado_em: '2027-01-05T10:00:00Z', valor_centavos: 10000,
};
const ERRO_ESTORNO = 'O estorno falhou na conta do locador. O locador foi avisado e tem 72 h para resolver.';
const vezesQueLeuEstornos = () => mockOrdem.filter((o) => o === 'ler estorno_automatico').length;

async function abrirConversa(locataria = false) {
  const tela = render(<Chat onGoBack={jest.fn()} onGoToPerfil={jest.fn()} onGoToMyAnnouncements={jest.fn()} />);
  if (locataria) fireEvent.click(screen.getByRole('button', { name: /Minhas Requisições/ }));
  fireEvent.click(await screen.findByText('Bruno Lima'));
  return tela.unmount;
}

// RF051 e RF052 — Estorno da desistência que falha: o Chat relê os estornos
describe('Chat: estorno da desistência que falha (RF051, RF052)', () => {
  test('[AUT-251] o estorno da desistência falha: quem cancelou e a outra parte veem o estorno em aberto e a entrega e o recebimento não começam', async () => {
    // Quem cancela (a locadora): a falha relê o Chat e os estornos do aluguel.
    mockCenario();
    const sair = await abrirConversa();
    const entrega = await screen.findByRole('button', { name: /Registrar provas da entrega/ });
    await waitFor(() => expect(vezesQueLeuEstornos()).toBeGreaterThan(0));
    expect(entrega).toBeEnabled();

    mockEstorno.antes = () => { mockTabelas.estorno_automatico = [estornoQueFalhou]; };
    mockEstorno.resposta = { data: null, error: ERRO_ESTORNO, codigo: 'estorno_bloqueado_moderacao' };
    fireEvent.click(screen.getByRole('button', { name: /Cancelar e Estornar/ }));

    expect(await screen.findByText(ERRO_ESTORNO)).toBeInTheDocument();
    expect(await screen.findByText('Estorno automático: Desistência antes da entrega')).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole('button', { name: /Registrar provas da entrega/ })).toBeDisabled());
    expect(screen.getByText(MENSAGEM_DESISTENCIA_EM_ABERTO)).toBeInTheDocument();
    expect(mockOrdem).toContain('pedir estorno');
    // O pedido não foi cancelado pelo app.
    expect(mockOrdem.some((o) => o.startsWith('update'))).toBe(false);
    sair();

    // A outra parte (o locador, quando quem alugou desiste): o aviso
    // estorno_automatico_falhou chega em tempo real e relê os estornos.
    mockCenario();
    const sairOutra = await abrirConversa();
    const entregaOutra = await screen.findByRole('button', { name: /Registrar provas da entrega/ });
    await waitFor(() => expect(vezesQueLeuEstornos()).toBeGreaterThan(0));
    expect(entregaOutra).toBeEnabled();
    mockTabelas.estorno_automatico = [estornoQueFalhou];
    const leiturasAntes = vezesQueLeuEstornos();
    await act(async () => {
      (mockOuvintes['notificacoes_app:INSERT'] ?? []).forEach((ao) =>
        ao({ new: { id: 900, idusuario: 2, idsolicitacao: 40, tipo: 'estorno_automatico_falhou', titulo: 'Estorno não saiu' } })
      );
    });
    await waitFor(() => expect(screen.getByRole('button', { name: /Registrar provas da entrega/ })).toBeDisabled());
    expect(vezesQueLeuEstornos()).toBeGreaterThan(leiturasAntes);
    expect(screen.getByText(MENSAGEM_DESISTENCIA_EM_ABERTO)).toBeInTheDocument();
    // Aviso de outra pessoa não relê nada.
    const leiturasDepois = vezesQueLeuEstornos();
    await act(async () => {
      (mockOuvintes['notificacoes_app:INSERT'] ?? []).forEach((ao) =>
        ao({ new: { id: 901, idusuario: 7, idsolicitacao: 40, tipo: 'estorno_automatico_falhou' } })
      );
    });
    expect(vezesQueLeuEstornos()).toBe(leiturasDepois);
    sairOutra();

    // Quem alugou, quando o locador desiste: sem aviso para ela, os estornos
    // são relidos ao voltar para o app, e "Confirmar Recebimento" não começa.
    mockCenario({ locataria: true });
    await abrirConversa(true);
    const recebimento = await screen.findByRole('button', { name: /Confirmar Recebimento/ });
    await waitFor(() => expect(vezesQueLeuEstornos()).toBeGreaterThan(0));
    expect(recebimento).toBeEnabled();
    mockTabelas.estorno_automatico = [estornoQueFalhou];
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'visible' });
    await act(async () => {
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await waitFor(() => expect(screen.getByRole('button', { name: /Confirmar Recebimento/ })).toBeDisabled());
    expect(screen.getByText(MENSAGEM_DESISTENCIA_EM_ABERTO)).toBeInTheDocument();
  });
});
