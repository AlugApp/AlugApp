import { supabase } from '../supabaseClient';
import { anuncioAceitaPedidos, buscarMinhaRestricao, pedidoPodeSerAceito } from '../restricao';

// O Jest eleva o jest.mock para antes dos imports.
jest.mock('../supabaseClient', () => ({
  supabase: { rpc: jest.fn() },
}));

const rpc = supabase.rpc as jest.Mock;

// RF052 — Restrição da conta por acordo descumprido
describe('Restrição da conta (RF052)', () => {
  beforeEach(() => jest.clearAllMocks());

  test('[AUT-212] lê a restrição e se o anúncio aceita pedidos pelas RPCs', async () => {
    rpc.mockResolvedValueOnce({
      data: {
        restrito: true,
        desde: '2026-12-09T12:00:00+00:00',
        reclamacoes: [4],
        estornos: [9],
        alugueis: [40, 41],
      },
      error: null,
    });
    await expect(buscarMinhaRestricao()).resolves.toEqual({
      restrito: true,
      desde: '2026-12-09T12:00:00+00:00',
      reclamacoes: [4],
      estornos: [9],
      alugueis: [40, 41],
    });
    expect(rpc).toHaveBeenLastCalledWith('minha_restricao');

    rpc.mockResolvedValueOnce({ data: false, error: null });
    await expect(anuncioAceitaPedidos(7)).resolves.toBe(false);
    expect(rpc).toHaveBeenLastCalledWith('anuncio_aceita_pedidos', { p_iditem: 7 });

    rpc.mockResolvedValueOnce({ data: true, error: null });
    await expect(anuncioAceitaPedidos(7)).resolves.toBe(true);

    // Pedido de quem ficou restrito: o locador não aceita (sem saber o motivo).
    rpc.mockResolvedValueOnce({ data: false, error: null });
    await expect(pedidoPodeSerAceito(30)).resolves.toBe(false);
    expect(rpc).toHaveBeenLastCalledWith('pedido_pode_ser_aceito', { p_idsolicitacao: 30 });
    rpc.mockResolvedValueOnce({ data: true, error: null });
    await expect(pedidoPodeSerAceito(30)).resolves.toBe(true);

    // Erro da RPC não quebra a tela: conta livre e anúncio aberto (o servidor
    // continua recusando o que não pode).
    rpc.mockResolvedValueOnce({ data: null, error: { message: 'Failed to fetch' } });
    await expect(buscarMinhaRestricao()).resolves.toEqual({
      restrito: false,
      desde: null,
      reclamacoes: [],
      estornos: [],
      alugueis: [],
    });
    rpc.mockResolvedValueOnce({ data: null, error: { message: 'Failed to fetch' } });
    await expect(anuncioAceitaPedidos(7)).resolves.toBe(true);
    rpc.mockRejectedValueOnce(new Error('rede'));
    await expect(buscarMinhaRestricao()).resolves.toMatchObject({ restrito: false });
    rpc.mockRejectedValueOnce(new Error('rede'));
    await expect(anuncioAceitaPedidos(7)).resolves.toBe(true);
    // Sem sessão (RPC só para authenticated) ou sem rede: o servidor decide no aceite.
    rpc.mockResolvedValueOnce({ data: null, error: { message: 'permission denied for function pedido_pode_ser_aceito' } });
    await expect(pedidoPodeSerAceito(30)).resolves.toBe(true);
    rpc.mockRejectedValueOnce(new Error('rede'));
    await expect(pedidoPodeSerAceito(30)).resolves.toBe(true);
  });
});
