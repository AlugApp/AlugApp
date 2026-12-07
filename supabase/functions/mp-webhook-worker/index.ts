import {
  createServiceClient,
  fetchWithTimeout,
  isAuthorizedInternal,
  isLiveModeCompativel,
  jsonResponse,
  obterAccessTokenLocador,
  processOrderViaRpc,
  processPaymentViaRpc,
} from "../_shared/mp.ts";

const BACKOFF_SECONDS = [30, 120, 600, 1800, 7200];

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
  const { data: jobs, error: reserveErr } = await supabase.rpc(
    "mp_reservar_fila_webhook",
    { p_limite: 10 },
  );

  if (reserveErr) {
    return jsonResponse({ error: reserveErr.message }, 500);
  }

  const lista = Array.isArray(jobs) ? jobs : [];
  let processados = 0;
  let dlq = 0;

  for (const job of lista) {
    try {
      const isOrder =
        job.mp_type === "order" || String(job.mp_data_id).toUpperCase().startsWith("ORD");
      const endpointUrl = isOrder
        ? `https://api.mercadopago.com/v1/orders/${encodeURIComponent(job.mp_data_id)}`
        : `https://api.mercadopago.com/v1/payments/${encodeURIComponent(job.mp_data_id)}`;

      // Para pagamentos Split (Marketplace), consulta com o token OAuth do locador (payload.user_id).
      let tokenConsulta = mpAccessToken;
      if (!isOrder && job.payload && typeof job.payload === "object") {
        const sellerMpUserId = (job.payload as Record<string, unknown>).user_id;
        if (sellerMpUserId !== undefined && sellerMpUserId !== null) {
          const { data: idLocador } = await supabase.rpc(
            "mp_obter_usuario_por_mp_account_server",
            {
              p_external_account_id: String(sellerMpUserId),
              p_gateway: "mercadopago",
            },
          );
          if (typeof idLocador === "number" && idLocador > 0) {
            const cred = await obterAccessTokenLocador(supabase, idLocador);
            if (cred.ok && cred.accessToken) {
              tokenConsulta = cred.accessToken;
            }
          }
        }
      }

      // Etapa 4: Confirmar na API oficial fora da transação SQL (timeout curto 5s)
      let res = await fetchWithTimeout(
        endpointUrl,
        {
          method: "GET",
          headers: { Authorization: `Bearer ${tokenConsulta}` },
        },
        5000,
      );

      // Fallback legado caso o pagamento não pertença à conta do seller ou token legado
      if ((res.status === 401 || res.status === 403 || res.status === 404) && tokenConsulta !== mpAccessToken) {
        res = await fetchWithTimeout(
          endpointUrl,
          {
            method: "GET",
            headers: { Authorization: `Bearer ${mpAccessToken}` },
          },
          5000,
        );
      }

      // 404 tratado à parte: ID de teste do painel ou propagação ainda não concluída
      if (res.status === 404) {
        if (job.tentativas <= 2) {
          const delaySec = job.tentativas === 1 ? 15 : 60;
          await supabase
            .from("mp_webhook_queue")
            .update({
              status: "pendente",
              proxima_tentativa_em: new Date(Date.now() + delaySec * 1000).toISOString(),
              erro_ultimo: "MP 404 (aguardando propagação)",
            })
            .eq("id", job.id);
        } else {
          await supabase
            .from("mp_webhook_queue")
            .update({
              status: "dlq",
              erro_ultimo: "MP 404 persistente (ID fictício ou inexistente)",
              processado_em: new Date().toISOString(),
            })
            .eq("id", job.id);
          await supabase.from("mp_alertas").insert({
            tipo: "dlq_item",
            severidade: "warning",
            mp_payment_id: String(job.mp_data_id),
            detalhes: { queue_id: job.id, motivo: "404 persistente" },
          });
          dlq++;
        }
        continue;
      }

      if (!res.ok) {
        throw new Error(`HTTP ${res.status} ao consultar ${isOrder ? "ordem" : "pagamento"} ${job.mp_data_id}`);
      }

      const mpData = (await res.json()) as Record<string, unknown>;
      if (typeof mpData.live_mode === "boolean" && !isLiveModeCompativel(mpData.live_mode)) {
        await supabase
          .from("mp_webhook_queue")
          .update({
            status: "dlq",
            erro_ultimo: "live_mode divergente da API MP",
            processado_em: new Date().toISOString(),
          })
          .eq("id", job.id);
        await supabase.from("mp_alertas").insert({
          tipo: "live_mode_mismatch",
          severidade: "critical",
          mp_payment_id: String(job.mp_data_id),
          detalhes: { queue_id: job.id, live_mode_api: mpData.live_mode },
        });
        dlq++;
        continue;
      }

      // Etapas 5, 6 e 7: RPC atômica (idempotência + lock + validação centavos + transição)
      const { error: rpcErr } = isOrder
        ? await processOrderViaRpc(supabase, mpData, Boolean(job.live_mode))
        : await processPaymentViaRpc(supabase, mpData);
      if (rpcErr) {
        throw new Error(`RPC erro: ${rpcErr.message}`);
      }

      await supabase
        .from("mp_webhook_queue")
        .update({
          status: "processado",
          erro_ultimo: null,
          processado_em: new Date().toISOString(),
        })
        .eq("id", job.id);
      processados++;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      const esgotado = job.tentativas >= job.max_tentativas;

      if (esgotado) {
        await supabase
          .from("mp_webhook_queue")
          .update({
            status: "dlq",
            erro_ultimo: msg,
            processado_em: new Date().toISOString(),
          })
          .eq("id", job.id);
        await supabase.from("mp_alertas").insert({
          tipo: "dlq_item",
          severidade: "critical",
          mp_payment_id: String(job.mp_data_id),
          detalhes: { queue_id: job.id, erro: msg, tentativas: job.tentativas },
        });
        dlq++;
      } else {
        const delaySec =
          BACKOFF_SECONDS[Math.min(job.tentativas - 1, BACKOFF_SECONDS.length - 1)];
        await supabase
          .from("mp_webhook_queue")
          .update({
            status: "pendente",
            proxima_tentativa_em: new Date(Date.now() + delaySec * 1000).toISOString(),
            erro_ultimo: msg,
          })
          .eq("id", job.id);
      }
    }
  }

  return jsonResponse({
    ok: true,
    reservados: lista.length,
    processados,
    dlq,
  });
});
