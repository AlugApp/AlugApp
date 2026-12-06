import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import {
  CategoriaNotificacao, PREFERENCIAS_PADRAO, PreferenciasNotificacao, ResultadoSalvar,
  carregarPreferenciasNotificacao, lerPreferenciasLocais, salvarPreferenciasNotificacao,
} from '../lib/preferenciasNotificacao';

/**
 * Preferências de notificação do usuário logado (#202), compartilhadas entre
 * o App (que decide se o aviso aparece) e a tela Notificações do Perfil.
 * A troca é otimista: o botão muda na hora e volta se o banco recusar.
 */
export interface PreferenciasNotificacaoValor {
  carregado: boolean;
  /** false = migration não aplicada: a escolha fica só neste aparelho. */
  naConta: boolean;
  prefs: PreferenciasNotificacao;
  alterar: (categoria: CategoriaNotificacao, ligado: boolean) => Promise<ResultadoSalvar>;
}

export const PreferenciasNotificacaoContext = createContext<PreferenciasNotificacaoValor | null>(null);

export function usePreferenciasNotificacao(): PreferenciasNotificacaoValor | null {
  return useContext(PreferenciasNotificacaoContext);
}

/** Estado das preferências; usado no App, que também fornece o contexto. */
export function usePreferenciasNotificacaoEstado(idusuario: number | null): PreferenciasNotificacaoValor {
  const [prefs, setPrefs] = useState<PreferenciasNotificacao>(() =>
    idusuario ? lerPreferenciasLocais(idusuario) : { ...PREFERENCIAS_PADRAO }
  );
  const [naConta, setNaConta] = useState(true);
  const [carregado, setCarregado] = useState(false);
  const prefsRef = useRef(prefs);
  prefsRef.current = prefs;

  useEffect(() => {
    let ativo = true;
    if (!idusuario) {
      setPrefs({ ...PREFERENCIAS_PADRAO });
      setCarregado(false);
      return;
    }
    setPrefs(lerPreferenciasLocais(idusuario));
    carregarPreferenciasNotificacao(idusuario).then((r) => {
      if (!ativo) return;
      setPrefs(r.prefs);
      setNaConta(r.disponivel);
      setCarregado(true);
    });
    return () => {
      ativo = false;
    };
  }, [idusuario]);

  const alterar = useCallback(
    async (categoria: CategoriaNotificacao, ligado: boolean): Promise<ResultadoSalvar> => {
      if (!idusuario) return { ok: false, mensagem: 'Entre na sua conta para salvar as notificações.' };
      const antes = prefsRef.current;
      const novas = { ...antes, [categoria]: ligado };
      setPrefs(novas);
      const r = await salvarPreferenciasNotificacao(idusuario, novas, naConta);
      if (r.ok) {
        setPrefs(r.prefs);
        if (r.soNoAparelho) setNaConta(false);
      } else {
        setPrefs(antes);
      }
      return r;
    },
    [idusuario, naConta]
  );

  return useMemo(() => ({ carregado, naConta, prefs, alterar }), [carregado, naConta, prefs, alterar]);
}
