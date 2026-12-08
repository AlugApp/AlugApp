import { supabase } from './supabaseClient';

/**
 * Denúncia de avaliação (RF055): qualquer pessoa logada denuncia a avaliação
 * de outra pessoa; o Admin decide se remove ou mantém. As regras (motivo,
 * detalhe, uma por pessoa, limite por dia) valem no servidor
 * (denunciar_avaliacao); aqui só se monta o pedido.
 */
export type MotivoDenuncia = 'ofensiva' | 'falsa' | 'dados_pessoais' | 'outro';

export const MOTIVOS_DENUNCIA: { id: MotivoDenuncia; rotulo: string }[] = [
  { id: 'ofensiva', rotulo: 'Ofensiva ou discriminatória' },
  { id: 'falsa', rotulo: 'Fala de algo que não aconteceu' },
  { id: 'dados_pessoais', rotulo: 'Expõe dados pessoais' },
  { id: 'outro', rotulo: 'Outro motivo' },
];

/** Tamanho máximo do detalhe da denúncia (o servidor recusa acima disso). */
export const LIMITE_DETALHE_DENUNCIA = 500;

const ERRO_ENVIO = 'Não foi possível enviar a denúncia. Tente novamente.';

/** Rótulo do motivo para a tela; motivo desconhecido aparece como veio. */
export function rotuloMotivoDenuncia(motivo: string): string {
  return MOTIVOS_DENUNCIA.find((m) => m.id === motivo)?.rotulo ?? motivo;
}

/** Envia a denúncia. Erro do servidor volta com a mensagem dele. */
export async function denunciarAvaliacao(
  idavaliacao: number,
  motivo: MotivoDenuncia,
  detalhe?: string
): Promise<{ ok: boolean; mensagem: string }> {
  const texto = (detalhe ?? '').trim();
  try {
    const { error } = await supabase.rpc('denunciar_avaliacao', {
      p_idavaliacao: idavaliacao,
      p_motivo: motivo,
      p_detalhe: texto ? texto : null,
    });
    if (error) return { ok: false, mensagem: error.message || ERRO_ENVIO };
    return { ok: true, mensagem: 'Denúncia enviada. A equipe do AlugApp vai analisar.' };
  } catch {
    return { ok: false, mensagem: ERRO_ENVIO };
  }
}
