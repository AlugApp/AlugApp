import { createClient } from "https://esm.sh/@supabase/supabase-js@2.57.4";
import {
  corsHeaders,
  createServiceClient,
  jsonResponse,
} from "../_shared/mp.ts";

function constantTimeBytesEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length === 0 || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a[i] ^ b[i];
  }
  return diff === 0;
}

async function sha256Bytes(text: string): Promise<Uint8Array> {
  const encoded = new TextEncoder().encode(text);
  const digest = await crypto.subtle.digest("SHA-256", encoded);
  return new Uint8Array(digest);
}

function hexToBytes(hex: string): Uint8Array | null {
  const clean = hex.trim().toLowerCase();
  if (!/^[a-f0-9]{64}$/.test(clean)) return null;
  const out = new Uint8Array(32);
  for (let i = 0; i < 32; i++) {
    out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }
  if (req.method !== "POST") {
    return jsonResponse({ error: "Método não permitido." }, 405);
  }

  try {
    const authHeader = req.headers.get("authorization") ?? "";
    const token = authHeader.replace(/^Bearer\s+/i, "").trim();
    if (!token) {
      return jsonResponse({ error: "Não autenticado." }, 401);
    }

    const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
    const anonKey = Deno.env.get("SUPABASE_ANON_KEY")!;
    const userClient = createClient(supabaseUrl, anonKey, {
      global: { headers: { Authorization: `Bearer ${token}` } },
      auth: { persistSession: false, autoRefreshToken: false },
    });

    const { data: userData, error: userErr } = await userClient.auth.getUser(token);
    if (userErr || !userData?.user) {
      return jsonResponse({ error: "Sessão expirada ou inválida. Faça login novamente." }, 401);
    }

    const callerEmail = String(userData.user.email ?? "").trim().toLowerCase();
    if (!callerEmail) {
      return jsonResponse({ error: "Conta sem e-mail identificado." }, 403);
    }

    const service = createServiceClient();

    // Verifica permissão de administrador exclusivamente no servidor
    const appMetaAdmin = (userData.user.app_metadata as Record<string, unknown> | undefined)?.role === "admin";
    const { data: callerAdminRow } = await service
      .from("admins")
      .select("email")
      .eq("email", callerEmail)
      .maybeSingle();

    if (!appMetaAdmin && !callerAdminRow) {
      return jsonResponse({ error: "Acesso restrito a administradores." }, 403);
    }

    const body = await req.json().catch(() => null);
    const targetEmail = String(body?.email ?? "").trim().toLowerCase();
    const acao = String(body?.acao ?? "promover").trim().toLowerCase();
    const senhaAdmin = String(body?.senhaAdmin ?? "").trim();

    if (!targetEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(targetEmail)) {
      return jsonResponse({ error: "E-mail do usuário alvo inválido." }, 400);
    }

    if (acao !== "promover" && acao !== "revogar") {
      return jsonResponse({ error: "Ação inválida. Use 'promover' ou 'revogar'." }, 400);
    }

    if (!senhaAdmin) {
      return jsonResponse({ error: "Informe a senha de segurança de administrador." }, 400);
    }

    // Validação em tempo constante da senha administrativa armazenada apenas nos Supabase Secrets
    const rawSecret = (Deno.env.get("ADMIN_PROMOTION_SECRET") ?? "").trim();
    const hashSecret = (Deno.env.get("ADMIN_PROMOTION_SECRET_HASH") ?? "").trim().toLowerCase();

    let expectedBytes: Uint8Array | null = null;
    if (rawSecret) {
      expectedBytes = await sha256Bytes(rawSecret);
    } else if (hashSecret) {
      expectedBytes = hexToBytes(hashSecret);
    }

    if (!expectedBytes) {
      return jsonResponse(
        { error: "Chave de segurança administrativa não configurada no servidor (ADMIN_PROMOTION_SECRET)." },
        503,
      );
    }

    const actualBytes = await sha256Bytes(senhaAdmin);
    if (!constantTimeBytesEqual(actualBytes, expectedBytes)) {
      return jsonResponse({ error: "Senha de segurança de administrador incorreta." }, 403);
    }

    // Valida que o usuário alvo existe na plataforma. % e _ são curingas no
    // ilike: escapados, a busca casa só o e-mail exato (sem diferenciar maiúsculas).
    const emailExato = targetEmail.replace(/[\\%_]/g, (c) => `\\${c}`);
    const { data: targetUser, error: targetErr } = await service
      .from("users")
      .select('id, email, "fullName"')
      .ilike("email", emailExato)
      .maybeSingle();

    if (targetErr) {
      console.error("[admin-promover-usuario] Erro ao buscar usuário alvo:", targetErr.message);
      return jsonResponse({ error: "Erro interno ao verificar usuário alvo." }, 500);
    }

    if (!targetUser) {
      return jsonResponse({ error: "Usuário alvo não encontrado na plataforma." }, 404);
    }

    if (acao === "revogar" && targetEmail === callerEmail) {
      return jsonResponse(
        { error: "Você não pode revogar seus próprios privilégios de administrador." },
        400,
      );
    }

    if (acao === "promover") {
      const { error: upsertErr } = await service
        .from("admins")
        .upsert({ email: targetEmail }, { onConflict: "email" });

      if (upsertErr) {
        console.error("[admin-promover-usuario] Erro ao inserir em admins:", upsertErr.message);
        return jsonResponse({ error: "Falha ao conceder privilégio de administrador no servidor." }, 500);
      }
    } else {
      const { error: deleteErr } = await service
        .from("admins")
        .delete()
        .eq("email", targetEmail);

      if (deleteErr) {
        console.error("[admin-promover-usuario] Erro ao remover de admins:", deleteErr.message);
        return jsonResponse({ error: "Falha ao revogar privilégio de administrador no servidor." }, 500);
      }
    }

    // Registra log de auditoria imutável no servidor (melhor esforço)
    try {
      const targetName = String((targetUser as { fullName?: string }).fullName ?? targetEmail);
      await service.from("admin_audit_logs").insert({
        admin_email: callerEmail,
        acao: acao === "promover" ? "promote_admin" : "demote_admin",
        alvo: `${targetName} (${targetEmail})`,
        detalhes:
          acao === "promover"
            ? "Promoção a Administrador validada com senha mestra no servidor"
            : "Revogação de Administrador validada com senha mestra no servidor",
      });
    } catch (logErr) {
      console.warn("[admin-promover-usuario] Audit log não gravado:", logErr);
    }

    const nomeExibicao = String((targetUser as { fullName?: string }).fullName ?? targetEmail);
    return jsonResponse({
      success: true,
      email: targetEmail,
      acao,
      message:
        acao === "promover"
          ? `Usuário ${nomeExibicao} promovido a Administrador com sucesso.`
          : `Privilégios de administrador de ${nomeExibicao} revogados com sucesso.`,
    });
  } catch (err) {
    console.error("[admin-promover-usuario] Erro inesperado:", err instanceof Error ? err.name : "");
    return jsonResponse({ error: "Erro interno inesperado." }, 500);
  }
});
