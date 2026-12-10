import { supabase } from './supabaseClient';

/**
 * Restrição da conta por acordo descumprido (RF052). Quem está restrito não
 * pede, não aceita pedido, não anuncia nem renova anúncio, e o pedido que fez
 * antes não pode ser aceito; o servidor recusa (migration
 * 20261227_restricao_conta.sql) e o app só avisa antes. Erro de leitura não
 * trava a tela: a conta conta como livre, o anúncio como aberto e o pedido
 * como aceitável, e o servidor continua recusando o que não pode. As RPCs são
 * só para quem entrou: sem sessão, o erro cai no mesmo caminho.
 */

export const MENSAGEM_CONTA_RESTRITA = 'Sua conta está restrita até você quitar um acordo.';
export const MENSAGEM_ANUNCIO_SEM_PEDIDOS = 'Este anúncio não está recebendo pedidos no momento.';
/** Quem pediu está restrito; o locador não fica sabendo o motivo. */
export const MENSAGEM_PEDIDO_NAO_ACEITAVEL = 'Este pedido não pode ser aceito no momento.';
/** Faixa da conta restrita no pedido pendente, para cada lado (Chat). */
export const DETALHE_RESTRICAO_LOCADOR = 'Enquanto isso, você não pode aceitar pedidos.';
export const DETALHE_RESTRICAO_LOCATARIO =
  'Enquanto isso, o locador não pode aceitar este pedido. Você pode quitar e esperar a resposta, ou cancelar o pedido.';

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

/**
 * false só quando o servidor responde que o locador não pode aceitar o pedido
 * (quem pediu está restrito; a resposta não diz o motivo).
 */
export async function pedidoPodeSerAceito(idsolicitacao: number): Promise<boolean> {
  try {
    const { data, error } = await supabase.rpc('pedido_pode_ser_aceito', { p_idsolicitacao: idsolicitacao });
    if (error) return true;
    return data !== false;
  } catch {
    return true;
  }
}
