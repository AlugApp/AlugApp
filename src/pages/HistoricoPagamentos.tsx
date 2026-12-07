import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Receipt, Search, CircleCheck, CircleX, Clock, Wallet, History, ChevronRight } from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { supabase } from '../lib/supabaseClient';
import { ouvirSolicitacoes } from '../lib/realtime';
import { formatarFormaPagamentoMP, formatarStatusPagamentoMP } from '../lib/pagamentos';
import {
  AluguelHistorico, FiltroPagamento, OrdemHistorico, PagamentoHistorico, PapelHistorico, ROTULOS_FILTRO_PAGAMENTO,
  carregarHistorico, contarPorFiltroPagamento, dataPagamento, filtrarPagamentos, filtrarPorPapel, formatarCentavos,
  formatarDataHora, grupoStatusPagamento, ordenarPagamentos, resumirPagamentos, traduzirMotivoPagamento,
} from '../lib/historico';
import Cabecalho from '../components/Cabecalho';
import {
  BarraTitulo, CarregandoLista, ChipFiltro, ErroCarregar, Kpi, ROTULOS_PAPEL_PAGAMENTOS, SeletorPapel, VISUAL_GRUPO,
  lerSessao,
} from '../components/HistoricoPecas';

interface HistoricoPagamentosProps {
  onGoBack: () => void;
  onAbrirConversa: (idsolicitacao: number) => void;
  /** Abre o aluguel daquele pagamento no Histórico de aluguéis. */
  onVerAluguel: (idsolicitacao: number) => void;
  onVerAlugueis?: () => void;
}

const POR_PAGINA = 20;
const CHAVE = 'pag_';

/** Histórico de pagamentos (#190): pagamentos e estornos no Mercado Pago, separados dos aluguéis. */
export default function HistoricoPagamentos({ onGoBack, onAbrirConversa, onVerAluguel, onVerAlugueis }: HistoricoPagamentosProps) {
  const { profile } = useAuth();
  const idUsuario = profile?.id as number | undefined;

  const papelSalvo = sessionStorage.getItem(CHAVE + 'papel');
  const [papel, setPapel] = useState<PapelHistorico>(() => lerSessao(CHAVE + 'papel', ['locatario', 'locador'] as const, 'locatario'));
  const [filtro, setFiltro] = useState<FiltroPagamento>(() =>
    lerSessao(CHAVE + 'filtro', ['todos', 'aprovados', 'pendentes', 'recusados', 'estornados'] as const, 'todos'));
  const [ordem, setOrdem] = useState<OrdemHistorico>(() => lerSessao(CHAVE + 'ordem', ['recentes', 'antigos', 'maior_valor'] as const, 'recentes'));
  const [busca, setBusca] = useState('');
  const [visiveis, setVisiveis] = useState(POR_PAGINA);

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
      // Sem preferência salva: abre no lado em que a pessoa tem pagamentos.
      if (primeiraCarga.current && !papelSalvo) {
        const ids = (p: PapelHistorico) => new Set(filtrarPorPapel(dados.alugueis, idUsuario, p).map((s) => s.idsolicitacao));
        const fez = ids('locatario');
        const recebeu = ids('locador');
        const temFeitos = dados.pagamentos.some((p) => fez.has(p.idsolicitacao));
        const temRecebidos = dados.pagamentos.some((p) => recebeu.has(p.idsolicitacao));
        if (!temFeitos && temRecebidos) setPapel('locador');
      }
      primeiraCarga.current = false;
    } catch (e) {
      setErro(e instanceof Error ? e.message : 'Não foi possível carregar os pagamentos.');
    } finally {
      setCarregando(false);
      setAtualizando(false);
    }
  }, [idUsuario]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => { carregar(); }, [carregar]);

  // Pagamento aprovado, estorno e cancelamento mudam a solicitação: chegam em tempo real.
  useEffect(() => {
    if (!idUsuario) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const canal = supabase.channel(`historico-pag-${idUsuario}`);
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

  useEffect(() => { sessionStorage.setItem(CHAVE + 'filtro', filtro); }, [filtro]);
  useEffect(() => { sessionStorage.setItem(CHAVE + 'ordem', ordem); }, [ordem]);
  useEffect(() => { setVisiveis(POR_PAGINA); }, [papel, filtro, busca, ordem]);

  const escolherPapel = (p: PapelHistorico) => {
    sessionStorage.setItem(CHAVE + 'papel', p);
    setPapel(p);
  };

  // ── Dados derivados ──
  const aluguelPorId = useMemo(() => {
    const m = new Map<number, AluguelHistorico>();
    if (idUsuario) filtrarPorPapel(alugueis, idUsuario, papel).forEach((s) => m.set(s.idsolicitacao, s));
    return m;
  }, [alugueis, idUsuario, papel]);

  const totaisPorPapel = useMemo(() => {
    const contar = (p: PapelHistorico) => {
      if (!idUsuario) return 0;
      const ids = new Set(filtrarPorPapel(alugueis, idUsuario, p).map((s) => s.idsolicitacao));
      return pagamentos.filter((x) => ids.has(x.idsolicitacao)).length;
    };
    return { locatario: contar('locatario'), locador: contar('locador') };
  }, [alugueis, pagamentos, idUsuario]);

  const doPapel = useMemo(() => pagamentos.filter((p) => aluguelPorId.has(p.idsolicitacao)), [pagamentos, aluguelPorId]);
  const nomesBusca = useMemo(() => {
    const m = new Map<number, string>();
    aluguelPorId.forEach((s, id) => m.set(id, `${s.item_nome} ${s.outra_parte_nome}`));
    return m;
  }, [aluguelPorId]);

  const contagem = useMemo(() => contarPorFiltroPagamento(doPapel), [doPapel]);
  const resumo = useMemo(() => resumirPagamentos(doPapel), [doPapel]);
  const lista = useMemo(
    () => ordenarPagamentos(filtrarPagamentos(doPapel, filtro, busca, nomesBusca), ordem),
    [doPapel, filtro, busca, nomesBusca, ordem]
  );

  const fiz = papel === 'locatario';

  return (
    <div className="min-h-screen bg-gray-50 pb-24">
      <Cabecalho />
      <BarraTitulo
        titulo="Histórico de pagamentos"
        subtitulo={fiz ? 'O que você pagou pelos aluguéis' : 'O que você recebeu pelos seus itens'}
        icone={Receipt}
        onVoltar={onGoBack}
        onAtualizar={() => carregar(true)}
        atualizando={atualizando}
        desabilitado={carregando || atualizando}
      >
        <SeletorPapel
          papel={papel}
          onEscolher={escolherPapel}
          rotulos={ROTULOS_PAPEL_PAGAMENTOS}
          totais={totaisPorPapel}
          rotuloGrupo="Ver pagamentos"
        />
      </BarraTitulo>

      <main className="max-w-6xl mx-auto px-4 py-5 space-y-4">
        {carregando ? (
          <CarregandoLista rotulo="Carregando pagamentos" />
        ) : erro ? (
          <ErroCarregar texto={`Não foi possível carregar os pagamentos. ${erro}`} onTentar={() => carregar()} />
        ) : (
          <>
            {/* ── Resumo ── */}
            <section aria-label="Resumo" className="grid grid-cols-2 md:grid-cols-4 gap-3">
              <Kpi
                rotulo={fiz ? 'Total pago' : 'Total recebido'}
                valor={formatarCentavos(resumo.liquidoCentavos)}
                icone={Wallet}
                cor="bg-emerald-100 text-emerald-700"
                detalhe={resumo.estornadoCentavos > 0 ? `${formatarCentavos(resumo.estornadoCentavos)} estornado` : 'Já descontados os estornos'}
              />
              <Kpi rotulo="Aprovados" valor={resumo.aprovadas} icone={CircleCheck} cor="bg-green-100 text-green-700" />
              <Kpi rotulo="Pendentes" valor={resumo.pendentes} icone={Clock} cor="bg-amber-100 text-amber-700"
                detalhe="Aguardando o Mercado Pago" />
              <Kpi rotulo="Recusados ou cancelados" valor={resumo.recusadas} icone={CircleX} cor="bg-red-100 text-red-700"
                detalhe="Não foram cobrados" />
            </section>

            {onVerAlugueis && (
              <button
                type="button"
                onClick={onVerAlugueis}
                className="w-full flex items-center justify-between gap-3 bg-white border border-gray-200 rounded-2xl px-4 py-3 text-left shadow-sm hover:bg-gray-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
              >
                <span className="flex items-center gap-3 min-w-0">
                  <History className="w-5 h-5 text-blue-600 flex-shrink-0" aria-hidden="true" />
                  <span className="min-w-0">
                    <span className="block text-sm font-semibold text-gray-900">Procurando um aluguel?</span>
                    <span className="block text-xs text-gray-500">Datas, situação e conversa ficam no Histórico de aluguéis</span>
                  </span>
                </span>
                <ChevronRight className="w-4 h-4 text-gray-400 flex-shrink-0" aria-hidden="true" />
              </button>
            )}

            {/* ── Busca, ordenação e filtros ── */}
            <section aria-label="Filtros" className="bg-white rounded-2xl border border-gray-200 p-3 space-y-3 shadow-sm">
              <div className="flex flex-col sm:flex-row gap-2">
                <label className="relative flex-1">
                  <span className="sr-only">Buscar no histórico de pagamentos</span>
                  <Search className="w-4 h-4 text-gray-400 absolute left-3 top-1/2 -translate-y-1/2" aria-hidden="true" />
                  <input
                    type="search"
                    value={busca}
                    onChange={(e) => setBusca(e.target.value)}
                    placeholder="Buscar por item, pessoa ou nº do pagamento"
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
                {(Object.keys(ROTULOS_FILTRO_PAGAMENTO) as FiltroPagamento[]).map((f) => (
                  <ChipFiltro key={f} ativo={filtro === f} rotulo={ROTULOS_FILTRO_PAGAMENTO[f]} total={contagem[f]} onClick={() => setFiltro(f)} />
                ))}
              </div>
            </section>

            <p className="text-xs text-gray-500" aria-live="polite">
              {lista.length} {lista.length === 1 ? 'pagamento' : 'pagamentos'}
              {fiz
                ? ' · pagamentos recusados ou cancelados não são cobrados'
                : ' · valores pagos pelos locatários no Mercado Pago, sem descontar taxas'}
            </p>

            {/* ── Lista ── */}
            {lista.length === 0 ? (
              <div className="bg-white rounded-2xl border border-dashed border-gray-300 p-8 text-center space-y-3">
                <Receipt className="w-10 h-10 text-gray-300 mx-auto" aria-hidden="true" />
                <p className="text-sm text-gray-500">
                  {doPapel.length === 0
                    ? fiz
                      ? 'Você ainda não fez nenhum pagamento. O pagamento é feito pelo Chat depois que o dono do item aceita o pedido.'
                      : 'Você ainda não recebeu pagamentos pelos seus itens.'
                    : 'Nenhum pagamento corresponde aos filtros.'}
                </p>
                {doPapel.length > 0 && (
                  <button
                    type="button"
                    onClick={() => { setBusca(''); setFiltro('todos'); }}
                    className="text-sm font-semibold text-blue-700 hover:underline"
                  >
                    Limpar filtros
                  </button>
                )}
              </div>
            ) : (
              <ul className="space-y-3">
                {lista.slice(0, visiveis).map((p, i) => {
                  const s = aluguelPorId.get(p.idsolicitacao);
                  const grupo = grupoStatusPagamento(p.status_mp);
                  const Icone = VISUAL_GRUPO[grupo].icone;
                  const st = formatarStatusPagamentoMP(p.status_mp);
                  const motivo = traduzirMotivoPagamento(p.status_detail);
                  const reembolsado = Number(p.valor_reembolsado_centavos) || 0;
                  const valorLocadorCent = Number(p.valor_locador_centavos) || 0;
                  const taxaAlugappCent = Number(p.taxa_alugapp_centavos) || 0;
                  const taxaGatewayCent =
                    p.taxa_gateway_real_centavos !== null && p.taxa_gateway_real_centavos !== undefined
                      ? Number(p.taxa_gateway_real_centavos) || 0
                      : Number(p.taxa_gateway_estimada_centavos) || 0;
                  const totalComJurosCent = Number(p.total_pago_com_juros_centavos) || 0;
                  const temSplit = valorLocadorCent > 0 || taxaAlugappCent > 0;
                  return (
                    <li key={p.mp_payment_id || `${p.idsolicitacao}-${i}`} className="bg-white rounded-2xl border border-gray-200 shadow-sm p-3 sm:p-4">
                      <div className="flex items-start gap-3">
                        <span className={`w-10 h-10 rounded-xl flex items-center justify-center flex-shrink-0 ${VISUAL_GRUPO[grupo].cls}`}>
                          <Icone className="w-5 h-5" aria-hidden="true" />
                        </span>
                        <div className="flex-1 min-w-0 md:grid md:grid-cols-[minmax(0,2fr)_minmax(0,2fr)] md:gap-4">
                          <div className="min-w-0">
                            <p className="text-sm font-semibold text-gray-900 truncate">{s?.item_nome ?? `Pedido #${p.idsolicitacao}`}</p>
                            <p className="text-xs text-gray-500 truncate">{fiz ? 'Para' : 'De'}: {s?.outra_parte_nome ?? '—'}</p>
                          </div>
                          <div className="min-w-0 mt-0.5 md:mt-0 text-xs text-gray-600 space-y-0.5">
                            <p>
                              {formatarFormaPagamentoMP(p.metodo_pagamento, p.tipo_pagamento, p.cartao_ultimos4)} · {formatarDataHora(dataPagamento(p))}
                            </p>
                            {motivo && grupo !== 'aprovado' && (
                              <p className={grupo === 'recusado' ? 'text-red-600' : 'text-gray-600'}>Motivo: {motivo}</p>
                            )}
                            {temSplit && (
                              <p className="text-[11px] text-gray-600">
                                {fiz ? 'Repasse locador' : 'Seu líquido'}: <strong className="text-gray-800">{formatarCentavos(valorLocadorCent)}</strong>
                                {' · '}Taxa AlugApp: {formatarCentavos(taxaAlugappCent)}
                                {taxaGatewayCent > 0 && ` · Mercado Pago: ${formatarCentavos(taxaGatewayCent)}`}
                                {totalComJurosCent > p.valor_centavos && ` · Total c/ juros: ${formatarCentavos(totalComJurosCent)}`}
                              </p>
                            )}
                            <p className="text-[11px] text-gray-400 truncate">
                              Pedido #{p.idsolicitacao}{p.mp_payment_id ? ` · Mercado Pago nº ${p.mp_payment_id}` : ''}
                            </p>
                          </div>
                        </div>
                        <div className="text-right flex-shrink-0">
                          <p className="text-sm font-bold text-gray-900">{formatarCentavos(totalComJurosCent > 0 ? totalComJurosCent : p.valor_centavos)}</p>
                          <span className={`inline-block mt-1 text-[11px] px-2 py-0.5 rounded-full font-semibold ${st.className}`}>{st.label}</span>
                          {reembolsado > 0 && <p className="text-[11px] text-emerald-700 mt-1">−{formatarCentavos(reembolsado)} estornado</p>}
                        </div>
                      </div>
                      {s && (
                        <div className="mt-2 flex justify-end gap-1 border-t border-gray-100 pt-2">
                          <button
                            type="button"
                            onClick={() => onVerAluguel(p.idsolicitacao)}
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
            )}

            {lista.length > visiveis && (
              <div className="text-center">
                <button
                  type="button"
                  onClick={() => setVisiveis((v) => v + POR_PAGINA)}
                  className="text-sm font-semibold text-blue-700 bg-white border border-blue-200 hover:bg-blue-50 px-5 py-2.5 rounded-xl"
                >
                  Mostrar mais ({lista.length - visiveis} restantes)
                </button>
              </div>
            )}
          </>
        )}
      </main>
    </div>
  );
}
