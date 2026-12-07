import { supabase } from './supabaseClient';
import { STATUS_CHAT_ATIVO } from './aluguel';

/**
 * Conversa antes do aluguel (issue #184, RF028).
 *
 * O interessado abre a conversa pela tela do item, sem pedir o aluguel. Ela
 * fica em tabelas próprias (conversa_item e mensagem_conversa), não em
 * solicitacao_aluguel, e aparece no Chat junto das outras conversas com a
 * mesma pessoa. Fecha quando o aluguel daquele item é concluído (depois da
 * devolução) ou quando o anúncio é excluído.
 * Regras no banco: supabase/migrations/20261205_conversa_antes_do_aluguel.sql.
 *
 * Tocar em "Conversar" não cria nada no banco (#210): o Chat abre um rascunho
 * e a conversa só é criada quando a primeira mensagem é enviada. Conversa sem
 * nenhuma mensagem não aparece na lista de nenhum dos dois lados.
 */

export interface ConversaItem {
  idconversa: number;
  iditem: number;
  idinteressado: number;
  idlocador: number;
  criado_em: string;
  encerrada_em: string | null;
}

/** sessionStorage: conversa nova que o Chat deve abrir ao carregar (vinda do "Conversar" da tela do item). */
export const CHAVE_NOVA_CONVERSA = 'open_chat_nova_conversa';

/** O que a tela do item passa ao Chat para abrir a conversa nova. */
export interface NovaConversa {
  iditem: number;
  /** id do anunciante em public.users. */
  idlocador: number;
  nomeItem: string;
  fotoItem?: string;
  nomeLocador: string;
  avatarLocador?: string;
}

export const conversaAberta = (c: Pick<ConversaItem, 'encerrada_em'>) => !c.encerrada_em;

/** Rascunho = conversa ainda não criada no banco. Usa id negativo para não colidir com os ids reais. */
export const ehRascunho = (idconversa: number) => idconversa < 0;

/** Lê o que a tela do item guardou; devolve null se estiver faltando algo. */
export function lerNovaConversa(bruto: string | null): NovaConversa | null {
  if (!bruto) return null;
  try {
    const d = JSON.parse(bruto);
    const iditem = Number(d?.iditem);
    const idlocador = Number(d?.idlocador);
    if (!Number.isInteger(iditem) || iditem <= 0 || !Number.isInteger(idlocador) || idlocador <= 0) return null;
    const texto = (v: unknown) => (typeof v === 'string' && v.trim() ? v : undefined);
    return {
      iditem,
      idlocador,
      nomeItem: texto(d.nomeItem) ?? 'Anúncio',
      fotoItem: texto(d.fotoItem),
      nomeLocador: texto(d.nomeLocador) ?? 'Usuário',
      avatarLocador: texto(d.avatarLocador),
    };
  } catch {
    return null;
  }
}

/** Conversa em rascunho, no formato que o Chat usa, até a primeira mensagem. */
export function criarRascunho(nova: NovaConversa, meuId: number, agora: Date = new Date()) {
  return {
    idconversa: -nova.iditem,
    iditem: nova.iditem,
    idinteressado: meuId,
    idlocador: nova.idlocador,
    criado_em: agora.toISOString(),
    encerrada_em: null as string | null,
    item: { nome: nova.nomeItem, foto_url: nova.fotoItem },
    locador_user: { fullName: nova.nomeLocador, avatar_url: nova.avatarLocador },
    interessado_user: null,
  };
}

/** Ordem de criação; o rascunho é sempre a mais nova. */
const ordemConversa = (c: Pick<ConversaItem, 'idconversa'>) =>
  ehRascunho(c.idconversa) ? Number.MAX_SAFE_INTEGER : c.idconversa;

/** Para sort: da mais antiga para a mais nova (o rascunho fica por último). */
export const maisAntigaPrimeiro = (a: Pick<ConversaItem, 'idconversa'>, b: Pick<ConversaItem, 'idconversa'>) =>
  ordemConversa(a) - ordemConversa(b);

/**
 * Conversas que aparecem no Chat: só as que já têm mensagem, mais o rascunho
 * aberto agora pela tela do item. Se já existe conversa aberta com mensagem
 * sobre o mesmo item, o rascunho não entra e o Chat abre a que já existe.
 */
export function conversasVisiveis<C extends ConversaItem>(
  conversas: C[],
  comMensagem: ReadonlySet<number>,
  rascunho: C | null
): C[] {
  const visiveis = conversas.filter((c) => comMensagem.has(c.idconversa));
  if (!rascunho) return visiveis;
  const jaExiste = visiveis.some(
    (c) => c.iditem === rascunho.iditem && c.idinteressado === rascunho.idinteressado && conversaAberta(c)
  );
  return jaExiste ? visiveis : [...visiveis, rascunho];
}

export type ResultadoAbrirConversa = { ok: true; idconversa: number } | { ok: false; mensagem: string };

/** Abre (ou reaproveita) a conversa do usuário logado com o anunciante do item. */
export async function abrirConversaItem(iditem: number): Promise<ResultadoAbrirConversa> {
  const { data, error } = await supabase.rpc('abrir_conversa_item', { p_iditem: iditem });
  if (error) {
    // As mensagens da RPC já são para o usuário ("Este anúncio é seu", "...removido...").
    return { ok: false, mensagem: error.message || 'Não foi possível abrir a conversa.' };
  }
  const idconversa = Number(data);
  if (!Number.isFinite(idconversa) || idconversa <= 0) {
    return { ok: false, mensagem: 'Não foi possível abrir a conversa.' };
  }
  return { ok: true, idconversa };
}

export type DestinoMensagem =
  | { tipo: 'aluguel'; idsolicitacao: number }
  | { tipo: 'conversa'; idconversa: number }
  | null;

/**
 * Para onde vai a mensagem digitada na conversa com uma pessoa: o aluguel em
 * andamento mais recente; sem aluguel em andamento, a conversa aberta mais
 * recente sobre um item. null = nada aberto, o campo de mensagem fica bloqueado.
 */
export function destinoDaMensagem(
  solicitacoes: Array<{ idsolicitacao: number; status: string }>,
  conversas: Array<Pick<ConversaItem, 'idconversa' | 'encerrada_em'>>
): DestinoMensagem {
  const aluguel = [...solicitacoes]
    .sort((a, b) => b.idsolicitacao - a.idsolicitacao)
    .find((s) => STATUS_CHAT_ATIVO.has(s.status));
  if (aluguel) return { tipo: 'aluguel', idsolicitacao: aluguel.idsolicitacao };

  const conversa = [...conversas].sort((a, b) => maisAntigaPrimeiro(b, a)).find(conversaAberta);
  if (conversa) return { tipo: 'conversa', idconversa: conversa.idconversa };

  return null;
}

export interface GrupoPessoa<S, C> {
  otherId: number;
  solicitacoes: S[];
  conversas: C[];
}

/**
 * Junta solicitações e conversas por pessoa, na aba do papel informado.
 * locador: pedidos recebidos e perguntas sobre os meus anúncios;
 * locatario: meus pedidos e as conversas que eu abri.
 * Ordem: primeiro quem só tem conversa (pergunta nova, da mais recente para a
 * mais antiga); depois os aluguéis, do pedido mais recente para o mais antigo.
 */
export function agruparPorPessoa<
  S extends { idsolicitacao: number; idlocador: number; idlocatario: number },
  C extends ConversaItem
>(solicitacoes: S[], conversas: C[], meuId: number, papel: 'locador' | 'locatario'): GrupoPessoa<S, C>[] {
  const grupos = new Map<number, GrupoPessoa<S, C>>();
  const grupo = (otherId: number) => {
    if (!grupos.has(otherId)) grupos.set(otherId, { otherId, solicitacoes: [], conversas: [] });
    return grupos.get(otherId)!;
  };

  for (const s of solicitacoes) {
    if (papel === 'locador' && s.idlocador === meuId) grupo(s.idlocatario).solicitacoes.push(s);
    if (papel === 'locatario' && s.idlocatario === meuId) grupo(s.idlocador).solicitacoes.push(s);
  }
  for (const c of conversas) {
    if (papel === 'locador' && c.idlocador === meuId) grupo(c.idinteressado).conversas.push(c);
    if (papel === 'locatario' && c.idinteressado === meuId) grupo(c.idlocador).conversas.push(c);
  }

  const lista = Array.from(grupos.values()).map((g) => ({
    ...g,
    solicitacoes: [...g.solicitacoes].sort((a, b) => b.idsolicitacao - a.idsolicitacao),
    conversas: [...g.conversas].sort((a, b) => maisAntigaPrimeiro(b, a)),
  }));

  const soConversa = lista
    .filter((g) => g.solicitacoes.length === 0)
    .sort((a, b) => Date.parse(b.conversas[0].criado_em) - Date.parse(a.conversas[0].criado_em));
  const comAluguel = lista
    .filter((g) => g.solicitacoes.length > 0)
    .sort((a, b) => b.solicitacoes[0].idsolicitacao - a.solicitacoes[0].idsolicitacao);

  return [...soConversa, ...comAluguel];
}
