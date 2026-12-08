import { corsHeaders, createServiceClient, jsonResponse } from "../_shared/mp.ts";
import { usuarioDaRequisicao } from "../_shared/auth.ts";
import { ehErroDeRegra } from "../_shared/evidencia_regras.ts";
import { BUCKET_EVIDENCIAS } from "../_shared/evidencia_servidor.ts";

// Começa uma prova: o banco confere participante, papel, etapa e versão do contrato,
// cria a linha (com o código falado, para vídeo) e devolve o caminho; aqui sai a URL
// assinada de upload desse caminho (sem upsert: o arquivo enviado não pode ser trocado).
// Body: { idsolicitacao, momento, tipo: 'foto'|'video', extensao?: 'jpg'|'webm'|'mp4' }
// → 200 { id, codigo, path, token }; recusa do banco → 409 { error }.

const EXTENSOES: Record<string, string[]> = {
  foto: ["jpg"],
  video: ["webm", "mp4"],
};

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
    const idsolicitacao = Number(body?.idsolicitacao);
    const momento = typeof body?.momento === "string" ? body.momento.trim() : "";
    const tipo = typeof body?.tipo === "string" ? body.tipo : "";
    const extensao = body?.extensao;

    if (!Number.isInteger(idsolicitacao) || idsolicitacao <= 0) {
      return jsonResponse({ error: "idsolicitacao inválido" }, 400);
    }
    if (!momento) {
      return jsonResponse({ error: "Informe o momento da prova." }, 400);
    }
    if (tipo !== "foto" && tipo !== "video") {
      return jsonResponse({ error: "Tipo de prova inválido." }, 400);
    }
    if (extensao !== undefined && extensao !== null && !EXTENSOES[tipo].includes(String(extensao))) {
      return jsonResponse(
        { error: tipo === "foto" ? "Formato de foto não aceito." : "Formato de vídeo não aceito." },
        400,
      );
    }

    const params: Record<string, unknown> = {
      p_idusuario: usuario.id,
      p_idsolicitacao: idsolicitacao,
      p_momento: momento,
      p_tipo: tipo,
    };
    if (extensao !== undefined && extensao !== null) params.p_extensao = String(extensao);

    const { data, error } = await service.rpc("evidencia_iniciar_server", params);
    if (error) {
      if (ehErroDeRegra(error.code)) {
        return jsonResponse({ error: error.message }, 409);
      }
      console.error("evidencia-iniciar: evidencia_iniciar_server falhou", error.code ?? "");
      return jsonResponse({ error: "Erro interno ao iniciar a prova" }, 500);
    }

    const prova = (data ?? {}) as { id?: unknown; caminho?: unknown; codigo?: unknown };
    if (typeof prova.id !== "string" || typeof prova.caminho !== "string") {
      console.error("evidencia-iniciar: resposta inesperada de evidencia_iniciar_server");
      return jsonResponse({ error: "Erro interno ao iniciar a prova" }, 500);
    }

    const { data: upload, error: uploadErr } = await service.storage
      .from(BUCKET_EVIDENCIAS)
      .createSignedUploadUrl(prova.caminho);
    if (uploadErr || !upload) {
      // A linha sem arquivo é apagada por evidencias-manutencao (limpar_pendentes).
      console.error("evidencia-iniciar: URL de upload não criada", uploadErr?.name ?? "");
      return jsonResponse({ error: "Não foi possível preparar o envio da prova. Tente de novo." }, 500);
    }

    // Código de 4 dígitos só no vídeo; texto, para não perder zeros à esquerda.
    const codigo = typeof prova.codigo === "string"
      ? prova.codigo
      : typeof prova.codigo === "number"
      ? String(prova.codigo).padStart(4, "0")
      : null;

    return jsonResponse({
      id: prova.id,
      codigo,
      path: upload.path,
      token: upload.token,
    });
  } catch (err) {
    console.error("evidencia-iniciar: erro interno", err instanceof Error ? err.name : "");
    return jsonResponse({ error: "Erro interno ao iniciar a prova" }, 500);
  }
});
