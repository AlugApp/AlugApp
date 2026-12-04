import { supabase } from './supabaseClient';
import { STATUS_ALUGUEL_ATIVOS_E_PENDENTES } from './aluguel';

/**
 * Exclusão lógica de anúncio (RF021).
 *
 * Excluir um anúncio só preenche item.excluido_em. O item continua no banco,
 * então o histórico de aluguéis, os pagamentos, o chat, as fotos e as
 * avaliações continuam ligados a ele. A busca, Meus Anúncios e as contagens
 * do anunciante escondem os anúncios removidos.
 * Regras no banco: supabase/migrations/20261204_item_exclusao_logica.sql.
 */

export const MENSAGEM_ANUNCIO_EM_USO =
  'Este anúncio possui uma solicitação pendente ou um aluguel ativo em andamento e não pode ser excluído até ser concluído ou cancelado.';

export const CONFIRMACAO_EXCLUIR_ANUNCIO =
  'Excluir este anúncio? Ele deixa de aparecer na busca e em Meus Anúncios. ' +
  'O histórico de aluguéis, as conversas e os pagamentos continuam guardados.';

export const SUCESSO_EXCLUIR_ANUNCIO =
  'Anúncio excluído. Os aluguéis feitos com ele continuam no seu Histórico.';

export type ResultadoExclusao = { ok: true } | { ok: false; mensagem: string };

/** Pendente ou em andamento: enquanto houver um, o anúncio não pode ser excluído. */
export async function anuncioTemAluguelEmAberto(iditem: number): Promise<boolean> {
  const { data } = await supabase
    .from('solicitacao_aluguel')
    .select('idsolicitacao')
    .eq('iditem', iditem)
    .in('status', [...STATUS_ALUGUEL_ATIVOS_E_PENDENTES])
    .limit(1);
  return !!data && data.length > 0;
}

export async function excluirAnuncio(iditem: number, idlocador: string): Promise<ResultadoExclusao> {
  const { data, error } = await supabase
    .from('item')
    .update({ excluido_em: new Date().toISOString() })
    .eq('iditem', iditem)
    .eq('idlocador', idlocador)
    .select('iditem');

  if (error) {
    // trg_item_exclusao_logica recusa quando um pedido entrou depois da checagem da tela.
    if (/aluguéis ativos/i.test(error.message || '')) {
      return { ok: false, mensagem: MENSAGEM_ANUNCIO_EM_USO };
    }
    return { ok: false, mensagem: 'Não foi possível excluir o anúncio: ' + error.message };
  }
  if (!data || data.length === 0) {
    return { ok: false, mensagem: 'Você não tem permissão para excluir este anúncio.' };
  }
  return { ok: true };
}
