import { supabase } from './supabaseClient';

/**
 * Dossiê da reclamação sem acordo ou com acordo descumprido (RF053): PDF
 * gerado pela Edge Function dossie-gerar para uma das partes (POST
 * { idreclamacao }, com o token da sessão). O servidor confere quem pede e
 * registra o hash de cada PDF. Devolve o arquivo, ou null se falhar.
 *
 * O supabase-js entrega a resposta application/pdf como Blob.
 */
export async function baixarDossie(idreclamacao: number): Promise<Blob | null> {
  try {
    const { data, error } = await supabase.functions.invoke('dossie-gerar', { body: { idreclamacao } });
    if (error || !(data instanceof Blob) || data.size === 0) return null;
    return data;
  } catch {
    return null;
  }
}
