import { createClient, SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2.57.4";
import { jsonResponse } from "./mp.ts";

export type UsuarioDaRequisicao =
  | { ok: true; id: number; authId: string; userClient: SupabaseClient }
  | { ok: false; resposta: Response };

/**
 * Autenticação das Edge Functions chamadas pelo app, no padrão de mp-criar-pagamento:
 * Bearer → auth.getUser → perfil em `users` pelo auth_id (service client).
 * Sem token ou sessão inválida → 401; sem perfil → 404; conta banida → 403.
 * Erro de leitura do perfil é lançado (a função responde 500).
 */
export async function usuarioDaRequisicao(
  req: Request,
  service: SupabaseClient,
): Promise<UsuarioDaRequisicao> {
  const authHeader = req.headers.get("authorization") ?? "";
  const token = authHeader.replace(/^Bearer\s+/i, "");
  if (!token) {
    return { ok: false, resposta: jsonResponse({ error: "Não autenticado" }, 401) };
  }

  const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY")!;
  const userClient = createClient(supabaseUrl, anonKey, {
    global: { headers: { Authorization: `Bearer ${token}` } },
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const { data: userData, error: userErr } = await userClient.auth.getUser(token);
  if (userErr || !userData?.user) {
    return { ok: false, resposta: jsonResponse({ error: "Sessão inválida" }, 401) };
  }

  const { data: perfil, error: perfilErr } = await service
    .from("users")
    .select("id, is_banned")
    .eq("auth_id", userData.user.id)
    .maybeSingle();

  if (perfilErr) {
    throw new Error(`Leitura do perfil falhou (${perfilErr.code ?? "sem código"})`);
  }
  if (!perfil) {
    return { ok: false, resposta: jsonResponse({ error: "Perfil de usuário não encontrado" }, 404) };
  }
  if (perfil.is_banned) {
    return {
      ok: false,
      resposta: jsonResponse({ error: "Sua conta está bloqueada. Fale com o suporte do AlugApp." }, 403),
    };
  }

  return { ok: true, id: Number(perfil.id), authId: userData.user.id, userClient };
}
