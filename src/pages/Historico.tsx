import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  History, Search, ChevronDown, MessageSquare, ExternalLink, Package, CircleCheck, Clock, Wallet, CalendarDays,
  Receipt, ChevronRight,
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { supabase } from '../lib/supabaseClient';
import { ouvirSolicitacoes } from '../lib/realtime';
import {
  AluguelHistorico, CHAVE_ABRIR_ALUGUEL, FiltroAluguel, OrdemHistorico, PagamentoHistorico, PapelHistorico,
  ROTULOS_FILTRO_ALUGUEL, agruparPagamentosPorSolicitacao, carregarHistorico, contarPorFiltroAluguel, diasDoPeriodo,
  filtrarAlugueis, filtrarPorPapel, formatarCentavos, formatarDataCurta, formatarReais, ordenarAlugueis,
  resumirPagamentos, situacaoPagamentoAluguel,
} from '../lib/historico';
import Cabecalho from '../components/Cabecalho';
import {
  BarraTitulo, CarregandoLista, ChipFiltro, ErroCarregar, Kpi, LinhaPagamento, ROTULOS_PAPEL_ALUGUEIS, SeletorPapel,
  StatusAluguel, VISUAL_GRUPO, lerSessao,
} from '../components/HistoricoPecas';

interface HistoricoProps {
  onGoBack: () => void;
  onAbrirConversa: (idsolicitacao: number) => void;
  onOpenItem: (iditem: number) => void;
  onGoHome: () => void;
  onGoToAnnounce: () => void;
  onVerPagamentos?: () => void;
}

const POR_PAGINA = 20;
const CHAVE = 'hist_';

/** Histórico de aluguéis (#190): só os aluguéis. Os pagamentos têm tela própria. */
export default function Historico({ onGoBack, onAbrirConversa, onOpenItem, onGoHome, onGoToAnnounce, onVerPagamentos }: HistoricoProps) {
  const { profile } = useAuth();
  const idUsuario = profile?.id as number | undefined;

  const papelSalvo = sessionStorage.getItem(CHAVE + 'papel');
  const [papel, setPapel] = useState<PapelHistorico>(() => lerSessao(CHAVE + 'papel', ['locatario', 'locador'] as const, 'locatario'));
  const [filtro, setFiltro] = useState<FiltroAluguel>(() =>
    lerSessao(CHAVE + 'filtro_aluguel', ['todos', 'pendentes', 'andamento', 'concluidos', 'encerrados'] as const, 'todos'));
  const [ordem, setOrdem] = useState<OrdemHistorico>(() => lerSessao(CHAVE + 'ordem', ['recentes', 'antigos', 'maior_valor'] as const, 'recentes'));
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
      if (primeiraCarga.current) {
        // Vindo de "Ver aluguel" no Histórico de pagamentos: abre aquele aluguel.
        const abrir = Number(sessionStorage.getItem(CHAVE_ABRIR_ALUGUEL));
        sessionStorage.removeItem(CHAVE_ABRIR_ALUGUEL);
        const alvo = abrir ? dados.alugueis.find((s) => s.idsolicitacao === abrir) : undefined;
        if (alvo) {
          setPapel(alvo.idlocador === idUsuario ? 'locador' : 'locatario');
          setFiltro('todos');
          setAberto(alvo.idsolicitacao);
          setRolarPara(alvo.idsolicitacao);
        } else if (!papelSalvo) {
          // Sem preferência salva: abre no papel em que a pessoa tem aluguéis.
          const comoLocatario = dados.alugueis.some((s) => s.idlocatario === idUsuario);
          const comoLocador = dados.alugueis.some((s) => s.idlocador === idUsuario);
          if (!comoLocatario && comoLocador) setPapel('locador');
        }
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

  useEffect(() => { sessionStorage.setItem(CHAVE + 'filtro_aluguel', filtro); }, [filtro]);
  useEffect(() => { sessionStorage.setItem(CHAVE + 'ordem', ordem); }, [ordem]);
  useEffect(() => { setVisiveis(POR_PAGINA); }, [papel, filtro, busca, ordem]);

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

  const pagamentosDoPapel = useMemo(() => {
    const ids = new Set(alugueisDoPapel.map((s) => s.idsolicitacao));
    return pagamentos.filter((p) => ids.has(p.idsolicitacao));
  }, [pagamentos, alugueisDoPapel]);
  const pagamentosPorAluguel = useMemo(() => agruparPagamentosPorSolicitacao(pagamentosDoPapel), [pagamentosDoPapel]);

  const contagem = useMemo(() => contarPorFiltroAluguel(alugueisDoPapel), [alugueisDoPapel]);
  // Mesma regra do Histórico de pagamentos: o locador soma o líquido que recebeu.
  const resumo = useMemo(
    () => resumirPagamentos(pagamentosDoPapel, { liquidoLocador: papel === 'locador' }),
    [pagamentosDoPapel, papel]
  );

  const lista = useMemo(
    () => ordenarAlugueis(filtrarAlugueis(alugueisDoPapel, filtro, busca), ordem),
    [alugueisDoPapel, filtro, busca, ordem]
  );

  // Rola até o aluguel aberto a partir do Histórico de pagamentos.
  useEffect(() => {
    if (rolarPara === null) return;
    const pos = lista.findIndex((s) => s.idsolicitacao === rolarPara);
    if (pos < 0) return;
    if (pos >= visiveis) {
      setVisiveis(pos + 1);
      return;
    }
    const el = document.getElementById(`hist-aluguel-${rolarPara}`);
    el?.scrollIntoView?.({ behavior: 'smooth', block: 'start' });
    setRolarPara(null);
  }, [rolarPara, lista, visiveis]);

  const outraParte = papel === 'locador' ? 'Locatário' : 'Locador';

  return (
    <div className="min-h-screen bg-gray-50 pb-24">
      <Cabecalho />
      <BarraTitulo
        titulo="Histórico de aluguéis"
        subtitulo={papel === 'locador' ? 'Quem alugou os seus itens' : 'Os itens que você alugou'}
        icone={History}
        onVoltar={onGoBack}
        onAtualizar={() => carregar(true)}
        atualizando={atualizando}
        desabilitado={carregando || atualizando}
      >
        <SeletorPapel
          papel={papel}
          onEscolher={escolherPapel}
          rotulos={ROTULOS_PAPEL_ALUGUEIS}
          totais={totaisPorPapel}
          rotuloGrupo="Ver aluguéis"
        />
      </BarraTitulo>

      <main className="max-w-6xl mx-auto px-4 py-5 space-y-4">
        {carregando ? (
          <CarregandoLista rotulo="Carregando histórico" />
        ) : erro ? (
          <ErroCarregar texto={`Não foi possível carregar o histórico. ${erro}`} onTentar={() => carregar()} />
        ) : (
          <>
            {/* ── Resumo ── */}
            <section aria-label="Resumo" className="grid grid-cols-2 md:grid-cols-4 gap-3">
              <Kpi rotulo="Aluguéis" valor={contagem.todos} icone={Package} cor="bg-blue-100 text-blue-700"
                detalhe={`${contagem.pendentes} pendente${contagem.pendentes === 1 ? '' : 's'}`} />
              <Kpi rotulo="Em andamento" valor={contagem.andamento} icone={Clock} cor="bg-indigo-100 text-indigo-700" />
              <Kpi rotulo="Concluídos" valor={contagem.concluidos} icone={CircleCheck} cor="bg-green-100 text-green-700"
                detalhe={`${contagem.encerrados} cancelado${contagem.encerrados === 1 ? '' : 's'} ou recusado${contagem.encerrados === 1 ? '' : 's'}`} />
              <Kpi
                rotulo={papel === 'locador' ? 'Total recebido' : 'Total pago'}
                valor={formatarCentavos(resumo.liquidoCentavos)}
                icone={Wallet}
                cor="bg-emerald-100 text-emerald-700"
                detalhe={resumo.estornadoCentavos > 0 ? `${formatarCentavos(resumo.estornadoCentavos)} estornado` : 'Já descontados os estornos'}
              />
            </section>

            {onVerPagamentos && (
              <button
                type="button"
                onClick={onVerPagamentos}
                className="w-full flex items-center justify-between gap-3 bg-white border border-gray-200 rounded-2xl px-4 py-3 text-left shadow-sm hover:bg-gray-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
              >
                <span className="flex items-center gap-3 min-w-0">
                  <Receipt className="w-5 h-5 text-blue-600 flex-shrink-0" aria-hidden="true" />
                  <span className="min-w-0">
                    <span className="block text-sm font-semibold text-gray-900">Procurando um pagamento ou estorno?</span>
                    <span className="block text-xs text-gray-500">Veja tudo no Histórico de pagamentos</span>
                  </span>
                </span>
                <ChevronRight className="w-4 h-4 text-gray-400 flex-shrink-0" aria-hidden="true" />
              </button>
            )}

            {/* ── Busca, ordenação e filtros ── */}
            <section aria-label="Filtros" className="bg-white rounded-2xl border border-gray-200 p-3 space-y-3 shadow-sm">
              <div className="flex flex-col sm:flex-row gap-2">
                <label className="relative flex-1">
                  <span className="sr-only">Buscar no histórico de aluguéis</span>
                  <Search className="w-4 h-4 text-gray-400 absolute left-3 top-1/2 -translate-y-1/2" aria-hidden="true" />
                  <input
                    type="search"
                    value={busca}
                    onChange={(e) => setBusca(e.target.value)}
                    placeholder="Buscar por item, pessoa ou nº do pedido"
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
                {(Object.keys(ROTULOS_FILTRO_ALUGUEL) as FiltroAluguel[]).map((f) => (
                  <ChipFiltro key={f} ativo={filtro === f} rotulo={ROTULOS_FILTRO_ALUGUEL[f]} total={contagem[f]} onClick={() => setFiltro(f)} />
                ))}
              </div>
            </section>

            <p className="text-xs text-gray-500" aria-live="polite">
              {lista.length} {lista.length === 1 ? 'aluguel' : 'aluguéis'} · toque em um aluguel para ver os detalhes e os pagamentos
            </p>

            {/* ── Lista ── */}
            {lista.length === 0 ? (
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
                    onClick={() => { setBusca(''); setFiltro('todos'); }}
                    className="text-sm font-semibold text-blue-700 hover:underline"
                  >
                    Limpar filtros
                  </button>
                )}
              </div>
            ) : (
              <ul className="space-y-3">
                {lista.slice(0, visiveis).map((s) => {
                  const pags = pagamentosPorAluguel.get(s.idsolicitacao) ?? [];
                  const situacao = situacaoPagamentoAluguel(pags);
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
                              Pagamentos ({pags.length})
                            </h3>
                            {pags.length === 0 ? (
                              <p className="text-xs text-gray-500">
                                {s.status === 'pendente'
                                  ? 'O pagamento é liberado quando o dono do item aceita o pedido.'
                                  : s.status === 'rejeitado'
                                    ? 'O pedido foi recusado antes do pagamento.'
                                    : 'Nenhum pagamento registrado.'}
                              </p>
                            ) : (
                              <ol className="divide-y divide-gray-200 bg-white rounded-xl border border-gray-200 px-3 lg:max-w-3xl">
                                {pags.map((p, i) => <LinhaPagamento key={p.mp_payment_id || `${s.idsolicitacao}-${i}`} p={p} />)}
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
