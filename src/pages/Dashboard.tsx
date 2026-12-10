import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { supabase } from "../lib/supabaseClient";
import { useAuth } from "../contexts/AuthContext";
import { ouvirSolicitacoes } from "../lib/realtime";
import { precisaAcaoUsuario, STATUS_ALUGUEL_CONFIG } from "../lib/aluguel";
import {
  AluguelDashboard, FiltroSituacao, FiltrosDashboard, MetricaSerie, PapelDashboard, Periodo, PontoSerie,
  MESES, ROTULOS_SITUACAO, STATUS_PAGAMENTO_CONFIRMADO, anosDisponiveis, calcularIndicadores, deslocarPeriodo, filtrarAlugueis,
  formatarMoeda, formatarMoedaCompacta, formatarPercentual, indenizacaoRecebidaCentavos, opcoesDeFiltro, periodoAnterior, periodoPadrao,
  ranking, resumoPorAno, rotuloPeriodo, semPagamento, serieTemporal, valorDoPapel, variacao, chaveMes,
} from "../lib/dashboard";
import {
  ChevronLeft, ChevronRight, SlidersHorizontal, X, ArrowUpRight, ArrowDownRight, RefreshCw, CircleAlert,
} from "lucide-react";
import Cabecalho from "../components/Cabecalho";

interface DashboardProps {
  onGoHome: () => void;
  onGoToPerfil: () => void;
  onGoToMyAnnouncements: () => void;
  onGoToChat: () => void;
  onAbrirConversa?: (idsolicitacao: number) => void;
}

interface AluguelComPessoa extends AluguelDashboard {
  outra_parte: string;
}

const CHAVE = "dash_";
const POR_PAGINA = 8;

function lerJSON<T>(chave: string, padrao: T, valido: (v: any) => boolean): T {
  try {
    const v = JSON.parse(sessionStorage.getItem(CHAVE + chave) ?? "null");
    return v !== null && valido(v) ? v : padrao;
  } catch {
    return padrao;
  }
}
const periodoValido = (p: any) =>
  p && ((p.tipo === "mes" && Number.isInteger(p.ano) && p.mes >= 0 && p.mes <= 11) ||
    (p.tipo === "ano" && Number.isInteger(p.ano)) ||
    (p.tipo === "intervalo" && /^\d{4}-\d{2}$/.test(p.de) && /^\d{4}-\d{2}$/.test(p.ate)) ||
    p.tipo === "tudo");

const fmtData = (d: string) => new Date(d + "T12:00:00").toLocaleDateString("pt-BR");

const COR_STATUS: Record<string, string> = {
  pendente: "bg-amber-500", aguardando_pagamento: "bg-amber-500",
  aprovado: "bg-blue-500", aguardando_entrega: "bg-blue-500", em_andamento: "bg-blue-500", aguardando_devolucao: "bg-blue-500",
  concluido: "bg-emerald-500", cancelado: "bg-gray-400", rejeitado: "bg-gray-400",
};

function StatusTag({ status, semPagamento = false }: { status: string; semPagamento?: boolean }) {
  const rotulo = STATUS_ALUGUEL_CONFIG[status]?.label ?? status;
  return (
    <span className="inline-flex flex-col items-start gap-0.5">
      <span className="inline-flex items-center gap-1.5 text-xs text-gray-700 whitespace-nowrap">
        <span className={`w-1.5 h-1.5 rounded-full ${COR_STATUS[status] ?? "bg-gray-400"}`} aria-hidden="true" />
        {rotulo}
      </span>
      {semPagamento && (
        <span
          className="text-[11px] font-medium text-amber-700 whitespace-nowrap"
          title="Não conta na receita: o pagamento não foi aprovado pelo Mercado Pago"
        >
          Sem pagamento
        </span>
      )}
    </span>
  );
}

/**
 * Indenizações de acordo pagas pelo app (RF051), por aluguel, em centavos: das
 * reclamações abertas pelo locador com pagamento aprovado (o primeiro), o valor
 * recebido (indenizacaoRecebidaCentavos), como insights.v_receita_aluguel.
 * Banco sem as tabelas da reclamação ou leitura com erro: nenhuma indenização.
 */
async function buscarIndenizacoes(ids: number[]): Promise<Map<number, number>> {
  const porAluguel = new Map<number, number>();
  try {
    await somarIndenizacoes(ids, porAluguel);
  } catch {
    porAluguel.clear();
  }
  return porAluguel;
}

async function somarIndenizacoes(ids: number[], porAluguel: Map<number, number>): Promise<void> {
  for (let i = 0; i < ids.length; i += 150) {
    const lote = ids.slice(i, i + 150);
    const recs = await supabase
      .from("reclamacao")
      .select("idreclamacao, idsolicitacao, valor_acordado_centavos")
      .in("idsolicitacao", lote)
      .eq("aberta_por", "locador");
    const lista = (recs.error ? [] : (recs.data as any[]) ?? []).filter((r) => Number(r.valor_acordado_centavos) > 0);
    if (lista.length === 0) continue;
    const pags = await supabase
      .from("reclamacao_pagamento")
      .select("id, idreclamacao, valor_centavos, taxa_gateway_real_centavos")
      .in("idreclamacao", lista.map((r) => r.idreclamacao))
      .eq("tipo", "indenizacao")
      .eq("status", "approved");
    if (pags.error) continue;
    // Um pagamento por reclamação: o primeiro aprovado (menor id).
    const pagas = new Map<number, any>();
    ((pags.data as any[]) ?? []).forEach((p) => {
      const atual = pagas.get(Number(p.idreclamacao));
      if (!atual || Number(p.id) < Number(atual.id)) pagas.set(Number(p.idreclamacao), p);
    });
    lista.forEach((r) => {
      const pagamento = pagas.get(Number(r.idreclamacao));
      if (!pagamento) return;
      const v = indenizacaoRecebidaCentavos(Number(r.valor_acordado_centavos), pagamento);
      if (Number.isFinite(v) && v > 0) porAluguel.set(r.idsolicitacao, (porAluguel.get(r.idsolicitacao) ?? 0) + v);
    });
  }
}

type ValoresPedido = { valor_locador: number | null; valor_pago_locatario: number | null; reembolsado_centavos: number };

/** Pedidos com pagamento aprovado no Mercado Pago (#195) e valores do split por papel. */
async function buscarPedidosPagos(ids: number[]): Promise<{
  pagos: Set<number>;
  valores: Map<number, ValoresPedido>;
}> {
  const pagos = new Set<number>();
  const valores = new Map<number, ValoresPedido>();
  for (let i = 0; i < ids.length; i += 150) {
    const lote = ids.slice(i, i + 150);
    let { data, error } = await supabase
      .from("transacao_aluguel")
      .select("idsolicitacao, status_pagamento, valor_locador_centavos, valor_pago_centavos, valor_reembolsado_centavos")
      .in("idsolicitacao", lote);

    if (error && (error.code === "42703" || /column .* does not exist/i.test(error.message))) {
      const fb = await supabase
        .from("transacao_aluguel")
        .select("idsolicitacao, status_pagamento")
        .in("idsolicitacao", lote);
      data = fb.data as any;
      error = fb.error;
    }

    if (error) throw new Error(error.message);
    ((data as any[]) ?? []).forEach((t) => {
      if (STATUS_PAGAMENTO_CONFIRMADO.has(t.status_pagamento)) {
        pagos.add(t.idsolicitacao);
      }
      const vLocador = Number(t.valor_locador_centavos);
      const vPago = Number(t.valor_pago_centavos);
      const vReemb = Number(t.valor_reembolsado_centavos);
      const reembolsado = Number.isFinite(vReemb) && vReemb > 0 ? vReemb : 0;
      if ((Number.isFinite(vLocador) && vLocador > 0) || (Number.isFinite(vPago) && vPago > 0) || reembolsado > 0) {
        valores.set(t.idsolicitacao, {
          valor_locador: Number.isFinite(vLocador) && vLocador > 0 ? vLocador / 100 : null,
          valor_pago_locatario: Number.isFinite(vPago) && vPago > 0 ? vPago / 100 : null,
          reembolsado_centavos: reembolsado,
        });
      }
    });
  }
  return { pagos, valores };
}

const cardCls = "bg-white rounded-xl border border-gray-200";
const selectCls =
  "bg-white border border-gray-200 rounded-lg px-2.5 py-2 text-sm text-gray-800 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 min-w-0";

// ─── Seletor de período ───────────────────────────────────────────────────────

function SeletorPeriodo({ periodo, anos, onChange }: { periodo: Periodo; anos: number[]; onChange: (p: Periodo) => void }) {
  const hoje = new Date();
  const tipos: { tipo: Periodo["tipo"]; rotulo: string }[] = [
    { tipo: "mes", rotulo: "Mês" }, { tipo: "ano", rotulo: "Ano" }, { tipo: "intervalo", rotulo: "Intervalo" }, { tipo: "tudo", rotulo: "Tudo" },
  ];
  const listaAnos = useMemo(() => {
    const extra = periodo.tipo === "mes" || periodo.tipo === "ano" ? [periodo.ano] : [];
    return Array.from(new Set([...anos, hoje.getFullYear() + 1, ...extra])).sort((a, b) => b - a);
  }, [anos, periodo]); // eslint-disable-line react-hooks/exhaustive-deps

  const seta = (delta: number, rotulo: string) => (
    <button
      type="button"
      aria-label={rotulo}
      onClick={() => onChange(deslocarPeriodo(periodo, delta))}
      className="p-2 text-gray-500 hover:text-gray-900 hover:bg-gray-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 rounded-md"
    >
      {delta < 0 ? <ChevronLeft className="w-4 h-4" /> : <ChevronRight className="w-4 h-4" />}
    </button>
  );

  const mesAno = (chave: string, aoMudar: (c: string) => void, rotulo: string) => {
    const [a, m] = chave.split("-").map(Number);
    return (
      <span className="inline-flex items-center gap-1">
        <select aria-label={`Mês (${rotulo})`} value={m - 1} onChange={(e) => aoMudar(chaveMes(a, Number(e.target.value)))} className={selectCls}>
          {MESES.map((nome, i) => <option key={nome} value={i}>{nome.slice(0, 3)}</option>)}
        </select>
        <select aria-label={`Ano (${rotulo})`} value={a} onChange={(e) => aoMudar(chaveMes(Number(e.target.value), m - 1))} className={selectCls}>
          {listaAnos.map((y) => <option key={y} value={y}>{y}</option>)}
        </select>
      </span>
    );
  };

  const ehAtual =
    (periodo.tipo === "mes" && periodo.ano === hoje.getFullYear() && periodo.mes === hoje.getMonth()) ||
    (periodo.tipo === "ano" && periodo.ano === hoje.getFullYear());

  return (
    <div className="flex flex-wrap items-center gap-2">
      <div role="group" aria-label="Tipo de período" className="inline-flex rounded-lg border border-gray-200 bg-white p-0.5">
        {tipos.map(({ tipo, rotulo }) => (
          <button
            key={tipo}
            type="button"
            aria-pressed={periodo.tipo === tipo}
            onClick={() => periodo.tipo !== tipo && onChange(periodoPadrao(hoje, tipo))}
            className={`px-3 py-1.5 text-sm rounded-md transition focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 ${
              periodo.tipo === tipo ? "bg-gray-900 text-white" : "text-gray-600 hover:text-gray-900"
            }`}
          >
            {rotulo}
          </button>
        ))}
      </div>

      {periodo.tipo === "mes" && (
        <div className="inline-flex items-center rounded-lg border border-gray-200 bg-white">
          {seta(-1, "Mês anterior")}
          <select aria-label="Mês" value={periodo.mes} onChange={(e) => onChange({ ...periodo, mes: Number(e.target.value) })} className="bg-transparent py-2 text-sm text-gray-900 font-medium focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 rounded">
            {MESES.map((nome, i) => <option key={nome} value={i}>{nome}</option>)}
          </select>
          <select aria-label="Ano" value={periodo.ano} onChange={(e) => onChange({ ...periodo, ano: Number(e.target.value) })} className="bg-transparent py-2 pl-1 text-sm text-gray-900 font-medium focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 rounded">
            {listaAnos.map((y) => <option key={y} value={y}>{y}</option>)}
          </select>
          {seta(1, "Próximo mês")}
        </div>
      )}

      {periodo.tipo === "ano" && (
        <div className="inline-flex items-center rounded-lg border border-gray-200 bg-white">
          {seta(-1, "Ano anterior")}
          <select aria-label="Ano" value={periodo.ano} onChange={(e) => onChange({ tipo: "ano", ano: Number(e.target.value) })} className="bg-transparent px-1 py-2 text-sm text-gray-900 font-medium focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 rounded">
            {listaAnos.map((y) => <option key={y} value={y}>{y}</option>)}
          </select>
          {seta(1, "Próximo ano")}
        </div>
      )}

      {periodo.tipo === "intervalo" && (
        <div className="flex flex-wrap items-center gap-2 text-sm text-gray-500">
          <span>De</span>
          {mesAno(periodo.de, (de) => onChange({ ...periodo, de }), "início")}
          <span>até</span>
          {mesAno(periodo.ate, (ate) => onChange({ ...periodo, ate }), "fim")}
        </div>
      )}

      {(periodo.tipo === "mes" || periodo.tipo === "ano") && !ehAtual && (
        <button
          type="button"
          onClick={() => onChange(periodoPadrao(hoje, periodo.tipo))}
          className="text-sm text-blue-700 hover:underline px-1 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 rounded"
        >
          {periodo.tipo === "mes" ? "Mês atual" : "Ano atual"}
        </button>
      )}
    </div>
  );
}

// ─── Indicador ────────────────────────────────────────────────────────────────

function Indicador({ rotulo, valor, detalhe, delta, deltaRotulo, colorirDelta }: {
  rotulo: string; valor: string; detalhe?: string; delta?: number | null; deltaRotulo?: string; colorirDelta?: boolean;
}) {
  const temDelta = delta !== undefined && delta !== null && Number.isFinite(delta);
  const sobe = temDelta && (delta as number) > 0.05;
  const desce = temDelta && (delta as number) < -0.05;
  const cor = !colorirDelta ? "text-gray-500" : sobe ? "text-emerald-700" : desce ? "text-red-600" : "text-gray-500";
  return (
    <div className={`${cardCls} p-4 min-w-0`}>
      <p className="text-xs font-medium text-gray-500 truncate">{rotulo}</p>
      <p className="mt-1.5 text-xl sm:text-2xl font-semibold text-gray-900 tabular-nums truncate">{valor}</p>
      {temDelta && (
        <p className={`mt-1 text-xs flex items-center gap-0.5 ${cor}`}>
          {sobe ? <ArrowUpRight className="w-3.5 h-3.5" aria-hidden="true" /> : desce ? <ArrowDownRight className="w-3.5 h-3.5" aria-hidden="true" /> : null}
          <span className="tabular-nums">{deltaRotulo}</span>
        </p>
      )}
      {detalhe && <p className="mt-1 text-xs text-gray-400 truncate">{detalhe}</p>}
    </div>
  );
}

// ─── Gráfico de barras ────────────────────────────────────────────────────────

function GraficoBarras({ pontos, metrica, onSelecionar }: {
  pontos: PontoSerie[]; metrica: MetricaSerie; onSelecionar: (p: Periodo) => void;
}) {
  const [ativo, setAtivo] = useState<number | null>(null);
  const valores = pontos.map((p) => (metrica === "valor" ? p.valor : p.quantidade));
  const max = Math.max(...valores, 0);
  // Escala "redonda" para as linhas de grade.
  const passo = (() => {
    if (max <= 0) return 1;
    const bruto = max / 4;
    const mag = Math.pow(10, Math.floor(Math.log10(bruto)));
    const n = bruto / mag;
    const base = n <= 1 ? 1 : n <= 2 ? 2 : n <= 2.5 ? 2.5 : n <= 5 ? 5 : 10;
    return metrica === "quantidade" ? Math.max(1, Math.ceil(base * mag)) : base * mag;
  })();
  const topo = Math.max(passo * 4, passo);
  const linhas = [4, 3, 2, 1, 0].map((i) => i * passo);
  const fmt = (v: number) => (metrica === "valor" ? formatarMoedaCompacta(v) : v.toLocaleString("pt-BR"));
  const saltoRotulo = pontos.length > 16 ? Math.ceil(pontos.length / 8) : 1;
  const pontoAtivo = ativo !== null ? pontos[ativo] : null;

  return (
    <div>
      <div className="h-5 text-xs text-gray-600 mb-2" aria-live="polite">
        {pontoAtivo
          ? `${pontoAtivo.rotuloLongo}: ${formatarMoeda(pontoAtivo.valor)} · ${pontoAtivo.quantidade} aluguel${pontoAtivo.quantidade === 1 ? "" : "éis"}`
          : pontos.some((p) => p.periodo) ? "Toque em uma barra para ver o período em detalhe." : ""}
      </div>
      <div className="flex gap-2">
        <div className="flex flex-col justify-between h-44 text-[10px] text-gray-400 text-right tabular-nums w-14 flex-shrink-0 -mt-1.5 pb-4" aria-hidden="true">
          {linhas.map((v) => <span key={v}>{fmt(v)}</span>)}
        </div>
        <div className="flex-1 min-w-0 overflow-x-auto">
          <div className="relative h-44" style={{ minWidth: `${Math.max(pontos.length * 14, 100)}px` }}>
            <div className="absolute inset-x-0 top-0 bottom-4 flex flex-col justify-between pointer-events-none" aria-hidden="true">
              {linhas.map((v) => <div key={v} className={`border-t ${v === 0 ? "border-gray-300" : "border-gray-100"}`} />)}
            </div>
            <div className="absolute inset-0 flex items-end gap-[3px]">
              {pontos.map((p, i) => {
                const v = valores[i];
                const altura = topo > 0 ? (v / topo) * 100 : 0;
                const clicavel = !!p.periodo;
                const descricao = `${p.rotuloLongo}: ${formatarMoeda(p.valor)}, ${p.quantidade} aluguel${p.quantidade === 1 ? "" : "éis"}`;
                return (
                  <div key={p.chave} className="flex-1 h-full flex flex-col justify-end items-center min-w-0">
                    <button
                      type="button"
                      aria-label={clicavel ? `${descricao}. Ver em detalhe` : descricao}
                      disabled={!clicavel && v === 0}
                      onMouseEnter={() => setAtivo(i)}
                      onMouseLeave={() => setAtivo(null)}
                      onFocus={() => setAtivo(i)}
                      onBlur={() => setAtivo(null)}
                      onClick={() => (clicavel ? onSelecionar(p.periodo as Periodo) : setAtivo(i))}
                      className="w-full flex-1 flex items-end focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 rounded-sm"
                      style={{ marginBottom: 16 }}
                    >
                      <span
                        className={`block w-full rounded-t-sm transition-colors ${ativo === i ? "bg-blue-700" : "bg-blue-600/80"}`}
                        style={{ height: `${Math.max(altura, v > 0 ? 1.5 : 0)}%` }}
                      />
                    </button>
                    <span className="absolute bottom-0 text-[10px] text-gray-400 leading-4 whitespace-nowrap" style={{ left: `${((i + 0.5) / pontos.length) * 100}%`, transform: "translateX(-50%)" }}>
                      {i % saltoRotulo === 0 ? p.rotulo : ""}
                    </span>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

// ─── Tela ─────────────────────────────────────────────────────────────────────

export default function Dashboard({ onGoHome, onGoToMyAnnouncements, onGoToChat, onAbrirConversa }: DashboardProps) {
  const { user, profile } = useAuth();
  const idUsuario = profile?.id as number | undefined;
  const hoje = useRef(new Date()).current;

  const [papel, setPapel] = useState<PapelDashboard>(() => lerJSON("papel", "locador", (v) => v === "locador" || v === "locatario"));
  const [periodo, setPeriodo] = useState<Periodo>(() => lerJSON("periodo", periodoPadrao(hoje, "ano"), periodoValido));
  const [categoria, setCategoria] = useState<string | null>(() => lerJSON("categoria", null, (v) => typeof v === "string"));
  const [iditem, setIditem] = useState<number | null>(() => lerJSON("iditem", null, (v) => Number.isInteger(v)));
  const [situacao, setSituacao] = useState<FiltroSituacao>(() => lerJSON("situacao", "todas", (v) => v in ROTULOS_SITUACAO));
  const [metrica, setMetrica] = useState<MetricaSerie>(() => lerJSON("metrica", "valor", (v) => v === "valor" || v === "quantidade"));
  const [filtrosAbertos, setFiltrosAbertos] = useState(false);
  const [visiveis, setVisiveis] = useState(POR_PAGINA);

  const [alugueis, setAlugueis] = useState<AluguelComPessoa[]>([]);
  const [totalItens, setTotalItens] = useState<number | null>(null);
  const [mediaAvaliacao, setMediaAvaliacao] = useState<{ media: number; total: number } | null>(null);
  const [carregando, setCarregando] = useState(true);
  const [atualizando, setAtualizando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);

  useEffect(() => {
    const salvar = { papel, periodo, categoria, iditem, situacao, metrica } as Record<string, unknown>;
    Object.entries(salvar).forEach(([k, v]) => sessionStorage.setItem(CHAVE + k, JSON.stringify(v)));
  }, [papel, periodo, categoria, iditem, situacao, metrica]);

  // Carrega os dois papéis de uma vez: trocar Locador/Locatário não volta ao banco.
  const carregar = useCallback(async (silencioso = false) => {
    if (!idUsuario) return;
    if (silencioso) setAtualizando(true); else setCarregando(true);
    try {
      const [sols, itens, avals] = await Promise.all([
        supabase
          .from("solicitacao_aluguel")
          .select("idsolicitacao, iditem, idlocador, idlocatario, data_inicio_prevista, data_fim_prevista, valor_total_previsto, status, eh_moderacao, item(nome, categoria(nome_categoria))")
          .or(`idlocador.eq.${idUsuario},idlocatario.eq.${idUsuario}`)
          .order("data_inicio_prevista", { ascending: false }),
        user?.id
          ? supabase.from("item").select("iditem", { count: "exact", head: true }).eq("idlocador", user.id).is("excluido_em", null)
          : Promise.resolve({ count: 0 } as any),
        supabase.from("avaliacao").select("nota").eq("idavaliado", idUsuario),
      ]);
      if (sols.error) throw new Error(sols.error.message);

      const reais = ((sols.data as any[]) ?? []).filter((s) => !s.eh_moderacao && s.status !== "moderacao");
      const idsPessoas = Array.from(new Set(reais.map((s) => (s.idlocador === idUsuario ? s.idlocatario : s.idlocador)).filter(Boolean)));
      const nomes = new Map<number, string>();
      const [pessoas, pedidosPagos, indenizacoes] = await Promise.all([
        idsPessoas.length
          ? supabase.from("perfil_publico").select("id, fullName").in("id", idsPessoas)
          : Promise.resolve({ data: [] as any[] }),
        buscarPedidosPagos(reais.map((s) => s.idsolicitacao)),
        buscarIndenizacoes(reais.map((s) => s.idsolicitacao)),
      ]);
      ((pessoas.data as any[]) ?? []).forEach((u) => nomes.set(u.id, u.fullName));

      setAlugueis(reais.map((s) => {
        const item = Array.isArray(s.item) ? s.item[0] : s.item;
        const cat = Array.isArray(item?.categoria) ? item.categoria[0] : item?.categoria;
        const outra = s.idlocador === idUsuario ? s.idlocatario : s.idlocador;
        const splitVals = pedidosPagos.valores.get(s.idsolicitacao);
        return {
          idsolicitacao: s.idsolicitacao,
          iditem: s.iditem ?? null,
          idlocador: s.idlocador,
          idlocatario: s.idlocatario,
          data_inicio_prevista: s.data_inicio_prevista,
          data_fim_prevista: s.data_fim_prevista,
          valor_total_previsto: s.valor_total_previsto,
          valor_locador: splitVals?.valor_locador ?? null,
          valor_pago_locatario: splitVals?.valor_pago_locatario ?? null,
          reembolsadoCentavos: splitVals?.reembolsado_centavos ?? 0,
          indenizacaoCentavos: indenizacoes.get(s.idsolicitacao) ?? 0,
          status: s.status,
          pago: pedidosPagos.pagos.has(s.idsolicitacao),
          item_nome: item?.nome ?? (s.iditem ? `Item #${s.iditem}` : "Item removido"),
          categoria: cat?.nome_categoria ?? "Sem categoria",
          outra_parte: nomes.get(outra) ?? (s.idlocador === idUsuario ? "Locatário" : "Locador"),
        };
      }));
      setTotalItens((itens as any).count ?? 0);
      const notas = ((avals.data as any[]) ?? []).map((a) => Number(a.nota)).filter((n) => n > 0);
      setMediaAvaliacao(notas.length ? { media: notas.reduce((a, b) => a + b, 0) / notas.length, total: notas.length } : null);
      setErro(null);
    } catch (e) {
      setErro(e instanceof Error ? e.message : "Não foi possível carregar o dashboard.");
    } finally {
      setCarregando(false);
      setAtualizando(false);
    }
  }, [idUsuario, user?.id]);

  useEffect(() => { carregar(); }, [carregar]);

  useEffect(() => {
    if (!idUsuario) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const canal = supabase.channel(`dashboard-sols-${idUsuario}`);
    ouvirSolicitacoes(canal, idUsuario, () => {
      clearTimeout(timer);
      timer = setTimeout(() => carregar(true), 600);
    });
    canal.subscribe();
    return () => { clearTimeout(timer); supabase.removeChannel(canal); };
  }, [idUsuario, carregar]);

  // ── Derivações ──
  const doPapel = useMemo(
    () => alugueis.filter((s) => (papel === "locador" ? s.idlocador === idUsuario : s.idlocatario === idUsuario)),
    [alugueis, papel, idUsuario]
  );
  const filtros: FiltrosDashboard = { periodo, categoria, iditem, situacao };
  const filtrados = useMemo(() => filtrarAlugueis(doPapel, filtros) as AluguelComPessoa[], [doPapel, periodo, categoria, iditem, situacao]); // eslint-disable-line react-hooks/exhaustive-deps
  const anterior = periodoAnterior(periodo);
  const filtradosAnt = useMemo(
    () => (anterior ? filtrarAlugueis(doPapel, { ...filtros, periodo: anterior }) : []),
    [doPapel, anterior?.tipo, JSON.stringify(anterior), categoria, iditem, situacao] // eslint-disable-line react-hooks/exhaustive-deps
  );
  const ind = useMemo(() => calcularIndicadores(filtrados, papel), [filtrados, papel]);
  const indAnt = useMemo(() => calcularIndicadores(filtradosAnt, papel), [filtradosAnt, papel]);
  const opcoes = useMemo(() => opcoesDeFiltro(doPapel, filtros), [doPapel, periodo, categoria, iditem, situacao]); // eslint-disable-line react-hooks/exhaustive-deps
  const serie = useMemo(() => serieTemporal(filtrados, periodo, hoje, papel), [filtrados, periodo, hoje, papel]);
  const porCategoria = useMemo(() => ranking(filtrados, "categoria", 5, papel), [filtrados, papel]);
  const porItem = useMemo(() => ranking(filtrados, "item", 5, papel), [filtrados, papel]);
  const porAno = useMemo(() => resumoPorAno(filtrarAlugueis(doPapel, filtros, ["periodo"]), papel), [doPapel, categoria, iditem, situacao, papel]); // eslint-disable-line react-hooks/exhaustive-deps
  const anos = useMemo(() => anosDisponiveis(doPapel, hoje), [doPapel, hoje]);
  const pendencias = useMemo(() => doPapel.filter((s) => precisaAcaoUsuario(s.status, papel)), [doPapel, papel]);
  const lista = useMemo(
    () => [...filtrados].sort((a, b) => b.data_inicio_prevista.localeCompare(a.data_inicio_prevista) || b.idsolicitacao - a.idsolicitacao),
    [filtrados]
  );

  useEffect(() => { setVisiveis(POR_PAGINA); }, [papel, periodo, categoria, iditem, situacao]);

  // O filtro escolhido continua valendo ao trocar de período, mesmo sem aluguéis nele.
  const nomesItem = useMemo(() => {
    const m = new Map<number, string>();
    doPapel.forEach((s) => { if (s.iditem !== null) m.set(s.iditem, s.item_nome); });
    return m;
  }, [doPapel]);
  const opcoesCategoria = categoria !== null && !opcoes.categorias.some((c) => c.valor === categoria)
    ? [{ valor: categoria, rotulo: categoria, quantidade: 0 }, ...opcoes.categorias]
    : opcoes.categorias;
  const opcoesItem = iditem !== null && !opcoes.itens.some((i) => i.valor === iditem)
    ? [{ valor: iditem, rotulo: nomesItem.get(iditem) ?? `Item #${iditem}`, quantidade: 0 }, ...opcoes.itens]
    : opcoes.itens;

  const trocarPapel = (p: PapelDashboard) => {
    setPapel(p);
    setCategoria(null);
    setIditem(null);
  };
  const limparFiltros = () => { setCategoria(null); setIditem(null); setSituacao("todas"); };
  const qtdFiltros = (categoria !== null ? 1 : 0) + (iditem !== null ? 1 : 0) + (situacao !== "todas" ? 1 : 0);
  const abrir = (id: number) => (onAbrirConversa ? onAbrirConversa(id) : onGoToChat());

  const compara = anterior ? `vs. ${rotuloPeriodo(anterior, true)}` : "";
  const pct = (a: number, b: number) => {
    const v = variacao(a, b);
    return v === null ? null : v;
  };
  const rotuloDelta = (v: number | null) => (v === null ? "" : `${v > 0 ? "+" : ""}${formatarPercentual(v)} ${compara}`);
  const deltaPontos = ind.taxaConfirmacao !== null && indAnt.taxaConfirmacao !== null ? ind.taxaConfirmacao - indAnt.taxaConfirmacao : null;

  const nomeItem = iditem !== null ? nomesItem.get(iditem) ?? `Item #${iditem}` : null;
  const ehLocador = papel === "locador";
  const totalSituacao = Math.max(1, ind.solicitacoes);
  const distribuicao = [
    { sit: "concluidos" as FiltroSituacao, rotulo: "Concluídos", qtd: ind.concluidos, cor: "bg-blue-800" },
    { sit: "em_curso" as FiltroSituacao, rotulo: "Em curso", qtd: ind.emCurso, cor: "bg-blue-500" },
    { sit: "pendentes" as FiltroSituacao, rotulo: "Aguardando aceite ou pagamento", qtd: ind.pendentes, cor: "bg-blue-200" },
    { sit: "encerrados" as FiltroSituacao, rotulo: "Cancelados e recusados", qtd: ind.cancelados + ind.rejeitados, cor: "bg-gray-300" },
    // Pedidos que avançaram sem pagamento aprovado (#195): só aparecem quando existem.
    { sit: "sem_pagamento" as FiltroSituacao, rotulo: "Sem pagamento confirmado", qtd: ind.semPagamento, cor: "bg-amber-400" },
  ].filter((d) => d.sit !== "sem_pagamento" || d.qtd > 0);

  // ── Render ──
  return (
    <div className="min-h-screen bg-gray-50 pb-24">
      <Cabecalho />
      <header className="bg-white border-b border-gray-200">
        <div className="max-w-6xl mx-auto px-4 pt-4 pb-3 flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
          <div className="min-w-0">
            <h1 className="text-xl font-semibold text-gray-900">Dashboard</h1>
            <p className="text-sm text-gray-500 truncate">
              {ehLocador ? "Desempenho dos seus anúncios" : "Seus aluguéis e gastos"} · {rotuloPeriodo(periodo)}
            </p>
          </div>
          <div className="flex items-center gap-2">
            <div role="group" aria-label="Visão" className="grid grid-cols-2 flex-1 sm:flex-none rounded-lg border border-gray-200 bg-gray-50 p-0.5">
              {(["locador", "locatario"] as const).map((p) => (
                <button
                  key={p}
                  type="button"
                  aria-pressed={papel === p}
                  onClick={() => trocarPapel(p)}
                  className={`px-4 py-1.5 text-sm rounded-md transition focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 ${
                    papel === p ? "bg-white text-gray-900 font-medium shadow-sm" : "text-gray-500 hover:text-gray-800"
                  }`}
                >
                  {p === "locador" ? "Locador" : "Locatário"}
                </button>
              ))}
            </div>
            <button
              type="button"
              onClick={() => carregar(true)}
              disabled={carregando || atualizando}
              aria-label="Atualizar dados"
              className="p-2 rounded-lg border border-gray-200 text-gray-500 hover:text-gray-900 hover:bg-gray-50 disabled:opacity-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
            >
              <RefreshCw className={`w-4 h-4 ${atualizando ? "animate-spin" : ""}`} />
            </button>
          </div>
        </div>
      </header>

      {/* ── Filtros ── */}
      <div className="bg-gray-50/95 backdrop-blur border-b border-gray-200 md:sticky md:top-0 z-30">
        <div className="max-w-6xl mx-auto px-4 py-3 space-y-2">
          <div className="flex flex-col lg:flex-row lg:items-center gap-2 lg:justify-between">
            <SeletorPeriodo periodo={periodo} anos={anos} onChange={setPeriodo} />
            <button
              type="button"
              onClick={() => setFiltrosAbertos((v) => !v)}
              aria-expanded={filtrosAbertos}
              aria-controls="dash-filtros"
              className="md:hidden self-start inline-flex items-center gap-2 text-sm text-gray-700 border border-gray-200 bg-white rounded-lg px-3 py-2"
            >
              <SlidersHorizontal className="w-4 h-4" aria-hidden="true" />
              Filtros{qtdFiltros > 0 ? ` (${qtdFiltros})` : ""}
            </button>
            <div id="dash-filtros" className={`${filtrosAbertos ? "grid" : "hidden"} md:grid grid-cols-1 md:grid-cols-3 gap-2 lg:w-[40rem]`}>
              <label className="min-w-0">
                <span className="sr-only">Categoria</span>
                <select value={categoria ?? ""} onChange={(e) => { setCategoria(e.target.value || null); setIditem(null); }} className={`${selectCls} w-full`}>
                  <option value="">Todas as categorias</option>
                  {opcoesCategoria.map((c) => <option key={c.valor} value={c.valor}>{c.rotulo} ({c.quantidade})</option>)}
                </select>
              </label>
              <label className="min-w-0">
                <span className="sr-only">Item</span>
                <select value={iditem ?? ""} onChange={(e) => setIditem(e.target.value ? Number(e.target.value) : null)} className={`${selectCls} w-full`}>
                  <option value="">Todos os itens</option>
                  {opcoesItem.map((i) => <option key={i.valor} value={i.valor}>{i.rotulo} ({i.quantidade})</option>)}
                </select>
              </label>
              <label className="min-w-0">
                <span className="sr-only">Situação</span>
                <select value={situacao} onChange={(e) => setSituacao(e.target.value as FiltroSituacao)} className={`${selectCls} w-full`}>
                  {opcoes.situacoes.map((s) => <option key={s.valor} value={s.valor}>{s.rotulo} ({s.quantidade})</option>)}
                </select>
              </label>
            </div>
          </div>
          {qtdFiltros > 0 && (
            <div className="flex flex-wrap items-center gap-2" aria-label="Filtros ativos">
              {categoria !== null && (
                <button type="button" onClick={() => { setCategoria(null); setIditem(null); }} className="inline-flex items-center gap-1 text-xs bg-white border border-gray-300 text-gray-700 rounded-full pl-2.5 pr-1.5 py-1 hover:border-gray-400">
                  Categoria: {categoria} <X className="w-3.5 h-3.5" aria-label="Remover filtro" />
                </button>
              )}
              {nomeItem !== null && (
                <button type="button" onClick={() => setIditem(null)} className="inline-flex items-center gap-1 text-xs bg-white border border-gray-300 text-gray-700 rounded-full pl-2.5 pr-1.5 py-1 hover:border-gray-400 max-w-full">
                  <span className="truncate">Item: {nomeItem}</span> <X className="w-3.5 h-3.5 flex-shrink-0" aria-label="Remover filtro" />
                </button>
              )}
              {situacao !== "todas" && (
                <button type="button" onClick={() => setSituacao("todas")} className="inline-flex items-center gap-1 text-xs bg-white border border-gray-300 text-gray-700 rounded-full pl-2.5 pr-1.5 py-1 hover:border-gray-400">
                  {ROTULOS_SITUACAO[situacao]} <X className="w-3.5 h-3.5" aria-label="Remover filtro" />
                </button>
              )}
              <button type="button" onClick={limparFiltros} className="text-xs text-blue-700 hover:underline">Limpar filtros</button>
            </div>
          )}
        </div>
      </div>

      <main className="max-w-6xl mx-auto px-4 py-5 space-y-5">
        {carregando ? (
          <div className="space-y-4" aria-busy="true" aria-label="Carregando dashboard">
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
              {[0, 1, 2, 3].map((i) => <div key={i} className="h-28 bg-gray-200/70 animate-pulse rounded-xl" />)}
            </div>
            <div className="h-64 bg-gray-200/70 animate-pulse rounded-xl" />
          </div>
        ) : erro ? (
          <div role="alert" className={`${cardCls} p-6 text-center space-y-3`}>
            <CircleAlert className="w-6 h-6 text-gray-400 mx-auto" aria-hidden="true" />
            <p className="text-sm text-gray-700">Não foi possível carregar o dashboard. {erro}</p>
            <button type="button" onClick={() => carregar()} className="text-sm font-medium text-white bg-gray-900 hover:bg-gray-800 px-4 py-2 rounded-lg">Tentar novamente</button>
          </div>
        ) : doPapel.length === 0 ? (
          <div className={`${cardCls} p-8 text-center space-y-3`}>
            <p className="text-sm text-gray-600">
              {ehLocador ? "Ainda não há solicitações para os seus anúncios." : "Você ainda não alugou nenhum item."}
            </p>
            <button
              type="button"
              onClick={ehLocador ? onGoToMyAnnouncements : onGoHome}
              className="text-sm font-medium text-white bg-blue-600 hover:bg-blue-700 px-4 py-2 rounded-lg"
            >
              {ehLocador ? "Ver meus anúncios" : "Explorar itens"}
            </button>
          </div>
        ) : (
          <>
            {/* ── Pendências (independem dos filtros) ── */}
            {pendencias.length > 0 && (
              <section aria-labelledby="dash-pend" className={`${cardCls} border-l-4 border-l-amber-500`}>
                <div className="px-4 py-3 flex items-center justify-between gap-3 border-b border-gray-100">
                  <h2 id="dash-pend" className="text-sm font-semibold text-gray-900">
                    {pendencias.length} {pendencias.length === 1 ? "aluguel aguarda" : "aluguéis aguardam"} sua ação
                  </h2>
                  <button type="button" onClick={onGoToChat} className="text-sm text-blue-700 hover:underline flex-shrink-0">Abrir o Chat</button>
                </div>
                <ul className="divide-y divide-gray-100">
                  {pendencias.slice(0, 4).map((s) => (
                    <li key={s.idsolicitacao}>
                      <button type="button" onClick={() => abrir(s.idsolicitacao)} className="w-full text-left px-4 py-2.5 flex items-center gap-3 hover:bg-gray-50 focus:outline-none focus-visible:bg-gray-50">
                        <div className="flex-1 min-w-0">
                          <p className="text-sm text-gray-900 truncate">{s.item_nome}</p>
                          <p className="text-xs text-gray-500 truncate">{s.outra_parte} · {fmtData(s.data_inicio_prevista)} a {fmtData(s.data_fim_prevista)}</p>
                        </div>
                        <div className="text-right flex-shrink-0">
                          <p className="text-sm font-medium text-gray-900 tabular-nums">{formatarMoeda(valorDoPapel(s, papel))}</p>
                          <StatusTag status={s.status} />
                        </div>
                      </button>
                    </li>
                  ))}
                </ul>
                {pendencias.length > 4 && <p className="px-4 py-2 text-xs text-gray-500 border-t border-gray-100">e mais {pendencias.length - 4} no Chat</p>}
              </section>
            )}

            {/* ── Indicadores ── */}
            <section aria-label="Indicadores" className="grid grid-cols-2 lg:grid-cols-4 gap-3">
              <Indicador
                rotulo={ehLocador ? "Receita confirmada" : "Gasto confirmado"}
                valor={formatarMoeda(ind.valorConfirmado)}
                delta={pct(ind.valorConfirmado, indAnt.valorConfirmado)}
                deltaRotulo={rotuloDelta(pct(ind.valorConfirmado, indAnt.valorConfirmado))}
                colorirDelta={ehLocador}
                detalhe={`${formatarMoeda(ind.valorConcluido)} concluído`}
              />
              <Indicador
                rotulo="Aluguéis confirmados"
                valor={ind.confirmados.toLocaleString("pt-BR")}
                delta={pct(ind.confirmados, indAnt.confirmados)}
                deltaRotulo={rotuloDelta(pct(ind.confirmados, indAnt.confirmados))}
                colorirDelta={ehLocador}
                detalhe={`de ${ind.solicitacoes} solicitaç${ind.solicitacoes === 1 ? "ão" : "ões"}${ind.semPagamento ? ` · ${ind.semPagamento} sem pagamento` : ""}`}
              />
              <Indicador
                rotulo={ehLocador ? "Ticket médio" : "Gasto médio por aluguel"}
                valor={formatarMoeda(ind.ticketMedio)}
                delta={pct(ind.ticketMedio, indAnt.ticketMedio)}
                deltaRotulo={rotuloDelta(pct(ind.ticketMedio, indAnt.ticketMedio))}
                colorirDelta={ehLocador}
                detalhe={`${ind.mediaDias.toLocaleString("pt-BR", { maximumFractionDigits: 1 })} diárias em média`}
              />
              {ehLocador ? (
                <Indicador
                  rotulo="Taxa de confirmação"
                  valor={formatarPercentual(ind.taxaConfirmacao)}
                  delta={deltaPontos}
                  deltaRotulo={deltaPontos === null ? "" : `${deltaPontos > 0 ? "+" : ""}${deltaPontos.toLocaleString("pt-BR", { maximumFractionDigits: 0 })} p.p. ${compara}`}
                  colorirDelta
                  detalhe={`${ind.rejeitados} recusad${ind.rejeitados === 1 ? "o" : "os"} · ${ind.cancelados} cancelad${ind.cancelados === 1 ? "o" : "os"}`}
                />
              ) : (
                <Indicador
                  rotulo="Em curso"
                  valor={ind.emCurso.toLocaleString("pt-BR")}
                  detalhe={`${formatarMoeda(ind.valorEmCurso)} em aluguéis ativos`}
                />
              )}
            </section>

            {/* Indicadores secundários */}
            <section aria-label="Outros indicadores" className="rounded-xl border border-gray-200 overflow-hidden grid grid-cols-2 md:grid-cols-4 gap-px bg-gray-200">
              {(ehLocador
                ? [
                    ["Itens anunciados", totalItens === null ? "—" : String(totalItens)],
                    ["Avaliação média", mediaAvaliacao ? `${mediaAvaliacao.media.toLocaleString("pt-BR", { maximumFractionDigits: 1 })} de 5` : "—", mediaAvaliacao ? `${mediaAvaliacao.total} avaliaç${mediaAvaliacao.total === 1 ? "ão" : "ões"}` : "Sem avaliações"],
                    ["Em curso", String(ind.emCurso), formatarMoeda(ind.valorEmCurso)],
                    ["Pendentes", String(ind.pendentes), "Aguardando aceite ou pagamento"],
                  ]
                : [
                    ["Concluídos", String(ind.concluidos), formatarMoeda(ind.valorConcluido)],
                    ["Pendentes", String(ind.pendentes), "Aguardando aceite ou pagamento"],
                    ["Cancelados e recusados", String(ind.cancelados + ind.rejeitados)],
                    ["Itens diferentes", String(new Set(filtrados.map((s) => s.iditem)).size)],
                  ]
              ).map(([rotulo, valor, sub]) => (
                <div key={rotulo} className="bg-white p-4 min-w-0">
                  <p className="text-xs text-gray-500 truncate">{rotulo}</p>
                  <p className="mt-1 text-lg font-semibold text-gray-900 tabular-nums">{valor}</p>
                  {sub && <p className="text-xs text-gray-400 truncate">{sub}</p>}
                </div>
              ))}
            </section>

            {/* ── Evolução ── */}
            <section aria-labelledby="dash-serie" className={`${cardCls} p-4 sm:p-5`}>
              <div className="flex flex-wrap items-start justify-between gap-3 mb-3">
                <div>
                  <h2 id="dash-serie" className="text-sm font-semibold text-gray-900">
                    {ehLocador ? "Receita" : "Gastos"} {periodo.tipo === "mes" ? "por dia" : serie.length && serie[0].chave.length === 4 ? "por ano" : "por mês"}
                  </h2>
                  <p className="text-xs text-gray-500 mt-0.5">
                    Aluguéis confirmados pela data de início · {formatarMoeda(ind.valorConfirmado)} em {ind.confirmados} aluguel{ind.confirmados === 1 ? "" : "éis"}
                  </p>
                </div>
                <div role="group" aria-label="Métrica do gráfico" className="inline-flex rounded-lg border border-gray-200 p-0.5">
                  {(["valor", "quantidade"] as const).map((m) => (
                    <button
                      key={m}
                      type="button"
                      aria-pressed={metrica === m}
                      onClick={() => setMetrica(m)}
                      className={`px-3 py-1 text-xs rounded-md focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 ${metrica === m ? "bg-gray-900 text-white" : "text-gray-600 hover:text-gray-900"}`}
                    >
                      {m === "valor" ? "Valor" : "Quantidade"}
                    </button>
                  ))}
                </div>
              </div>
              <GraficoBarras pontos={serie} metrica={metrica} onSelecionar={setPeriodo} />
            </section>

            {/* ── Distribuição e rankings ── */}
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
              <section aria-labelledby="dash-sit" className={`${cardCls} p-4 sm:p-5`}>
                <h2 id="dash-sit" className="text-sm font-semibold text-gray-900">Situação das solicitações</h2>
                <p className="text-xs text-gray-500 mt-0.5 mb-3">{ind.solicitacoes} no período</p>
                <div className="flex h-2.5 rounded-full overflow-hidden bg-gray-100" aria-hidden="true">
                  {distribuicao.map((d) => d.qtd > 0 && <div key={d.sit} className={d.cor} style={{ width: `${(d.qtd / totalSituacao) * 100}%` }} />)}
                </div>
                <ul className="mt-3 space-y-1">
                  {distribuicao.map((d) => (
                    <li key={d.sit}>
                      <button
                        type="button"
                        aria-pressed={situacao === d.sit}
                        onClick={() => setSituacao(situacao === d.sit ? "todas" : d.sit)}
                        className={`w-full flex items-center gap-2 text-sm rounded-md px-2 py-1.5 -mx-2 text-left hover:bg-gray-50 ${situacao === d.sit ? "bg-gray-100" : ""}`}
                      >
                        <span className={`w-2.5 h-2.5 rounded-sm flex-shrink-0 ${d.cor}`} aria-hidden="true" />
                        <span className="flex-1 text-gray-700 truncate">{d.rotulo}</span>
                        <span className="tabular-nums text-gray-900">{d.qtd}</span>
                        <span className="tabular-nums text-gray-400 w-10 text-right">{formatarPercentual((d.qtd / totalSituacao) * 100)}</span>
                      </button>
                    </li>
                  ))}
                </ul>
              </section>

              {[
                { id: "cat", titulo: "Por categoria", linhas: porCategoria, ativo: categoria, aoClicar: (chave: string) => { setCategoria(categoria === chave ? null : chave); setIditem(null); } },
                { id: "item", titulo: ehLocador ? "Itens com maior receita" : "Itens em que mais gastou", linhas: porItem, ativo: iditem !== null ? String(iditem) : null, aoClicar: (chave: string) => setIditem(iditem !== null && String(iditem) === chave ? null : Number(chave)) },
              ].map((bloco) => (
                <section key={bloco.id} aria-labelledby={`dash-${bloco.id}`} className={`${cardCls} p-4 sm:p-5`}>
                  <h2 id={`dash-${bloco.id}`} className="text-sm font-semibold text-gray-900">{bloco.titulo}</h2>
                  <p className="text-xs text-gray-500 mt-0.5 mb-3">Aluguéis confirmados · toque para filtrar</p>
                  {bloco.linhas.length === 0 ? (
                    <p className="text-sm text-gray-400 py-4 text-center">Sem aluguéis confirmados no período.</p>
                  ) : (
                    <ol className="space-y-1">
                      {bloco.linhas.map((l, i) => (
                        <li key={l.chave}>
                          <button
                            type="button"
                            aria-pressed={bloco.ativo === l.chave}
                            disabled={bloco.id === "item" && l.chave === "removido"}
                            onClick={() => bloco.aoClicar(l.chave)}
                            className={`w-full text-left rounded-md px-2 py-1.5 -mx-2 hover:bg-gray-50 disabled:hover:bg-transparent ${bloco.ativo === l.chave ? "bg-gray-100" : ""}`}
                          >
                            <div className="flex items-baseline gap-2 text-sm">
                              <span className="text-xs text-gray-400 tabular-nums w-4">{i + 1}</span>
                              <span className="flex-1 text-gray-800 truncate">{l.rotulo}</span>
                              <span className="tabular-nums text-gray-900">{formatarMoeda(l.valor)}</span>
                            </div>
                            <div className="flex items-center gap-2 mt-1 pl-6">
                              <div className="flex-1 h-1.5 bg-gray-100 rounded-full overflow-hidden" aria-hidden="true">
                                <div className="h-full bg-blue-600 rounded-full" style={{ width: `${l.participacao}%` }} />
                              </div>
                              <span className="text-[11px] text-gray-400 tabular-nums whitespace-nowrap">
                                {l.quantidade} · {formatarPercentual(l.participacao)}
                              </span>
                            </div>
                          </button>
                        </li>
                      ))}
                    </ol>
                  )}
                </section>
              ))}
            </div>

            {/* ── Aluguéis do período ── */}
            <section aria-labelledby="dash-lista" className={cardCls}>
              <div className="px-4 sm:px-5 py-3 border-b border-gray-100 flex items-baseline justify-between gap-3">
                <h2 id="dash-lista" className="text-sm font-semibold text-gray-900">Aluguéis no período</h2>
                <span className="text-xs text-gray-500">{lista.length} registro{lista.length === 1 ? "" : "s"}</span>
              </div>
              {lista.length === 0 ? (
                <div className="p-6 text-center space-y-2">
                  <p className="text-sm text-gray-500">Nenhum aluguel com estes filtros.</p>
                  {(qtdFiltros > 0 || periodo.tipo !== "tudo") && (
                    <button type="button" onClick={() => { limparFiltros(); setPeriodo({ tipo: "tudo" }); }} className="text-sm text-blue-700 hover:underline">
                      Ver todo o período sem filtros
                    </button>
                  )}
                </div>
              ) : (
                <>
                  <div className="hidden md:grid grid-cols-[minmax(0,2.2fr)_minmax(0,1.4fr)_minmax(0,1.6fr)_minmax(0,1fr)_minmax(0,1.3fr)] gap-4 px-5 py-2 text-[11px] font-medium uppercase tracking-wide text-gray-400 border-b border-gray-100">
                    <span>Item</span><span>{ehLocador ? "Locatário" : "Locador"}</span><span>Período</span><span className="text-right">Valor</span><span>Situação</span>
                  </div>
                  <ul className="divide-y divide-gray-100">
                    {lista.slice(0, visiveis).map((s) => (
                      <li key={s.idsolicitacao}>
                        <button
                          type="button"
                          onClick={() => abrir(s.idsolicitacao)}
                          aria-label={`${s.item_nome}, ${fmtData(s.data_inicio_prevista)} a ${fmtData(s.data_fim_prevista)}. Abrir conversa`}
                          className="w-full text-left px-4 sm:px-5 py-3 hover:bg-gray-50 focus:outline-none focus-visible:bg-gray-50 grid grid-cols-[minmax(0,1fr)_auto] gap-x-3 gap-y-0.5 md:grid-cols-[minmax(0,2.2fr)_minmax(0,1.4fr)_minmax(0,1.6fr)_minmax(0,1fr)_minmax(0,1.3fr)] md:gap-4 md:items-center"
                        >
                          <span className="text-sm text-gray-900 truncate">{s.item_nome}</span>
                          <span className="text-sm font-medium text-gray-900 tabular-nums text-right md:hidden">{formatarMoeda(valorDoPapel(s, papel))}</span>
                          <span className="text-xs md:text-sm text-gray-500 md:text-gray-700 truncate">{s.outra_parte}<span className="md:hidden"> · {fmtData(s.data_inicio_prevista)} a {fmtData(s.data_fim_prevista)}</span></span>
                          <span className="md:hidden justify-self-end"><StatusTag status={s.status} semPagamento={semPagamento(s)} /></span>
                          <span className="hidden md:block text-sm text-gray-700 tabular-nums">{fmtData(s.data_inicio_prevista)} a {fmtData(s.data_fim_prevista)}</span>
                          <span className="hidden md:block text-sm text-gray-900 tabular-nums text-right">{formatarMoeda(valorDoPapel(s, papel))}</span>
                          <span className="hidden md:block"><StatusTag status={s.status} semPagamento={semPagamento(s)} /></span>
                        </button>
                      </li>
                    ))}
                  </ul>
                  {lista.length > visiveis && (
                    <div className="px-4 py-3 border-t border-gray-100 text-center">
                      <button type="button" onClick={() => setVisiveis((v) => v + POR_PAGINA * 2)} className="text-sm text-blue-700 hover:underline">
                        Mostrar mais ({lista.length - visiveis})
                      </button>
                    </div>
                  )}
                </>
              )}
            </section>

            {/* ── Resumo por ano ── */}
            {porAno.length > 0 && (
              <section aria-labelledby="dash-anos" className={cardCls}>
                <div className="px-4 sm:px-5 py-3 border-b border-gray-100">
                  <h2 id="dash-anos" className="text-sm font-semibold text-gray-900">Resumo por ano</h2>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="text-left text-[11px] font-medium uppercase tracking-wide text-gray-400">
                        <th scope="col" className="px-4 sm:px-5 py-2 font-medium">Ano</th>
                        <th scope="col" className="hidden sm:table-cell px-3 py-2 font-medium text-right">Solicitações</th>
                        <th scope="col" className="px-3 py-2 font-medium text-right">Confirmados</th>
                        <th scope="col" className="pl-3 pr-4 sm:pr-3 py-2 font-medium text-right">{ehLocador ? "Receita" : "Gasto"}</th>
                        <th scope="col" className="hidden sm:table-cell px-4 sm:px-5 py-2 font-medium text-right">Ticket médio</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-gray-100">
                      {porAno.map((l) => {
                        const selecionado = periodo.tipo === "ano" && periodo.ano === l.ano;
                        return (
                          <tr key={l.ano} className={selecionado ? "bg-gray-50" : ""}>
                            <th scope="row" className="px-4 sm:px-5 py-2.5 text-left font-normal">
                              <button type="button" onClick={() => setPeriodo({ tipo: "ano", ano: l.ano })} className={`hover:underline ${selecionado ? "font-semibold text-gray-900" : "text-blue-700"}`}>
                                {l.ano}
                              </button>
                            </th>
                            <td className="hidden sm:table-cell px-3 py-2.5 text-right tabular-nums text-gray-700">{l.solicitacoes}</td>
                            <td className="px-3 py-2.5 text-right tabular-nums text-gray-700">{l.confirmados}</td>
                            <td className="pl-3 pr-4 sm:pr-3 py-2.5 text-right tabular-nums text-gray-900">{formatarMoeda(l.valor)}</td>
                            <td className="hidden sm:table-cell px-4 sm:px-5 py-2.5 text-right tabular-nums text-gray-700">{formatarMoeda(l.ticket)}</td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </section>
            )}
          </>
        )}
      </main>
    </div>
  );
}
