import { SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2.57.4";
import { montarPedidoTsa, paraBase64, respostaTsaConcedida } from "./evidencia_regras.ts";

// Partes das Edge Functions evidencia-* e evidencias-manutencao que falam com o
// Storage e com a TSA.

/** Bucket privado das provas (sem nenhuma política de storage para clientes). */
export const BUCKET_EVIDENCIAS = "evidencias";

export const TSA_URL_PADRAO = "https://freetsa.org/tsr";
const TSA_TIMEOUT_MS = 5000;

/**
 * Pede o carimbo de tempo RFC 3161 do hash da prova e o grava com
 * evidencia_tsa_server. Nunca lança: falha da TSA não invalida a prova
 * (fica "pendente" e o job `tsa` de evidencias-manutencao tenta de novo).
 */
export async function carimbarProva(
  service: SupabaseClient,
  id: string,
  sha256: Uint8Array,
): Promise<boolean> {
  const tsaUrl = (Deno.env.get("TSA_URL") ?? "").trim() || TSA_URL_PADRAO;
  try {
    const pedido = montarPedidoTsa(sha256);
    // O prazo vale para a resposta inteira (cabeçalho e corpo).
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), TSA_TIMEOUT_MS);
    let corpo: Uint8Array;
    try {
      const res = await fetch(tsaUrl, {
        method: "POST",
        headers: { "Content-Type": "application/timestamp-query" },
        body: pedido,
        signal: controller.signal,
      });
      if (!res.ok) {
        await res.body?.cancel();
        return false;
      }
      corpo = new Uint8Array(await res.arrayBuffer());
    } finally {
      clearTimeout(timer);
    }

    if (!respostaTsaConcedida(corpo, sha256)) return false;

    const { error } = await service.rpc("evidencia_tsa_server", {
      p_id: id,
      p_token_base64: paraBase64(corpo),
      p_tsa_url: tsaUrl,
    });
    if (error) {
      console.error("carimbarProva: evidencia_tsa_server falhou", error.code ?? "");
      return false;
    }
    return true;
  } catch (err) {
    console.error("carimbarProva: TSA indisponível", err instanceof Error ? err.name : "");
    return false;
  }
}

/** Remove arquivos do bucket de provas. Caminho que não existe é ignorado pelo Storage. */
export async function apagarArquivosProva(service: SupabaseClient, caminhos: string[]): Promise<boolean> {
  if (caminhos.length === 0) return true;
  const { error } = await service.storage.from(BUCKET_EVIDENCIAS).remove(caminhos);
  if (error) {
    console.error("apagarArquivosProva: remoção falhou", error.name ?? "");
    return false;
  }
  return true;
}
