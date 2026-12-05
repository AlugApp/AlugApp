import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft, History, RefreshCw, Search, ChevronDown, MessageSquare, ExternalLink,
  Package, CircleCheck, CircleX, Clock, RotateCcw, Wallet, CalendarDays, CircleAlert, Receipt,
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { supabase } from '../lib/supabaseClient';
import { ouvirSolicitacoes } from '../lib/realtime';
import { STATUS_ALUGUEL_CONFIG } from '../lib/aluguel';
import { formatarFormaPagamentoMP, formatarStatusPagamentoMP } from '../lib/pagamentos';
import {
  AbaHistorico, AluguelHistorico, FiltroAluguel, FiltroPagamento, GrupoPagamento, OrdemHistorico,
  PagamentoHistorico, PapelHistorico, ROTULOS_FILTRO_ALUGUEL, ROTULOS_FILTRO_PAGAMENTO,
  agruparPagamentosPorSolicitacao, carregarHistorico, contarPorFiltroAluguel, contarPorFiltroPagamento,
  dataPagamento, diasDoPeriodo, filtrarAlugueis, filtrarPagamentos, filtrarPorPapel, formatarCentavos,
  formatarDataCurta, formatarDataHora, formatarReais, grupoStatusPagamento, ordenarAlugueis,
  ordenarPagamentos, resumirPagamentos, situacaoPagamentoAluguel, traduzirMotivoPagamento,
} from '../lib/historico';
import Cabecalho from '../components/Cabecalho';

interface HistoricoProps {
  onGoBack: () => void;
  onAbrirConversa: (idsolicitacao: number) => void;
  onOpenItem: (iditem: number) => void;
  onGoHome: () => void;
  onGoToAnnounce: () => void;
}

const POR_PAGINA = 20;
const CHAVE = 'hist_';

function lerSessao<T extends string>(chave: string, validos: readonly T[], padrao: T): T {
  const v = sessionStorage.getItem(CHAVE + chave) as T | null;
  return v && validos.includes(v) ? v : padrao;
}

const VISUAL_GRUPO: Record<GrupoPagamento, { icone: React.ElementType; cls: string; rotulo: string }> = {
  aprovado: { icone: CircleCheck, cls: 'bg-green-100 text-green-700', rotulo: 'Pago' },
  pendente: { icone: Clock, cls: 'bg-amber-100 text-amber-700', rotulo: 'Pgto. pendente' },
  recusado: { icone: CircleX, cls: 'bg-red-100 text-red-700', rotulo: 'Pgto. recusado' },
  estornado: { icone: RotateCcw, cls: 'bg-emerald-100 text-emerald-700', rotulo: 'Estornado' },
};

// ─── Peças visuais ────────────────────────────────────────────────────────────

function Kpi({ rotulo, valor, detalhe, icone: Icone, cor }: {
  rotulo: string; valor: string | number; detalhe?: string; icone: React.ElementType; cor: string;
}) {
  return (
    <div className="bg-white rounded-2xl border border-gray-200 p-3 sm:p-4 shadow-sm min-w-0">
      <div className="flex items-center gap-2 text-xs text-gray-500">
        <span className={`w-7 h-7 rounded-lg flex items-center justify-center flex-shrink-0 ${cor}`}>
          <Icone className="w-4 h-4" aria-hidden="true" />
        </span>
        <span className="truncate">{rotulo}</span>
      </div>
      <p className="mt-2 text-lg sm:text-xl font-bold text-gray-900 truncate">{valor}</p>
      {detalhe && <p className="text-[11px] text-gray-500 truncate">{detalhe}</p>}
    </div>
  );
}

function StatusAluguel({ status }: { status: string }) {
  const st = STATUS_ALUGUEL_CONFIG[status] ?? { label: status, badgeCls: 'bg-gray-100 text-gray-600' };
  return (
    <span className={`text-[11px] font-semibold px-2.5 py-1 rounded-full whitespace-nowrap ${st.badgeCls}`}>
      {st.label}
    </span>
  );
}

function Tentativa({ p }: { p: PagamentoHistorico }) {
  const st = formatarStatusPagamentoMP(p.status_mp);
  const motivo = traduzirMotivoPagamento(p.status_detail);
  const reembolsado = Number(p.valor_reembolsado_centavos) || 0;
  return (
    <li className="flex items-start justify-between gap-3 py-2 text-xs">
      <div className="min-w-0">
        <p className="font-medium text-gray-800">
          {formatarFormaPagamentoMP(p.metodo_pagamento, p.tipo_pagamento, p.cartao_ultimos4)}
        </p>
        <p className="text-gray-500">{formatarDataHora(dataPagamento(p))}</p>
        {motivo && grupoStatusPagamento(p.status_mp) !== 'aprovado' && (
          <p className="text-gray-600">{motivo}</p>
        )}
        {reembolsado > 0 && <p className="text-emerald-700">Estornado: {formatarCentavos(reembolsado)}</p>}
      </div>
      <div className="text-right flex-shrink-0">
        <p className="font-semibold text-gray-900">{formatarCentavos(p.valor_centavos)}</p>
        <span className={`inline-block mt-0.5 px-2 py-0.5 rounded-full font-semibold ${st.className}`}>{st.label}</span>
      </div>
    </li>
  );
}

// ─── Tela ─────────────────────────────────────────────────────────────────────

export default function Historico({ onGoBack, onAbrirConversa, onOpenItem, onGoHome, onGoToAnnounce }: HistoricoProps) {
  const { profile } = useAuth();
  const idUsuario = profile?.id as number | undefined;

  const papelSalvo = sessionStorage.getItem(CHAVE + 'papel');
  const [papel, setPapel] = useState<PapelHistorico>(() => lerSessao('papel', ['locatario', 'locador'] as const, 'locatario'));
  const [aba, setAba] = useState<AbaHistorico>(() => lerSessao('aba', ['alugueis', 'pagamentos'] as const, 'alugueis'));
  const [filtroAluguel, setFiltroAluguel] = useState<FiltroAluguel>(() =>
    lerSessao('filtro_aluguel', ['todos', 'pendentes', 'andamento', 'concluidos', 'encerrados'] as const, 'todos'));
  const [filtroPagamento, setFiltroPagamento] = useState<FiltroPagamento>(() =>
    lerSessao('filtro_pagamento', ['todos', 'aprovados', 'pendentes', 'recusados', 'estornados'] as const, 'todos'));
  const [ordem, setOrdem] = useState<OrdemHistorico>(() => lerSessao('ordem', ['recentes', 'antigos', 'maior_valor'] as const, 'recentes'));
  const [busca, setBusca] = useState('');
  const [visiveis, setVisiveis] = useState(POR_PAGINA);
  const [aberto, setAberto] = useState<number | null>(null);
  const [rolarPara, setRolarPara] = useState<number | null>(null);

  const [alugueis, setAlugueis] = useState<AluguelHistorico[]>([]);
  const [pagamentos, setPagamentos] = useState<PagamentoHistorico[]>([]);
  const [carregando, setCarregando] = useState(true);
  const [atualizando, setAtualizando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const primeiraCarga = useRef(true);

  const carregar = useCallback(async (silencioso = false) => {
    if (!idUsuario) return;
    if (silencioso) setAtualizando(true);
    else setCarregando(true);
    try {
      const dados = await carregarHistorico(idUsuario);
      setAlugueis(dados.alugueis);
      setPagamentos(dados.pagamentos);
      setErro(null);
      // Sem preferência salva: abre no papel em que a pessoa tem aluguéis.
      if (primeiraCarga.current && !papelSalvo) {
        const comoLocatario = dados.alugueis.some((s) => s.idlocatario === idUsuario);
        const comoLocador = dados.alugueis.some((s) => s.idlocador === idUsuario);
        if (!comoLocatario && comoLocador) setPapel('locador');
      }
      primeiraCarga.current = false;
    } catch (e) {
      setErro(e instanceof Error ? e.message : 'Não foi possível carregar o histórico.');
    } finally {
      setCarregando(false);
      setAtualizando(false);
    }
  }, [idUsuario]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => { carregar(); }, [carregar]);

  // Mudanças de status (pagamento aprovado, estorno, devolução) chegam em tempo real.
  useEffect(() => {
    if (!idUsuario) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const canal = supabase.channel(`historico-sols-${idUsuario}`);
    ouvirSolicitacoes(canal, idUsuario, () => {
      clearTimeout(timer);
      timer = setTimeout(() => carregar(true), 600);
    });
    canal.subscribe();
    return () => {
      clearTimeout(timer);
      supabase.removeChannel(canal);
    };
  }, [idUsuario, carregar]);

  useEffect(() => { sessionStorage.setItem(CHAVE + 'aba', aba); }, [aba]);
  useEffect(() => { sessionStorage.setItem(CHAVE + 'filtro_aluguel', filtroAluguel); }, [filtroAluguel]);
  useEffect(() => { sessionStorage.setItem(CHAVE + 'filtro_pagamento', filtroPagamento); }, [filtroPagamento]);
  useEffect(() => { sessionStorage.setItem(CHAVE + 'ordem', ordem); }, [ordem]);
  useEffect(() => { setVisiveis(POR_PAGINA); }, [papel, aba, filtroAluguel, filtroPagamento, busca, ordem]);

  const escolherPapel = (p: PapelHistorico) => {
    sessionStorage.setItem(CHAVE + 'papel', p);
    setPapel(p);
    setAberto(null);
  };

  // ── Dados derivados ──
  const alugueisDoPapel = useMemo(
    () => (idUsuario ? filtrarPorPapel(alugueis, idUsuario, papel) : []),
    [alugueis, idUsuario, papel]
  );
  const totaisPorPapel = useMemo(() => ({
    locatario: idUsuario ? filtrarPorPapel(alugueis, idUsuario, 'locatario').length : 0,
    locador: idUsuario ? filtrarPorPapel(alugueis, idUsuario, 'locador').length : 0,
  }), [alugueis, idUsuario]);

  const aluguelPorId = useMemo(() => {
    const m = new Map<number, AluguelHistorico>();
    alugueisDoPapel.forEach((s) => m.set(s.idsolicitacao, s));
    return m;
  }, [alugueisDoPapel]);

  const pagamentosDoPapel = useMemo(
    () => pagamentos.filter((p) => aluguelPorId.has(p.idsolicitacao)),
    [pagamentos, aluguelPorId]
  );
  const tentativasPorAluguel = useMemo(() => agruparPagamentosPorSolicitacao(pagamentosDoPapel), [pagamentosDoPapel]);
  const nomesBusca = useMemo(() => {
    const m = new Map<number, string>();
    alugueisDoPapel.forEach((s) => m.set(s.idsolicitacao, `${s.item_nome} ${s.outra_parte_nome}`));
    return m;
  }, [alugueisDoPapel]);

  const contagemAluguel = useMemo(() => contarPorFiltroAluguel(alugueisDoPapel), [alugueisDoPapel]);
  const contagemPagamento = useMemo(() => contarPorFiltroPagamento(pagamentosDoPapel), [pagamentosDoPapel]);
  const resumo = useMemo(() => resumirPagamentos(pagamentosDoPapel), [pagamentosDoPapel]);

  const listaAlugueis = useMemo(
    () => ordenarAlugueis(filtrarAlugueis(alugueisDoPapel, filtroAluguel, busca), ordem),
    [alugueisDoPapel, filtroAluguel, busca, ordem]
  );
  const listaPagamentos = useMemo(
    () => ordenarPagamentos(filtrarPagamentos(pagamentosDoPapel, filtroPagamento, busca, nomesBusca), ordem),
    [pagamentosDoPapel, filtroPagamento, busca, nomesBusca, ordem]
  );

  // "Ver aluguel" a partir de um pagamento: troca de aba, abre o card e rola até ele.
  const verAluguel = (idsolicitacao: number) => {
    setBusca('');
    setFiltroAluguel('todos');
    setAba('alugueis');
    setAberto(idsolicitacao);
    setRolarPara(idsolicitacao);
  };
  useEffect(() => {
    if (rolarPara === null || aba !== 'alugueis') return;
    const pos = listaAlugueis.findIndex((s) => s.idsolicitacao === rolarPara);
    if (pos >= visiveis) {
      setVisiveis(pos + 1);
      return;
    }
    const el = document.getElementById(`hist-aluguel-${rolarPara}`);
    el?.scrollIntoView?.({ behavior: 'smooth', block: 'start' });
    setRolarPara(null);
  }, [rolarPara, aba, listaAlugueis, visiveis]);

  const outraParte = papel === 'locador' ? 'Locatário' : 'Locador';
  const totalFiltrado = aba === 'alugueis' ? listaAlugueis.length : listaPagamentos.length;

  // ── Render ──
  return (
    <div className="min-h-screen bg-gray-50 pb-24">
      <Cabecalho />
      <header className="bg-white border-b border-gray-100 shadow-sm md:sticky md:top-0 z-30">
        <div className="max-w-6xl mx-auto px-4 py-3 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2 min-w-0">
            <button
              type="button"
              onClick={onGoBack}
              aria-label="Voltar ao perfil"
              className="p-2 -ml-2 rounded-lg text-gray-600 hover:bg-gray-100 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
            >
              <ArrowLeft className="w-5 h-5" />
            </button>
            <History className="w-6 h-6 text-blue-600 flex-shrink-0" aria-hidden="true" />
            <h1 className="text-xl font-bold text-gray-900 truncate">Histórico</h1>
          </div>
          <button
            type="button"
            onClick={() => carregar(true)}
            disabled={carregando || atualizando}
            className="flex items-center gap-1.5 text-sm font-medium text-blue-700 px-3 py-2 rounded-lg hover:bg-blue-50 disabled:opacity-60 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
          >
            <RefreshCw className={`w-4 h-4 ${atualizando ? 'animate-spin' : ''}`} aria-hidden="true" />
            <span className="hidden sm:inline">Atualizar</span>
            <span className="sr-only sm:hidden">Atualizar histórico</span>
          </button>
        </div>

        <div className="max-w-6xl mx-auto px-4 pb-3 flex flex-col md:flex-row md:items-center md:justify-between gap-3">
          {/* Papel: locatário ou locador */}
          <div role="group" aria-label="Ver histórico como" className="grid grid-cols-2 bg-gray-100 rounded-xl p-1 w-full md:w-auto">
            {(['locatario', 'locador'] as const).map((p) => (
              <button
                key={p}
                type="button"
                aria-pressed={papel === p}
                onClick={() => escolherPapel(p)}
                className={`px-4 py-2 rounded-lg text-sm font-semibold transition-all focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 ${
                  papel === p
                    ? `bg-white shadow-sm ${p === 'locador' ? 'text-blue-700' : 'text-purple-700'}`
                    : 'text-gray-500 hover:text-gray-700'
                }`}
              >
                {p === 'locatario' ? 'Como locatário' : 'Como locador'}
                <span className="ml-1.5 text-xs font-normal text-gray-500">({totaisPorPapel[p]})</span>
              </button>
            ))}
          </div>

          {/* Aba: aluguéis ou pagamentos */}
          <div role="tablist" aria-label="Conteúdo do histórico" className="flex border-b md:border-b-0 text-sm font-medium">
            {(['alugueis', 'pagamentos'] as const).map((a) => (
              <button
                key={a}
                type="button"
                role="tab"
                id={`hist-tab-${a}`}
                aria-selected={aba === a}
                aria-controls="hist-painel"
                onClick={() => { setAba(a); setAberto(null); }}
                className={`flex-1 md:flex-none px-4 py-2.5 border-b-2 transition focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 ${
                  aba === a ? 'border-blue-600 text-blue-600' : 'border-transparent text-gray-500 hover:text-gray-700'
                }`}
              >
                {a === 'alugueis' ? 'Aluguéis' : (
                  <>
                    <span className="sm:hidden">Pagamentos</span>
                    <span className="hidden sm:inline">Tentativas e pagamentos</span>
                  </>
                )}
                <span className="ml-1 text-xs text-gray-400">
                  ({a === 'alugueis' ? alugueisDoPapel.length : pagamentosDoPapel.length})
                </span>
              </button>
            ))}
          </div>
        </div>
      </header>

      <main id="hist-painel" role="tabpanel" aria-labelledby={`hist-tab-${aba}`} className="max-w-6xl mx-auto px-4 py-5 space-y-4">
        {carregando ? (
          <div aria-busy="true" aria-label="Carregando histórico" className="space-y-4">
            <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
              {[0, 1, 2, 3].map((i) => <div key={i} className="h-24 bg-gray-200 animate-pulse rounded-2xl" />)}
            </div>
            {[0, 1, 2].map((i) => <div key={i} className="h-20 bg-gray-200 animate-pulse rounded-2xl" />)}
          </div>
        ) : erro ? (
          <div role="alert" className="bg-red-50 border border-red-200 rounded-2xl p-5 text-center space-y-3">
            <CircleAlert className="w-8 h-8 text-red-500 mx-auto" aria-hidden="true" />
            <p className="text-sm text-red-700">Não foi possível carregar o histórico. {erro}</p>
            <button type="button" onClick={() => carregar()} className="text-sm font-semibold text-white bg-red-600 hover:bg-red-700 px-4 py-2 rounded-lg">
              Tentar novamente
            </button>
          </div>
        ) : (
          <>
            {/* ── Resumo ── */}
            <section aria-label="Resumo" className="grid grid-cols-2 md:grid-cols-4 gap-3">
              {aba === 'alugueis' ? (
                <>
                  <Kpi rotulo="Aluguéis" valor={contagemAluguel.todos} icone={Package} cor="bg-blue-100 text-blue-700"
                    detalhe={`${contagemAluguel.pendentes} pendente${contagemAluguel.pendentes === 1 ? '' : 's'}`} />
                  <Kpi rotulo="Em andamento" valor={contagemAluguel.andamento} icone={Clock} cor="bg-indigo-100 text-indigo-700" />
                  <Kpi rotulo="Concluídos" valor={contagemAluguel.concluidos} icone={CircleCheck} cor="bg-green-100 text-green-700"
                    detalhe={`${contagemAluguel.encerrados} cancelado${contagemAluguel.encerrados === 1 ? '' : 's'} ou recusado${contagemAluguel.encerrados === 1 ? '' : 's'}`} />
                  <Kpi
                    rotulo={papel === 'locador' ? 'Pago pelos locatários' : 'Total pago'}
                    valor={formatarCentavos(resumo.liquidoCentavos)}
                    icone={Wallet}
                    cor="bg-emerald-100 text-emerald-700"
                    detalhe={resumo.estornadoCentavos > 0 ? `${formatarCentavos(resumo.estornadoCentavos)} estornado` : 'Já descontados os estornos'}
                  />
                </>
              ) : (
                <>
                  <Kpi rotulo="Tentativas" valor={resumo.tentativas} icone={Receipt} cor="bg-blue-100 text-blue-700"
                    detalhe={`${resumo.pendentes} pendente${resumo.pendentes === 1 ? '' : 's'}`} />
                  <Kpi rotulo="Aprovadas" valor={resumo.aprovadas} icone={CircleCheck} cor="bg-green-100 text-green-700" />
                  <Kpi rotulo="Recusadas" valor={resumo.recusadas} icone={CircleX} cor="bg-red-100 text-red-700" detalhe="Inclui canceladas e expiradas" />
                  <Kpi rotulo="Estornado" valor={formatarCentavos(resumo.estornadoCentavos)} icone={RotateCcw} cor="bg-emerald-100 text-emerald-700"
                    detalhe={`Líquido: ${formatarCentavos(resumo.liquidoCentavos)}`} />
                </>
              )}
            </section>

            {/* ── Busca, ordenação e filtros ── */}
            <section aria-label="Filtros" className="bg-white rounded-2xl border border-gray-200 p-3 space-y-3 shadow-sm">
              <div className="flex flex-col sm:flex-row gap-2">
                <label className="relative flex-1">
                  <span className="sr-only">Buscar no histórico</span>
                  <Search className="w-4 h-4 text-gray-400 absolute left-3 top-1/2 -translate-y-1/2" aria-hidden="true" />
                  <input
                    type="search"
                    value={busca}
                    onChange={(e) => setBusca(e.target.value)}
                    placeholder={aba === 'alugueis' ? 'Buscar por item, pessoa ou nº do pedido' : 'Buscar por item, pessoa ou nº do pagamento'}
                    className="w-full bg-gray-50 border border-gray-200 rounded-xl pl-9 pr-3 py-2.5 text-sm text-gray-800 placeholder-gray-400 focus:outline-none focus:ring-2 focus:ring-blue-500"
                  />
                </label>
                <label className="sm:w-48">
                  <span className="sr-only">Ordenar</span>
                  <select
                    value={ordem}
                    onChange={(e) => setOrdem(e.target.value as OrdemHistorico)}
                    className="w-full bg-gray-50 border border-gray-200 rounded-xl px-3 py-2.5 text-sm text-gray-700 focus:outline-none focus:ring-2 focus:ring-blue-500"
                  >
                    <option value="recentes">Mais recentes</option>
                    <option value="antigos">Mais antigos</option>
                    <option value="maior_valor">Maior valor</option>
                  </select>
                </label>
              </div>
              <div role="group" aria-label="Filtrar por situação" className="flex gap-2 overflow-x-auto pb-1 -mx-1 px-1">
                {aba === 'alugueis'
                  ? (Object.keys(ROTULOS_FILTRO_ALUGUEL) as FiltroAluguel[]).map((f) => (
                      <button
                        key={f}
                        type="button"
                        aria-pressed={filtroAluguel === f}
                        onClick={() => setFiltroAluguel(f)}
                        className={`flex-shrink-0 px-3 py-1.5 rounded-full text-xs font-semibold border transition focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 ${
                          filtroAluguel === f ? 'bg-blue-600 text-white border-blue-600' : 'bg-white text-gray-600 border-gray-200 hover:bg-gray-50'
                        }`}
                      >
                        {ROTULOS_FILTRO_ALUGUEL[f]} <span className="opacity-75">({contagemAluguel[f]})</span>
                      </button>
                    ))
                  : (Object.keys(ROTULOS_FILTRO_PAGAMENTO) as FiltroPagamento[]).map((f) => (
                      <button
                        key={f}
                        type="button"
                        aria-pressed={filtroPagamento === f}
                        onClick={() => setFiltroPagamento(f)}
                        className={`flex-shrink-0 px-3 py-1.5 rounded-full text-xs font-semibold border transition focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 ${
                          filtroPagamento === f ? 'bg-blue-600 text-white border-blue-600' : 'bg-white text-gray-600 border-gray-200 hover:bg-gray-50'
                        }`}
                      >
                        {ROTULOS_FILTRO_PAGAMENTO[f]} <span className="opacity-75">({contagemPagamento[f]})</span>
                      </button>
                    ))}
              </div>
            </section>

            <p className="text-xs text-gray-500" aria-live="polite">
              {totalFiltrado} {aba === 'alugueis' ? (totalFiltrado === 1 ? 'aluguel' : 'aluguéis') : (totalFiltrado === 1 ? 'tentativa' : 'tentativas')}
              {aba === 'pagamentos' && (papel === 'locador'
                ? ' · valores pagos pelos locatários no Mercado Pago, sem descontar taxas'
                : ' · tentativas recusadas ou canceladas não são cobradas')}
            </p>

            {/* ── Lista de aluguéis ── */}
            {aba === 'alugueis' && (
              listaAlugueis.length === 0 ? (
                <div className="bg-white rounded-2xl border border-dashed border-gray-300 p-8 text-center space-y-3">
                  <Package className="w-10 h-10 text-gray-300 mx-auto" aria-hidden="true" />
                  <p className="text-sm text-gray-500">
                    {alugueisDoPapel.length === 0
                      ? papel === 'locatario'
                        ? 'Você ainda não alugou nenhum item.'
                        : 'Ninguém alugou seus itens ainda.'
                      : 'Nenhum aluguel corresponde aos filtros.'}
                  </p>
                  {alugueisDoPapel.length === 0 ? (
                    <button
                      type="button"
                      onClick={papel === 'locatario' ? onGoHome : onGoToAnnounce}
                      className="text-sm font-semibold text-white bg-blue-600 hover:bg-blue-700 px-4 py-2 rounded-lg"
                    >
                      {papel === 'locatario' ? 'Explorar itens' : 'Anunciar um item'}
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => { setBusca(''); setFiltroAluguel('todos'); }}
                      className="text-sm font-semibold text-blue-700 hover:underline"
                    >
                      Limpar filtros
                    </button>
                  )}
                </div>
              ) : (
                <ul className="space-y-3">
                  {listaAlugueis.slice(0, visiveis).map((s) => {
                    const tentativas = tentativasPorAluguel.get(s.idsolicitacao) ?? [];
                    const situacao = situacaoPagamentoAluguel(tentativas);
                    const estaAberto = aberto === s.idsolicitacao;
                    const dias = diasDoPeriodo(s.data_inicio_prevista, s.data_fim_prevista);
                    const IconeSituacao = situacao ? VISUAL_GRUPO[situacao].icone : null;
                    return (
                      <li
                        key={s.idsolicitacao}
                        id={`hist-aluguel-${s.idsolicitacao}`}
                        className={`bg-white rounded-2xl border shadow-sm overflow-hidden scroll-mt-4 md:scroll-mt-40 ${estaAberto ? 'border-blue-300' : 'border-gray-200'}`}
                      >
                        <button
                          type="button"
                          aria-expanded={estaAberto}
                          aria-controls={`hist-det-${s.idsolicitacao}`}
                          onClick={() => setAberto(estaAberto ? null : s.idsolicitacao)}
                          className="w-full text-left p-3 sm:p-4 flex items-center gap-3 hover:bg-gray-50 transition focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-blue-500"
                        >
                          <div className="w-12 h-12 sm:w-14 sm:h-14 rounded-xl bg-gray-100 overflow-hidden flex items-center justify-center flex-shrink-0">
                            {s.item_foto ? (
                              <img src={s.item_foto} alt="" loading="lazy" className="w-full h-full object-cover" />
                            ) : (
                              <Package className="w-6 h-6 text-gray-400" aria-hidden="true" />
                            )}
                          </div>
                          <div className="flex-1 min-w-0 md:grid md:grid-cols-[minmax(0,2fr)_minmax(0,1.5fr)_minmax(0,1fr)] md:gap-4 md:items-center">
                            <div className="min-w-0">
                              <p className="text-sm font-semibold text-gray-900 truncate">{s.item_nome}</p>
                              <p className="text-xs text-gray-500 truncate">{outraParte}: {s.outra_parte_nome}</p>
                            </div>
                            <p className="text-xs text-gray-600 mt-0.5 md:mt-0 flex items-start gap-1 min-w-0">
                              <CalendarDays className="w-3.5 h-3.5 flex-shrink-0 text-gray-400 mt-px" aria-hidden="true" />
                              <span>
                                {formatarDataCurta(s.data_inicio_prevista)} → {formatarDataCurta(s.data_fim_prevista)}
                                <span className="text-gray-400 whitespace-nowrap"> · {dias} {dias === 1 ? 'diária' : 'diárias'}</span>
                              </span>
                            </p>
                            <div className="mt-0.5 md:mt-0 flex items-center gap-2 md:flex-col md:items-end md:gap-0.5">
                              <span className="text-sm font-bold text-blue-700">{formatarReais(s.valor_total_previsto)}</span>
                              {situacao && IconeSituacao && (
                                <span className={`inline-flex items-center gap-1 text-[11px] font-medium px-1.5 py-0.5 rounded whitespace-nowrap ${VISUAL_GRUPO[situacao].cls}`}>
                                  <IconeSituacao className="w-3 h-3" aria-hidden="true" />
                                  {VISUAL_GRUPO[situacao].rotulo}
                                </span>
                              )}
                            </div>
                          </div>
                          <div className="flex flex-col items-end gap-2 flex-shrink-0">
                            <StatusAluguel status={s.status} />
                            <ChevronDown className={`w-4 h-4 text-gray-400 transition-transform ${estaAberto ? 'rotate-180' : ''}`} aria-hidden="true" />
                          </div>
                        </button>

                        {estaAberto && (
                          <div id={`hist-det-${s.idsolicitacao}`} className="border-t border-gray-100 bg-gray-50 px-3 sm:px-4 py-4 space-y-4">
                            <dl className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
                              <div>
                                <dt className="text-gray-400">Pedido</dt>
                                <dd className="font-medium text-gray-800">#{s.idsolicitacao}</dd>
                              </div>
                              <div>
                                <dt className="text-gray-400">Solicitado em</dt>
                                <dd className="font-medium text-gray-800">{formatarDataCurta(s.data_solicitacao)}</dd>
                              </div>
                              <div>
                                <dt className="text-gray-400">Período</dt>
                                <dd className="font-medium text-gray-800">{dias} {dias === 1 ? 'diária' : 'diárias'}</dd>
                              </div>
                              <div>
                                <dt className="text-gray-400">Valor total</dt>
                                <dd className="font-medium text-gray-800">{formatarReais(s.valor_total_previsto)}</dd>
                              </div>
                            </dl>

                            <div>
                              <h3 className="text-xs font-semibold text-gray-500 uppercase tracking-wider mb-1">
                                Tentativas de pagamento ({tentativas.length})
                              </h3>
                              {tentativas.length === 0 ? (
                                <p className="text-xs text-gray-500">
                                  {s.status === 'pendente'
                                    ? 'O pagamento é liberado quando o locador aceita o pedido.'
                                    : s.status === 'rejeitado'
                                      ? 'O pedido foi recusado antes do pagamento.'
                                      : 'Nenhuma tentativa de pagamento registrada.'}
                                </p>
                              ) : (
                                <ol className="divide-y divide-gray-200 bg-white rounded-xl border border-gray-200 px-3 lg:max-w-3xl">
                                  {tentativas.map((p, i) => <Tentativa key={p.mp_payment_id || `${s.idsolicitacao}-${i}`} p={p} />)}
                                </ol>
                              )}
                            </div>

                            <div className="flex flex-col sm:flex-row gap-2">
                              <button
                                type="button"
                                onClick={() => onAbrirConversa(s.idsolicitacao)}
                                className="flex items-center justify-center gap-2 bg-blue-600 hover:bg-blue-700 text-white text-sm font-semibold px-4 py-2.5 rounded-xl"
                              >
                                <MessageSquare className="w-4 h-4" aria-hidden="true" /> Abrir conversa
                              </button>
                              {s.iditem ? (
                                <button
                                  type="button"
                                  onClick={() => onOpenItem(s.iditem)}
                                  className="flex items-center justify-center gap-2 border border-gray-300 bg-white hover:bg-gray-50 text-gray-700 text-sm font-semibold px-4 py-2.5 rounded-xl"
                                >
                                  <ExternalLink className="w-4 h-4" aria-hidden="true" /> Ver anúncio
                                </button>
                              ) : null}
                            </div>
                          </div>
                        )}
                      </li>
                    );
                  })}
                </ul>
              )
            )}

            {/* ── Lista de tentativas e pagamentos ── */}
            {aba === 'pagamentos' && (
              listaPagamentos.length === 0 ? (
                <div className="bg-white rounded-2xl border border-dashed border-gray-300 p-8 text-center space-y-3">
                  <Receipt className="w-10 h-10 text-gray-300 mx-auto" aria-hidden="true" />
                  <p className="text-sm text-gray-500">
                    {pagamentosDoPapel.length === 0
                      ? papel === 'locatario'
                        ? 'Você ainda não fez nenhuma tentativa de pagamento.'
                        : 'Nenhum locatário pagou seus aluguéis ainda.'
                      : 'Nenhuma tentativa corresponde aos filtros.'}
                  </p>
                  {pagamentosDoPapel.length > 0 && (
                    <button
                      type="button"
                      onClick={() => { setBusca(''); setFiltroPagamento('todos'); }}
                      className="text-sm font-semibold text-blue-700 hover:underline"
                    >
                      Limpar filtros
                    </button>
                  )}
                </div>
              ) : (
                <ul className="space-y-3">
                  {listaPagamentos.slice(0, visiveis).map((p, i) => {
                    const s = aluguelPorId.get(p.idsolicitacao);
                    const grupo = grupoStatusPagamento(p.status_mp);
                    const Icone = VISUAL_GRUPO[grupo].icone;
                    const st = formatarStatusPagamentoMP(p.status_mp);
                    const motivo = traduzirMotivoPagamento(p.status_detail);
                    const reembolsado = Number(p.valor_reembolsado_centavos) || 0;
                    return (
                      <li key={p.mp_payment_id || `${p.idsolicitacao}-${i}`} className="bg-white rounded-2xl border border-gray-200 shadow-sm p-3 sm:p-4">
                        <div className="flex items-start gap-3">
                          <span className={`w-10 h-10 rounded-xl flex items-center justify-center flex-shrink-0 ${VISUAL_GRUPO[grupo].cls}`}>
                            <Icone className="w-5 h-5" aria-hidden="true" />
                          </span>
                          <div className="flex-1 min-w-0 md:grid md:grid-cols-[minmax(0,2fr)_minmax(0,2fr)] md:gap-4">
                            <div className="min-w-0">
                              <p className="text-sm font-semibold text-gray-900 truncate">{s?.item_nome ?? `Pedido #${p.idsolicitacao}`}</p>
                              <p className="text-xs text-gray-500 truncate">{outraParte}: {s?.outra_parte_nome ?? '—'}</p>
                            </div>
                            <div className="min-w-0 mt-0.5 md:mt-0 text-xs text-gray-600 space-y-0.5">
                              <p>
                                {formatarFormaPagamentoMP(p.metodo_pagamento, p.tipo_pagamento, p.cartao_ultimos4)} · {formatarDataHora(dataPagamento(p))}
                              </p>
                              {motivo && grupo !== 'aprovado' && (
                                <p className={grupo === 'recusado' ? 'text-red-600' : 'text-gray-600'}>{motivo}</p>
                              )}
                              {p.mp_payment_id && <p className="text-[11px] text-gray-400 truncate">Mercado Pago nº {p.mp_payment_id}</p>}
                            </div>
                          </div>
                          <div className="text-right flex-shrink-0">
                            <p className="text-sm font-bold text-gray-900">{formatarCentavos(p.valor_centavos)}</p>
                            <span className={`inline-block mt-1 text-[11px] px-2 py-0.5 rounded-full font-semibold ${st.className}`}>{st.label}</span>
                            {reembolsado > 0 && <p className="text-[11px] text-emerald-700 mt-1">−{formatarCentavos(reembolsado)}</p>}
                          </div>
                        </div>
                        {s && (
                          <div className="mt-2 flex justify-end gap-1 border-t border-gray-100 pt-2">
                            <button
                              type="button"
                              onClick={() => verAluguel(p.idsolicitacao)}
                              className="text-xs font-semibold text-blue-700 hover:bg-blue-50 px-3 py-2 rounded-lg"
                            >
                              Ver aluguel
                            </button>
                            <button
                              type="button"
                              onClick={() => onAbrirConversa(p.idsolicitacao)}
                              className="text-xs font-semibold text-gray-600 hover:bg-gray-100 px-3 py-2 rounded-lg"
                            >
                              Abrir conversa
                            </button>
                          </div>
                        )}
                      </li>
                    );
                  })}
                </ul>
              )
            )}

            {totalFiltrado > visiveis && (
              <div className="text-center">
                <button
                  type="button"
                  onClick={() => setVisiveis((v) => v + POR_PAGINA)}
                  className="text-sm font-semibold text-blue-700 bg-white border border-blue-200 hover:bg-blue-50 px-5 py-2.5 rounded-xl"
                >
                  Mostrar mais ({totalFiltrado - visiveis} restantes)
                </button>
              </div>
            )}
          </>
        )}
      </main>
    </div>
  );
}
