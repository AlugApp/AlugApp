import { supabase } from '../supabaseClient';
import { RODAPE_REPUTACAO, buscarReputacao, linhasReputacao } from '../reputacao';

jest.mock('../supabaseClient', () => ({ supabase: { rpc: jest.fn() } }));

const rpc = supabase.rpc as jest.Mock;

const rep = (alugueisRealizados: number, acordosDescumpridos: number, acordosQuitadosDepois: number, cpfInformado: boolean) => ({
  alugueisRealizados,
  acordosDescumpridos,
  acordosQuitadosDepois,
  cpfInformado,
});

// RF054 — Reputação factual
describe('Reputação factual (RF054)', () => {
  beforeEach(() => jest.clearAllMocks());

  test('[AUT-233] buscarReputacao chama reputacao_factual e converte os campos', async () => {
    rpc.mockResolvedValueOnce({
      data: { alugueis_realizados: 4, acordos_descumpridos: 1, acordos_quitados_depois: 1, cpf_informado: true },
      error: null,
    });
    await expect(buscarReputacao(5)).resolves.toEqual(rep(4, 1, 1, true));
    expect(rpc).toHaveBeenCalledWith('reputacao_factual', { p_idusuario: 5 });

    rpc.mockResolvedValueOnce({ data: null, error: { message: 'permission denied for function reputacao_factual' } });
    await expect(buscarReputacao(5)).resolves.toBeNull();

    // Conta inexistente ou anonimizada: o banco devolve nulo.
    rpc.mockResolvedValueOnce({ data: null, error: null });
    await expect(buscarReputacao(5)).resolves.toBeNull();

    rpc.mockRejectedValueOnce(new Error('sem rede'));
    await expect(buscarReputacao(5)).resolves.toBeNull();
  });

  test('[AUT-234] frases fixas do selo', () => {
    expect(linhasReputacao(rep(0, 0, 0, false))).toEqual(['Nenhum aluguel realizado ainda', 'CPF não informado']);
    expect(linhasReputacao(rep(1, 0, 0, true))).toEqual(['1 aluguel realizado', 'Nenhum acordo descumprido', 'CPF informado']);
    expect(linhasReputacao(rep(4, 1, 1, true))).toEqual([
      '4 aluguéis realizados',
      '1 acordo não cumprido no prazo (quitado depois)',
      'CPF informado',
    ]);
    expect(linhasReputacao(rep(4, 1, 0, true))).toContain('1 acordo não cumprido no prazo');
    expect(linhasReputacao(rep(6, 3, 1, true))).toContain('3 acordos não cumpridos no prazo (1 quitado depois)');
    expect(linhasReputacao(rep(6, 3, 2, true))).toContain('3 acordos não cumpridos no prazo (2 quitados depois)');
    expect(linhasReputacao(rep(6, 2, 0, true))).toContain('2 acordos não cumpridos no prazo');
    // Acordo descumprido sem aluguel realizado (o locatário reclamou antes de receber).
    expect(linhasReputacao(rep(0, 1, 0, true))).toEqual([
      'Nenhum aluguel realizado ainda',
      '1 acordo não cumprido no prazo',
      'CPF informado',
    ]);
    expect(RODAPE_REPUTACAO).toBe(
      'Fatos registrados no AlugApp. O AlugApp confere só os dígitos do CPF e não garante nenhum usuário.'
    );
  });
});
