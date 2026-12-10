import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';

(Element.prototype as any).scrollIntoView = () => undefined;

const HASH = 'b'.repeat(64);
const mockOrdem: string[] = [];
const mockTabelas: Record<string, any[]> = {};

/**
 * Aluguel 40 pago, Ana (id 2, quem usa o app) é a locadora e Bruno (id 5) quem alugou.
 * Com locataria, os papéis se invertem e o aluguel está aguardando a entrega.
 */
function mockCenario({
  versao = 2 as number | null,
  exigeVideo = true,
  estornos = [] as any[],
  locataria = false,
} = {}) {
  mockOrdem.length = 0;
  Object.assign(mockTabelas, {
    estorno_automatico: estornos,
    solicitacao_aluguel: [
      {
        idsolicitacao: 40, iditem: 9,
        idlocador: locataria ? 5 : 2, idlocatario: locataria ? 2 : 5,
        status: locataria ? 'aguardando_entrega' : 'aprovado',
        data_inicio_prevista: '2027-01-10', data_fim_prevista: '2027-01-12', valor_total_previsto: 100,
        eh_moderacao: false, hash_contrato_visto: versao === null ? null : HASH,
      },
    ],
    contrato_aluguel: versao === null
      ? []
      : [{
          idsolicitacao: 40, texto: 'CONTRATO', hash_sha256: HASH, versao_modelo: `v${versao}`, versao_numero: versao,
          valor_reposicao_centavos: 150000, exige_video: exigeVideo,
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
        const linhas = mockTabelas[tabela] ?? [];
        return Promise.resolve({ data: unico ? linhas[0] ?? null : linhas, error: null }).then(ok, ko);
      };
      return c;
    },
    rpc: () => Promise.resolve({ data: null, error: null }),
    channel: () => { const ch: any = { on: () => ch, subscribe: () => ch }; return ch; },
    removeChannel: () => undefined,
  },
}));
jest.mock('../../lib/pagamentos', () => ({
  ...jest.requireActual('../../lib/pagamentos'),
  buscarMinhaContaRecebedor: () =>
    Promise.resolve({ conectada: true, gateway: 'mercadopago', status: 'ativa', resumo: {}, expira_em: null }),
}));
jest.mock('../../contexts/AuthContext', () => ({
  useAuth: () => ({ profile: { id: 2, fullName: 'Ana' }, isAdmin: false }),
}));
jest.mock('../../lib/dialogo', () => ({
  avisar: () => Promise.resolve(),
  confirmar: () => Promise.resolve(true),
}));
jest.mock('../../components/Cabecalho', () => () => null);
// O registro e a lista de provas têm os próprios testes: aqui só o que o Chat passa e recebe.
jest.mock('../../components/RegistroProvas', () => ({
  __esModule: true,
  default: ({ idsolicitacao, momento, autor, exigeVideo, onConcluido }: any) => (
    <div role="dialog" aria-label="Registro de provas">
      <p>{`provas ${idsolicitacao} ${momento} autor ${autor} vídeo ${exigeVideo ? 'sim' : 'não'}`}</p>
      <button type="button" onClick={onConcluido}>Provas registradas</button>
    </div>
  ),
}));
jest.mock('../../components/ListaProvas', () => ({
  __esModule: true,
  default: ({ idsolicitacao }: any) => <div role="dialog" aria-label="Lista de provas">{`lista ${idsolicitacao}`}</div>,
}));

import Chat from '../Chat';
import { MENSAGEM_DESISTENCIA_EM_ABERTO } from '../../lib/reclamacoes';

/** Estorno automático da desistência do aluguel 40. */
const estornoDesistencia = (status: string, quitado_em: string | null = null) => ({
  id: 70, idsolicitacao: 40, mp_payment_id: '123', origem: 'desistencia', status, tentativas: 1,
  prazo_em: null, por_fora_disponivel: true, por_fora_oferecido_em: null, recebido_confirmado_em: null,
  recebimento_negado_em: status === 'recebimento_negado' ? '2027-01-05T10:00:00Z' : null,
  quitado_em, criado_em: '2027-01-04T10:00:00Z', valor_centavos: 10000,
});

async function abrirConversa() {
  render(<Chat onGoBack={jest.fn()} onGoToPerfil={jest.fn()} onGoToMyAnnouncements={jest.fn()} />);
  fireEvent.click(await screen.findByText('Bruno Lima'));
}

// RF050 — Provas do aluguel (foto e vídeo com horário e integridade)
describe('Chat: provas da entrega por versão do contrato (RF050)', () => {
  test('[AUT-197] contrato v2: provas registradas mudam o status sem foto_antes_url; ver provas e prova extra no cartão', async () => {
    mockCenario();
    await abrirConversa();

    fireEvent.click(await screen.findByRole('button', { name: /Registrar provas da entrega/ }));
    expect(await screen.findByText('provas 40 entrega autor 2 vídeo sim')).toBeInTheDocument();
    expect(screen.queryByText('Estado do Item')).toBeNull();
    expect(mockOrdem.some((o) => o.startsWith('update'))).toBe(false);

    fireEvent.click(screen.getByRole('button', { name: 'Provas registradas' }));
    await waitFor(() => expect(mockOrdem).toContain('update solicitacao_aluguel {"status":"aguardando_entrega"}'));
    expect(mockOrdem.join(' ')).not.toContain('foto_antes_url');

    // Depois da mudança, o cartão segue com "Ver provas".
    fireEvent.click(await screen.findByRole('button', { name: /Ver provas/ }));
    expect(await screen.findByText('lista 40')).toBeInTheDocument();
  });

  test('[AUT-197] contrato v2: "Registrar prova extra" abre o registro no momento livre', async () => {
    mockCenario({ exigeVideo: false });
    await abrirConversa();

    fireEvent.click(await screen.findByRole('button', { name: /Registrar prova extra/ }));
    expect(await screen.findByText('provas 40 livre autor 2 vídeo não')).toBeInTheDocument();
  });

  test('[AUT-197] contrato v1 e pedido sem contrato: o modal de foto de sempre, sem provas novas', async () => {
    for (const versao of [1, null]) {
      mockCenario({ versao });
      const { unmount } = render(<Chat onGoBack={jest.fn()} onGoToPerfil={jest.fn()} onGoToMyAnnouncements={jest.fn()} />);
      fireEvent.click(await screen.findByText('Bruno Lima'));

      fireEvent.click(await screen.findByRole('button', { name: /Fotografar Estado do Item/ }));
      expect(await screen.findByText('Estado do Item')).toBeInTheDocument();
      expect(screen.queryByRole('dialog', { name: 'Registro de provas' })).toBeNull();
      expect(screen.queryByRole('button', { name: /Ver provas/ })).toBeNull();
      expect(screen.queryByRole('button', { name: /Registrar prova extra/ })).toBeNull();
      unmount();
    }
  });
});

// RF051 e RF052 — Desistência com o estorno em aberto: o aluguel não segue
describe('Chat: estorno da desistência em aberto (RF051, RF052)', () => {
  test('[AUT-249] com o estorno da desistência em aberto, a entrega e o recebimento não começam (aviso, botão desabilitado, nada gravado)', async () => {
    const casos: Array<[string, string | null, boolean]> = [
      ['pendente', null, true],
      ['falhou', null, true],
      ['recebimento_negado', null, true],
      ['descumprido', null, true],
      ['descumprido', '2027-01-06T10:00:00Z', false],
      ['feito', null, false],
    ];
    for (const [status, quitado, travado] of casos) {
      mockCenario({ estornos: [estornoDesistencia(status, quitado)] });
      const { unmount } = render(<Chat onGoBack={jest.fn()} onGoToPerfil={jest.fn()} onGoToMyAnnouncements={jest.fn()} />);
      fireEvent.click(await screen.findByText('Bruno Lima'));
      // O cartão do estorno aparece quando os estornos foram lidos.
      await screen.findByText('Estorno automático: Desistência antes da entrega');
      const entrega = await screen.findByRole('button', { name: /Registrar provas da entrega/ });
      if (travado) {
        await waitFor(() => expect(entrega).toBeDisabled());
        expect(screen.getByText(MENSAGEM_DESISTENCIA_EM_ABERTO)).toBeInTheDocument();
        fireEvent.click(entrega);
        expect(screen.queryByRole('dialog', { name: 'Registro de provas' })).toBeNull();
      } else {
        expect(entrega).toBeEnabled();
        expect(screen.queryByText(MENSAGEM_DESISTENCIA_EM_ABERTO)).toBeNull();
      }
      expect(mockOrdem.some((o) => o.startsWith('update'))).toBe(false);
      unmount();
    }

    // Locatária, aguardando a entrega: "Confirmar Recebimento" também não começa.
    mockCenario({ estornos: [estornoDesistencia('recebimento_negado')], locataria: true });
    render(<Chat onGoBack={jest.fn()} onGoToPerfil={jest.fn()} onGoToMyAnnouncements={jest.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: /Minhas Requisições/ }));
    fireEvent.click(await screen.findByText('Bruno Lima'));
    await screen.findByText('Estorno automático: Desistência antes da entrega');
    const recebimento = await screen.findByRole('button', { name: /Confirmar Recebimento/ });
    await waitFor(() => expect(recebimento).toBeDisabled());
    expect(screen.getByText(MENSAGEM_DESISTENCIA_EM_ABERTO)).toBeInTheDocument();
    fireEvent.click(recebimento);
    expect(screen.queryByRole('dialog', { name: 'Registro de provas' })).toBeNull();
    expect(mockOrdem.some((o) => o.startsWith('update'))).toBe(false);
  });
});
