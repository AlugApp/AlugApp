import { supabase } from './supabaseClient';

/**
 * Restrição da conta por acordo descumprido (RF052). Quem está restrito não
 * pede, não aceita pedido e não anuncia; o servidor recusa (migration
 * 20261227_restricao_conta.sql) e o app só avisa antes. Erro de leitura não
 * trava a tela: a conta conta como livre e o anúncio como aberto, e o servidor
 * continua recusando o que não pode.
 */

export const MENSAGEM_CONTA_RESTRITA = 'Sua conta está restrita até você quitar um acordo.';
export const MENSAGEM_ANUNCIO_SEM_PEDIDOS = 'Este anúncio não está recebendo pedidos no momento.';

export interface MinhaRestricao {
  restrito: boolean;
  desde: string | null;
  /** Reclamações descumpridas que mantêm a restrição. */
  reclamacoes: number[];
  /** Estornos automáticos descumpridos que mantêm a restrição. */
  estornos: number[];
  /** Aluguéis dessas dívidas (para abrir a conversa e quitar). */
  alugueis: number[];
}

const LIVRE: MinhaRestricao = { restrito: false, desde: null, reclamacoes: [], estornos: [], alugueis: [] };

function listaDeIds(valor: unknown): number[] {
  return Array.isArray(valor) ? valor.map(Number).filter((n) => Number.isFinite(n)) : [];
}

export async function buscarMinhaRestricao(): Promise<MinhaRestricao> {
  try {
    const { data, error } = await supabase.rpc('minha_restricao');
    if (error || !data || typeof data !== 'object') return { ...LIVRE };
    const d = data as Record<string, unknown>;
    return {
      restrito: d.restrito === true,
      desde: typeof d.desde === 'string' ? d.desde : null,
      reclamacoes: listaDeIds(d.reclamacoes),
      estornos: listaDeIds(d.estornos),
      alugueis: listaDeIds(d.alugueis),
    };
  } catch {
    return { ...LIVRE };
  }
}

/** false só quando o servidor responde que o anúncio não recebe pedidos (sem dizer o motivo). */
export async function anuncioAceitaPedidos(iditem: number): Promise<boolean> {
  try {
    const { data, error } = await supabase.rpc('anuncio_aceita_pedidos', { p_iditem: iditem });
    if (error) return true;
    return data !== false;
  } catch {
    return true;
  }
}
