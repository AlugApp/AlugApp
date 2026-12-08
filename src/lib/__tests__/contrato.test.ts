import { supabase } from '../supabaseClient';
import {
  aceitarContrato,
  buscarContrato,
  buscarPreviaContrato,
  mensagemErroContrato,
} from '../contrato';

// O Jest eleva o jest.mock para antes dos imports.
jest.mock('../supabaseClient', () => ({
  supabase: { rpc: jest.fn(), from: jest.fn() },
}));

const rpc = supabase.rpc as jest.Mock;
const from = supabase.from as jest.Mock;

const SEM_REPOSICAO = 'Este anúncio ainda não tem valor de reposição. O locador precisa completar o anúncio.';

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
    expect(mensagemErroContrato('duplicate key value violates unique constraint'))
      .toBe('Não foi possível registrar o contrato. Tente novamente.');
    expect(mensagemErroContrato('')).toBe('Não foi possível registrar o contrato. Tente novamente.');
  });

  test('[AUT-162] buscarContrato lê o contrato pelas colunas liberadas ao app, sem IP nem anexo completo', async () => {
    const linha = {
      idsolicitacao: 30,
      texto: 'CONTRATO',
      hash_sha256: 'a'.repeat(64),
      versao_modelo: 'v1',
      versao_numero: 1,
      valor_reposicao_centavos: 150000,
      aceite_locatario_em: '2027-01-01T10:00:00Z',
      aceite_locador_em: null,
      anexo_identificacao: null,
    };
    const consulta: any = {};
    consulta.select = jest.fn(() => consulta);
    consulta.eq = jest.fn(() => consulta);
    consulta.maybeSingle = jest.fn(() => Promise.resolve({ data: linha, error: null }));
    from.mockReturnValueOnce(consulta);

    await expect(buscarContrato(30)).resolves.toEqual(linha);
    expect(from).toHaveBeenCalledWith('contrato_aluguel');
    const colunas: string = consulta.select.mock.calls[0][0];
    expect(colunas).not.toContain('*');
    expect(colunas).not.toMatch(/_ip|anexo_completo/);
    expect(consulta.eq).toHaveBeenCalledWith('idsolicitacao', 30);

    // Sem contrato (pedido antigo) ou erro de leitura: null, e o app segue o fluxo antigo.
    const vazia: any = {};
    vazia.select = () => vazia;
    vazia.eq = () => vazia;
    vazia.maybeSingle = () => Promise.resolve({ data: null, error: { message: 'x' } });
    from.mockReturnValueOnce(vazia);
    await expect(buscarContrato(31)).resolves.toBeNull();
  });
});
