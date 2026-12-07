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

  const { data: expirados } = await supabase.rpc("mp_expirar_pagamentos_pendentes");

  return jsonResponse({
    ok: true,
    verificados: pendentes?.length ?? 0,
    pagamentos_reconciliados: reconciliados,
    expirados: expirados ?? 0,
  });
});
