import { SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2.57.4";
import {
  createServiceClient,
  fetchWithTimeout,
  isAuthorizedInternal,
  isLiveModeCompativel,
  isSandboxEnv,
  jsonResponse,
  obterAccessTokenLocador,
  processOrderViaRpc,
  processPaymentViaRpc,
} from "../_shared/mp.ts";

Deno.serve(async (req) => {
  if (req.method !== "POST") {
    return jsonResponse({ error: "Método não permitido" }, 405);
  }
  if (!isAuthorizedInternal(req)) {
    return jsonResponse({ error: "Acesso interno não autorizado" }, 401);
  }

  const mpAccessToken = Deno.env.get("MP_ACCESS_TOKEN") ?? "";
  const supabase = createServiceClient();
  const limiteIdade = new Date(Date.now() - 15 * 60 * 1000).toISOString();

  const { data: pendentes, error } = await supabase
    .from("solicitacao_aluguel")
    .select("idsolicitacao, idlocador, codigo_referencia, pagamento_expira_em")
    .eq("eh_moderacao", false)
    .eq("status", "aguardando_pagamento")
    .lt("data_solicitacao", limiteIdade)
    .limit(50);

  if (error) {
    return jsonResponse({ error: error.message }, 500);
  }

  const expectedLiveMode = !isSandboxEnv();
  const endDate = new Date().toISOString();
  const beginDate = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString();
  let reconciliados = 0;

  for (const sol of pendentes ?? []) {
    const ref = String(sol.codigo_referencia);
    try {
      // 1) Pagamentos Split Marketplace (Checkout Pro /v1/payments/search com token do locador)
      const cred = await obterAccessTokenLocador(supabase, Number(sol.idlocador));
      if (cred.ok && cred.accessToken) {
        const paySearchRes = await fetchWithTimeout(
          `https://api.mercadopago.com/v1/payments/search?external_reference=${encodeURIComponent(ref)}&sort=date_created&criteria=desc`,
          {
            method: "GET",
            headers: { Authorization: `Bearer ${cred.accessToken}` },
          },
          6000,
        );
        if (paySearchRes.ok) {
          const body = (await paySearchRes.json()) as { results?: Array<Record<string, unknown>> };
          const results = Array.isArray(body.results) ? body.results : [];
          for (const payment of results) {
            if (typeof payment.live_mode === "boolean" && !isLiveModeCompativel(payment.live_mode)) continue;
            await processPaymentViaRpc(supabase, payment);
            reconciliados++;
          }
        }
      }

      // 2) Fallback legado pré-V1 (Orders API)
      if (mpAccessToken) {
        const searchRes = await fetchWithTimeout(
          `https://api.mercadopago.com/v1/orders?external_reference=${encodeURIComponent(ref)}&begin_date=${encodeURIComponent(beginDate)}&end_date=${encodeURIComponent(endDate)}`,
          {
            method: "GET",
            headers: { Authorization: `Bearer ${mpAccessToken}` },
          },
          6000,
        );

        if (searchRes.ok) {
          const body = (await searchRes.json()) as { data?: Array<Record<string, unknown>> };
          const orders = Array.isArray(body.data) ? body.data : [];

          for (const order of orders) {
            if (typeof order.live_mode === "boolean" && !isLiveModeCompativel(order.live_mode)) continue;
            await processOrderViaRpc(supabase, order, expectedLiveMode);
            reconciliados++;
          }
        }
      }
    } catch {
      // Continua nos demais pedidos; próximo ciclo em 30 min reprocessa
    }
  }

  // Expira os pagamentos pendentes antes das indenizações: elas consultam o Mercado
  // Pago uma a uma e podem demorar; a expiração não pode ficar para trás.
  const { data: expirados, error: expErr } = await supabase.rpc("mp_expirar_pagamentos_pendentes");
  if (expErr) console.error("mp-reconcile: mp_expirar_pagamentos_pendentes falhou", expErr.code);

  const indenizacoes = await reconciliarIndenizacoes(supabase);

  return jsonResponse({
    ok: true,
    verificados: pendentes?.length ?? 0,
    pagamentos_reconciliados: reconciliados,
    indenizacoes_verificadas: indenizacoes.verificadas,
    indenizacoes_reconciliadas: indenizacoes.reconciliadas,
    expirados: expirados ?? 0,
  });
});

// Indenizações conferidas por execução (cada uma é uma busca no Mercado Pago).
const LIMITE_INDENIZACOES = 20;

/**
 * Indenizações de acordo ainda não pagas (reclamação aberta pelo locador, aguardando
 * pagamento, pausada ou descumprida sem quitação) que já têm checkout criado e nenhum
 * pagamento aprovado registrado: busca `ind-<id>` no Mercado Pago com o token do
 * locador e processa os achados pelo mesmo caminho idempotente do webhook. Vão
 * primeiro as de checkout mais recente, no máximo LIMITE_INDENIZACOES por execução.
 * Qualquer erro aqui (inclusive tabelas da reclamação ainda não criadas) não atrapalha
 * a reconciliação dos aluguéis.
 */
async function reconciliarIndenizacoes(
  supabase: SupabaseClient,
): Promise<{ verificadas: number; reconciliadas: number }> {
  let verificadas = 0;
  let reconciliadas = 0;
  try {
    const { data: recs, error: recErr } = await supabase
      .from("reclamacao")
      .select("idreclamacao, idsolicitacao")
      .eq("aberta_por", "locador")
      .in("status", ["aguardando_pagamento", "pausada_mp", "acordo_descumprido"])
      .is("quitado_em", null)
      .order("idreclamacao", { ascending: false })
      .limit(500);
    if (recErr || !recs || recs.length === 0) {
      if (recErr) console.error("mp-reconcile: leitura das reclamações falhou", recErr.code);
      return { verificadas, reconciliadas };
    }

    const ids = recs.map((r) => Number(r.idreclamacao));
    const { data: checkouts, error: pgErr } = await supabase
      .from("reclamacao_pagamento")
      .select("idreclamacao, status, criado_em")
      .eq("tipo", "indenizacao")
      .in("idreclamacao", ids);
    if (pgErr) {
      console.error("mp-reconcile: leitura das indenizações falhou", pgErr.code);
      return { verificadas, reconciliadas };
    }
    // Último checkout de cada reclamação; a que já tem pagamento aprovado registrado
    // não é buscada de novo (o webhook já passou por ela).
    const ultimoCheckout = new Map<number, number>();
    const comAprovado = new Set<number>();
    for (const p of checkouts ?? []) {
      const idRec = Number(p.idreclamacao);
      if (String(p.status ?? "").toLowerCase() === "approved") comAprovado.add(idRec);
      const quando = new Date(String(p.criado_em ?? "")).getTime();
      const t = Number.isFinite(quando) ? quando : 0;
      if (!ultimoCheckout.has(idRec) || t > (ultimoCheckout.get(idRec) ?? 0)) ultimoCheckout.set(idRec, t);
    }
    const alvo = recs
      .filter((r) => ultimoCheckout.has(Number(r.idreclamacao)) && !comAprovado.has(Number(r.idreclamacao)))
      .sort((a, b) => (ultimoCheckout.get(Number(b.idreclamacao)) ?? 0) - (ultimoCheckout.get(Number(a.idreclamacao)) ?? 0))
      .slice(0, LIMITE_INDENIZACOES);
    if (alvo.length === 0) return { verificadas, reconciliadas };

    const { data: sols, error: solErr } = await supabase
      .from("solicitacao_aluguel")
      .select("idsolicitacao, idlocador")
      .in("idsolicitacao", [...new Set(alvo.map((r) => Number(r.idsolicitacao)))]);
    if (solErr) {
      console.error("mp-reconcile: leitura dos aluguéis das indenizações falhou", solErr.code);
      return { verificadas, reconciliadas };
    }
    const locadorDe = new Map((sols ?? []).map((s) => [Number(s.idsolicitacao), Number(s.idlocador)]));

    for (const rec of alvo) {
      const idLocador = locadorDe.get(Number(rec.idsolicitacao));
      if (!idLocador) continue;
      verificadas++;
      try {
        const cred = await obterAccessTokenLocador(supabase, idLocador);
        if (!cred.ok || !cred.accessToken) continue;
        const ref = `ind-${Number(rec.idreclamacao)}`;
        const res = await fetchWithTimeout(
          `https://api.mercadopago.com/v1/payments/search?external_reference=${encodeURIComponent(ref)}&sort=date_created&criteria=desc`,
          {
            method: "GET",
            headers: { Authorization: `Bearer ${cred.accessToken}` },
          },
          6000,
        );
        if (!res.ok) continue;
        const body = (await res.json()) as { results?: Array<Record<string, unknown>> };
        const results = Array.isArray(body.results) ? body.results : [];
        for (const payment of results) {
          if (String(payment.external_reference ?? "") !== ref) continue;
          if (typeof payment.live_mode === "boolean" && !isLiveModeCompativel(payment.live_mode)) continue;
          await processPaymentViaRpc(supabase, payment);
          reconciliadas++;
        }
      } catch {
        // Próximo ciclo reprocessa
      }
    }
  } catch (err) {
    console.error("mp-reconcile: erro nas indenizações", err instanceof Error ? err.name : "");
  }
  return { verificadas, reconciliadas };
}
