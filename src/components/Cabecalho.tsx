import React from 'react';
import { useNavegacao } from '../contexts/NavegacaoContext';

interface CabecalhoProps {
  /** Ações do lado direito, próprias de cada tela (Anunciar, notificações, favoritos). */
  children?: React.ReactNode;
}

/**
 * Cabeçalho padrão das telas do app (#189): logo e nome do AlugApp no canto
 * superior esquerdo. Tocar neles leva ao Início, como em qualquer site.
 */
export default function Cabecalho({ children }: CabecalhoProps) {
  const navegacao = useNavegacao();

  return (
    <header className="bg-white shadow-sm flex-shrink-0">
      <div className="flex items-center justify-between gap-3 px-4 py-3 md:px-0 md:py-0 md:pr-4">
        <button
          type="button"
          onClick={() => navegacao?.irParaInicio()}
          aria-label="AlugApp: ir para o Início"
          title="Ir para o Início"
          className="flex items-center min-w-0 rounded-xl transition hover:opacity-80 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
        >
          <img src="/AlugApp-Azul.png" alt="" className="w-10 h-10 md:w-20 md:h-20 flex-shrink-0" />
          <span className="text-lg md:text-2xl font-bold text-blue-600 ml-1">AlugApp</span>
        </button>
        {children && <div className="flex items-center gap-3 md:gap-4">{children}</div>}
      </div>
    </header>
  );
}
