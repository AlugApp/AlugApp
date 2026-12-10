import { createClient, SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2.57.4";
import { ehReferenciaIndenizacao } from "./acordo_regras.ts";

export const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-internal-secret",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

export function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

export function createServiceClient(): SupabaseClient {
  const url = Deno.env.get("SUPABASE_URL")!;
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
  return createClient(url, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

export function isSandboxEnv(): boolean {
  return (Deno.env.get("MP_ENV") ?? "sandbox").toLowerCase() !== "production";
}

/**
 * Em produção exige estritamente `live_mode === true`.
 * Em sandbox aceita também `live_mode === true` porque contas TESTUSER modernas
 * com credenciais `APP_USR-...` emitem pagamentos/webhooks de teste marcados assim.
 */
export function isLiveModeCompativel(liveMode: boolean): boolean {
  if (isSandboxEnv()) return true;
  return liveMode === true;
}

export function isAuthorizedInternal(req: Request): boolean {
  const internalSecret = Deno.env.get("MP_WORKER_INTERNAL_SECRET") ?? "";
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
  const headerSecret = req.headers.get("x-internal-secret") ?? "";
  const authBearer = (req.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "");

  if (internalSecret && timingSafeEqual(headerSecret, internalSecret)) return true;
  if (serviceKey && timingSafeEqual(authBearer, serviceKey)) return true;
  return false;
}

export function timingSafeEqual(a: string, b: string): boolean {
  if (!a || !b) return false;
  const enc = new TextEncoder();
  const ab = enc.encode(a);
  const bb = enc.encode(b);
  if (ab.length !== bb.length) return false;
  let diff = 0;
  for (let i = 0; i < ab.length; i++) {
    diff |= ab[i] ^ bb[i];
  }
  return diff === 0;
}

export async function hmacSha256Hex(secret: string, message: string): Promise<string> {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw",
    enc.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const sig = await crypto.subtle.sign("HMAC", key, enc.encode(message));
  return Array.from(new Uint8Array(sig))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

export function parseSignatureHeader(
  header: string | null,
): { ts: number; v1: string } | null {
  if (!header) return null;
  let tsRaw: string | null = null;
  let v1: string | null = null;

  for (const part of header.split(",")) {
    const [k, v] = part.split("=").map((s) => s.trim());
    if (k === "ts" && v) tsRaw = v;
    if (k === "v1" && v) v1 = v.toLowerCase();
  }

  if (!tsRaw || !v1 || !/^\d+$/.test(tsRaw) || !/^[a-f0-9]{64}$/.test(v1)) {
    return null;
  }

  return { ts: Number(tsRaw), v1 };
}

export function normalizeTsSeconds(ts: number): number {
  return ts > 1e12 ? Math.floor(ts / 1000) : Math.floor(ts);
}

export function buildManifest(params: {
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
  if (params.ts !== undefined && params.ts !== null && String(params.ts) !== "") {
    parts.push(`ts:${params.ts};`);
  }
  return parts.join("");
}

/** Converte decimal (número ou string) para centavos inteiros sem ponto flutuante. */
export function decimalToCents(val: unknown): number {
  if (val === null || val === undefined) return 0;
  const raw = typeof val === "number" ? val.toFixed(2) : String(val).trim().replace(",", ".");
  if (!/^-?\d+(\.\d+)?$/.test(raw)) {
    throw new Error(`Valor monetário inválido: ${String(val)}`);
  }
  const neg = raw.startsWith("-");
  const abs = neg ? raw.slice(1) : raw;
  const [intPart, decPart = ""] = abs.split(".");
  const cents = Number(intPart) * 100 + Number((decPart + "00").slice(0, 2));
  return neg ? -cents : cents;
}

export async function fetchWithTimeout(
  url: string,
  init: RequestInit,
  timeoutMs = 5000,
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

/** Extrai estritamente os 4 últimos dígitos do cartão (PCI-DSS), ou null se inválido. */
export function extractLastFourDigits(val: unknown): string | null {
  if (val === null || val === undefined) return null;
  const s = String(val).trim();
  return /^\d{4}$/.test(s) ? s : null;
}

/** Busca last_four_digits via /v1/payments/{reference_id} quando a Order usa cartão. */
export async function fetchCardLastFourByReferenceId(
  referenceId: string | null,
  accessToken: string,
): Promise<string | null> {
  if (!referenceId || !/^\d+$/.test(referenceId) || !accessToken) return null;
  try {
    const res = await fetchWithTimeout(
      `https://api.mercadopago.com/v1/payments/${encodeURIComponent(referenceId)}`,
      {
        method: "GET",
        headers: { Authorization: `Bearer ${accessToken}` },
      },
      3000,
    );
    if (!res.ok) return null;
    const payJson = (await res.json().catch(() => null)) as Record<string, unknown> | null;
    const card =
      payJson?.card && typeof payJson.card === "object"
        ? (payJson.card as Record<string, unknown>)
        : null;
    return extractLastFourDigits(card?.last_four_digits);
  } catch {
    return null;
  }
}

// Regra de valores do split: fica em split.ts (sem imports do Deno) para o Jest testar.
export { calcularSplitServerCentavos } from "./split.ts";
export type { SplitCalculadoServer } from "./split.ts";


/** Configura `payment_methods` do Checkout Pro travando o meio escolhido e o limite de parcelas. */
export function montarPaymentMethodsCheckoutPro(
  metodo: string,
  permiteParcelamento: boolean,
  maxParcelas: number,
): Record<string, unknown> {
  const m = metodo.trim().toLowerCase();
  if (m === "pix") {
    return {
      excluded_payment_types: [
        { id: "credit_card" },
        { id: "debit_card" },
        { id: "prepaid_card" },
        { id: "ticket" },
        { id: "atm" },
        { id: "digital_currency" },
      ],
      installments: 1,
    };
  }
  if (m === "cartao_credito") {
    const parcelas = permiteParcelamento ? Math.min(12, Math.max(1, Number(maxParcelas || 1))) : 1;
    return {
      excluded_payment_types: [
        { id: "bank_transfer" },
        { id: "ticket" },
        { id: "atm" },
        { id: "debit_card" },
        { id: "prepaid_card" },
        { id: "digital_currency" },
      ],
      installments: parcelas,
    };
  }
  if (m === "saldo_mp" || m === "account_money") {
    return {
      excluded_payment_types: [
        { id: "credit_card" },
        { id: "debit_card" },
        { id: "prepaid_card" },
        { id: "bank_transfer" },
        { id: "ticket" },
        { id: "atm" },
        { id: "digital_currency" },
      ],
      installments: 1,
    };
  }
  throw new Error(`Método de pagamento não suportado: ${metodo}`);
}

function base64UrlEncodeBytes(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function base64UrlDecodeToString(b64u: string): string {
  const b64 = b64u.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((b64u.length + 3) % 4);
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new TextDecoder().decode(bytes);
}

export async function assinarOAuthState(
  payload: Record<string, unknown>,
  secret: string,
): Promise<string> {
  const encodedPayload = base64UrlEncodeBytes(new TextEncoder().encode(JSON.stringify(payload)));
  const macHex = await hmacSha256Hex(secret, encodedPayload);
  return `${encodedPayload}.${macHex}`;
}

export async function verificarOAuthState(
  state: string,
  secret: string,
): Promise<Record<string, unknown> | null> {
  const idx = state.indexOf(".");
  if (idx <= 0) return null;
  const encodedPayload = state.slice(0, idx);
  const sigHex = state.slice(idx + 1).toLowerCase();
  if (!/^[a-f0-9]{64}$/.test(sigHex)) return null;

  const expectedHex = await hmacSha256Hex(secret, encodedPayload);
  if (!timingSafeEqual(expectedHex, sigHex)) return null;

  try {
    const parsed = JSON.parse(base64UrlDecodeToString(encodedPayload)) as Record<string, unknown>;
    const exp = Number(parsed?.exp ?? 0);
    if (!Number.isFinite(exp) || Date.now() > exp) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function resolveSafeAppRedirectBase(): string {
  const fallback = "https://alugapp.vercel.app";
  const raw = (Deno.env.get("APP_PUBLIC_URL") ?? fallback).trim().replace(/\/+$/, "");
  if (raw.startsWith("https://")) return raw;
  if (raw.startsWith("http://localhost:") || raw === "http://localhost") return raw;
  return fallback;
}

/** Allowlist estrita para retorno OAuth: permite localhost apenas quando MP_ENV=sandbox. */
export function resolveSafeOAuthReturnBase(requestedOrigin?: unknown): string {
  const base = resolveSafeAppRedirectBase();
  if (typeof requestedOrigin !== "string") return base;
  const candidate = requestedOrigin.trim().replace(/\/+$/, "");
  if (candidate === base) return base;
  if (
    isSandboxEnv() &&
    (candidate === "http://localhost:3000" ||
      candidate === "http://localhost:3001" ||
      candidate === "http://127.0.0.1:3000")
  ) {
    return candidate;
  }
  return base;
}

type CredencialLocador = {
  external_account_id: string;
  access_token: string | null;
  refresh_token: string | null;
  token_expira_em: string | null;
  status: string;
};

/** Lê a credencial do locador no Vault. `erro`: o banco não respondeu (não é "sem conta"). */
async function lerCredencialLocador(
  supabase: SupabaseClient,
  idLocador: number,
): Promise<{ erro: boolean; cred: CredencialLocador | null }> {
  const { data: rows, error } = await supabase.rpc("mp_obter_credencial_recebedor_server", {
    p_idusuario: idLocador,
    p_gateway: "mercadopago",
  });
  if (error) {
    console.error("obterAccessTokenLocador: leitura da credencial falhou", error.code);
    return { erro: true, cred: null };
  }
  if (!Array.isArray(rows) || rows.length === 0) return { erro: false, cred: null };
  return { erro: false, cred: rows[0] as CredencialLocador };
}

/**
 * Obtém e renova automaticamente (via refresh_token) o token OAuth do locador no Vault.
 * `motivo` quando não há token: `locador_sem_mp`, `token_revogado`, `token_expirado`
 * (sem conta), `falha_refresh_oauth` (renovação falhou) ou `erro_leitura` (o banco não
 * respondeu; quem chama trata como indefinido). Ver `classificarFalhaConta`.
 */
export async function obterAccessTokenLocador(
  supabase: SupabaseClient,
  idLocador: number,
): Promise<{
  ok: boolean;
  accessToken?: string;
  externalAccountId?: string;
  motivo?: string;
}> {
  const lida = await lerCredencialLocador(supabase, idLocador);
  if (lida.erro) {
    // Erro ao ler o banco não é "locador sem conta": quem chama não libera o "por fora"
    // nem registra falha (motivo erro_leitura); tenta de novo depois.
    return { ok: false, motivo: "erro_leitura" };
  }
  const cred = lida.cred;
  if (!cred) {
    return { ok: false, motivo: "locador_sem_mp" };
  }

  if (cred.status !== "ativa" || !cred.access_token) {
    return { ok: false, motivo: cred.status === "revogada" ? "token_revogado" : "locador_sem_mp" };
  }

  const expiraMs = cred.token_expira_em ? new Date(cred.token_expira_em).getTime() : Infinity;
  const faltaMenos24h = expiraMs - Date.now() < 24 * 60 * 60 * 1000;

  if (!faltaMenos24h) {
    return {
      ok: true,
      accessToken: cred.access_token,
      externalAccountId: cred.external_account_id,
    };
  }

  const clientId = Deno.env.get("MP_CLIENT_ID") ?? "";
  const clientSecret = Deno.env.get("MP_CLIENT_SECRET") ?? "";
  if (!cred.refresh_token || !clientId || !clientSecret) {
    return expiraMs > Date.now()
      ? { ok: true, accessToken: cred.access_token, externalAccountId: cred.external_account_id }
      : { ok: false, motivo: "token_expirado" };
  }

  let refreshRes: Response;
  try {
    refreshRes = await fetchWithTimeout(
      "https://api.mercadopago.com/oauth/token",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          client_id: clientId,
          client_secret: clientSecret,
          grant_type: "refresh_token",
          refresh_token: cred.refresh_token,
        }),
      },
      6000,
    );
  } catch {
    // Sem resposta do Mercado Pago: segue com o token atual enquanto ele vale.
    return expiraMs > Date.now()
      ? { ok: true, accessToken: cred.access_token, externalAccountId: cred.external_account_id }
      : { ok: false, motivo: "falha_refresh_oauth" };
  }

  if (!refreshRes.ok) {
    if (refreshRes.status === 400 || refreshRes.status === 401) {
      // Antes de marcar a conta como revogada, relê a credencial: outra execução pode
      // ter renovado o token ao mesmo tempo (o refresh_token antigo deixa de valer) ou
      // o locador pode ter reconectado a conta.
      const relida = await lerCredencialLocador(supabase, idLocador);
      if (relida.erro) return { ok: false, motivo: "erro_leitura" };
      const atual = relida.cred;
      if (!atual || atual.status !== "ativa" || !atual.access_token) {
        return { ok: false, motivo: atual?.status === "revogada" ? "token_revogado" : "locador_sem_mp" };
      }
      if (atual.access_token !== cred.access_token || atual.refresh_token !== cred.refresh_token) {
        const atualExpiraMs = atual.token_expira_em ? new Date(atual.token_expira_em).getTime() : Infinity;
        return atualExpiraMs > Date.now()
          ? { ok: true, accessToken: atual.access_token, externalAccountId: atual.external_account_id }
          : { ok: false, motivo: "falha_refresh_oauth" };
      }
      await supabase.rpc("mp_marcar_status_recebedor_server", {
        p_idusuario: idLocador,
        p_gateway: "mercadopago",
        p_status: "revogada",
      });
      return { ok: false, motivo: "token_revogado" };
    }
    return expiraMs > Date.now()
      ? { ok: true, accessToken: cred.access_token, externalAccountId: cred.external_account_id }
      : { ok: false, motivo: "falha_refresh_oauth" };
  }

  const tok = (await refreshRes.json().catch(() => ({}))) as Record<string, unknown>;
  const newAccess = typeof tok.access_token === "string" ? tok.access_token : null;
  const newRefresh = typeof tok.refresh_token === "string" ? tok.refresh_token : cred.refresh_token;
  const expiresInSec = Number(tok.expires_in ?? 15552000);
  if (!newAccess) {
    return { ok: false, motivo: "falha_refresh_oauth" };
  }

  const novoExpiraIso = new Date(Date.now() + expiresInSec * 1000).toISOString();
  await supabase.rpc("mp_salvar_conta_recebedor_server", {
    p_idusuario: idLocador,
    p_gateway: "mercadopago",
    p_external_account_id: String(tok.user_id ?? cred.external_account_id),
    p_access_token: newAccess,
    p_refresh_token: newRefresh,
    p_token_expira_em: novoExpiraIso,
    p_resumo: null,
    p_status: "ativa",
  });

  return {
    ok: true,
    accessToken: newAccess,
    externalAccountId: String(tok.user_id ?? cred.external_account_id),
  };
}

/** Extrai taxas reais de `fee_details` e `transaction_details.total_paid_amount` do pagamento MP. */
export function extractFeeDetailsCentavos(mpPayment: Record<string, unknown>): {
  taxaGatewayRealCentavos: number | null;
  taxaAlugappRealCentavos: number | null;
  totalPagoComJurosCentavos: number | null;
} {
  const fees = Array.isArray(mpPayment.fee_details)
    ? (mpPayment.fee_details as Array<Record<string, unknown>>)
    : [];

  let gwSum = 0;
  let hasGw = false;
  let appSum = 0;
  let hasApp = false;

  for (const f of fees) {
    const tipo = String(f?.type ?? "").toLowerCase();
    const amountCents = decimalToCents(f?.amount ?? 0);
    if (tipo === "application_fee") {
      appSum += amountCents;
      hasApp = true;
    } else if (tipo) {
      gwSum += amountCents;
      hasGw = true;
    }
  }

  const txDetails =
    mpPayment.transaction_details && typeof mpPayment.transaction_details === "object"
      ? (mpPayment.transaction_details as Record<string, unknown>)
      : null;

  const totalPaidCents =
    txDetails?.total_paid_amount !== undefined && txDetails?.total_paid_amount !== null
      ? decimalToCents(txDetails.total_paid_amount)
      : null;

  return {
    taxaGatewayRealCentavos: hasGw ? gwSum : null,
    taxaAlugappRealCentavos: hasApp ? appSum : null,
    totalPagoComJurosCentavos: totalPaidCents,
  };
}

export async function processPaymentViaRpc(
  supabase: SupabaseClient,
  mpPayment: Record<string, unknown>,
) {
  const amountCents = decimalToCents(mpPayment.transaction_amount ?? 0);
  const externalReference = String(mpPayment.external_reference ?? "");

  // Indenização de acordo (external_reference 'ind-<idreclamacao>'): RPC própria. O valor
  // enviado é o total pago (acordo + tarifa do meio), o mesmo gravado em
  // reclamacao_pagamento.valor_centavos por mp-criar-pagamento-indenizacao. O meio pago e a
  // tarifa real do Mercado Pago (fee_details; sem taxa do AlugApp, marketplace_fee = 0) vão
  // junto: o checkout de Pix aceita o saldo da conta, cuja tarifa pode ser outra, e o banco
  // avisa o administrador quando o locador recebe menos que o acordado. O caminho do
  // pagamento do aluguel, abaixo, não muda.
  if (ehReferenciaIndenizacao(externalReference)) {
    const { taxaGatewayRealCentavos } = extractFeeDetailsCentavos(mpPayment);
    return await supabase.rpc("mp_processar_indenizacao_server", {
      p_external_reference: externalReference,
      p_mp_payment_id: String(mpPayment.id ?? ""),
      p_mp_status: String(mpPayment.status ?? ""),
      p_amount_centavos: amountCents,
      p_currency_id: String(mpPayment.currency_id ?? "BRL"),
      p_live_mode: Boolean(mpPayment.live_mode),
      p_metodo_pagamento: mpPayment.payment_method_id
        ? String(mpPayment.payment_method_id)
        : null,
      p_tipo_pagamento: mpPayment.payment_type_id
        ? String(mpPayment.payment_type_id)
        : null,
      p_taxa_gateway_real_centavos: taxaGatewayRealCentavos,
    });
  }

  const refundedCents = decimalToCents(mpPayment.transaction_amount_refunded ?? 0);
  const pagoEm =
    typeof mpPayment.date_approved === "string" ? mpPayment.date_approved : null;
  const cardObj =
    mpPayment.card && typeof mpPayment.card === "object"
      ? (mpPayment.card as Record<string, unknown>)
      : null;
  const lastFour = extractLastFourDigits(cardObj?.last_four_digits);
  const {
    taxaGatewayRealCentavos,
    taxaAlugappRealCentavos,
    totalPagoComJurosCentavos,
  } = extractFeeDetailsCentavos(mpPayment);

  return await supabase.rpc("mp_processar_pagamento_server", {
    p_external_reference: externalReference,
    p_mp_payment_id: String(mpPayment.id ?? ""),
    p_mp_status: String(mpPayment.status ?? ""),
    p_status_detail: mpPayment.status_detail ? String(mpPayment.status_detail) : null,
    p_amount_centavos: amountCents,
    p_refunded_centavos: refundedCents,
    p_currency_id: String(mpPayment.currency_id ?? "BRL"),
    p_metodo_pagamento: mpPayment.payment_method_id
      ? String(mpPayment.payment_method_id)
      : null,
    p_tipo_pagamento: mpPayment.payment_type_id
      ? String(mpPayment.payment_type_id)
      : null,
    p_live_mode: Boolean(mpPayment.live_mode),
    p_pago_em: pagoEm,
    p_cartao_ultimos4: lastFour,
    p_taxa_gateway_real_centavos: taxaGatewayRealCentavos,
    p_taxa_alugapp_real_centavos: taxaAlugappRealCentavos,
    p_total_pago_com_juros_centavos: totalPagoComJurosCentavos,
  });
}

/** Calcula duração ISO 8601 (clamped entre PT15M e P1D) para `expiration_time` na Orders API. */
export function computeIsoExpirationDuration(expiraEm: string | null): string {
  if (!expiraEm) return "P1D";
  const diffMinutes = Math.ceil((new Date(expiraEm).getTime() - Date.now()) / 60000);
  if (!Number.isFinite(diffMinutes) || diffMinutes <= 0) return "PT15M";
  if (diffMinutes >= 1440) return "P1D";
  return `PT${Math.max(15, diffMinutes)}M`;
}

/** Mapeia o status de uma Order (/v1/orders) para o status canônico esperado pela RPC SQL. */
export function mapOrderStatusToCanonical(
  orderStatus: string,
  amountCents: number,
  refundedCents: number,
): string {
  const s = String(orderStatus ?? "").toLowerCase();
  if (s === "processed") {
    if (refundedCents > 0 && amountCents > 0 && refundedCents >= amountCents) {
      return "refunded";
    }
    return "approved";
  }
  if (s === "refunded") return "refunded";
  if (s === "failed") return "rejected";
  if (s === "canceled" || s === "cancelled" || s === "expired") return "cancelled";
  if (s === "charged_back") return "charged_back";
  if (s === "in_mediation" || s === "disputed") return "in_mediation";
  if (s === "processing") return "in_process";
  return "pending";
}

/** Extrai o total reembolsado em centavos a partir da Order e suas transações. */
export function extractOrderRefundedCents(
  mpOrder: Record<string, unknown>,
  amountCents: number,
): number {
  if (
    mpOrder.total_refunded_amount !== undefined &&
    mpOrder.total_refunded_amount !== null
  ) {
    return decimalToCents(mpOrder.total_refunded_amount);
  }

  const transactions =
    mpOrder.transactions && typeof mpOrder.transactions === "object"
      ? (mpOrder.transactions as Record<string, unknown>)
      : undefined;

  const payments = Array.isArray(transactions?.payments)
    ? (transactions.payments as Array<Record<string, unknown>>)
    : [];
  const refunds = Array.isArray(transactions?.refunds)
    ? (transactions.refunds as Array<Record<string, unknown>>)
    : [];

  let sumPayments = 0;
  for (const p of payments) {
    sumPayments += decimalToCents(p?.refunded_amount ?? 0);
  }

  let sumRefunds = 0;
  for (const r of refunds) {
    const rStatus = String(r?.status ?? "").toLowerCase();
    if (rStatus === "processed" || rStatus === "approved") {
      sumRefunds += decimalToCents(r?.amount ?? 0);
    }
  }

  const maxRefunded = Math.max(sumPayments, sumRefunds);
  if (String(mpOrder.status ?? "").toLowerCase() === "refunded" && maxRefunded === 0) {
    return amountCents;
  }
  return maxRefunded;
}

/** Normaliza uma Order da API /v1/orders e delega à RPC atômica mp_processar_pagamento_server. */
export async function processOrderViaRpc(
  supabase: SupabaseClient,
  mpOrder: Record<string, unknown>,
  fallbackLiveMode?: boolean,
) {
  const rawStatus = String(mpOrder.status ?? "").toLowerCase();
  const amountSource =
    rawStatus === "processed" || rawStatus === "refunded"
      ? mpOrder.total_paid_amount ?? mpOrder.total_amount ?? 0
      : mpOrder.total_amount ?? 0;

  const amountCents = decimalToCents(amountSource);
  const refundedCents = extractOrderRefundedCents(mpOrder, amountCents);
  const canonicalStatus = mapOrderStatusToCanonical(rawStatus, amountCents, refundedCents);

  const transactions =
    mpOrder.transactions && typeof mpOrder.transactions === "object"
      ? (mpOrder.transactions as Record<string, unknown>)
      : undefined;
  const payments = Array.isArray(transactions?.payments)
    ? (transactions.payments as Array<Record<string, unknown>>)
    : [];

  const primaryPayment =
    payments.find((p) => {
      const ps = String(p?.status ?? "").toLowerCase();
      return ps === "processed" || ps === "approved";
    }) ??
    payments[0] ??
    null;

  const paymentMethodObj =
    primaryPayment?.payment_method && typeof primaryPayment.payment_method === "object"
      ? (primaryPayment.payment_method as Record<string, unknown>)
      : null;

  const metodo = paymentMethodObj?.id ?? primaryPayment?.payment_method_id ?? null;
  const tipo = paymentMethodObj?.type ?? primaryPayment?.payment_type_id ?? null;

  const pagoEm =
    canonicalStatus === "approved" || canonicalStatus === "refunded"
      ? typeof primaryPayment?.date_approved === "string"
        ? primaryPayment.date_approved
        : typeof mpOrder.last_updated_date === "string"
          ? mpOrder.last_updated_date
          : null
      : null;

  const liveMode =
    typeof mpOrder.live_mode === "boolean"
      ? mpOrder.live_mode
      : Boolean(fallbackLiveMode ?? !isSandboxEnv());

  const primaryCard =
    primaryPayment?.card && typeof primaryPayment.card === "object"
      ? (primaryPayment.card as Record<string, unknown>)
      : null;

  let lastFour =
    extractLastFourDigits(primaryCard?.last_four_digits) ??
    extractLastFourDigits(paymentMethodObj?.last_four_digits);

  if (
    !lastFour &&
    String(tipo ?? "").toLowerCase().includes("card") &&
    primaryPayment?.reference_id
  ) {
    lastFour = await fetchCardLastFourByReferenceId(
      String(primaryPayment.reference_id),
      Deno.env.get("MP_ACCESS_TOKEN") ?? "",
    );
  }

  return await supabase.rpc("mp_processar_pagamento_server", {
    p_external_reference: String(mpOrder.external_reference ?? ""),
    p_mp_payment_id: String(mpOrder.id ?? ""),
    p_mp_status: canonicalStatus,
    p_status_detail: mpOrder.status_detail ? String(mpOrder.status_detail) : null,
    p_amount_centavos: amountCents,
    p_refunded_centavos: refundedCents,
    p_currency_id: String(mpOrder.currency ?? mpOrder.currency_id ?? "BRL").toUpperCase(),
    p_metodo_pagamento: metodo ? String(metodo) : null,
    p_tipo_pagamento: tipo ? String(tipo) : null,
    p_live_mode: liveMode,
    p_pago_em: pagoEm,
    p_cartao_ultimos4: lastFour,
  });
}
