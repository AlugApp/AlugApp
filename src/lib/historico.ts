// ─── Histórico de aluguéis e de tentativas de pagamento ───────────────────────
// Regras puras (sem React) usadas pela tela Histórico: filtros por papel e por
// status, busca, ordenação, resumos e tradução dos motivos do Mercado Pago.

import { supabase } from './supabaseClient';
import { diferencaDiasISO } from './aluguel';

export type PapelHistorico = 'locatario' | 'locador';
export type FiltroAluguel = 'todos' | 'pendentes' | 'andamento' | 'concluidos' | 'encerrados';
export type FiltroPagamento = 'todos' | 'aprovados' | 'pendentes' | 'recusados' | 'estornados';
export type OrdemHistorico = 'recentes' | 'antigos' | 'maior_valor';
export type GrupoPagamento = 'aprovado' | 'pendente' | 'recusado' | 'estornado';

export interface AluguelHistorico {
  idsolicitacao: number;
  iditem: number;
  idlocador: number;
  idlocatario: number;
  data_solicitacao?: string | null;
  data_inicio_prevista: string;
  data_fim_prevista: string;
  valor_total_previsto: number | string;
  status: string;
  item_nome: string;
  item_foto?: string | null;
  outra_parte_nome: string;
}

export interface PagamentoHistorico {
  idsolicitacao: number;
  mp_payment_id?: string | null;
  status_mp: string;
  status_detail?: string | null;
  valor_centavos: number;
  valor_reembolsado_centavos?: number | null;
  metodo_pagamento?: string | null;
  tipo_pagamento?: string | null;
  metodo_escolhido?: string | null;
  valor_locador_centavos?: number | null;
  taxa_alugapp_centavos?: number | null;
  taxa_gateway_estimada_centavos?: number | null;
  taxa_gateway_real_centavos?: number | null;
  total_pago_com_juros_centavos?: number | null;
  cartao_ultimos4?: string | null;
  pago_em?: string | null;
  atualizado_em?: string | null;
}

export const STATUS_POR_FILTRO_ALUGUEL: Record<Exclude<FiltroAluguel, 'todos'>, readonly string[]> = {
  pendentes: ['pendente', 'aguardando_pagamento'],
  andamento: ['aprovado', 'aguardando_entrega', 'em_andamento', 'aguardando_devolucao', 'em_reclamacao'],
  concluidos: ['concluido'],
  encerrados: ['cancelado', 'rejeitado'],
};

export const ROTULOS_FILTRO_ALUGUEL: Record<FiltroAluguel, string> = {
  todos: 'Todos',
  pendentes: 'Pendentes',
  andamento: 'Em andamento',
  concluidos: 'Concluídos',
  encerrados: 'Cancelados e recusados',
};

export const ROTULOS_FILTRO_PAGAMENTO: Record<FiltroPagamento, string> = {
  todos: 'Todos',
  aprovados: 'Aprovados',
  pendentes: 'Pendentes',
  recusados: 'Recusados ou cancelados',
  estornados: 'Estornos e disputas',
};

/** sessionStorage: aluguel que o Histórico de aluguéis abre ao carregar (vindo do Histórico de pagamentos). */
export const CHAVE_ABRIR_ALUGUEL = 'hist_abrir';

/** Normaliza texto para busca sem diferenciar maiúsculas nem acentos. */
export function normalizarBusca(texto: string | null | undefined): string {
  return String(texto ?? '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .trim();
}

export function filtrarPorPapel<T extends { idlocador: number; idlocatario: number }>(
  lista: T[],
  idUsuario: number,
  papel: PapelHistorico
): T[] {
  return lista.filter((s) => (papel === 'locador' ? s.idlocador === idUsuario : s.idlocatario === idUsuario));
}

export function filtrarAlugueis(
  lista: AluguelHistorico[],
  filtro: FiltroAluguel,
  busca = ''
): AluguelHistorico[] {
  const termo = normalizarBusca(busca);
  return lista.filter((s) => {
    if (filtro !== 'todos' && !STATUS_POR_FILTRO_ALUGUEL[filtro].includes(s.status)) return false;
    if (!termo) return true;
    return (
      normalizarBusca(s.item_nome).includes(termo) ||
      normalizarBusca(s.outra_parte_nome).includes(termo) ||
      String(s.idsolicitacao) === termo.replace('#', '')
    );
  });
}

function dataOrdenacaoAluguel(s: AluguelHistorico): number {
  const ref = s.data_solicitacao || `${s.data_inicio_prevista}T12:00:00`;
  const t = new Date(ref).getTime();
  return Number.isNaN(t) ? 0 : t;
}

export function ordenarAlugueis(lista: AluguelHistorico[], ordem: OrdemHistorico): AluguelHistorico[] {
  const copia = [...lista];
  if (ordem === 'maior_valor') {
    return copia.sort((a, b) => Number(b.valor_total_previsto) - Number(a.valor_total_previsto));
  }
  const sinal = ordem === 'antigos' ? 1 : -1;
  return copia.sort(
    (a, b) => sinal * (dataOrdenacaoAluguel(a) - dataOrdenacaoAluguel(b)) || sinal * (a.idsolicitacao - b.idsolicitacao)
  );
}

export function contarPorFiltroAluguel(lista: AluguelHistorico[]): Record<FiltroAluguel, number> {
  const contagem: Record<FiltroAluguel, number> = { todos: lista.length, pendentes: 0, andamento: 0, concluidos: 0, encerrados: 0 };
  lista.forEach((s) => {
    (Object.keys(STATUS_POR_FILTRO_ALUGUEL) as Exclude<FiltroAluguel, 'todos'>[]).forEach((f) => {
      if (STATUS_POR_FILTRO_ALUGUEL[f].includes(s.status)) contagem[f] += 1;
    });
  });
  return contagem;
}

/** Agrupa o status do Mercado Pago de uma tentativa de pagamento. */
export function grupoStatusPagamento(status: string | null | undefined): GrupoPagamento {
  const s = String(status ?? '').toLowerCase();
  if (s === 'approved') return 'aprovado';
  if (s === 'rejected' || s === 'cancelled') return 'recusado';
  if (s === 'refunded' || s === 'charged_back' || s === 'in_mediation') return 'estornado';
  return 'pendente';
}

const GRUPO_POR_FILTRO_PAGAMENTO: Record<Exclude<FiltroPagamento, 'todos'>, GrupoPagamento> = {
  aprovados: 'aprovado',
  pendentes: 'pendente',
  recusados: 'recusado',
  estornados: 'estornado',
};

export function dataPagamento(p: PagamentoHistorico): string | null {
  return p.pago_em || p.atualizado_em || null;
}

export function filtrarPagamentos(
  lista: PagamentoHistorico[],
  filtro: FiltroPagamento,
  busca = '',
  nomesPorSolicitacao: Map<number, string> = new Map()
): PagamentoHistorico[] {
  const termo = normalizarBusca(busca);
  return lista.filter((p) => {
    if (filtro !== 'todos' && grupoStatusPagamento(p.status_mp) !== GRUPO_POR_FILTRO_PAGAMENTO[filtro]) return false;
    if (!termo) return true;
    return (
      normalizarBusca(nomesPorSolicitacao.get(p.idsolicitacao)).includes(termo) ||
      normalizarBusca(p.mp_payment_id).includes(termo)
    );
  });
}

export function ordenarPagamentos(lista: PagamentoHistorico[], ordem: OrdemHistorico): PagamentoHistorico[] {
  const copia = [...lista];
  if (ordem === 'maior_valor') return copia.sort((a, b) => Number(b.valor_centavos) - Number(a.valor_centavos));
  const sinal = ordem === 'antigos' ? 1 : -1;
  const t = (p: PagamentoHistorico) => {
    const v = new Date(dataPagamento(p) ?? 0).getTime();
    return Number.isNaN(v) ? 0 : v;
  };
  return copia.sort((a, b) => sinal * (t(a) - t(b)));
}

export function contarPorFiltroPagamento(lista: PagamentoHistorico[]): Record<FiltroPagamento, number> {
  const contagem: Record<FiltroPagamento, number> = { todos: lista.length, aprovados: 0, pendentes: 0, recusados: 0, estornados: 0 };
  lista.forEach((p) => {
    const g = grupoStatusPagamento(p.status_mp);
    if (g === 'aprovado') contagem.aprovados += 1;
    else if (g === 'pendente') contagem.pendentes += 1;
    else if (g === 'recusado') contagem.recusados += 1;
    else contagem.estornados += 1;
  });
  return contagem;
}

export interface ResumoPagamentos {
  tentativas: number;
  aprovadas: number;
  recusadas: number;
  pendentes: number;
  pagoCentavos: number;
  estornadoCentavos: number;
  liquidoCentavos: number;
}

/**
 * Soma os valores capturados e estornados. Uma tentativa recusada ou pendente
 * não entra no total; um estorno total sem valor informado conta o valor inteiro.
 *
 * Com `liquidoLocador` (visão de quem recebe) soma o que caiu na conta do locador
 * (`valor_locador_centavos`), como o Dashboard, e não o que o locatário pagou. O
 * estorno parcial entra na mesma proporção. Pagamento antigo sem esse valor
 * continua somando `valor_centavos`.
 */
export function resumirPagamentos(
  lista: PagamentoHistorico[],
  opcoes: { liquidoLocador?: boolean } = {}
): ResumoPagamentos {
  const r: ResumoPagamentos = { tentativas: lista.length, aprovadas: 0, recusadas: 0, pendentes: 0, pagoCentavos: 0, estornadoCentavos: 0, liquidoCentavos: 0 };
  lista.forEach((p) => {
    const bruto = Math.max(0, Number(p.valor_centavos) || 0);
    const reembolsadoBruto = Math.max(0, Number(p.valor_reembolsado_centavos) || 0);
    const liquidoLocador = Math.max(0, Number(p.valor_locador_centavos) || 0);
    const usarLiquido = Boolean(opcoes.liquidoLocador) && liquidoLocador > 0 && bruto > 0;
    const valor = usarLiquido ? liquidoLocador : bruto;
    const reembolsado = usarLiquido ? Math.round((reembolsadoBruto * liquidoLocador) / bruto) : reembolsadoBruto;
    const status = String(p.status_mp ?? '').toLowerCase();
    const g = grupoStatusPagamento(status);
    if (g === 'recusado') {
      r.recusadas += 1;
      return;
    }
    if (g === 'pendente') {
      r.pendentes += 1;
      return;
    }
    if (g === 'aprovado') r.aprovadas += 1;
    r.pagoCentavos += valor;
    const estornoTotal = status === 'refunded' || status === 'charged_back';
    r.estornadoCentavos += Math.min(valor, estornoTotal ? Math.max(reembolsado, valor) : reembolsado);
  });
  r.liquidoCentavos = r.pagoCentavos - r.estornadoCentavos;
  return r;
}

export interface LinhaValorPagamento {
  rotulo: string;
  centavos: number;
  destaque?: boolean;
}

function rotuloTarifaMeio(p: PagamentoHistorico): string {
  const escolhido = String(p.metodo_escolhido ?? '').toLowerCase();
  const tipo = String(p.tipo_pagamento ?? '').toLowerCase();
  const metodo = String(p.metodo_pagamento ?? '').toLowerCase();
  if (escolhido === 'pix' || tipo === 'bank_transfer' || metodo === 'pix') return 'Tarifa do Pix';
  if (escolhido === 'cartao_credito' || tipo.includes('card')) return 'Tarifa do cartão';
  return 'Tarifa do pagamento';
}

/**
 * Como o valor de um pagamento se divide, para cada lado:
 * - locatário: valor do aluguel + tarifa do Pix ou do cartão = total (a taxa do
 *   AlugApp sai do locador e não aparece para quem pagou);
 * - locador: o que ele recebe, a taxa do AlugApp e a tarifa do Mercado Pago.
 * Pagamento feito com a regra antiga (a taxa do AlugApp era somada para quem
 * pagava; o locador recebia o valor do anúncio inteiro) mostra a taxa ao
 * locatário, porque ele de fato a pagou. Sem decomposição gravada: null.
 */
export function detalharValoresPagamento(
  p: PagamentoHistorico,
  papel: PapelHistorico,
  valorAnuncioCentavos?: number | null
): LinhaValorPagamento[] | null {
  const total = Math.max(0, Number(p.valor_centavos) || 0);
  const locador = Math.max(0, Number(p.valor_locador_centavos) || 0);
  const taxaApp = Math.max(0, Number(p.taxa_alugapp_centavos) || 0);
  const gatewayReal = p.taxa_gateway_real_centavos;
  const gateway =
    gatewayReal !== null && gatewayReal !== undefined
      ? Number(gatewayReal) || 0
      : Number(p.taxa_gateway_estimada_centavos) || 0;
  const comJuros = Number(p.total_pago_com_juros_centavos) || 0;
  if (locador <= 0 && taxaApp <= 0) return null;

  if (papel === 'locador') {
    const linhas: LinhaValorPagamento[] = [
      { rotulo: 'Seu líquido', centavos: locador, destaque: true },
      { rotulo: 'Taxa AlugApp', centavos: taxaApp },
    ];
    if (gateway > 0) linhas.push({ rotulo: 'Mercado Pago', centavos: gateway });
    if (comJuros > total) linhas.push({ rotulo: 'Total c/ juros', centavos: comJuros });
    return linhas;
  }

  const regraAntiga =
    valorAnuncioCentavos !== null && valorAnuncioCentavos !== undefined && valorAnuncioCentavos > 0 &&
    taxaApp > 0 && locador === valorAnuncioCentavos;
  const aluguel = regraAntiga ? locador : locador + taxaApp;
  const linhas: LinhaValorPagamento[] = [{ rotulo: 'Valor do aluguel', centavos: aluguel }];
  if (regraAntiga) linhas.push({ rotulo: 'Taxa AlugApp', centavos: taxaApp });
  linhas.push({ rotulo: rotuloTarifaMeio(p), centavos: Math.max(0, total - aluguel - (regraAntiga ? taxaApp : 0)) });
  linhas.push({ rotulo: 'Total', centavos: total, destaque: true });
  if (comJuros > total) linhas.push({ rotulo: 'Total c/ juros', centavos: comJuros });
  return linhas;
}

export function agruparPagamentosPorSolicitacao(lista: PagamentoHistorico[]): Map<number, PagamentoHistorico[]> {
  const mapa = new Map<number, PagamentoHistorico[]>();
  ordenarPagamentos(lista, 'antigos').forEach((p) => {
    const atual = mapa.get(p.idsolicitacao) ?? [];
    atual.push(p);
    mapa.set(p.idsolicitacao, atual);
  });
  return mapa;
}

/** Resumo de uma linha do aluguel: a última tentativa decide o rótulo exibido. */
export function situacaoPagamentoAluguel(tentativas: PagamentoHistorico[] | undefined): GrupoPagamento | null {
  if (!tentativas || tentativas.length === 0) return null;
  if (tentativas.some((p) => grupoStatusPagamento(p.status_mp) === 'estornado')) return 'estornado';
  if (tentativas.some((p) => grupoStatusPagamento(p.status_mp) === 'aprovado')) return 'aprovado';
  return grupoStatusPagamento(tentativas[tentativas.length - 1].status_mp);
}

// Códigos de status_detail do Mercado Pago (Payments e Orders) → motivo legível.
const MOTIVOS_MP: Record<string, string> = {
  accredited: 'Pagamento creditado',
  pending_waiting_payment: 'Aguardando o pagamento',
  waiting_payment: 'Aguardando o pagamento',
  pending_waiting_transfer: 'Aguardando a transferência',
  waiting_transfer: 'Aguardando a transferência',
  pending_contingency: 'Em análise pelo Mercado Pago',
  pending_review_manual: 'Em revisão manual pelo Mercado Pago',
  in_review: 'Em revisão pelo Mercado Pago',
  insufficient_amount: 'Saldo ou limite insuficiente',
  bad_filled_security_code: 'Código de segurança inválido',
  bad_filled_date: 'Data de validade inválida',
  bad_filled_card_number: 'Número do cartão inválido',
  bad_filled_other: 'Dados do cartão incorretos',
  call_for_authorize: 'O banco emissor pediu autorização do pagamento',
  card_disabled: 'Cartão desativado',
  duplicated_payment: 'Pagamento duplicado',
  high_risk: 'Recusado pela análise de segurança',
  max_attempts: 'Limite de tentativas atingido',
  blacklist: 'Recusado pela análise de segurança',
  invalid_installments: 'Parcelamento não aceito pelo cartão',
  card_error: 'O cartão não pôde processar o pagamento',
  other_reason: 'Recusado pelo banco emissor',
  rejected_by_bank: 'Recusado pelo banco',
  rejected_by_issuer: 'Recusado pelo banco emissor',
  expired: 'Prazo de pagamento expirado',
  by_collector: 'Cancelado pelo AlugApp',
  by_payer: 'Cancelado por quem pagou',
  by_admin: 'Cancelado pelo Mercado Pago',
  refunded: 'Valor devolvido',
  partially_refunded: 'Valor devolvido em parte',
  in_process: 'Em processamento',
};

/** Traduz o status_detail do Mercado Pago; devolve null para códigos desconhecidos. */
export function traduzirMotivoPagamento(statusDetail: string | null | undefined): string | null {
  const codigo = String(statusDetail ?? '').trim().toLowerCase();
  if (!codigo) return null;
  const semPrefixo = codigo.replace(/^cc_rejected_/, '');
  return MOTIVOS_MP[codigo] ?? MOTIVOS_MP[semPrefixo] ?? null;
}

export function formatarReais(valor: number | string): string {
  return Number(valor || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
}

export function formatarCentavos(centavos: number): string {
  return formatarReais((Number(centavos) || 0) / 100);
}

export function formatarDataCurta(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(/^\d{4}-\d{2}-\d{2}$/.test(iso) ? `${iso}T12:00:00` : iso);
  return Number.isNaN(d.getTime()) ? '—' : d.toLocaleDateString('pt-BR');
}

export function formatarDataHora(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
}

/** Quantidade de diárias cobradas, pela mesma regra do preço (fim − início; mínimo 1). */
export function diasDoPeriodo(inicio: string, fim: string): number {
  return Math.max(1, diferencaDiasISO(inicio, fim) ?? 1);
}

// ─── Carregamento ─────────────────────────────────────────────────────────────

const TAMANHO_LOTE_IN = 150;

function emLotes<T>(lista: T[], tamanho = TAMANHO_LOTE_IN): T[][] {
  const lotes: T[][] = [];
  for (let i = 0; i < lista.length; i += tamanho) lotes.push(lista.slice(i, i + tamanho));
  return lotes;
}

const COLUNAS_PAGAMENTO =
  'idsolicitacao, mp_payment_id, status_mp, status_detail, valor_centavos, valor_reembolsado_centavos, metodo_pagamento, tipo_pagamento, cartao_ultimos4, pago_em, atualizado_em, metodo_escolhido, valor_locador_centavos, taxa_alugapp_centavos, taxa_gateway_estimada_centavos, taxa_gateway_real_centavos, total_pago_com_juros_centavos';
const COLUNAS_PAGAMENTO_BASE =
  'idsolicitacao, mp_payment_id, status_mp, status_detail, valor_centavos, valor_reembolsado_centavos, metodo_pagamento, tipo_pagamento, cartao_ultimos4, pago_em, atualizado_em';
const COLUNAS_PAGAMENTO_SEM_CARTAO =
  'idsolicitacao, mp_payment_id, status_mp, status_detail, valor_centavos, valor_reembolsado_centavos, metodo_pagamento, tipo_pagamento, pago_em, atualizado_em';

async function buscarPagamentos(idsSolicitacao: number[]): Promise<PagamentoHistorico[]> {
  if (idsSolicitacao.length === 0) return [];
  const consultar = (colunas: string, ids: number[]) =>
    supabase.from('pagamento').select(colunas).in('idsolicitacao', ids);

  const resultados = await Promise.all(
    emLotes(idsSolicitacao).map(async (ids) => {
      const r = await consultar(COLUNAS_PAGAMENTO, ids);
      if (!r.error) return (r.data as unknown as PagamentoHistorico[]) || [];
      const rBase = await consultar(COLUNAS_PAGAMENTO_BASE, ids);
      if (!rBase.error) return (rBase.data as unknown as PagamentoHistorico[]) || [];
      const retry = await consultar(COLUNAS_PAGAMENTO_SEM_CARTAO, ids);
      if (retry.error) throw new Error(retry.error.message);
      return (retry.data as unknown as PagamentoHistorico[]) || [];
    })
  );
  return resultados.flat();
}

export interface DadosHistorico {
  alugueis: AluguelHistorico[];
  pagamentos: PagamentoHistorico[];
}

/**
 * Carrega os aluguéis em que o usuário é locador ou locatário e as tentativas de
 * pagamento DESSES aluguéis. O filtro por solicitação é explícito: a RLS deixa um
 * administrador ler todos os pagamentos, mas o histórico mostra só os dele.
 */
export async function carregarHistorico(idUsuario: number): Promise<DadosHistorico> {
  const { data: sols, error } = await supabase
    .from('solicitacao_aluguel')
    .select(
      'idsolicitacao, iditem, idlocador, idlocatario, data_solicitacao, data_inicio_prevista, data_fim_prevista, valor_total_previsto, status, eh_moderacao'
    )
    .or(`idlocador.eq.${idUsuario},idlocatario.eq.${idUsuario}`)
    .order('idsolicitacao', { ascending: false });

  if (error) throw new Error(error.message);

  const reais = ((sols as any[]) || []).filter((s) => !s.eh_moderacao && s.status !== 'moderacao');
  if (reais.length === 0) return { alugueis: [], pagamentos: [] };

  const idsItem = Array.from(new Set(reais.map((s) => s.iditem).filter((v) => v !== null && v !== undefined)));
  const idsPessoa = Array.from(
    new Set(reais.map((s) => (s.idlocador === idUsuario ? s.idlocatario : s.idlocador)).filter(Boolean))
  );
  const idsSolicitacao = reais.map((s) => s.idsolicitacao);

  const [itens, fotos, pessoas, pagamentos] = await Promise.all([
    idsItem.length ? supabase.from('item').select('iditem, nome').in('iditem', idsItem) : Promise.resolve({ data: [] }),
    idsItem.length
      ? supabase.from('fotoitem').select('iditem, url_foto, ordem_exibicao').in('iditem', idsItem).order('ordem_exibicao', { ascending: true })
      : Promise.resolve({ data: [] }),
    idsPessoa.length ? supabase.from('perfil_publico').select('id, fullName').in('id', idsPessoa) : Promise.resolve({ data: [] }),
    buscarPagamentos(idsSolicitacao),
  ]);

  const nomeItem = new Map<number, string>();
  ((itens as any).data || []).forEach((i: any) => nomeItem.set(i.iditem, i.nome));
  const fotoItem = new Map<number, string>();
  ((fotos as any).data || []).forEach((f: any) => {
    if (!fotoItem.has(f.iditem) && f.url_foto) fotoItem.set(f.iditem, f.url_foto);
  });
  const nomePessoa = new Map<number, string>();
  ((pessoas as any).data || []).forEach((u: any) => nomePessoa.set(u.id, u.fullName));

  const alugueis: AluguelHistorico[] = reais.map((s) => {
    const souLocador = s.idlocador === idUsuario;
    const outra = souLocador ? s.idlocatario : s.idlocador;
    return {
      idsolicitacao: s.idsolicitacao,
      iditem: s.iditem,
      idlocador: s.idlocador,
      idlocatario: s.idlocatario,
      data_solicitacao: s.data_solicitacao ?? null,
      data_inicio_prevista: s.data_inicio_prevista,
      data_fim_prevista: s.data_fim_prevista,
      valor_total_previsto: s.valor_total_previsto,
      status: s.status,
      item_nome: nomeItem.get(s.iditem) ?? (s.iditem ? `Item #${s.iditem}` : 'Item removido'),
      item_foto: fotoItem.get(s.iditem) ?? null,
      outra_parte_nome: nomePessoa.get(outra) ?? (souLocador ? 'Locatário' : 'Locador'),
    };
  });

  return { alugueis, pagamentos };
}
