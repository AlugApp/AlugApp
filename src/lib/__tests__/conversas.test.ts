import { supabase } from '../supabaseClient';
import { ordenarMensagensCronologicamente } from '../chatMensagens';
import { abrirConversaItem, agruparPorPessoa, ConversaItem, destinoDaMensagem } from '../conversas';

// O Jest eleva o jest.mock para antes dos imports.
jest.mock('../supabaseClient', () => ({
  supabase: { rpc: jest.fn() },
}));

const conversa = (extra: Partial<ConversaItem>): ConversaItem => ({
  idconversa: 1,
  iditem: 10,
  idinteressado: 2,
  idlocador: 1,
  criado_em: '2026-12-04T12:00:00.000Z',
  encerrada_em: null,
  ...extra,
});

const sol = (idsolicitacao: number, status: string, idlocador = 1, idlocatario = 2) => ({
  idsolicitacao,
  status,
  idlocador,
  idlocatario,
});

// RF028 — chat entre anunciante e interessado antes do aluguel (issue #184)
describe('Conversa antes do aluguel (#184)', () => {
  beforeEach(() => jest.clearAllMocks());

  test('[AUT-085] a mensagem vai para o aluguel em andamento; sem ele, para a conversa aberta; fechada a conversa, o chat bloqueia', () => {
    const aberta = conversa({ idconversa: 5 });
    const fechada = conversa({ idconversa: 4, encerrada_em: '2026-12-05T10:00:00.000Z' });

    expect(destinoDaMensagem([sol(7, 'concluido'), sol(9, 'pendente')], [aberta])).toEqual({
      tipo: 'aluguel',
      idsolicitacao: 9,
    });
    expect(destinoDaMensagem([sol(7, 'concluido'), sol(8, 'rejeitado')], [fechada, aberta])).toEqual({
      tipo: 'conversa',
      idconversa: 5,
    });
    expect(destinoDaMensagem([], [aberta])).toEqual({ tipo: 'conversa', idconversa: 5 });
    expect(destinoDaMensagem([sol(7, 'concluido')], [fechada])).toBeNull();
    expect(destinoDaMensagem([], [])).toBeNull();
  });

  test('[AUT-086] agrupa aluguéis e conversas por pessoa em cada aba, com perguntas novas no topo', () => {
    const solicitacoes = [sol(30, 'pendente', 1, 2), sol(31, 'concluido', 1, 3), sol(40, 'pendente', 9, 1)];
    const conversas = [
      conversa({ idconversa: 1, idinteressado: 2, idlocador: 1, criado_em: '2026-12-01T10:00:00.000Z' }),
      conversa({ idconversa: 2, idinteressado: 4, idlocador: 1, criado_em: '2026-12-02T10:00:00.000Z' }),
      conversa({ idconversa: 3, idinteressado: 5, idlocador: 1, criado_em: '2026-12-03T10:00:00.000Z' }),
      conversa({ idconversa: 6, idinteressado: 1, idlocador: 8, criado_em: '2026-12-04T10:00:00.000Z' }),
    ];

    const pedidos = agruparPorPessoa(solicitacoes, conversas, 1, 'locador');
    expect(pedidos.map((g) => g.otherId)).toEqual([5, 4, 3, 2]);
    expect(pedidos.find((g) => g.otherId === 2)).toMatchObject({
      solicitacoes: [expect.objectContaining({ idsolicitacao: 30 })],
      conversas: [expect.objectContaining({ idconversa: 1 })],
    });

    const requisicoes = agruparPorPessoa(solicitacoes, conversas, 1, 'locatario');
    expect(requisicoes.map((g) => g.otherId)).toEqual([8, 9]);
    expect(requisicoes[0].solicitacoes).toHaveLength(0);
    expect(requisicoes[0].conversas[0].idconversa).toBe(6);
  });

  test('[AUT-087] abre a conversa pela RPC do banco e mostra o motivo quando ela recusa', async () => {
    (supabase.rpc as jest.Mock).mockResolvedValueOnce({ data: 12, error: null });
    await expect(abrirConversaItem(10)).resolves.toEqual({ ok: true, idconversa: 12 });
    expect(supabase.rpc).toHaveBeenCalledWith('abrir_conversa_item', { p_iditem: 10 });

    (supabase.rpc as jest.Mock).mockResolvedValueOnce({ data: null, error: { message: 'Este anúncio é seu' } });
    await expect(abrirConversaItem(10)).resolves.toEqual({ ok: false, mensagem: 'Este anúncio é seu' });

    (supabase.rpc as jest.Mock).mockResolvedValueOnce({ data: null, error: null });
    await expect(abrirConversaItem(10)).resolves.toEqual({ ok: false, mensagem: 'Não foi possível abrir a conversa.' });
  });

  test('[AUT-088] mensagens do aluguel e da conversa com o mesmo id não se perdem ao juntar as duas tabelas', () => {
    const juntas = ordenarMensagensCronologicamente([
      { idmensagem: 3, idsolicitacao: 9, idremetente: 1, conteudo: 'Pedido enviado', criado_em: '2026-12-04T12:05:00.000Z' },
      { idmensagem: 3, idconversa: 5, idremetente: 2, conteudo: 'Tem bateria extra?', criado_em: '2026-12-04T12:00:00.000Z' },
      { idmensagem: 3, idconversa: 5, idremetente: 2, conteudo: 'Tem bateria extra?', criado_em: '2026-12-04T12:00:00.000Z' },
    ]);
    expect(juntas.map((m) => m.conteudo)).toEqual(['Tem bateria extra?', 'Pedido enviado']);
  });
});
