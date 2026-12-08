import { supabase } from '../supabaseClient';
import { MOTIVOS_DENUNCIA, denunciarAvaliacao } from '../avaliacoes';

// O Jest eleva o jest.mock para antes dos imports.
jest.mock('../supabaseClient', () => ({
  supabase: { rpc: jest.fn() },
}));

const rpc = supabase.rpc as jest.Mock;

// RF055 — Denúncia de avaliação
describe('Denúncia de avaliação (RF055)', () => {
  beforeEach(() => jest.clearAllMocks());

  test('[AUT-237] denunciarAvaliacao chama a RPC e devolve a mensagem do banco', async () => {
    rpc.mockResolvedValueOnce({ data: 31, error: null });
    await expect(denunciarAvaliacao(8, 'ofensiva')).resolves.toEqual({
      ok: true,
      mensagem: 'Denúncia enviada. A equipe do AlugApp vai analisar.',
    });
    expect(rpc).toHaveBeenCalledWith('denunciar_avaliacao', {
      p_idavaliacao: 8,
      p_motivo: 'ofensiva',
      p_detalhe: null,
    });

    rpc.mockResolvedValueOnce({ data: 32, error: null });
    await denunciarAvaliacao(8, 'outro', '  Expõe o endereço  ');
    expect(rpc).toHaveBeenLastCalledWith('denunciar_avaliacao', {
      p_idavaliacao: 8,
      p_motivo: 'outro',
      p_detalhe: 'Expõe o endereço',
    });

    rpc.mockResolvedValueOnce({ data: null, error: { message: 'Você já denunciou esta avaliação.' } });
    await expect(denunciarAvaliacao(8, 'falsa')).resolves.toEqual({
      ok: false,
      mensagem: 'Você já denunciou esta avaliação.',
    });

    expect(MOTIVOS_DENUNCIA).toEqual([
      { id: 'ofensiva', rotulo: 'Ofensiva ou discriminatória' },
      { id: 'falsa', rotulo: 'Fala de algo que não aconteceu' },
      { id: 'dados_pessoais', rotulo: 'Expõe dados pessoais' },
      { id: 'outro', rotulo: 'Outro motivo' },
    ]);
  });
});
