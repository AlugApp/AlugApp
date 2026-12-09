import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';

(Element.prototype as any).scrollIntoView = () => undefined;

const HASH = 'b'.repeat(64);
const mockOrdem: string[] = [];
const mockTabelas: Record<string, any[]> = {};

/** Aluguel 40 pago, Ana (id 2, quem usa o app) é a locadora e Bruno (id 5) quem alugou. */
function mockCenario({ versao = 2 as number | null, exigeVideo = true } = {}) {
  mockOrdem.length = 0;
  Object.assign(mockTabelas, {
    solicitacao_aluguel: [
      {
        idsolicitacao: 40, iditem: 9, idlocador: 2, idlocatario: 5, status: 'aprovado',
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
