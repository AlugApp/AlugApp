import React, { createContext, useContext } from 'react';

/**
 * Atalhos de navegação usados por componentes que aparecem em várias telas
 * (cabeçalho, coração de favorito). O App controla as telas por estado
 * (AppMode); este contexto evita repassar callbacks por todas as páginas.
 */
export interface Navegacao {
  irParaInicio: () => void;
  /** Abre a tela Favoritos (#191). */
  irParaFavoritos?: () => void;
}

const NavegacaoContext = createContext<Navegacao | null>(null);

export const NavegacaoProvider = ({ value, children }: { value: Navegacao; children: React.ReactNode }) => (
  <NavegacaoContext.Provider value={value}>{children}</NavegacaoContext.Provider>
);

/** null fora do App (ex.: testes de uma tela isolada). */
export function useNavegacao(): Navegacao | null {
  return useContext(NavegacaoContext);
}
