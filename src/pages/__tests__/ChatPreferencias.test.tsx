import React from 'react';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';

(Element.prototype as any).scrollIntoView = () => undefined;

const mockGravacoes: any[] = [];
const mockTabelas: Record<string, any[]> = {
  solicitacao_aluguel: [
    { idsolicitacao: 30, iditem: 9, idlocador: 2, idlocatario: 5, status: 'concluido', data_inicio_prevista: '2026-11-01', data_fim_prevista: '2026-11-03', valor_total_previsto: 50, eh_moderacao: false },
  ],
  conversa_item: [],
  item: [{ iditem: 9, nome: 'Furadeira' }],
  perfil_publico: [{ id: 5, auth_id: 'uuid-bruno', fullName: 'Bruno Lima', avatar_url: null, membro_desde: '2026-03-01' }],
  fotoitem: [],
  avaliacao: [],
  mensagem: [{ idmensagem: 1, idsolicitacao: 30, idremetente: 5, conteudo: 'Obrigado!', criado_em: '2026-11-03T10:00:00Z' }],
  mensagem_conversa: [],
  mensagem_moderacao: [],
  conversa_preferencia: [],
};

jest.mock('../../lib/supabaseClient', () => ({
  supabase: {
    from: (tabela: string) => {
      const c: any = {};
      let gravado: any = null;
      let unico = false;
      ['select', 'or', 'order', 'in', 'eq', 'is', 'gt', 'limit', 'single'].forEach((m) => { c[m] = () => c; });
      c.maybeSingle = () => { unico = true; return c; };
      c.upsert = (linha: any) => {
        mockGravacoes.push(linha);
        gravado = {
          idoutro: linha.idoutro, oculta: !!linha.oculta, silenciada: !!linha.silenciada,
          apagada_em: linha.oculta ? '2026-12-05T12:00:00Z' : null, ultima_solicitacao: linha.oculta ? 30 : null, ultima_conversa: null,
        };
        return c;
      };
      c.then = (ok: any, ko: any) => {
        const linhas = mockTabelas[tabela] ?? [];
        const data = gravado ?? (unico ? linhas[0] ?? null : linhas);
        return Promise.resolve({ data, error: null }).then(ok, ko);
      };
      return c;
    },
    rpc: () => Promise.resolve({ data: null, error: null }),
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
import { confirmar } from '../../lib/dialogo';
import { tratarVoltar } from '../../lib/voltar';

// RF044 e RF045 — Menu da conversa (issue #199) e perfil público (issue #200)
describe('Chat: menu da conversa (#199)', () => {
  test('[AUT-122] silenciar marca a conversa e apagar tira da lista sem apagar mensagens', async () => {
    // O CRA limpa a implementação dos mocks antes de cada teste.
    (confirmar as jest.Mock).mockResolvedValue(true);
    render(<Chat onGoBack={jest.fn()} onGoToPerfil={jest.fn()} onGoToMyAnnouncements={jest.fn()} />);

    fireEvent.click(await screen.findByText('Bruno Lima'));
    await screen.findByText('Obrigado!');

    fireEvent.click(screen.getByRole('button', { name: 'Opções da conversa' }));
    fireEvent.click(within(screen.getByRole('menu')).getByRole('menuitem', { name: /Silenciar conversa/ }));
    expect(await screen.findByLabelText('Conversa silenciada')).toBeInTheDocument();
    expect(mockGravacoes[0]).toEqual({ idusuario: 2, idoutro: 5, silenciada: true });

    fireEvent.click(screen.getByRole('button', { name: 'Opções da conversa' }));
    fireEvent.click(within(screen.getByRole('menu')).getByRole('menuitem', { name: /Apagar conversa/ }));
    await waitFor(() => expect(confirmar).toHaveBeenCalledWith(expect.objectContaining({ titulo: 'Apagar esta conversa?' })));
    await waitFor(() => expect(screen.queryByText('Bruno Lima')).toBeNull());
    expect(mockGravacoes[1]).toEqual({ idusuario: 2, idoutro: 5, oculta: true });
    expect(screen.getByText('Nenhum pedido recebido ainda.')).toBeInTheDocument();
  });

  test('[AUT-126] tocar na foto ou no nome no topo da conversa abre o perfil e o voltar mantém a conversa', async () => {
    mockTabelas.conversa_preferencia = [];
    render(<Chat onGoBack={jest.fn()} onGoToPerfil={jest.fn()} onGoToMyAnnouncements={jest.fn()} onOpenItem={jest.fn()} />);
    fireEvent.click(await screen.findByText('Bruno Lima'));
    await screen.findByText('Obrigado!');

    fireEvent.click(screen.getByRole('button', { name: /^Ver perfil de Bruno Lima/ }));
    const perfil = await screen.findByRole('dialog', { name: 'Perfil de Bruno Lima' });
    expect(within(perfil).getByText(/No AlugApp desde março de 2026/)).toBeInTheDocument();

    fireEvent.click(within(perfil).getByRole('button', { name: 'Voltar' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByText('Obrigado!')).toBeInTheDocument();
  });

  // A11 da varredura do front-end (lote 3): botão voltar do Android e do navegador
  test('[AUT-321] o botão voltar fecha o perfil aberto na conversa, depois a conversa, e volta para a lista', async () => {
    mockTabelas.conversa_preferencia = [];
    render(<Chat onGoBack={jest.fn()} onGoToPerfil={jest.fn()} onGoToMyAnnouncements={jest.fn()} onOpenItem={jest.fn()} />);
    fireEvent.click(await screen.findByText('Bruno Lima'));
    await screen.findByText('Obrigado!');
    fireEvent.click(screen.getByRole('button', { name: /^Ver perfil de Bruno Lima/ }));
    await screen.findByRole('dialog', { name: 'Perfil de Bruno Lima' });

    act(() => {
      expect(tratarVoltar()).toBe(true);
    });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByText('Obrigado!')).toBeInTheDocument();

    act(() => {
      expect(tratarVoltar()).toBe(true);
    });
    expect(screen.queryByText('Obrigado!')).toBeNull();
    expect(screen.getByRole('heading', { name: 'Chat' })).toBeInTheDocument();
    expect(screen.getByText('Bruno Lima')).toBeInTheDocument();

    // Na lista, o Chat não segura o voltar: ele vai para a tela anterior do App.
    act(() => {
      expect(tratarVoltar()).toBe(false);
    });
  });
});
