import { supabase } from '../supabaseClient';
import { aceitarTermos, precisaAceitarTermos, VERSAO_TERMOS } from '../termos';

// O Jest eleva o jest.mock para antes dos imports.
jest.mock('../supabaseClient', () => ({
  supabase: { rpc: jest.fn() },
}));

const rpc = supabase.rpc as jest.Mock;

// RF047 — Termos de Uso versionados com aceite obrigatório
describe('Termos de Uso (RF047)', () => {
  beforeEach(() => jest.clearAllMocks());

  test('[AUT-150] precisa aceitar quando a versão aceita é outra ou não existe', () => {
    // Sem perfil quem decide é a tela de completar o perfil.
    expect(precisaAceitarTermos(null)).toBe(false);
    expect(precisaAceitarTermos({ aceite_termos_versao: null })).toBe(true);
    // Banco ainda sem a migração 20261215: a coluna não vem no perfil.
    expect(precisaAceitarTermos({})).toBe(false);
    expect(precisaAceitarTermos({ aceite_termos_versao: '2026-11-v0' })).toBe(true);
    expect(precisaAceitarTermos({ aceite_termos_versao: VERSAO_TERMOS })).toBe(false);
  });

  test('[AUT-151] aceitarTermos chama a RPC com a versão vigente e traduz erro', async () => {
    rpc.mockResolvedValueOnce({ data: '2026-12-08T12:00:00Z', error: null });
    await expect(aceitarTermos()).resolves.toEqual({ ok: true });
    expect(rpc).toHaveBeenCalledWith('aceitar_termos', { p_versao: VERSAO_TERMOS });

    rpc.mockResolvedValueOnce({ data: null, error: { message: 'x' } });
    await expect(aceitarTermos()).resolves.toEqual({
      ok: false,
      erro: 'Não foi possível registrar o aceite. Tente novamente.',
    });
  });

  test("[AUT-199] VERSAO_TERMOS é posterior à '2026-12-v1' e quem aceitou a v1 aceita de novo", () => {
    // Termos v2 (Entrega 2) trouxeram "Provas do aluguel"; a versão vigente é conferida no AUT-232.
    expect(VERSAO_TERMOS > '2026-12-v1').toBe(true);
    expect(precisaAceitarTermos({ aceite_termos_versao: '2026-12-v1' })).toBe(true);
  });

  test("[AUT-232] VERSAO_TERMOS é posterior à '2026-12-v2' e quem aceitou a v2 aceita de novo", () => {
    // Termos v3 (Entrega 3) trouxeram reclamação, acordo, restrição e dossiê; a versão vigente é conferida no AUT-242.
    expect(VERSAO_TERMOS > '2026-12-v2').toBe(true);
    expect(precisaAceitarTermos({ aceite_termos_versao: '2026-12-v2' })).toBe(true);
  });

  test("[AUT-242] VERSAO_TERMOS é '2026-12-v4' e quem aceitou a v3 aceita de novo", () => {
    // Termos v4 (Entrega 4): reputação, avaliações e denúncias. Igual a termos_versao_vigente() da 20270101.
    expect(VERSAO_TERMOS).toBe('2026-12-v4');
    expect(precisaAceitarTermos({ aceite_termos_versao: '2026-12-v3' })).toBe(true);
    expect(precisaAceitarTermos({ aceite_termos_versao: '2026-12-v4' })).toBe(false);
  });
});
