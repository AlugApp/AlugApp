import { supabase } from '../supabaseClient';
import { baixarDossie } from '../dossie';

// O Jest eleva o jest.mock para antes dos imports.
jest.mock('../supabaseClient', () => ({
  supabase: { functions: { invoke: jest.fn() } },
}));

const invoke = supabase.functions.invoke as jest.Mock;

// RF053 — Dossiê da reclamação sem acordo
describe('Dossiê no app (RF053)', () => {
  beforeEach(() => jest.clearAllMocks());

  test('baixarDossie devolve o PDF da Edge Function dossie-gerar, ou null se falhar', async () => {
    const pdf = new Blob(['%PDF-1.7'], { type: 'application/pdf' });
    invoke.mockResolvedValueOnce({ data: pdf, error: null });
    await expect(baixarDossie(5)).resolves.toBe(pdf);
    expect(invoke).toHaveBeenCalledWith('dossie-gerar', { body: { idreclamacao: 5 } });

    invoke.mockResolvedValueOnce({
      data: null,
      error: { message: 'Edge Function returned a non-2xx status code', context: { status: 403 } },
    });
    await expect(baixarDossie(5)).resolves.toBeNull();

    // Resposta que não é PDF (ex.: JSON de erro com status 200) não vira arquivo.
    invoke.mockResolvedValueOnce({ data: { error: 'x' }, error: null });
    await expect(baixarDossie(5)).resolves.toBeNull();

    invoke.mockRejectedValueOnce(new Error('rede'));
    await expect(baixarDossie(5)).resolves.toBeNull();
  });
});
