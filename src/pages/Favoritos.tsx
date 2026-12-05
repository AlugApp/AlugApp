import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { ArrowRight, Heart, Package, Search, TrendingDown, X } from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { useFavoritos } from '../contexts/FavoritosContext';
import Cabecalho from '../components/Cabecalho';
import BotaoFavorito from '../components/BotaoFavorito';
import { BarraTitulo, ChipFiltro, ErroCarregar, lerSessao } from '../components/HistoricoPecas';
import {
  ItemFavorito, ORDENS_FAVORITOS, OrdemFavoritos, ROTULOS_ORDEM_FAVORITOS, ROTULOS_SITUACAO_FAVORITO,
  TabelaFavoritosAusente, carregarFavoritos, contarPorCategoria, filtrarFavoritos, formatarDataFavorito,
  formatarReais, ordenarFavoritos, quedaDePreco, situacaoFavorito,
} from '../lib/favoritos';

/**
 * Tela Favoritos (#191): anúncios salvos pela pessoa, com filtro por
 * categoria, busca, ordem por data em que favoritou ou preço, aviso de preço
 * menor e desfavoritar com "Desfazer". Tocar no card abre o anúncio, onde a
 * pessoa pede o aluguel ou conversa com o anunciante.
 */

interface FavoritosProps {
  onGoBack: () => void;
  rotuloVoltar?: string;
  onOpenItem: (iditem: number) => void;
  onGoHome: () => void;
}

const CHAVE = 'fav_';

const CORES_SITUACAO = {
  disponivel: 'bg-green-100 text-green-700',
  alugado: 'bg-amber-100 text-amber-800',
  removido: 'bg-red-100 text-red-700',
} as const;

export default function Favoritos({ onGoBack, rotuloVoltar, onOpenItem, onGoHome }: FavoritosProps) {
  const { profile } = useAuth();
  const fav = useFavoritos();
  const idUsuario = profile?.id as number | undefined;

  const [dados, setDados] = useState<ItemFavorito[]>([]);
  const [carregando, setCarregando] = useState(true);
  const [atualizando, setAtualizando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const [indisponivel, setIndisponivel] = useState(false);

  const [busca, setBusca] = useState('');
  const [categoria, setCategoria] = useState<number | 'todas'>(() => {
    const v = sessionStorage.getItem(CHAVE + 'categoria');
    return v && /^\d+$/.test(v) ? Number(v) : 'todas';
  });
  const [ordem, setOrdem] = useState<OrdemFavoritos>(() => lerSessao(CHAVE + 'ordem', ORDENS_FAVORITOS, 'recentes'));
  const [soDisponiveis, setSoDisponiveis] = useState(() => sessionStorage.getItem(CHAVE + 'disp') === '1');

  const carregar = useCallback(async (silencioso = false) => {
    if (!idUsuario) return;
    if (silencioso) setAtualizando(true);
    else setCarregando(true);
    try {
      // A lista e os corações vêm do mesmo lugar: relê os dois juntos.
      const [lista] = await Promise.all([carregarFavoritos(idUsuario), fav?.recarregar()]);
      setDados(lista);
      setErro(null);
      setIndisponivel(false);
    } catch (e) {
      if (e instanceof TabelaFavoritosAusente) setIndisponivel(true);
      else setErro(e instanceof Error ? e.message : 'Não foi possível carregar os favoritos.');
    } finally {
      setCarregando(false);
      setAtualizando(false);
    }
  }, [idUsuario]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => { carregar(); }, [carregar]);

  // Favorito novo ou "Desfazer": recarrega sem piscar a tela.
  const versao = fav?.versao ?? 0;
  useEffect(() => {
    if (versao > 0) carregar(true);
  }, [versao]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => { sessionStorage.setItem(CHAVE + 'categoria', String(categoria)); }, [categoria]);
  useEffect(() => { sessionStorage.setItem(CHAVE + 'ordem', ordem); }, [ordem]);
  useEffect(() => { sessionStorage.setItem(CHAVE + 'disp', soDisponiveis ? '1' : '0'); }, [soDisponiveis]);

  // Desfavoritado agora some na hora (o contexto já atualizou), sem esperar o banco.
  const salvos = useMemo(
    () => (fav?.carregado ? dados.filter((d) => fav.ehFavorito(d.iditem)) : dados),
    [dados, fav]
  );
  const categorias = useMemo(() => contarPorCategoria(salvos), [salvos]);
  // Categoria salva que não tem mais itens volta para "Todas".
  const categoriaAtiva = categoria !== 'todas' && categorias.some((c) => c.idcategoria === categoria) ? categoria : 'todas';
  const lista = useMemo(
    () => ordenarFavoritos(filtrarFavoritos(salvos, { categoria: categoriaAtiva, busca, soDisponiveis }), ordem),
    [salvos, categoriaAtiva, busca, soDisponiveis, ordem]
  );
  const baixaram = useMemo(
    () => salvos.filter((i) => situacaoFavorito(i) === 'disponivel' && quedaDePreco(i) > 0).length,
    [salvos]
  );
  const temFiltro = categoriaAtiva !== 'todas' || busca.trim() !== '' || soDisponiveis;

  const limparFiltros = () => {
    setCategoria('todas');
    setBusca('');
    setSoDisponiveis(false);
  };

  const subtitulo = carregando
    ? 'Seus anúncios salvos'
    : salvos.length === 1 ? '1 item salvo' : `${salvos.length} itens salvos`;

  return (
    <div className="min-h-screen bg-gray-50 pb-24">
      <Cabecalho />
      <BarraTitulo
        titulo="Favoritos"
        subtitulo={subtitulo}
        icone={Heart}
        onVoltar={onGoBack}
        rotuloVoltar={rotuloVoltar}
        onAtualizar={() => carregar(true)}
        atualizando={atualizando}
        desabilitado={carregando || atualizando || indisponivel}
      />

      <main className="max-w-6xl mx-auto px-4 py-5 space-y-4">
        {indisponivel ? (
          <div className="bg-white rounded-2xl border border-gray-200 p-8 text-center space-y-2">
            <Heart className="w-10 h-10 text-gray-300 mx-auto" aria-hidden="true" />
            <p className="text-sm text-gray-600">Os Favoritos ainda não estão disponíveis. Tente de novo mais tarde.</p>
          </div>
        ) : carregando ? (
          <div aria-busy="true" aria-label="Carregando favoritos" className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-4">
            {[0, 1, 2, 3].map((i) => <div key={i} className="h-64 bg-gray-200 animate-pulse rounded-2xl" />)}
          </div>
        ) : erro ? (
          <ErroCarregar texto={erro} onTentar={() => carregar()} />
        ) : salvos.length === 0 ? (
          <div className="bg-white rounded-2xl border border-gray-200 px-6 py-12 text-center space-y-3">
            <span className="w-16 h-16 rounded-full bg-red-50 flex items-center justify-center mx-auto">
              <Heart className="w-8 h-8 text-red-400" aria-hidden="true" />
            </span>
            <h2 className="text-lg font-bold text-gray-900">Você ainda não salvou nenhum item</h2>
            <p className="text-sm text-gray-500 max-w-sm mx-auto">
              Toque no coração de um anúncio para guardar aqui e encontrar depois, sem precisar procurar de novo.
            </p>
            <button
              type="button"
              onClick={onGoHome}
              className="inline-flex items-center gap-2 bg-blue-700 text-white px-5 py-2.5 rounded-xl text-sm font-semibold hover:bg-blue-800"
            >
              Explorar anúncios <ArrowRight className="w-4 h-4" aria-hidden="true" />
            </button>
          </div>
        ) : (
          <>
            {baixaram > 0 && (
              <div className="flex items-center gap-3 bg-green-50 border border-green-200 rounded-2xl px-4 py-3">
                <TrendingDown className="w-5 h-5 text-green-700 flex-shrink-0" aria-hidden="true" />
                <p className="text-sm text-green-800">
                  {baixaram === 1
                    ? '1 item baixou de preço desde que você salvou.'
                    : `${baixaram} itens baixaram de preço desde que você salvou.`}
                </p>
              </div>
            )}

            <section aria-label="Filtros" className="bg-white rounded-2xl border border-gray-200 p-3 space-y-3 shadow-sm">
              <div className="flex flex-col sm:flex-row gap-2">
                <label className="relative flex-1">
                  <span className="sr-only">Buscar nos favoritos</span>
                  <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-400" aria-hidden="true" />
                  <input
                    type="search"
                    value={busca}
                    onChange={(e) => setBusca(e.target.value)}
                    placeholder="Buscar nos favoritos"
                    className="w-full bg-gray-50 border border-gray-200 rounded-xl pl-9 pr-9 py-2.5 text-sm text-gray-800 placeholder-gray-400 focus:outline-none focus:ring-2 focus:ring-blue-500"
                  />
                  {busca && (
                    <button
                      type="button"
                      onClick={() => setBusca('')}
                      aria-label="Limpar busca"
                      className="absolute right-3 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-600"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  )}
                </label>
                <label className="flex items-center gap-2 text-sm text-gray-600">
                  <span className="whitespace-nowrap">Ordenar por</span>
                  <select
                    value={ordem}
                    onChange={(e) => setOrdem(e.target.value as OrdemFavoritos)}
                    className="flex-1 sm:flex-none bg-gray-50 border border-gray-200 rounded-xl px-3 py-2.5 text-sm text-gray-800 focus:outline-none focus:ring-2 focus:ring-blue-500"
                  >
                    {ORDENS_FAVORITOS.map((o) => <option key={o} value={o}>{ROTULOS_ORDEM_FAVORITOS[o]}</option>)}
                  </select>
                </label>
              </div>

              <div role="group" aria-label="Filtrar por categoria" className="flex gap-2 overflow-x-auto pb-1 -mx-1 px-1">
                <ChipFiltro ativo={categoriaAtiva === 'todas'} rotulo="Todas" total={salvos.length} onClick={() => setCategoria('todas')} />
                {categorias.map((c) => (
                  <ChipFiltro
                    key={c.idcategoria}
                    ativo={categoriaAtiva === c.idcategoria}
                    rotulo={c.nome}
                    total={c.total}
                    onClick={() => setCategoria(c.idcategoria)}
                  />
                ))}
              </div>

              <label className="inline-flex items-center gap-2 text-sm text-gray-700 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={soDisponiveis}
                  onChange={(e) => setSoDisponiveis(e.target.checked)}
                  className="w-4 h-4 rounded border-gray-300 text-blue-600 focus:ring-blue-500"
                />
                Mostrar só os disponíveis para alugar agora
              </label>
            </section>

            <div className="flex items-center justify-between gap-2 text-xs text-gray-500">
              <p aria-live="polite">
                {lista.length === 1 ? '1 item' : `${lista.length} itens`}
                {lista.length > 0 && ' · toque em um item para pedir o aluguel ou conversar com o anunciante'}
              </p>
              {temFiltro && (
                <button type="button" onClick={limparFiltros} className="font-semibold text-blue-700 hover:underline whitespace-nowrap">
                  Limpar filtros
                </button>
              )}
            </div>

            {lista.length === 0 ? (
              <div className="bg-white rounded-2xl border border-gray-200 p-8 text-center space-y-2">
                <Search className="w-8 h-8 text-gray-300 mx-auto" aria-hidden="true" />
                <p className="text-sm text-gray-500">Nenhum favorito corresponde aos filtros.</p>
              </div>
            ) : (
              <ul className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-4">
                {lista.map((i) => {
                  const situacao = situacaoFavorito(i);
                  const queda = situacao === 'disponivel' ? quedaDePreco(i) : 0;
                  return (
                    <li key={i.iditem} className="group relative bg-white rounded-2xl border border-gray-200 overflow-hidden hover:shadow-lg transition">
                      <button
                        type="button"
                        onClick={() => onOpenItem(i.iditem)}
                        className="block w-full text-left focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-blue-500"
                      >
                        <div className="aspect-square w-full overflow-hidden bg-gray-100 relative">
                          {i.foto_url ? (
                            <img
                              src={i.foto_url}
                              alt=""
                              className={`w-full h-full object-cover transition-transform duration-300 group-hover:scale-105 ${situacao === 'removido' ? 'grayscale opacity-70' : ''}`}
                            />
                          ) : (
                            <div className="absolute inset-0 flex items-center justify-center">
                              <Package className="w-10 h-10 text-gray-300" aria-hidden="true" />
                            </div>
                          )}
                          {i.nome_categoria && (
                            <span className="absolute top-2 left-2 max-w-[65%] truncate bg-white/90 text-blue-600 text-[11px] font-semibold px-2 py-0.5 rounded-full shadow-sm">
                              {i.nome_categoria}
                            </span>
                          )}
                          {situacao !== 'disponivel' ? (
                            <span className={`absolute bottom-2 left-2 text-[11px] font-semibold px-2 py-0.5 rounded-full shadow-sm ${CORES_SITUACAO[situacao]}`}>
                              {ROTULOS_SITUACAO_FAVORITO[situacao]}
                            </span>
                          ) : queda > 0 && (
                            <span className="absolute bottom-2 left-2 flex items-center gap-1 bg-green-600 text-white text-[11px] font-semibold px-2 py-0.5 rounded-full shadow-sm">
                              <TrendingDown className="w-3 h-3" aria-hidden="true" />
                              Baixou {formatarReais(queda)}
                            </span>
                          )}
                        </div>
                        <div className="p-3">
                          <h3 className="font-bold text-gray-900 text-sm truncate">{i.nome}</h3>
                          <p className="text-sm mt-0.5">
                            <span className="text-green-600 font-semibold">{formatarReais(i.valor_diario)}/dia</span>
                            {queda > 0 && i.valor_ao_favoritar != null && (
                              <span className="ml-1.5 text-xs text-gray-400 line-through">{formatarReais(i.valor_ao_favoritar)}</span>
                            )}
                          </p>
                          <p className="text-[11px] text-gray-400 mt-1">Salvo em {formatarDataFavorito(i.favoritado_em)}</p>
                          <span className="mt-2 inline-flex items-center gap-1 text-xs font-semibold text-blue-700">
                            {situacao === 'disponivel' ? 'Ver e alugar' : 'Ver anúncio'}
                            <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
                          </span>
                        </div>
                      </button>
                      <div className="absolute top-2 right-2">
                        <BotaoFavorito iditem={i.iditem} nome={i.nome} />
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </>
        )}
      </main>
    </div>
  );
}
