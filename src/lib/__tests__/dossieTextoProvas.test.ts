import { TEXTO_O_QUE_AS_PROVAS_PROVAM as TEXTO_APP } from '../evidencias';
// Módulo puro da Edge Function dossie-gerar: o Deno não importa de src/, então
// o texto é uma cópia que precisa ficar igual à do app.
import { TEXTO_O_QUE_AS_PROVAS_PROVAM as TEXTO_DOSSIE } from '../../../supabase/functions/_shared/dossie_secoes';

// evidencias.ts cria o cliente do Supabase ao ser importado.
jest.mock('../supabaseClient', () => ({ supabase: {} }));

describe('Texto do que as provas provam igual no app e no dossiê', () => {
  test('[AUT-225] o texto do dossiê é o mesmo de src/lib/evidencias', () => {
    expect(TEXTO_DOSSIE).toBe(TEXTO_APP);
  });
});
