import { SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2.57.4";
import { corsHeaders, createServiceClient, jsonResponse } from "../_shared/mp.ts";
import { usuarioDaRequisicao } from "../_shared/auth.ts";
import {
  ehErroDeRegra,
  ehIdProva,
  MENSAGEM_PRAZO_VENCIDO,
  mimeBase,
  paraHex,
  prazoVencido,
  type TipoProva,
  validarArquivoProva,
} from "../_shared/evidencia_regras.ts";
import { apagarArquivosProva, BUCKET_EVIDENCIAS, carimbarProva } from "../_shared/evidencia_servidor.ts";

// Registra uma prova já enviada para a URL assinada: baixa o arquivo, confere tipo e
// tamanho, calcula o SHA-256 e grava com evidencia_registrar_server (horário do
// servidor; o banco recusa depois de 15 min da emissão do desafio). Depois pede o
// carimbo de tempo; se a TSA falhar, a prova vale assim mesmo (carimbo: false).
// Body: { id } → 200 { sha256, registrado_em, carimbo }; prova ou arquivo ausente → 404;
// arquivo inválido ou prazo vencido → apaga o arquivo e responde 422 { error }.

// Pré-conferência do prazo só para não baixar à toa um arquivo que o banco vai recusar.
// Quem decide é o banco (mesmo relógio de desafio_emitido_em); a folga evita recusar
// aqui por diferença entre os relógios.
const FOLGA_RELOGIO_MS = 5000;

type LinhaProva = {
  id: string;
  autor: number | string;
  tipo: TipoProva;
  caminho: string;
  desafio_emitido_em: string;
  registrado_em: string | null;
  sha256: string | null;
  tsa_em: string | null;
};

async function lerProva(service: SupabaseClient, id: string): Promise<LinhaProva | null> {
  const { data, error } = await service
    .from("evidencia")
    .select("id, autor, tipo, caminho, desafio_emitido_em, registrado_em, sha256, tsa_em")
    .eq("id", id)
    .maybeSingle();
  if (error) throw new Error(`Leitura da prova falhou (${error.code ?? "sem código"})`);
  return (data as LinhaProva | null) ?? null;
}

// Prova já registrada (pedido repetido depois de uma resposta perdida): devolve o registro.
function respostaJaRegistrada(prova: LinhaProva): Response {
  return jsonResponse({
    sha256: prova.sha256,
    registrado_em: prova.registrado_em,
    carimbo: Boolean(prova.tsa_em),
  });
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

    const body = await req.json().catch(() => null);
    const id = body?.id;
    if (!ehIdProva(id)) {
      return jsonResponse({ error: "id da prova inválido" }, 400);
    }

    const prova = await lerProva(service, id);
    if (!prova || Number(prova.autor) !== usuario.id) {
      return jsonResponse({ error: "Prova não encontrada." }, 404);
    }
    if (prova.registrado_em) {
      return respostaJaRegistrada(prova);
    }

    if (prazoVencido(prova.desafio_emitido_em, new Date(), FOLGA_RELOGIO_MS)) {
      await apagarArquivosProva(service, [prova.caminho]);
      return jsonResponse({ error: MENSAGEM_PRAZO_VENCIDO }, 422);
    }

    const { data: arquivo, error: downloadErr } = await service.storage
      .from(BUCKET_EVIDENCIAS)
      .download(prova.caminho);
    if (downloadErr || !arquivo) {
      return jsonResponse({ error: "Arquivo da prova não encontrado. Envie de novo." }, 404);
    }

    const erroArquivo = validarArquivoProva(prova.tipo, arquivo.type, arquivo.size);
    if (erroArquivo) {
      await apagarArquivosProva(service, [prova.caminho]);
      return jsonResponse({ error: erroArquivo }, 422);
    }

    const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", await arquivo.arrayBuffer()));
    const sha256 = paraHex(hash);

    const { data: registro, error: registroErr } = await service.rpc("evidencia_registrar_server", {
      p_id: id,
      p_sha256: sha256,
      p_tamanho: arquivo.size,
      p_mime: mimeBase(arquivo.type),
    });

    if (registroErr) {
      // Outra chamada pode ter registrado a mesma prova ao mesmo tempo: o arquivo fica.
      const atual = await lerProva(service, id);
      if (atual?.registrado_em) return respostaJaRegistrada(atual);

      if (ehErroDeRegra(registroErr.code)) {
        // Recusada pelo banco (prazo vencido, arquivo fora do limite, etapa que mudou):
        // esta prova não será registrada; o arquivo sai e a pessoa grava de novo.
        await apagarArquivosProva(service, [prova.caminho]);
        return jsonResponse({ error: registroErr.message }, 422);
      }
      // Falha do banco: o arquivo fica para a pessoa tentar de novo dentro do prazo.
      console.error("evidencia-registrar: evidencia_registrar_server falhou", registroErr.code ?? "");
      return jsonResponse({ error: "Erro interno ao registrar a prova" }, 500);
    }

    let registradoEm = typeof (registro as { registrado_em?: unknown } | null)?.registrado_em === "string"
      ? (registro as { registrado_em: string }).registrado_em
      : null;
    if (!registradoEm) {
      registradoEm = (await lerProva(service, id))?.registrado_em ?? null;
    }

    const carimbo = await carimbarProva(service, id, hash);

    return jsonResponse({ sha256, registrado_em: registradoEm, carimbo });
  } catch (err) {
    console.error("evidencia-registrar: erro interno", err instanceof Error ? err.name : "");
    return jsonResponse({ error: "Erro interno ao registrar a prova" }, 500);
  }
});
