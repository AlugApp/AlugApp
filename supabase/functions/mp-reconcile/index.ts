import {
  createServiceClient,
  fetchWithTimeout,
  isAuthorizedInternal,
  isSandboxEnv,
  jsonResponse,
  processOrderViaRpc,
} from "../_shared/mp.ts";

Deno.serve(async (req) => {
  if (req.method !== "POST") {
    return jsonResponse({ error: "Método não permitido" }, 405);
  }
  if (!isAuthorizedInternal(req)) {
    return jsonResponse({ error: "Acesso interno não autorizado" }, 401);
  }

  const mpAccessToken = Deno.env.get("MP_ACCESS_TOKEN") ?? "";
  if (!mpAccessToken) {
    return jsonResponse({ error: "MP_ACCESS_TOKEN não configurado" }, 500);
  }

  const supabase = createServiceClient();
  const limiteIdade = new Date(Date.now() - 15 * 60 * 1000).toISOString();

  // Busca solicitações aguardando pagamento criadas/atualizadas há mais de 15 min
  const { data: pendentes, error } = await supabase
    .from("solicitacao_aluguel")
    .select("idsolicitacao, codigo_referencia, pagamento_expira_em")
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
      // Etapa 8: busca por external_reference na Orders API pois o pedido pode nem ter order_id salvo
      const searchRes = await fetchWithTimeout(
        `https://api.mercadopago.com/v1/orders?external_reference=${encodeURIComponent(ref)}&begin_date=${encodeURIComponent(beginDate)}&end_date=${encodeURIComponent(endDate)}`,
        {
          method: "GET",
          headers: { Authorization: `Bearer ${mpAccessToken}` },
        },
        6000,
      );

      if (!searchRes.ok) continue;
      const body = (await searchRes.json()) as { data?: Array<Record<string, unknown>> };
      const orders = Array.isArray(body.data) ? body.data : [];

      for (const order of orders) {
        if (typeof order.live_mode === "boolean" && order.live_mode !== expectedLiveMode) continue;
        await processOrderViaRpc(supabase, order, expectedLiveMode);
        reconciliados++;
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
