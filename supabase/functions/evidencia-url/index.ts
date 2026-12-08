import { corsHeaders, createServiceClient, jsonResponse } from "../_shared/mp.ts";
import { usuarioDaRequisicao } from "../_shared/auth.ts";
import { ehErroDeRegra, ehIdProva, ehObjetoNaoEncontrado } from "../_shared/evidencia_regras.ts";
import { BUCKET_EVIDENCIAS } from "../_shared/evidencia_servidor.ts";

// Leitura de uma prova: o banco (evidencia_caminho_para_leitura) diz se quem pede pode
// ver o arquivo e devolve o caminho; aqui sai a URL assinada de leitura, válida por 5 min.
// Body: { id } → 200 { url } ou 403.

const VALIDADE_URL_LEITURA_S = 300;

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

    const body = await req.json().catch(() => null);
    const id = body?.id;
    if (!ehIdProva(id)) {
      return jsonResponse({ error: "id da prova inválido" }, 400);
    }

    const { data: caminho, error } = await service.rpc("evidencia_caminho_para_leitura", {
      p_id: id,
      p_idusuario: usuario.id,
    });
    if (error) {
      if (ehErroDeRegra(error.code)) {
        return jsonResponse({ error: "Acesso negado a esta prova" }, 403);
      }
      console.error("evidencia-url: evidencia_caminho_para_leitura falhou", error.code ?? "");
      return jsonResponse({ error: "Erro interno ao abrir a prova" }, 500);
    }
    if (typeof caminho !== "string" || !caminho) {
      return jsonResponse({ error: "Acesso negado a esta prova" }, 403);
    }

    const { data: assinada, error: urlErr } = await service.storage
      .from(BUCKET_EVIDENCIAS)
      .createSignedUrl(caminho, VALIDADE_URL_LEITURA_S);
    if (urlErr || !assinada?.signedUrl) {
      if (!urlErr || ehObjetoNaoEncontrado(urlErr)) {
        return jsonResponse({ error: "Arquivo da prova não encontrado." }, 404);
      }
      console.error("evidencia-url: URL assinada não criada", urlErr.name ?? "");
      return jsonResponse({ error: "Erro interno ao abrir a prova" }, 500);
    }

    return jsonResponse({ url: assinada.signedUrl });
  } catch (err) {
    console.error("evidencia-url: erro interno", err instanceof Error ? err.name : "");
    return jsonResponse({ error: "Erro interno ao abrir a prova" }, 500);
  }
});
