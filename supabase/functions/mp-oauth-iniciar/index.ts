import { createClient } from "https://esm.sh/@supabase/supabase-js@2.57.4";
import {
  assinarOAuthState,
  corsHeaders,
  createServiceClient,
  jsonResponse,
  resolveSafeOAuthReturnBase,
} from "../_shared/mp.ts";

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }
  if (req.method !== "POST") {
    return jsonResponse({ error: "Método não permitido" }, 405);
  }

  try {
    const authHeader = req.headers.get("authorization") ?? "";
    const token = authHeader.replace(/^Bearer\s+/i, "");
    if (!token) {
      return jsonResponse({ error: "Não autenticado" }, 401);
    }

    const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
    const anonKey = Deno.env.get("SUPABASE_ANON_KEY")!;
    const userClient = createClient(supabaseUrl, anonKey, {
      global: { headers: { Authorization: `Bearer ${token}` } },
      auth: { persistSession: false, autoRefreshToken: false },
    });

    const { data: userData, error: userErr } = await userClient.auth.getUser(token);
    if (userErr || !userData?.user) {
      return jsonResponse({ error: "Sessão inválida" }, 401);
    }

    const body = await req.json().catch(() => null);
    const idsolicitacao = body?.idsolicitacao ? Number(body.idsolicitacao) : null;
    const origem = body?.origem === "app" ? "app" : "web";
    const returnBase = resolveSafeOAuthReturnBase(
      body?.return_origin ?? req.headers.get("origin"),
    );

    const service = createServiceClient();
    const { data: perfil } = await service
      .from("users")
      .select("id, is_banned")
      .eq("auth_id", userData.user.id)
      .single();

    if (!perfil) {
      return jsonResponse({ error: "Perfil de usuário não encontrado" }, 404);
    }
    // Conta banida não conecta recebimento (#205).
    if (perfil.is_banned) {
      return jsonResponse({ error: "Sua conta está bloqueada. Fale com o suporte do AlugApp." }, 403);
    }

    const clientId = Deno.env.get("MP_CLIENT_ID")?.trim() ?? "";
    const stateSecret =
      Deno.env.get("MP_OAUTH_STATE_SECRET")?.trim() ||
      Deno.env.get("MP_CLIENT_SECRET")?.trim() ||
      "";

    if (!clientId || !stateSecret) {
      console.error("mp-oauth-iniciar: credenciais OAuth ausentes");
      return jsonResponse(
        { error: "Conexão com o Mercado Pago indisponível no momento. Tente mais tarde." },
        500,
      );
    }

    const state = await assinarOAuthState(
      {
        uid: perfil.id,
        sol: Number.isInteger(idsolicitacao) ? idsolicitacao : null,
        orig: origem,
        ret: returnBase,
        nonce: crypto.randomUUID(),
        exp: Date.now() + 10 * 60 * 1000,
      },
      stateSecret,
    );

    const redirectUri = `${supabaseUrl.replace(/\/+$/, "")}/functions/v1/mp-oauth-callback`;
    const authorizeUrl =
      `https://auth.mercadopago.com.br/authorization` +
      `?client_id=${encodeURIComponent(clientId)}` +
      `&response_type=code` +
      `&platform_id=mp` +
      `&state=${encodeURIComponent(state)}` +
      `&redirect_uri=${encodeURIComponent(redirectUri)}`;

    return jsonResponse({ authorize_url: authorizeUrl });
  } catch (err) {
    console.error("mp-oauth-iniciar: erro interno", err instanceof Error ? err.name : "");
    return jsonResponse({ error: "Erro ao iniciar a conexão com o Mercado Pago" }, 500);
  }
});
