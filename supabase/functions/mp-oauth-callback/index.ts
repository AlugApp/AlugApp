import {
  corsHeaders,
  createServiceClient,
  fetchWithTimeout,
  isSandboxEnv,
  resolveSafeOAuthReturnBase,
  verificarOAuthState,
} from "../_shared/mp.ts";

const PAGINA_RETORNO_APP = "/retorno-pagamento.html";

function cleanRedirect(origemApp: boolean, returnBase?: unknown): Response {
  const destino = `${resolveSafeOAuthReturnBase(returnBase)}${origemApp ? PAGINA_RETORNO_APP : "/"}`;
  return new Response(null, {
    status: 303,
    headers: {
      Location: destino,
      "Referrer-Policy": "no-referrer",
      "Cache-Control": "no-store, no-cache, must-revalidate, private",
      Pragma: "no-cache",
      "X-Content-Type-Options": "nosniff",
    },
  });
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }
  if (req.method !== "GET" && req.method !== "HEAD") {
    return new Response("Method Not Allowed", { status: 405 });
  }

  const reqUrl = new URL(req.url);
  const code = reqUrl.searchParams.get("code");
  const state = reqUrl.searchParams.get("state");
  const mpError = reqUrl.searchParams.get("error");

  const stateSecret =
    Deno.env.get("MP_OAUTH_STATE_SECRET")?.trim() ||
    Deno.env.get("MP_CLIENT_SECRET")?.trim() ||
    "";

  if (!state || !stateSecret) {
    return cleanRedirect(false);
  }

  const parsedState = await verificarOAuthState(state, stateSecret);
  if (!parsedState) {
    return cleanRedirect(false);
  }

  const origemApp = parsedState.orig === "app";
  const returnBase = parsedState.ret;
  const idUsuario = Number(parsedState.uid);
  if (!Number.isInteger(idUsuario) || idUsuario <= 0 || mpError || !code) {
    return cleanRedirect(origemApp, returnBase);
  }

  try {
    const clientId = Deno.env.get("MP_CLIENT_ID")?.trim() ?? "";
    const clientSecret = Deno.env.get("MP_CLIENT_SECRET")?.trim() ?? "";
    const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
    if (!clientId || !clientSecret) {
      return cleanRedirect(origemApp, returnBase);
    }

    const redirectUri = `${supabaseUrl.replace(/\/+$/, "")}/functions/v1/mp-oauth-callback`;
    const baseTokenBody = {
      client_id: clientId,
      client_secret: clientSecret,
      grant_type: "authorization_code",
      code,
      redirect_uri: redirectUri,
    };

    let tokenRes = await fetchWithTimeout(
      "https://api.mercadopago.com/oauth/token",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(baseTokenBody),
      },
      8000,
    );

    // Nos logs vai só o status HTTP: a resposta do Mercado Pago não é registrada.
    if (!tokenRes.ok && isSandboxEnv()) {
      console.error("MP OAuth /oauth/token erro sem test_token:", tokenRes.status);
      tokenRes = await fetchWithTimeout(
        "https://api.mercadopago.com/oauth/token",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ ...baseTokenBody, test_token: "true" }),
        },
        8000,
      );
    }

    if (!tokenRes.ok) {
      console.error("MP OAuth /oauth/token erro:", tokenRes.status);
      return cleanRedirect(origemApp, returnBase);
    }

    const tok = (await tokenRes.json().catch(() => ({}))) as Record<string, unknown>;
    const accessToken = typeof tok.access_token === "string" ? tok.access_token : null;
    const refreshToken = typeof tok.refresh_token === "string" ? tok.refresh_token : null;
    const mpUserId = tok.user_id !== undefined && tok.user_id !== null ? String(tok.user_id) : null;
    const expiresInSec = Number(tok.expires_in ?? 15552000);

    if (!accessToken || !mpUserId) {
      return cleanRedirect(origemApp, returnBase);
    }

    let nickname: string | null = null;
    try {
      const meRes = await fetchWithTimeout(
        "https://api.mercadopago.com/users/me",
        {
          method: "GET",
          headers: { Authorization: `Bearer ${accessToken}` },
        },
        3000,
      );
      if (meRes.ok) {
        const meJson = (await meRes.json().catch(() => ({}))) as Record<string, unknown>;
        if (typeof meJson.nickname === "string" && meJson.nickname.trim()) {
          nickname = meJson.nickname.trim().slice(0, 80);
        }
      }
    } catch {
      // Metadado opcional de exibição
    }

    const expiraIso = new Date(Date.now() + expiresInSec * 1000).toISOString();
    const service = createServiceClient();

    // Conta banida depois de iniciar a conexão também não grava (#205).
    const { data: perfil } = await service
      .from("users")
      .select("is_banned")
      .eq("id", idUsuario)
      .maybeSingle();
    if (!perfil || perfil.is_banned) {
      return cleanRedirect(origemApp, returnBase);
    }

    const { error: saveErr } = await service.rpc("mp_salvar_conta_recebedor_server", {
      p_idusuario: idUsuario,
      p_gateway: "mercadopago",
      p_external_account_id: mpUserId,
      p_access_token: accessToken,
      p_refresh_token: refreshToken,
      p_token_expira_em: expiraIso,
      p_resumo: {
        tipo: "mercadopago",
        label: nickname ? `Mercado Pago (${nickname})` : `Conta Mercado Pago #${mpUserId}`,
        mp_user_id: mpUserId,
      },
      p_status: "ativa",
    });

    if (saveErr) {
      console.error("Erro ao salvar conta recebedor:", saveErr.code);
    }
  } catch (err) {
    console.error("Erro inesperado no callback OAuth:", err instanceof Error ? err.name : "");
  }

  return cleanRedirect(origemApp, returnBase);
});
