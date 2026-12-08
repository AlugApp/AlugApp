import { supabase } from '../supabaseClient';
import {
  aceitarContrato,
  buscarPreviaContrato,
  mensagemErroContrato,
} from '../contrato';

// O Jest eleva o jest.mock para antes dos imports.
jest.mock('../supabaseClient', () => ({
  supabase: { rpc: jest.fn() },
}));

const rpc = supabase.rpc as jest.Mock;

const SEM_REPOSICAO = 'Este anúncio ainda não tem valor de reposição. O locador precisa completar o anúncio.';
const ERRO_ABRIR = 'Não foi possível abrir o contrato. Tente novamente.';

// RF049 — Contrato de aluguel aceito pelas duas partes
describe('Contrato do aluguel no app (RF049)', () => {
  beforeEach(() => jest.clearAllMocks());

  test('[AUT-157] buscarPreviaContrato devolve texto e hash da RPC previa_contrato', async () => {
    rpc.mockResolvedValueOnce({ data: { texto: 'T', hash: 'h', versao: 'v1' }, error: null });

    await expect(buscarPreviaContrato(7, '2027-01-10', '2027-01-12')).resolves.toEqual({
      ok: true,
      previa: { texto: 'T', hash: 'h', versao: 'v1' },
    });
    expect(rpc).toHaveBeenCalledWith('previa_contrato', {
      p_iditem: 7,
      p_inicio: '2027-01-10',
      p_fim: '2027-01-12',
    });
  });

  test('[AUT-158] prévia recusada por falta de valor de reposição devolve a mensagem do servidor', async () => {
    rpc.mockResolvedValueOnce({ data: null, error: { message: SEM_REPOSICAO } });
    await expect(buscarPreviaContrato(7, '2027-01-10', '2027-01-12')).resolves.toEqual({
      ok: false,
      erro: SEM_REPOSICAO,
    });

    // Recusa desconhecida ou falha de rede: "não foi possível abrir", não "registrar".
    rpc.mockResolvedValueOnce({ data: null, error: { message: 'canceling statement due to statement timeout' } });
    await expect(buscarPreviaContrato(7, '2027-01-10', '2027-01-12')).resolves.toEqual({ ok: false, erro: ERRO_ABRIR });
    rpc.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    await expect(buscarPreviaContrato(7, '2027-01-10', '2027-01-12')).resolves.toEqual({ ok: false, erro: ERRO_ABRIR });
  });

  test('[AUT-159] aceitarContrato chama aceitar_contrato com id e hash', async () => {
    rpc.mockResolvedValueOnce({ data: null, error: null });
    await expect(aceitarContrato(15, 'abc')).resolves.toEqual({ ok: true });
    expect(rpc).toHaveBeenCalledWith('aceitar_contrato', { p_idsolicitacao: 15, p_hash: 'abc' });

    rpc.mockResolvedValueOnce({ data: null, error: { message: 'O contrato mudou. Abra de novo e aceite.' } });
    await expect(aceitarContrato(15, 'velho')).resolves.toEqual({
      ok: false,
      erro: 'O contrato mudou. Abra de novo e aceite.',
    });
  });

  test('[AUT-160] mensagemErroContrato traduz hash divergente, app desatualizado e erro desconhecido', () => {
    expect(mensagemErroContrato('O contrato foi atualizado. Revise e aceite de novo.'))
      .toBe('O contrato foi atualizado. Revise e aceite de novo.');
    // O PostgREST pode trazer prefixo ou contexto junto da mensagem.
    expect(mensagemErroContrato('ERROR: O contrato foi atualizado. Revise e aceite de novo. (SQLSTATE 22023)'))
      .toBe('O contrato foi atualizado. Revise e aceite de novo.');
    expect(mensagemErroContrato('Atualize o AlugApp para pedir este aluguel.'))
      .toBe('Atualize o AlugApp para pedir este aluguel.');
    expect(mensagemErroContrato('Locador ou locatário não encontrado.')).toBe('Locador ou locatário não encontrado.');
    expect(mensagemErroContrato('duplicate key value violates unique constraint'))
      .toBe('Não foi possível registrar o contrato. Tente novamente.');
    expect(mensagemErroContrato('')).toBe('Não foi possível registrar o contrato. Tente novamente.');
  });
});
