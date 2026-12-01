import { supabase } from './supabaseClient';

export interface CriarPagamentoResponse {
  order_id?: string;
  preference_id: string;
  checkout_url: string;
  external_reference?: string;
  valor_centavos: number;
  expira_em: string | null;
  live_mode: boolean;
}

export const PARAMETROS_RETORNO_MP: readonly string[] = [
  'mp_status',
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

/** Extrai a mensagem real retornada por uma Edge Function do Supabase (inclusive respostas não-2xx). */
export async function extrairErroEdgeFunction(error: unknown, fallback: string): Promise<string> {
  const errObj = error as { message?: string; context?: Response } | null;
  const ctx = errObj?.context;
  let serverMsg: string | null = null;

  if (ctx && typeof ctx.json === 'function') {
    try {
      const reader = typeof ctx.clone === 'function' ? ctx.clone() : ctx;
      const body = await reader.json();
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
    return MSG_SESSAO_EXPIRADA;
  }

  if (serverMsg) return serverMsg;

  const rawMsg = errObj?.message;
  if (!rawMsg) return fallback;
  if (rawMsg.includes('Failed to send a request to the Edge Function')) {
    return 'Serviço de pagamento indisponível no momento. Verifique se as Edge Functions estão publicadas no Supabase.';
  }
  return rawMsg;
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

/**
 * Zero Trust: o cliente envia APENAS o ID da solicitação (e a origem, que só escolhe
 * entre dois destinos de retorno fixos no servidor — nunca uma URL).
 * Valor, external_reference e ordem de pagamento são calculados/criados exclusivamente no servidor.
 */
export async function iniciarPagamentoMercadoPago(
  idsolicitacao: number,
  origem: OrigemCheckout = 'web'
): Promise<{ data: CriarPagamentoResponse | null; error: string | null }> {
  const { data: sessionData } = await supabase.auth.getSession();
  if (!sessionData?.session) {
    return {
      data: null,
      error: 'Sua sessão expirou. Faça login novamente para continuar.',
    };
  }

  const { data, error } = await supabase.functions.invoke('mp-criar-pagamento', {
    body: { idsolicitacao, origem },
  });

  if (error) {
    return {
      data: null,
      error: await extrairErroEdgeFunction(error, 'Não foi possível iniciar o pagamento.'),
    };
  }
  if (data?.error) {
    return { data: null, error: String(data.error) };
  }
  return { data: data as CriarPagamentoResponse, error: null };
}

/** Solicita estorno server-side via Edge Function (valida elegibilidade e consulta API MP). */
export async function solicitarEstornoMercadoPago(
  idsolicitacao: number,
  motivo?: string
): Promise<{ data: EstornarPagamentoResponse | null; error: string | null }> {
  const { data: sessionData } = await supabase.auth.getSession();
  if (!sessionData?.session) {
    return {
      data: null,
      error: 'Sua sessão expirou. Faça login novamente para continuar.',
    };
  }

  const { data, error } = await supabase.functions.invoke('mp-estornar-pagamento', {
    body: { idsolicitacao, motivo },
  });

  if (error) {
    return {
      data: null,
      error: await extrairErroEdgeFunction(error, 'Erro ao solicitar estorno no servidor.'),
    };
  }
  if (data?.error) {
    return { data: null, error: String(data.error) };
  }
  return { data: data as EstornarPagamentoResponse, error: null };
}
