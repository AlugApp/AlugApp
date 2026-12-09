import { supabase } from './supabaseClient';
import type { MotivoReclamacao, Papel } from './reclamacaoRegras';
import type { OrigemEstornoAutomatico, StatusEstornoAutomatico, StatusReclamacao } from './reclamacoes';

/**
 * Reclamações e estornos automáticos para o painel do Admin (aba Aluguéis),
 * só para leitura (RF051). O Admin não estorna, não decide e não move
 * dinheiro: as políticas reclamacao_select_admin, reclamacao_proposta_select_admin
 * e estorno_automatico_select_admin só dão leitura.
 */

export interface ReclamacaoAdmin {
  idreclamacao: number;
  idsolicitacao: number;
  aberta_por: Papel;
  motivos: MotivoReclamacao[];
  status: StatusReclamacao;
  teto_centavos: number;
  valor_acordado_centavos: number | null;
  /** Prazo da proposta sem resposta (72 h), quando houver. */
  prazo_proposta_em: string | null;
  /** Prazo para pagar, estornar ou pagar por fora (72 h). */
  prazo_pagamento_em: string | null;
  aberta_em: string;
  encerrada_em: string | null;
  quitado_em: string | null;
}

export interface EstornoAutomaticoAdmin {
  id: number;
  idsolicitacao: number;
  origem: OrigemEstornoAutomatico;
  status: StatusEstornoAutomatico;
  valor_centavos: number;
  tentativas: number;
  ultimo_erro: string | null;
  prazo_em: string | null;
  descumprido_em: string | null;
  quitado_em: string | null;
  criado_em: string;
}

/** null = a leitura falhou (a tela avisa); 'ausente' = banco ainda sem a Entrega 3. */
export type ResultadoAdmin<T> = T[] | null | 'ausente';

const LIMITE = 100;

const tabelaAusente = (error: { code?: string; message?: string }) =>
  error.code === '42P01' || error.code === 'PGRST205' || /does not exist|schema cache/i.test(error.message ?? '');

const numero = (v: unknown) => Number(v);
const numeroOuNulo = (v: unknown) => (v === null || v === undefined ? null : Number(v));

/** Reclamações mais recentes, com o prazo da proposta em aberto. */
export async function listarReclamacoesAdmin(): Promise<ResultadoAdmin<ReclamacaoAdmin>> {
  try {
    const { data, error } = await supabase
      .from('reclamacao')
      .select(
        'idreclamacao, idsolicitacao, aberta_por, motivos, status, teto_centavos, valor_acordado_centavos, prazo_pagamento_em, aberta_em, encerrada_em, quitado_em',
      )
      .order('aberta_em', { ascending: false })
      .limit(LIMITE);
    if (error) return tabelaAusente(error) ? 'ausente' : null;
    const lista = (data as any[]) ?? [];

    const prazos = new Map<number, string>();
    const abertas = lista.filter((r) => r.status === 'aberta').map((r) => r.idreclamacao);
    if (abertas.length > 0) {
      const props = await supabase
        .from('reclamacao_proposta')
        .select('idreclamacao, prazo_em')
        .in('idreclamacao', abertas)
        .is('resposta', null);
      if (props.error) return null;
      ((props.data as any[]) ?? []).forEach((p) => prazos.set(numero(p.idreclamacao), p.prazo_em));
    }

    return lista.map((r) => ({
      idreclamacao: numero(r.idreclamacao),
      idsolicitacao: numero(r.idsolicitacao),
      aberta_por: r.aberta_por,
      motivos: Array.isArray(r.motivos) ? r.motivos : [],
      status: r.status,
      teto_centavos: numero(r.teto_centavos ?? 0),
      valor_acordado_centavos: numeroOuNulo(r.valor_acordado_centavos),
      prazo_proposta_em: prazos.get(numero(r.idreclamacao)) ?? null,
      prazo_pagamento_em: r.prazo_pagamento_em ?? null,
      aberta_em: r.aberta_em,
      encerrada_em: r.encerrada_em ?? null,
      quitado_em: r.quitado_em ?? null,
    }));
  } catch {
    return null;
  }
}

/** Estornos automáticos mais recentes (desistência, pagamento após cancelamento, duplicado). */
export async function listarEstornosAutomaticosAdmin(): Promise<ResultadoAdmin<EstornoAutomaticoAdmin>> {
  try {
    const { data, error } = await supabase
      .from('estorno_automatico')
      .select(
        'id, idsolicitacao, origem, status, valor_centavos, tentativas, ultimo_erro, prazo_em, descumprido_em, quitado_em, criado_em',
      )
      .order('criado_em', { ascending: false })
      .limit(LIMITE);
    if (error) return tabelaAusente(error) ? 'ausente' : null;
    return ((data as any[]) ?? []).map((e) => ({
      id: numero(e.id),
      idsolicitacao: numero(e.idsolicitacao),
      origem: e.origem,
      status: e.status,
      valor_centavos: numero(e.valor_centavos ?? 0),
      tentativas: numero(e.tentativas ?? 0),
      ultimo_erro: e.ultimo_erro ?? null,
      prazo_em: e.prazo_em ?? null,
      descumprido_em: e.descumprido_em ?? null,
      quitado_em: e.quitado_em ?? null,
      criado_em: e.criado_em,
    }));
  } catch {
    return null;
  }
}

/** Prazo que vale agora para a reclamação (proposta em aberto ou pagamento). */
export function prazoAtualReclamacao(r: Pick<ReclamacaoAdmin, 'status' | 'prazo_proposta_em' | 'prazo_pagamento_em' | 'quitado_em'>): string | null {
  if (r.status === 'aberta') return r.prazo_proposta_em;
  if (r.status === 'aguardando_pagamento' || r.status === 'aguardando_estorno') return r.prazo_pagamento_em;
  return null;
}
