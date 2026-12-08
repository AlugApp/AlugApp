import {
  calcularSplitServerCentavos,
  corsHeaders,
  createServiceClient,
  fetchWithTimeout,
  isSandboxEnv,
  jsonResponse,
  montarPaymentMethodsCheckoutPro,
  obterAccessTokenLocador,
} from "../_shared/mp.ts";
import { usuarioDaRequisicao } from "../_shared/auth.ts";

// Pagamento do acordo de uma reclamação aberta pelo locador: o locatário paga o valor
// acordado mais a tarifa do meio de pagamento, direto na conta Mercado Pago do locador
// (token OAuth dele), sem taxa do AlugApp (marketplace_fee = 0). Serve também para a
// quitação de um acordo descumprido ("Quitar agora"). O valor nunca vem do cliente.

const METODOS_ACEITOS = new Set(["pix", "cartao_credito"]);
// Conta do locador que o app não consegue usar: o "pagar por fora" é liberado.
const MOTIVOS_SEM_CONTA = new Set(["locador_sem_mp", "token_revogado", "token_expirado"]);

/** Mesmo critério das outras funções: erro de regra do banco volta com a mensagem dele. */
function ehErroDeRegra(code: string | undefined): boolean {
  const c = String(code ?? "");
  return /^P0/.test(c) || /^22/.test(c) || /^23/.test(c) || c === "42501" || c === "55000";
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }
  if (req.method !== "POST") {
    return jsonResponse({ error: "Método não permitido" }, 405);
  }

  try {
    const service = createServiceClient();
    const usuario = await usuarioDaRequisicao(req, service);
    if (!usuario.ok) return usuario.resposta;

    // Do cliente só se lê o id da reclamação, o meio (opcional, Pix por padrão) e a origem.
    const body = await req.json().catch(() => null);
    const idreclamacao = Number(body?.idreclamacao);
    const metodoEscolhido =
      typeof body?.metodo_escolhido === "string" && body.metodo_escolhido.trim()
        ? body.metodo_escolhido.trim().toLowerCase()
        : "pix";
    const origemApp = body?.origem === "app";

    if (!Number.isSafeInteger(idreclamacao) || idreclamacao <= 0) {
      return jsonResponse({ error: "idreclamacao inválido" }, 400);
    }
    if (!METODOS_ACEITOS.has(metodoEscolhido)) {
      return jsonResponse({ error: "Escolha uma forma de pagamento válida" }, 400);
    }

    const { data: rec, error: recErr } = await service
      .from("reclamacao")
      .select(
        "idreclamacao, idsolicitacao, aberta_por, status, valor_acordado_centavos, prazo_pagamento_em, quitado_em, por_fora_oferecido_em, recebido_confirmado_em, recebimento_negado_em",
      )
      .eq("idreclamacao", idreclamacao)
      .maybeSingle();
    if (recErr) {
      console.error("mp-criar-pagamento-indenizacao: leitura da reclamação falhou", recErr.code);
      return jsonResponse({ error: "Erro interno ao iniciar pagamento" }, 500);
    }
    if (!rec) {
      return jsonResponse({ error: "Reclamação não encontrada" }, 404);
    }

    const { data: sol, error: solErr } = await service
      .from("solicitacao_aluguel")
      .select("idsolicitacao, iditem, idlocador, idlocatario, eh_moderacao, item(nome)")
      .eq("idsolicitacao", rec.idsolicitacao)
      .maybeSingle();
    if (solErr) {
      console.error("mp-criar-pagamento-indenizacao: leitura do aluguel falhou", solErr.code);
      return jsonResponse({ error: "Erro interno ao iniciar pagamento" }, 500);
    }
    // Quem paga a indenização é o locatário, e só em reclamação aberta pelo locador.
    if (!sol || sol.eh_moderacao || sol.idlocatario !== usuario.id || rec.aberta_por !== "locador") {
      return jsonResponse({ error: "Acesso negado a esta reclamação" }, 403);
    }

    const descumprido = rec.status === "acordo_descumprido";
    if (rec.status === "pausada_mp") {
      return jsonResponse({ error: "A reclamação está pausada por uma disputa no Mercado Pago." }, 409);
    }
    if (!(rec.status === "aguardando_pagamento" || (descumprido && !rec.quitado_em))) {
      return jsonResponse({ error: "Este acordo não está aguardando pagamento." }, 409);
    }
    // Pagamento por fora informado e ainda sem resposta do locador: pagar de novo pelo
    // app cobraria duas vezes.
    if (rec.por_fora_oferecido_em && !rec.recebido_confirmado_em && !rec.recebimento_negado_em) {
      return jsonResponse(
        {
          error: "Você informou que pagou por fora. Aguarde o locador confirmar o recebimento.",
          codigo: "por_fora_aguardando",
        },
        409,
      );
    }

    // Valor acordado gravado no banco, em centavos inteiros.
    const valorAcordadoCentavos = Number(rec.valor_acordado_centavos);
    if (!Number.isSafeInteger(valorAcordadoCentavos) || valorAcordadoCentavos <= 0) {
      console.error("mp-criar-pagamento-indenizacao: valor acordado inválido na reclamação", idreclamacao);
      return jsonResponse({ error: "Valor do acordo inválido" }, 409);
    }

    const { data: tarifa, error: tarifaErr } = await service
      .from("config_tarifas_pagamento")
      .select("aliquota_gateway_bps, tarifa_fixa_centavos")
      .eq("gateway", "mercadopago")
      .eq("metodo", metodoEscolhido)
      .eq("ativo", true)
      .maybeSingle();
    if (tarifaErr || !tarifa) {
      return jsonResponse({ error: "Forma de pagamento indisponível ou inválida" }, 400);
    }

    // O dinheiro cai direto na conta do locador: precisa do token OAuth dele.
    const credLocador = await obterAccessTokenLocador(service, Number(sol.idlocador));
    if (!credLocador.ok || !credLocador.accessToken) {
      if (!MOTIVOS_SEM_CONTA.has(String(credLocador.motivo ?? ""))) {
        // Falha passageira ao renovar o token no Mercado Pago: não libera o "por fora".
        return jsonResponse(
          { error: "Não foi possível falar com o Mercado Pago agora. Tente de novo em alguns minutos." },
          503,
        );
      }
      const { error: porForaErr } = await service.rpc("liberar_por_fora_server", {
        p_idreclamacao: idreclamacao,
      });
      if (porForaErr) {
        console.error("mp-criar-pagamento-indenizacao: liberar_por_fora_server falhou", porForaErr.code);
        if (ehErroDeRegra(porForaErr.code)) {
          return jsonResponse({ error: porForaErr.message }, 409);
        }
        return jsonResponse({ error: "Erro interno ao iniciar pagamento" }, 500);
      }
      return jsonResponse(
        { codigo: "por_fora", error: "Não foi possível pagar pelo app. Combine o pagamento por fora." },
        409,
      );
    }

    // Quem paga a indenização paga o valor mais a tarifa do meio; o locador recebe o valor,
    // sem taxa do AlugApp (alíquota da plataforma 0).
    const split = calcularSplitServerCentavos(
      valorAcordadoCentavos,
      0,
      Number(tarifa.aliquota_gateway_bps),
      Number(tarifa.tarifa_fixa_centavos ?? 0),
    );

    const { data: perfil } = await service
      .from("users")
      .select("email")
      .eq("id", usuario.id)
      .maybeSingle();

    const itemObj = sol.item as { nome?: string } | null;
    const itemNome = itemObj?.nome ?? `Item #${sol.iditem}`;
    const sandbox = isSandboxEnv();
    const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
    const appReturnUrl = Deno.env.get("APP_PUBLIC_URL") ?? "https://alugapp.vercel.app";
    const isPublicHttpsReturn =
      appReturnUrl.startsWith("https://") &&
      !appReturnUrl.includes("localhost") &&
      !appReturnUrl.includes("127.0.0.1");
    const sandboxBuyerEmail = Deno.env.get("MP_SANDBOX_BUYER_EMAIL")?.trim();
    const payerEmail = sandbox ? sandboxBuyerEmail : perfil?.email;

    // Prazo do acordo ainda no futuro: o checkout vence junto. Na quitação de um acordo
    // descumprido (ou com o prazo vencido e ainda não conferido pelo acordos-executar),
    // o checkout não vence: pagar tarde é melhor do que não pagar.
    const prazoMs = rec.prazo_pagamento_em ? new Date(rec.prazo_pagamento_em).getTime() : NaN;
    const venceComPrazo = !descumprido && Number.isFinite(prazoMs) && prazoMs > Date.now();

    const externalReference = `ind-${idreclamacao}`;
    const prefPayload: Record<string, unknown> = {
      items: [
        {
          id: externalReference,
          title: `Indenização AlugApp — ${itemNome}`.slice(0, 256),
          description: `Acordo da reclamação #${idreclamacao} do aluguel #${sol.idsolicitacao}`,
          quantity: 1,
          currency_id: "BRL",
          unit_price: Number((split.valorTotalCentavos / 100).toFixed(2)),
        },
      ],
      marketplace_fee: 0,
      external_reference: externalReference,
      payment_methods: montarPaymentMethodsCheckoutPro(metodoEscolhido, false, 1),
      notification_url: `${supabaseUrl.replace(/\/+$/, "")}/functions/v1/mp-webhook-ingest`,
      expires: venceComPrazo,
      expiration_date_to: venceComPrazo ? rec.prazo_pagamento_em : undefined,
    };

    if (payerEmail) {
      prefPayload.payer = { email: payerEmail };
    }

    if (isPublicHttpsReturn) {
      const returnBounceUrl = `${supabaseUrl.replace(/\/+$/, "")}/functions/v1/mp-retorno-checkout${
        origemApp ? "?origem=app" : ""
      }`;
      prefPayload.back_urls = {
        success: returnBounceUrl,
        pending: returnBounceUrl,
        failure: returnBounceUrl,
      };
      prefPayload.auto_return = "approved";
    }

    const mpRes = await fetchWithTimeout(
      "https://api.mercadopago.com/checkout/preferences",
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${credLocador.accessToken}`,
          "Content-Type": "application/json",
          "X-Idempotency-Key": crypto.randomUUID(),
        },
        body: JSON.stringify(prefPayload),
      },
      8000,
    );

    const mpJson = (await mpRes.json().catch(() => ({}))) as Record<string, unknown>;
    const checkoutUrl =
      (typeof mpJson.init_point === "string" && mpJson.init_point.trim()
        ? mpJson.init_point
        : null) ??
      (typeof mpJson.sandbox_init_point === "string" && mpJson.sandbox_init_point.trim()
        ? mpJson.sandbox_init_point
        : null);

    if (!mpRes.ok || !checkoutUrl || !mpJson.id) {
      const errCode = typeof mpJson.error === "string" ? mpJson.error : "";
      console.error("MP /checkout/preferences (indenização) erro:", mpRes.status, errCode);
      return jsonResponse({ error: "Falha ao criar preferência de pagamento no Mercado Pago" }, 502);
    }

    // valor_centavos = total cobrado de quem paga (acordo + tarifa do meio), como em
    // pagamento.valor_centavos: é o transaction_amount que o Mercado Pago devolve.
    // Sem este registro o link não é entregue.
    const { error: regErr } = await service.from("reclamacao_pagamento").insert({
      idreclamacao,
      tipo: "indenizacao",
      mp_preference_id: String(mpJson.id),
      valor_centavos: split.valorTotalCentavos,
      status: "pendente",
    });
    if (regErr) {
      console.error("mp-criar-pagamento-indenizacao: registro do pagamento falhou", regErr.code);
      return jsonResponse({ error: "Falha ao registrar o pagamento. Tente de novo." }, 500);
    }

    return jsonResponse({
      preference_id: String(mpJson.id),
      checkout_url: checkoutUrl,
      metodo_escolhido: metodoEscolhido,
      valor_acordado_centavos: valorAcordadoCentavos,
      taxa_gateway_estimada_centavos: split.taxaGatewayEstimadaCentavos,
      valor_centavos: split.valorTotalCentavos,
      expira_em: venceComPrazo ? rec.prazo_pagamento_em : null,
      live_mode: !sandbox,
    });
  } catch (err) {
    console.error("mp-criar-pagamento-indenizacao: erro interno", err instanceof Error ? err.name : "");
    return jsonResponse({ error: "Erro interno ao iniciar pagamento" }, 500);
  }
});
