import { supabase } from './supabaseClient';
import { STATUS_ALUGUEL_ATIVOS_E_PENDENTES } from './aluguel';
import { ehErroTabelaAusente } from './favoritos';

/**
 * Apagar e silenciar conversa no Chat (#199).
 *
 * Nada é apagado no banco. A tabela public.conversa_preferencia guarda, por
 * pessoa e contato, se a conversa está oculta e até onde foi apagada. Quando
 * chega mensagem, pedido ou conversa nova entre os dois, o banco desliga
 * "oculta" e a conversa volta à lista só com o que é novo (como no WhatsApp).
 * Regras no banco: supabase/migrations/20261210_conversa_apagar_silenciar.sql.
 */

export interface PreferenciaConversa {
  idoutro: number;
  oculta: boolean;
  apagada_em: string | null;
  ultima_solicitacao: number | null;
  ultima_conversa: number | null;
  silenciada: boolean;
}

export const MENSAGEM_NAO_APAGA_COM_ALUGUEL =
  'Não dá para apagar a conversa enquanto houver um pedido pendente ou um aluguel em andamento com esta pessoa.';

export const CONFIRMACAO_APAGAR_CONVERSA =
  'Ela sai da sua lista e as mensagens deixam de aparecer para você. A outra pessoa continua vendo tudo, ' +
  'e o histórico de aluguéis e pagamentos fica guardado. Se chegar mensagem ou pedido novo, a conversa volta só com o que for novo.';

// ── Regras puras (testadas em lib/__tests__/conversaPreferencia.test.ts) ──

/** Some da lista enquanto estiver oculta. */
export const conversaVisivel = (pref?: Pick<PreferenciaConversa, 'oculta'> | null) => !pref?.oculta;

/** Pedido pendente ou aluguel em andamento: a conversa não pode ser apagada. */
export function temAluguelEmAberto(solicitacoes: Array<{ status: string }>): boolean {
  const abertos = new Set<string>(STATUS_ALUGUEL_ATIVOS_E_PENDENTES);
  return solicitacoes.some((s) => abertos.has(s.status));
}

/** Mensagens enviadas depois de apagar (as anteriores não aparecem mais para quem apagou). */
export function mensagensDepoisDeApagar<M extends { criado_em: string }>(
  mensagens: M[],
  pref?: Pick<PreferenciaConversa, 'apagada_em'> | null
): M[] {
  if (!pref?.apagada_em) return mensagens;
  const corte = Date.parse(pref.apagada_em);
  if (!Number.isFinite(corte)) return mensagens;
  return mensagens.filter((m) => Date.parse(m.criado_em) > corte);
}

/** Pedidos feitos depois de apagar. */
export function solicitacoesDepoisDeApagar<S extends { idsolicitacao: number }>(
  solicitacoes: S[],
  pref?: Pick<PreferenciaConversa, 'ultima_solicitacao'> | null
): S[] {
  const limite = pref?.ultima_solicitacao;
  return limite ? solicitacoes.filter((s) => s.idsolicitacao > limite) : solicitacoes;
}

/**
 * Conversas antes do aluguel abertas depois de apagar. A que ainda está aberta
 * continua (pode receber mensagem nova e é ela que dá o contexto).
 */
export function conversasDepoisDeApagar<C extends { idconversa: number; encerrada_em: string | null }>(
  conversas: C[],
  pref?: Pick<PreferenciaConversa, 'ultima_conversa'> | null
): C[] {
  const limite = pref?.ultima_conversa;
  return limite ? conversas.filter((c) => c.idconversa > limite || !c.encerrada_em) : conversas;
}

// ── Banco ──

export type ResultadoPreferencias = { disponivel: boolean; porPessoa: Map<number, PreferenciaConversa> };

const deLinha = (r: any): PreferenciaConversa => ({
  idoutro: Number(r.idoutro),
  oculta: !!r.oculta,
  apagada_em: r.apagada_em ?? null,
  ultima_solicitacao: r.ultima_solicitacao == null ? null : Number(r.ultima_solicitacao),
  ultima_conversa: r.ultima_conversa == null ? null : Number(r.ultima_conversa),
  silenciada: !!r.silenciada,
});

/** Preferências do usuário. Sem a migration, o Chat segue sem o menu (disponivel = false). */
export async function carregarPreferencias(idusuario: number): Promise<ResultadoPreferencias> {
  const { data, error } = await supabase
    .from('conversa_preferencia')
    .select('idoutro, oculta, apagada_em, ultima_solicitacao, ultima_conversa, silenciada')
    .eq('idusuario', idusuario);
  if (error) return { disponivel: !ehErroTabelaAusente(error), porPessoa: new Map() };
  return { disponivel: true, porPessoa: new Map((data || []).map((r: any) => [Number(r.idoutro), deLinha(r)])) };
}

export type ResultadoPreferencia = { ok: true; preferencia: PreferenciaConversa } | { ok: false; mensagem: string };

async function gravar(idusuario: number, idoutro: number, campos: { oculta?: boolean; silenciada?: boolean }): Promise<ResultadoPreferencia> {
  const { data, error } = await supabase
    .from('conversa_preferencia')
    .upsert({ idusuario, idoutro, ...campos }, { onConflict: 'idusuario,idoutro' })
    .select('idoutro, oculta, apagada_em, ultima_solicitacao, ultima_conversa, silenciada')
    .single();
  if (error) {
    if (/aluguel em andamento/i.test(error.message || '')) return { ok: false, mensagem: MENSAGEM_NAO_APAGA_COM_ALUGUEL };
    return { ok: false, mensagem: 'Não foi possível salvar: ' + error.message };
  }
  return { ok: true, preferencia: deLinha(data) };
}

/** Apaga só para quem pediu: some da lista e esconde o que veio antes. */
export const apagarConversa = (idusuario: number, idoutro: number) => gravar(idusuario, idoutro, { oculta: true });

/** Silencia (ou volta a avisar) as mensagens novas dessa pessoa. */
export const silenciarConversa = (idusuario: number, idoutro: number, silenciada: boolean) =>
  gravar(idusuario, idoutro, { silenciada });

/** Para o aviso de mensagem nova (App.tsx): a conversa com essa pessoa está silenciada? */
export async function conversaSilenciada(idusuario: number, idoutro: number): Promise<boolean> {
  const { data, error } = await supabase
    .from('conversa_preferencia')
    .select('silenciada')
    .eq('idusuario', idusuario)
    .eq('idoutro', idoutro)
    .maybeSingle();
  return !error && !!data?.silenciada;
}
