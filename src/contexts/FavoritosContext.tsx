import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { Heart, X } from 'lucide-react';
import {
  FavoritoOriginal, TabelaFavoritosAusente, carregarIdsFavoritos, desfavoritar, favoritar,
} from '../lib/favoritos';
import { useNavegacao } from './NavegacaoContext';

/**
 * Favoritos do usuário logado (#191), compartilhados por todas as telas:
 * coração dos cards do Início, tela do item e tela Favoritos.
 * A troca é otimista: o coração muda na hora e volta se o banco recusar.
 * Sem a tabela no banco (migration não aplicada), `ativo` fica false e os
 * corações não aparecem.
 */

export interface FavoritosValor {
  ativo: boolean;
  carregado: boolean;
  total: number;
  ehFavorito: (iditem: number) => boolean;
  /** Favorita ou desfavorita, com aviso e "Desfazer". */
  alternar: (iditem: number, nome: string) => Promise<void>;
  /** Chave que muda a cada favorito novo, para a tela Favoritos recarregar. */
  versao: number;
  /** Relê os favoritos do banco (ex.: salvos em outro aparelho). */
  recarregar: () => Promise<void>;
}

const FavoritosContext = createContext<FavoritosValor | null>(null);

export function useFavoritos(): FavoritosValor | null {
  return useContext(FavoritosContext);
}

interface Aviso {
  id: number;
  texto: string;
  acao?: { rotulo: string; executar: () => void };
  erro?: boolean;
}

const DURACAO_AVISO_MS = 5000;

export function FavoritosProvider({ idusuario, children }: { idusuario?: number | null; children: React.ReactNode }) {
  const navegacao = useNavegacao();
  const [mapa, setMapa] = useState<Map<number, FavoritoOriginal>>(new Map());
  const [ativo, setAtivo] = useState(false);
  const [carregado, setCarregado] = useState(false);
  const [versao, setVersao] = useState(0);
  const [aviso, setAviso] = useState<Aviso | null>(null);
  const emAndamento = useRef<Set<number>>(new Set());
  const mapaRef = useRef(mapa);
  mapaRef.current = mapa;

  const usuarioAtual = useRef(idusuario);
  usuarioAtual.current = idusuario;

  const recarregar = useCallback(async () => {
    const id = idusuario;
    if (!id) return;
    try {
      const m = await carregarIdsFavoritos(id);
      if (usuarioAtual.current !== id) return;
      setMapa(m);
      setAtivo(true);
    } catch (e) {
      if (usuarioAtual.current !== id) return;
      // Tabela ausente: esconde a função. Outro erro: deixa favoritar mesmo assim.
      setAtivo(!(e instanceof TabelaFavoritosAusente));
    } finally {
      if (usuarioAtual.current === id) setCarregado(true);
    }
  }, [idusuario]);

  useEffect(() => {
    setCarregado(false);
    setMapa(new Map());
    if (!idusuario) {
      setAtivo(false);
      return;
    }
    recarregar();
  }, [idusuario, recarregar]);

  // Some sozinho depois de alguns segundos.
  useEffect(() => {
    if (!aviso) return;
    const t = setTimeout(() => setAviso((a) => (a?.id === aviso.id ? null : a)), DURACAO_AVISO_MS);
    return () => clearTimeout(t);
  }, [aviso]);

  const mostrar = useCallback((a: Omit<Aviso, 'id'>) => setAviso({ ...a, id: Date.now() + Math.random() }), []);

  const aplicar = useCallback((iditem: number, valor: FavoritoOriginal | null) => {
    setMapa((anterior) => {
      const novo = new Map(anterior);
      if (valor) novo.set(iditem, valor);
      else novo.delete(iditem);
      return novo;
    });
  }, []);

  const adicionar = useCallback(async (iditem: number, nome: string, original?: FavoritoOriginal) => {
    if (!idusuario || emAndamento.current.has(iditem)) return;
    emAndamento.current.add(iditem);
    aplicar(iditem, original ?? { criado_em: new Date().toISOString(), valor_diario_ao_favoritar: null });
    try {
      await favoritar(idusuario, iditem, original);
      setVersao((v) => v + 1);
      mostrar({
        texto: original ? `"${nome}" voltou para os Favoritos` : 'Salvo nos Favoritos',
        acao: navegacao?.irParaFavoritos ? { rotulo: 'Ver lista', executar: navegacao.irParaFavoritos } : undefined,
      });
    } catch (e) {
      aplicar(iditem, null);
      if (e instanceof TabelaFavoritosAusente) setAtivo(false);
      mostrar({ texto: e instanceof Error ? e.message : 'Não foi possível favoritar.', erro: true });
    } finally {
      emAndamento.current.delete(iditem);
    }
  }, [idusuario, aplicar, mostrar, navegacao]);

  const remover = useCallback(async (iditem: number, nome: string) => {
    if (!idusuario || emAndamento.current.has(iditem)) return;
    const original = mapaRef.current.get(iditem);
    emAndamento.current.add(iditem);
    aplicar(iditem, null);
    try {
      await desfavoritar(idusuario, iditem);
      mostrar({
        texto: 'Removido dos Favoritos',
        acao: { rotulo: 'Desfazer', executar: () => { setAviso(null); adicionar(iditem, nome, original); } },
      });
    } catch (e) {
      if (original) aplicar(iditem, original);
      if (e instanceof TabelaFavoritosAusente) setAtivo(false);
      mostrar({ texto: e instanceof Error ? e.message : 'Não foi possível remover dos favoritos.', erro: true });
    } finally {
      emAndamento.current.delete(iditem);
    }
  }, [idusuario, aplicar, mostrar, adicionar]);

  const valor = useMemo<FavoritosValor>(() => ({
    ativo: ativo && !!idusuario,
    carregado,
    total: mapa.size,
    ehFavorito: (iditem: number) => mapa.has(iditem),
    alternar: (iditem: number, nome: string) => (mapa.has(iditem) ? remover(iditem, nome) : adicionar(iditem, nome)),
    versao,
    recarregar,
  }), [ativo, idusuario, carregado, mapa, remover, adicionar, versao, recarregar]);

  return (
    <FavoritosContext.Provider value={valor}>
      {children}
      {aviso && (
        <div className="fixed inset-x-0 bottom-20 z-[150] flex justify-center px-4 pointer-events-none">
          <div
            role="status"
            aria-live="polite"
            className={`pointer-events-auto flex items-center gap-3 rounded-2xl shadow-lg px-4 py-3 text-sm max-w-md w-full sm:w-auto ${
              aviso.erro ? 'bg-red-600 text-white' : 'bg-gray-900 text-white'
            }`}
          >
            {!aviso.erro && <Heart className="w-4 h-4 flex-shrink-0 fill-red-500 text-red-500" aria-hidden="true" />}
            <span className="flex-1 min-w-0">{aviso.texto}</span>
            {aviso.acao && (
              <button
                type="button"
                onClick={() => { const acao = aviso.acao; setAviso(null); acao?.executar(); }}
                className="font-semibold text-blue-200 hover:text-white whitespace-nowrap focus:outline-none focus-visible:ring-2 focus-visible:ring-white rounded"
              >
                {aviso.acao.rotulo}
              </button>
            )}
            <button
              type="button"
              onClick={() => setAviso(null)}
              aria-label="Fechar aviso"
              className="text-white/60 hover:text-white flex-shrink-0"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}
    </FavoritosContext.Provider>
  );
}
