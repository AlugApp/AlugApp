import { supabase } from '../supabaseClient';
import {
  anuncioTemAluguelEmAberto,
  excluirAnuncio,
  MENSAGEM_ANUNCIO_EM_USO,
} from '../anuncios';

// O Jest eleva o jest.mock para antes dos imports.
jest.mock('../supabaseClient', () => ({
  supabase: { from: jest.fn() },
}));

const montarConsulta = (resultado: any) => {
  const consulta: any = {};
  ['select', 'update', 'delete', 'eq', 'in', 'limit'].forEach((m) => {
    consulta[m] = jest.fn(() => consulta);
  });
  consulta.then = (ok: any, erro: any) => Promise.resolve(resultado).then(ok, erro);
  return consulta;
};

// RF021 — excluir anúncio sem apagar o histórico de aluguéis
describe('Exclusão lógica de anúncio (RF021)', () => {
  beforeEach(() => jest.clearAllMocks());

  test('[AUT-081] excluir marca excluido_em no anúncio do próprio locador e não apaga solicitações, chat nem fotos', async () => {
    const consulta = montarConsulta({ data: [{ iditem: 7 }], error: null });
    (supabase.from as jest.Mock).mockReturnValue(consulta);

    await expect(excluirAnuncio(7, 'uuid-locador')).resolves.toEqual({ ok: true });

    const tabelas = (supabase.from as jest.Mock).mock.calls.map(([t]) => t);
    expect(tabelas).toEqual(['item']);
    expect(consulta.delete).not.toHaveBeenCalled();
    expect(consulta.update).toHaveBeenCalledWith({ excluido_em: expect.any(String) });
    expect(consulta.eq).toHaveBeenCalledWith('iditem', 7);
    expect(consulta.eq).toHaveBeenCalledWith('idlocador', 'uuid-locador');
  });

  test('[AUT-082] bloqueia a exclusão com pedido pendente ou aluguel em andamento e avisa quando o anúncio não é do usuário', async () => {
    const emAberto = montarConsulta({ data: [{ idsolicitacao: 3 }], error: null });
    (supabase.from as jest.Mock).mockReturnValueOnce(emAberto);
    await expect(anuncioTemAluguelEmAberto(7)).resolves.toBe(true);
    expect(emAberto.in).toHaveBeenCalledWith('status', expect.arrayContaining(['pendente', 'em_andamento', 'aguardando_devolucao']));

    (supabase.from as jest.Mock).mockReturnValueOnce(montarConsulta({ data: [], error: null }));
    await expect(anuncioTemAluguelEmAberto(8)).resolves.toBe(false);

    // Pedido feito entre a checagem da tela e a exclusão: o trigger do banco recusa.
    (supabase.from as jest.Mock).mockReturnValueOnce(montarConsulta({
      data: null,
      error: { message: 'Não é possível excluir um anúncio com solicitações ou aluguéis ativos' },
    }));
    await expect(excluirAnuncio(7, 'uuid-locador')).resolves.toEqual({ ok: false, mensagem: MENSAGEM_ANUNCIO_EM_USO });

    // RLS: o update de anúncio de outra pessoa não altera nenhuma linha.
    (supabase.from as jest.Mock).mockReturnValueOnce(montarConsulta({ data: [], error: null }));
    await expect(excluirAnuncio(9, 'uuid-locador')).resolves.toEqual({
      ok: false,
      mensagem: 'Você não tem permissão para excluir este anúncio.',
    });
  });
});
