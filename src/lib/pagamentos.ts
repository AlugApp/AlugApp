import { supabase } from './supabaseClient';

export interface CriarPagamentoResponse {
  order_id?: string;
  preference_id: string;
  checkout_url: string;
  external_reference?: string;
  metodo_escolhido?: string;
  valor_anuncio_centavos?: number;
  valor_locador_centavos?: number;
  taxa_alugapp_centavos?: number;
  taxa_gateway_estimada_centavos?: number;
  valor_centavos: number;
  expira_em: string | null;
  live_mode: boolean;
}

export interface TarifaPagamentoConfig {
  id: number;
  gateway: string;
  metodo: string;
  rotulo: string;
  aliquota_plataforma_bps: number;
  aliquota_gateway_bps: number;
  tarifa_fixa_centavos: number;
  ativo: boolean;
  ordem: number;
  sincronizado_em?: string | null;
  atualizado_em?: string | null;
}

export interface CalculoSplitPagamento {
  /** Valor do anúncio (o valor combinado no pedido). */
  valorAnuncioCentavos: number;
  /** O que cai na conta do locador: valor do anúncio menos a taxa do AlugApp. */
  valorLocadorCentavos: number;
  /** Taxa do AlugApp, descontada do locador (vai no `marketplace_fee`). */
  taxaAlugappCentavos: number;
  /** Tarifa do Mercado Pago somada ao total que o locatário paga. */
  taxaGatewayEstimadaCentavos: number;
  /** Total que o locatário paga: valor do anúncio + tarifa do Pix ou do cartão. */
  valorTotalCentavos: number;
}

export interface OpcaoPagamentoCalculada extends CalculoSplitPagamento {
  metodo: string;
  rotulo: string;
  aliquotaPlataformaBps: number;
  aliquotaGatewayBps: number;
  tarifaFixaCentavos: number;
  detalheParcelamento: string | null;
}

export interface ContaRecebedorResumo {
  conectada: boolean;
  gateway: string;
  status: 'nao_conectada' | 'pendente' | 'ativa' | 'revogada' | 'bloqueada';
  resumo: {
    tipo?: string;
    label?: string;
    mp_user_id?: string;
  };
  expira_em: string | null;
  /**
   * true quando a consulta falhou (rede, servidor): não se sabe se a conta
   * está conectada. Nesse caso conectada vem false, mas não quer dizer
   * "não conectada": quem chama não deve pedir para conectar.
   */
  erro?: boolean;
}

export const TARIFAS_FALLBACK_PADRAO: readonly TarifaPagamentoConfig[] = [
  {
    id: 1,
    gateway: 'mercadopago',
    metodo: 'pix',
    rotulo: 'Pix',
    aliquota_plataforma_bps: 1000,
    aliquota_gateway_bps: 99,
    tarifa_fixa_centavos: 0,
    ativo: true,
    ordem: 1,
  },
  {
    id: 2,
    gateway: 'mercadopago',
    metodo: 'cartao_credito',
    rotulo: 'Cartão de Crédito',
    aliquota_plataforma_bps: 1000,
    aliquota_gateway_bps: 498,
    tarifa_fixa_centavos: 0,
    ativo: true,
    ordem: 2,
  },
];

/** Formata basis points em percentual pt-BR (ex.: 99 -> "0,99%", 1000 -> "10%"). */
export function formatarPercentualBps(bps: number): string {
  const pct = bps / 100;
  return `${Number.isInteger(pct) ? String(pct) : pct.toFixed(2).replace('.', ',')}%`;
}

/** Formata centavos inteiros como moeda brasileira ("R$ 111,10"). */
export function formatarCentavosBRL(centavos: number): string {
  return `R$ ${(Number(centavos || 0) / 100).toFixed(2).replace('.', ',')}`;
}

/** Taxa padrão do AlugApp (10%) em basis points, usada quando a tabela de tarifas não carrega. */
export const ALIQUOTA_PLATAFORMA_PADRAO_BPS = 1000;

/**
 * Quanto o locador recebe de um aluguel: a taxa do AlugApp sai do valor dele.
 * taxa = round(B * aliquota / 10000); recebe = B - taxa.
 */
export function calcularRecebimentoLocador(
  valorAnuncioCentavos: number,
  aliquotaPlataformaBps: number = ALIQUOTA_PLATAFORMA_PADRAO_BPS
): { taxaAlugappCentavos: number; valorLocadorCentavos: number } {
  const base = Math.max(0, Math.round(Number(valorAnuncioCentavos) || 0));
  const bps = Number(aliquotaPlataformaBps);
  const taxaAlugappCentavos = Math.round((base * (Number.isFinite(bps) ? bps : 0)) / 10000);
  return { taxaAlugappCentavos, valorLocadorCentavos: base - taxaAlugappCentavos };
}

/**
 * Regra de valores em centavos inteiros (a mesma de `calcularSplitServerCentavos`
 * em `supabase/functions/_shared/mp.ts`):
 * 1) Taxa do AlugApp = round(B * aliquotaPlataformaBps / 10000). Sai do locador (`marketplace_fee`).
 * 2) Total pago pelo locatário = ceil((B + tarifaFixa) * 10000 / (10000 - aliquotaGatewayBps)).
 *    O Mercado Pago desconta a tarifa dele do vendedor; arredondar para cima garante que
 *    sobra pelo menos B antes da taxa do AlugApp.
 * 3) O locador recebe B - taxa do AlugApp.
 */
export function calcularSplitPagamento(
  valorAnuncioCentavos: number,
  tarifa: {
    aliquotaPlataformaBps: number;
    aliquotaGatewayBps: number;
    tarifaFixaCentavos?: number;
  }
): CalculoSplitPagamento {
  if (!Number.isInteger(valorAnuncioCentavos) || valorAnuncioCentavos <= 0) {
    throw new Error('Valor base do aluguel inválido.');
  }
  const pBps = Number(tarifa.aliquotaPlataformaBps);
  const gBps = Number(tarifa.aliquotaGatewayBps);
  const fixa = Math.max(0, Math.round(Number(tarifa.tarifaFixaCentavos ?? 0)));

  if (!Number.isFinite(pBps) || pBps < 0 || pBps > 5000) {
    throw new Error('Alíquota da plataforma inválida.');
  }
  if (!Number.isFinite(gBps) || gBps < 0 || gBps >= 10000) {
    throw new Error('Alíquota do gateway inválida.');
  }

  const { taxaAlugappCentavos, valorLocadorCentavos } = calcularRecebimentoLocador(
    valorAnuncioCentavos,
    pBps
  );
  const valorTotalCentavos = Math.ceil(((valorAnuncioCentavos + fixa) * 10000) / (10000 - gBps));
  const taxaGatewayEstimadaCentavos = valorTotalCentavos - valorAnuncioCentavos;

  return {
    valorAnuncioCentavos,
    valorLocadorCentavos,
    taxaAlugappCentavos,
    taxaGatewayEstimadaCentavos,
    valorTotalCentavos,
  };
}

/** Taxa do AlugApp para mostrar ao locador antes de saber o meio de pagamento. */
export interface TaxaAlugappExibicao {
  /** Maior taxa entre os meios ativos (pior caso para o locador). */
  bps: number;
  /** true quando os meios ativos têm taxas diferentes. */
  variaPorMeio: boolean;
}

export const TAXA_ALUGAPP_PADRAO: TaxaAlugappExibicao = {
  bps: ALIQUOTA_PLATAFORMA_PADRAO_BPS,
  variaPorMeio: false,
};

/** Lê a taxa do AlugApp das tarifas ativas (editáveis no Admin); sem tarifa válida, 10%. */
export function taxaAlugappDasTarifas(tarifas: readonly TarifaPagamentoConfig[] | null | undefined): TaxaAlugappExibicao {
  const taxas = (tarifas ?? [])
    .filter((t) => t.ativo)
    .map((t) => Number(t.aliquota_plataforma_bps))
    .filter((bps) => Number.isFinite(bps) && bps >= 0 && bps <= 5000);
  if (taxas.length === 0) return TAXA_ALUGAPP_PADRAO;
  const maior = Math.max(...taxas);
  return { bps: maior, variaPorMeio: taxas.some((bps) => bps !== maior) };
}

/**
 * Texto para o locador: a taxa do AlugApp sai do valor que ele recebe, com um exemplo.
 * Padrão: "Taxa do AlugApp: 10% de cada aluguel, descontada do valor que você recebe.
 * Num aluguel de R$ 10,00 você recebe R$ 9,00."
 * Se a taxa muda conforme o meio de pagamento, mostra a maior ("até 12%") e o mínimo que ele recebe.
 */
export function textoTaxaAlugappLocador(
  exemploCentavos = 1000,
  taxa: TaxaAlugappExibicao = TAXA_ALUGAPP_PADRAO,
  rotuloExemplo = 'Num aluguel de'
): string {
  const base = Number.isInteger(exemploCentavos) && exemploCentavos > 0 ? exemploCentavos : 1000;
  const { valorLocadorCentavos } = calcularRecebimentoLocador(base, taxa.bps);
  const percentual = taxa.variaPorMeio
    ? `até ${formatarPercentualBps(taxa.bps)} de cada aluguel, conforme o meio de pagamento,`
    : `${formatarPercentualBps(taxa.bps)} de cada aluguel,`;
  return (
    `Taxa do AlugApp: ${percentual} descontada do valor que você recebe. ` +
    `${rotuloExemplo} ${formatarCentavosBRL(base)} você recebe ${taxa.variaPorMeio ? 'pelo menos ' : ''}${formatarCentavosBRL(valorLocadorCentavos)}.`
  );
}

/** Gera as opções ativas de pagamento ordenadas para exibição transparente ao locatário. */
export function calcularOpcoesPagamento(
  valorAnuncioCentavos: number,
  tarifas: readonly TarifaPagamentoConfig[],
  opcoesCartao?: { permiteParcelamento?: boolean; maxParcelas?: number }
): OpcaoPagamentoCalculada[] {
  if (!Number.isInteger(valorAnuncioCentavos) || valorAnuncioCentavos <= 0) return [];
  const permite = Boolean(opcoesCartao?.permiteParcelamento);
  const maxParcelas = Math.min(12, Math.max(1, Number(opcoesCartao?.maxParcelas ?? 1)));

  return [...tarifas]
    .filter((t) => t.ativo)
    .sort((a, b) => a.ordem - b.ordem)
    .map((t) => {
      const split = calcularSplitPagamento(valorAnuncioCentavos, {
        aliquotaPlataformaBps: t.aliquota_plataforma_bps,
        aliquotaGatewayBps: t.aliquota_gateway_bps,
        tarifaFixaCentavos: t.tarifa_fixa_centavos,
      });

      let detalheParcelamento: string | null = null;
      if (t.metodo === 'cartao_credito') {
        detalheParcelamento =
          permite && maxParcelas > 1
            ? `Parcelamento em até ${maxParcelas}x disponível no checkout`
            : 'Somente à vista (1x)';
      }

      return {
        ...split,
        metodo: t.metodo,
        rotulo: t.rotulo,
        aliquotaPlataformaBps: t.aliquota_plataforma_bps,
        aliquotaGatewayBps: t.aliquota_gateway_bps,
        tarifaFixaCentavos: t.tarifa_fixa_centavos,
        detalheParcelamento,
      };
    });
}

export const PARAMETROS_RETORNO_MP: readonly string[] = [
  'mp_status',
  'mp_oauth',
  'mp_oauth_status',
  'ref',
  'collection_id',
  'collection_status',
  'payment_id',
  'status',
  'external_reference',
  'payment_type',
  'merchant_order_id',
  'preference_id',
  'site_id',
  'processing_mode',
  'merchant_account_id',
  'order_id',
];

/** Remove parâmetros de retorno do Mercado Pago mantendo intactos parâmetros legítimos (ex.: OAuth ?code=). */
export function sanitizarSearchRetornoMP(search: string): {
  searchLimpo: string;
  removeu: boolean;
} {
  if (!search) return { searchLimpo: '', removeu: false };
  const params = new URLSearchParams(search.startsWith('?') ? search.slice(1) : search);
  let removeu = false;
  for (const chave of PARAMETROS_RETORNO_MP) {
    if (params.has(chave)) {
      params.delete(chave);
      removeu = true;
    }
  }
  const rest = params.toString();
  return {
    searchLimpo: rest ? `?${rest}` : '',
    removeu,
  };
}

/** Limpa a URL da barra de endereços caso algum redirecionamento externo anexe dados do Mercado Pago. */
export function limparUrlRetornoMP(): boolean {
  if (typeof window === 'undefined' || !window.location) return false;
  const { searchLimpo, removeu } = sanitizarSearchRetornoMP(window.location.search);
  if (!removeu) return false;
  if (window.history && typeof window.history.replaceState === 'function') {
    const cleanUrl = `${window.location.pathname || '/'}${searchLimpo}${window.location.hash || ''}`;
    window.history.replaceState({}, document.title, cleanUrl);
  }
  return true;
}

export interface EstornarPagamentoResponse {
  ok: boolean;
  status_pagamento: string;
  refunded_centavos?: number;
}

/** Converte valor monetário decimal para centavos inteiros sem imprecisão de ponto flutuante. */
export function reaisParaCentavos(valor: number | string): number {
  const raw = typeof valor === 'number' ? valor.toFixed(2) : String(valor).trim().replace(',', '.');
  if (!/^-?\d+(\.\d+)?$/.test(raw)) {
    throw new Error(`Valor monetário inválido: ${valor}`);
  }
  const neg = raw.startsWith('-');
  const abs = neg ? raw.slice(1) : raw;
  const [intPart, decPart = ''] = abs.split('.');
  const cents = Number(intPart) * 100 + Number((decPart + '00').slice(0, 2));
  return neg ? -cents : cents;
}

/** Extrai ts e v1 do cabeçalho x-signature do Mercado Pago ("ts=...,v1=..."). */
export function extrairAssinaturaMP(header: string | null): { ts: number; v1: string } | null {
  if (!header) return null;
  let tsRaw: string | null = null;
  let v1: string | null = null;

  for (const part of header.split(',')) {
    const [k, v] = part.split('=').map((s) => s.trim());
    if (k === 'ts' && v) tsRaw = v;
    if (k === 'v1' && v) v1 = v.toLowerCase();
  }

  if (!tsRaw || !v1 || !/^\d+$/.test(tsRaw) || !/^[a-f0-9]{64}$/.test(v1)) {
    return null;
  }

  return { ts: Number(tsRaw), v1 };
}

/** Normaliza timestamp do MP (ms > 1e12 -> segundos). */
export function normalizarTimestampMP(ts: number): number {
  return ts > 1e12 ? Math.floor(ts / 1000) : Math.floor(ts);
}

/** Monta o manifest oficial do webhook do Mercado Pago omitindo campos ausentes. */
export function montarManifestMercadoPago(params: {
  dataId?: string | null;
  requestId?: string | null;
  ts?: number | string | null;
}): string {
  const parts: string[] = [];
  if (params.dataId) {
    const normalizedId = /^[0-9]+$/.test(params.dataId)
      ? params.dataId
      : params.dataId.toLowerCase();
    parts.push(`id:${normalizedId};`);
  }
  if (params.requestId) {
    parts.push(`request-id:${params.requestId};`);
  }
  if (params.ts !== undefined && params.ts !== null && String(params.ts) !== '') {
    parts.push(`ts:${params.ts};`);
  }
  return parts.join('');
}

/** Chave de idempotência para não ignorar reembolsos totais nem reembolsos parciais. */
export function montarEventKeyMP(
  paymentId: string,
  status: string,
  refundedCentavos: number
): string {
  return `${paymentId}:${status}:${refundedCentavos}`;
}

/** Mapeia status da API de Orders (/v1/orders) para o status canônico do banco. */
export function mapearStatusOrderMP(
  orderStatus: string,
  amountCentavos: number,
  refundedCentavos: number
): string {
  const s = String(orderStatus ?? '').toLowerCase();
  if (s === 'processed') {
    if (refundedCentavos > 0 && amountCentavos > 0 && refundedCentavos >= amountCentavos) {
      return 'refunded';
    }
    return 'approved';
  }
  if (s === 'refunded') return 'refunded';
  if (s === 'failed') return 'rejected';
  if (s === 'canceled' || s === 'cancelled' || s === 'expired') return 'cancelled';
  if (s === 'charged_back') return 'charged_back';
  if (s === 'in_mediation' || s === 'disputed') return 'in_mediation';
  if (s === 'processing') return 'in_process';
  return 'pending';
}

const MSG_SESSAO_EXPIRADA =
  'Sua sessão expirou ou foi encerrada em outra aba. Faça login novamente para continuar.';

/** Extrai mensagem e código estruturado retornados por uma Edge Function. */
export async function extrairDetalhesErroEdgeFunction(
  error: unknown,
  fallback: string
): Promise<{ mensagem: string; codigo: string | null }> {
  const errObj = error as { message?: string; context?: Response } | null;
  const ctx = errObj?.context;
  let serverMsg: string | null = null;
  let codigo: string | null = null;

  if (ctx && typeof ctx.json === 'function') {
    try {
      const reader = typeof ctx.clone === 'function' ? ctx.clone() : ctx;
      const body = await reader.json();
      if (body?.codigo) codigo = String(body.codigo);
      if (body?.error) serverMsg = String(body.error);
      else if (body?.message) serverMsg = String(body.message);
    } catch {
      // Response sem JSON válido; segue para status/message
    }
  }

  if (
    ctx?.status === 401 ||
    (serverMsg && /sess[aã]o inv[aá]lida|invalid jwt|n[aã]o autenticado/i.test(serverMsg))
  ) {
    return { mensagem: MSG_SESSAO_EXPIRADA, codigo };
  }

  if (serverMsg) return { mensagem: serverMsg, codigo };

  const rawMsg = errObj?.message;
  if (!rawMsg) return { mensagem: fallback, codigo };
  if (rawMsg.includes('Failed to send a request to the Edge Function')) {
    return {
      mensagem:
        'Serviço de pagamento indisponível no momento. Verifique se as Edge Functions estão publicadas no Supabase.',
      codigo,
    };
  }
  return { mensagem: rawMsg, codigo };
}

/** Extrai a mensagem real retornada por uma Edge Function do Supabase (inclusive respostas não-2xx). */
export async function extrairErroEdgeFunction(error: unknown, fallback: string): Promise<string> {
  const { mensagem } = await extrairDetalhesErroEdgeFunction(error, fallback);
  return mensagem;
}

const BANDEIRAS_CARTAO: Record<string, string> = {
  visa: 'Visa',
  master: 'Mastercard',
  mastercard: 'Mastercard',
  elo: 'Elo',
  amex: 'Amex',
  hipercard: 'Hipercard',
  cabal: 'Cabal',
  diners: 'Diners',
};

const TIPOS_CARTAO: Record<string, string> = {
  credit_card: 'Cartão de crédito',
  debit_card: 'Cartão de débito',
  prepaid_card: 'Cartão pré-pago',
};

/** Formata a forma de pagamento exibindo apenas os 4 últimos dígitos do cartão (PCI-DSS). */
export function formatarFormaPagamentoMP(
  metodo?: string | null,
  tipo?: string | null,
  ultimos4?: string | null
): string {
  const m = String(metodo ?? '').trim().toLowerCase();
  const t = String(tipo ?? '').trim().toLowerCase();
  const digitos = ultimos4 && /^\d{4}$/.test(String(ultimos4).trim()) ? String(ultimos4).trim() : null;

  if (m === 'pix' || t === 'bank_transfer') return 'Pix';
  if (m === 'account_money' || t === 'account_money') return 'Saldo Mercado Pago';
  if (t === 'ticket' || m === 'bolbradesco' || m === 'pec') return 'Boleto';

  const bandeira = BANDEIRAS_CARTAO[m];
  const tipoCartao = TIPOS_CARTAO[t];
  if (t.includes('card') || bandeira) {
    const partes = [tipoCartao || 'Cartão'];
    if (bandeira) partes.push(bandeira);
    if (digitos) partes.push(`•••• ${digitos}`);
    return partes.join(' ');
  }

  return metodo || 'Mercado Pago';
}

/** Traduz o status do pagamento/tentativa no Mercado Pago para rótulo e estilo visual. */
export function formatarStatusPagamentoMP(status?: string | null): {
  label: string;
  className: string;
} {
  const s = String(status ?? '').trim().toLowerCase();
  switch (s) {
    case 'approved':
      return { label: 'Aprovado', className: 'bg-green-100 text-green-700' };
    case 'refunded':
      return { label: 'Estornado', className: 'bg-emerald-100 text-emerald-700' };
    case 'pending':
    case 'in_process':
    case 'authorized':
      return { label: 'Pendente', className: 'bg-amber-100 text-amber-700' };
    case 'rejected':
      return { label: 'Recusado', className: 'bg-red-100 text-red-700' };
    case 'cancelled':
      return { label: 'Cancelado', className: 'bg-gray-100 text-gray-600' };
    case 'in_mediation':
      return { label: 'Em disputa', className: 'bg-amber-100 text-amber-800' };
    case 'charged_back':
      return { label: 'Contestado', className: 'bg-red-100 text-red-800' };
    default:
      return { label: status || 'Desconhecido', className: 'bg-gray-100 text-gray-700' };
  }
}

/** De onde o checkout foi aberto: define para onde o Mercado Pago devolve o usuário. */
export type OrigemCheckout = 'web' | 'app';

/** Busca as tarifas ativas configuradas no banco (com fallback seguro se a tabela ainda não existir). */
export async function buscarTarifasPagamento(
  gateway = 'mercadopago'
): Promise<TarifaPagamentoConfig[]> {
  try {
    const { data, error } = await supabase
      .from('config_tarifas_pagamento')
      .select(
        'id, gateway, metodo, rotulo, aliquota_plataforma_bps, aliquota_gateway_bps, tarifa_fixa_centavos, ativo, ordem, sincronizado_em, atualizado_em'
      )
      .eq('gateway', gateway)
      .eq('ativo', true)
      .order('ordem', { ascending: true });

    if (error || !data || data.length === 0) {
      return [...TARIFAS_FALLBACK_PADRAO];
    }
    return data as TarifaPagamentoConfig[];
  } catch {
    return [...TARIFAS_FALLBACK_PADRAO];
  }
}

/**
 * Consulta de forma segura apenas o status da própria conta Mercado Pago conectada (nunca tokens).
 * A função do banco sempre responde um objeto (inclusive "não conectada"); erro ou resposta
 * vazia é falha de consulta e volta com erro = true.
 */
export async function buscarMinhaContaRecebedor(
  gateway = 'mercadopago'
): Promise<ContaRecebedorResumo> {
  const semResposta: ContaRecebedorResumo = {
    conectada: false,
    gateway,
    status: 'nao_conectada',
    resumo: {},
    expira_em: null,
    erro: true,
  };
  try {
    const { data, error } = await supabase.rpc('minha_conta_recebedor', {
      p_gateway: gateway,
    });
    if (error || !data || typeof data !== 'object') return semResposta;
    const obj = data as Record<string, unknown>;
    return {
      conectada: Boolean(obj.conectada),
      gateway: String(obj.gateway ?? gateway),
      status: (obj.status as ContaRecebedorResumo['status']) ?? 'nao_conectada',
      resumo: (obj.resumo as ContaRecebedorResumo['resumo']) ?? {},
      expira_em: obj.expira_em ? String(obj.expira_em) : null,
    };
  } catch {
    return semResposta;
  }
}

/**
 * Verifica se o locador de uma solicitação já possui conta Mercado Pago ativa conectada.
 * null quando a consulta falhou (rede, servidor): não se sabe, e o Chat não trava o
 * "Pagar" com um motivo que pode ser falso (o servidor recusa se faltar a conta).
 */
export async function locadorSolicitacaoTemContaMP(idsolicitacao: number): Promise<boolean | null> {
  try {
    const { data, error } = await supabase.rpc('locador_solicitacao_tem_conta_mp', {
      p_idsolicitacao: idsolicitacao,
    });
    if (error || typeof data !== 'boolean') return null;
    return data;
  } catch {
    return null;
  }
}

/** Inicia o fluxo OAuth do Mercado Pago Marketplace para o locador conectar sua conta. */
export async function iniciarOAuthMercadoPago(
  idsolicitacao?: number,
  origem: OrigemCheckout = 'web'
): Promise<{ authorizeUrl: string | null; error: string | null }> {
  const { data: sessionData } = await supabase.auth.getSession();
  if (!sessionData?.session) {
    return { authorizeUrl: null, error: MSG_SESSAO_EXPIRADA };
  }

  const { data, error } = await supabase.functions.invoke('mp-oauth-iniciar', {
    body: {
      idsolicitacao: idsolicitacao ?? null,
      origem,
      return_origin: typeof window !== 'undefined' ? window.location.origin : null,
    },
  });

  if (error) {
    return {
      authorizeUrl: null,
      error: await extrairErroEdgeFunction(
        error,
        'Não foi possível iniciar a conexão com o Mercado Pago.'
      ),
    };
  }
  if (!data?.authorize_url) {
    return {
      authorizeUrl: null,
      error: data?.error
        ? String(data.error)
        : 'Resposta inválida ao iniciar conexão com o Mercado Pago.',
    };
  }
  return { authorizeUrl: String(data.authorize_url), error: null };
}

/**
 * Zero Trust: o cliente envia APENAS o ID da solicitação, o método escolhido e a origem.
 * Preço base, taxas, split (marketplace_fee) e preferência são calculados/criados no servidor.
 */
export async function iniciarPagamentoMercadoPago(
  idsolicitacao: number,
  metodoEscolhido: string,
  origem: OrigemCheckout = 'web'
): Promise<{ data: CriarPagamentoResponse | null; error: string | null; codigo?: string | null }> {
  const { data: sessionData } = await supabase.auth.getSession();
  if (!sessionData?.session) {
    return {
      data: null,
      error: 'Sua sessão expirou. Faça login novamente para continuar.',
      codigo: null,
    };
  }

  const { data, error } = await supabase.functions.invoke('mp-criar-pagamento', {
    body: { idsolicitacao, metodo_escolhido: metodoEscolhido, origem },
  });

  if (error) {
    const det = await extrairDetalhesErroEdgeFunction(
      error,
      'Não foi possível iniciar o pagamento.'
    );
    return {
      data: null,
      error: det.mensagem,
      codigo: det.codigo,
    };
  }
  if (data?.error) {
    return {
      data: null,
      error: String(data.error),
      codigo: data.codigo ? String(data.codigo) : null,
    };
  }
  return { data: data as CriarPagamentoResponse, error: null, codigo: null };
}

/** Solicita estorno server-side via Edge Function (valida elegibilidade e consulta API MP). */
/** O pagamento já tem estorno automático registrado (409 estorno_ja_registrado do mp-estornar-pagamento). */
export const MSG_ESTORNO_JA_REGISTRADO = 'O estorno deste pagamento já está registrado. Acompanhe pelo Chat.';
/** mp-estornar-pagamento respondeu 503: não conseguiu consultar a conta, o estorno ou o Mercado Pago. */
export const MSG_ESTORNO_CONSULTA_INDISPONIVEL = 'Não foi possível consultar agora. Tente de novo em alguns minutos.';
/** Outra resposta de erro sem texto do servidor. */
export const MSG_ESTORNO_NAO_PEDIDO = 'Não foi possível pedir o estorno agora. Tente de novo em alguns minutos.';

export async function solicitarEstornoMercadoPago(
  idsolicitacao: number,
  motivo?: string
): Promise<{ data: EstornarPagamentoResponse | null; error: string | null; codigo?: string | null }> {
  const { data: sessionData } = await supabase.auth.getSession();
  if (!sessionData?.session) {
    return {
      data: null,
      error: 'Sua sessão expirou. Faça login novamente para continuar.',
      codigo: null,
    };
  }

  const { data, error } = await supabase.functions.invoke('mp-estornar-pagamento', {
    body: { idsolicitacao, motivo },
  });

  if (error) {
    const fallback = 'Erro ao solicitar estorno no servidor.';
    const det = await extrairDetalhesErroEdgeFunction(error, fallback);
    const errObj = error as { message?: string; context?: { status?: number } } | null;
    // Sem o texto do servidor (corpo vazio ou ilegível), sobra a mensagem genérica do
    // supabase-js, em inglês: troca pelo texto claro do caso.
    const semTextoDoServidor = det.mensagem === fallback || det.mensagem === errObj?.message;
    if (semTextoDoServidor) {
      const status = errObj?.context?.status;
      if (det.codigo === 'estorno_ja_registrado') {
        return { data: null, error: MSG_ESTORNO_JA_REGISTRADO, codigo: det.codigo };
      }
      if (status === 503) {
        return { data: null, error: MSG_ESTORNO_CONSULTA_INDISPONIVEL, codigo: det.codigo };
      }
      return { data: null, error: MSG_ESTORNO_NAO_PEDIDO, codigo: det.codigo };
    }
    return {
      data: null,
      error: det.mensagem,
      codigo: det.codigo,
    };
  }
  if (data?.error) {
    return {
      data: null,
      error: String(data.error),
      codigo: data.codigo ? String(data.codigo) : null,
    };
  }
  return { data: data as EstornarPagamentoResponse, error: null, codigo: null };
}
