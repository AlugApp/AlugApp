import { SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2.57.4";
import { createServiceClient, isAuthorizedInternal, jsonResponse } from "../_shared/mp.ts";
import { deHex } from "../_shared/evidencia_regras.ts";
import { apagarArquivosProva, carimbarProva } from "../_shared/evidencia_servidor.ts";

// Manutenção das provas, chamada pelo pg_cron com x-internal-secret
// (MP_WORKER_INTERNAL_SECRET). Body: { acao } → 200 { processados }.
//   tsa              — pede o carimbo de tempo das provas registradas sem carimbo (até 50).
//   apagar           — apaga do Storage os arquivos fora do prazo de guarda
//                      (evidencias_para_apagar) e marca arquivo_apagado_em. As linhas ficam.
//   limpar_pendentes — provas iniciadas e nunca registradas há mais de 1 dia: apaga o
//                      arquivo (se existir) e a linha.

const LOTE_TSA = 50;
// Com a TSA fora do ar cada pedido espera 5 s: para de começar pedidos novos depois
// deste tempo, para a execução não passar do limite da Edge Function.
const ORCAMENTO_TSA_MS = 40000;
// Lote de apagar e limpar (os ids vão na URL do PostgREST no update/delete).
const LOTE_ARQUIVOS = 100;
const PENDENTE_HA_MS = 24 * 60 * 60 * 1000;

async function carimbarPendentes(service: SupabaseClient): Promise<Response> {
  const { data, error } = await service
    .from("evidencia")
    .select("id, sha256")
    .not("registrado_em", "is", null)
    .not("sha256", "is", null)
    .is("tsa_em", null)
    .order("registrado_em", { ascending: true })
    .limit(LOTE_TSA);
  if (error) {
    console.error("evidencias-manutencao(tsa): leitura falhou", error.code ?? "");
    return jsonResponse({ error: "Falha ao ler provas sem carimbo" }, 500);
  }

  const inicio = Date.now();
  let processados = 0;
  for (const prova of (data ?? []) as Array<{ id: string; sha256: string }>) {
    if (Date.now() - inicio > ORCAMENTO_TSA_MS) break;
    const hash = deHex(prova.sha256);
    if (!hash || hash.length !== 32) continue;
    if (await carimbarProva(service, prova.id, hash)) processados++;
  }
  return jsonResponse({ processados });
}

async function apagarVencidos(service: SupabaseClient): Promise<Response> {
  const { data, error } = await service.rpc("evidencias_para_apagar", { p_limite: LOTE_ARQUIVOS });
  if (error) {
    console.error("evidencias-manutencao(apagar): evidencias_para_apagar falhou", error.code ?? "");
    return jsonResponse({ error: "Falha ao listar arquivos vencidos" }, 500);
  }
  const lista = ((data ?? []) as Array<{ id: string; caminho: string }>).filter((l) => l?.id && l?.caminho);
  if (lista.length === 0) return jsonResponse({ processados: 0 });

  if (!(await apagarArquivosProva(service, lista.map((l) => l.caminho)))) {
    return jsonResponse({ error: "Falha ao apagar arquivos do Storage" }, 500);
  }

  const { data: marcadas, error: marcarErr } = await service
    .from("evidencia")
    .update({ arquivo_apagado_em: new Date().toISOString() })
    .in("id", lista.map((l) => l.id))
    .is("arquivo_apagado_em", null)
    .select("id");
  if (marcarErr) {
    console.error("evidencias-manutencao(apagar): marcação falhou", marcarErr.code ?? "");
    return jsonResponse({ error: "Arquivos apagados, mas a marcação falhou" }, 500);
  }
  return jsonResponse({ processados: marcadas?.length ?? 0 });
}

async function limparPendentes(service: SupabaseClient): Promise<Response> {
  const limite = new Date(Date.now() - PENDENTE_HA_MS).toISOString();
  const { data, error } = await service
    .from("evidencia")
    .select("id, caminho")
    .is("registrado_em", null)
    .lt("desafio_emitido_em", limite)
    .order("desafio_emitido_em", { ascending: true })
    .limit(LOTE_ARQUIVOS);
  if (error) {
    console.error("evidencias-manutencao(limpar_pendentes): leitura falhou", error.code ?? "");
    return jsonResponse({ error: "Falha ao ler provas pendentes" }, 500);
  }
  const lista = (data ?? []) as Array<{ id: string; caminho: string }>;
  if (lista.length === 0) return jsonResponse({ processados: 0 });

  // Primeiro o arquivo: se a remoção falhar, a linha fica e a próxima execução tenta de novo.
  if (!(await apagarArquivosProva(service, lista.map((l) => l.caminho).filter(Boolean)))) {
    return jsonResponse({ error: "Falha ao apagar arquivos do Storage" }, 500);
  }

  const { data: apagadas, error: apagarErr } = await service
    .from("evidencia")
    .delete()
    .in("id", lista.map((l) => l.id))
    .is("registrado_em", null)
    .select("id");
  if (apagarErr) {
    console.error("evidencias-manutencao(limpar_pendentes): exclusão falhou", apagarErr.code ?? "");
    return jsonResponse({ error: "Arquivos apagados, mas a exclusão das linhas falhou" }, 500);
  }
  return jsonResponse({ processados: apagadas?.length ?? 0 });
}

Deno.serve(async (req) => {
  if (req.method !== "POST") {
    return jsonResponse({ error: "Método não permitido" }, 405);
  }
  if (!isAuthorizedInternal(req)) {
    return jsonResponse({ error: "Acesso interno não autorizado" }, 401);
  }

  try {
    const body = await req.json().catch(() => null);
    const acao = body?.acao;
    const service = createServiceClient();

    if (acao === "tsa") return await carimbarPendentes(service);
    if (acao === "apagar") return await apagarVencidos(service);
    if (acao === "limpar_pendentes") return await limparPendentes(service);
    return jsonResponse({ error: "Ação inválida" }, 400);
  } catch (err) {
    console.error("evidencias-manutencao: erro interno", err instanceof Error ? err.name : "");
    return jsonResponse({ error: "Erro interno na manutenção das provas" }, 500);
  }
});
