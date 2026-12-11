import React, { ReactNode, useId, useRef } from 'react';
import { X } from 'lucide-react';
import { useDialogoAcessivel } from '../hooks/useDialogoAcessivel';

/**
 * Janela sobre a tela no padrão dos modais novos (ModalContrato, ListaProvas,
 * ModalDenunciarAvaliacao), para as janelas que eram montadas à mão em cada
 * página:
 * - z-[90]: fica acima da barra inferior (z-50) e da conversa do Chat (z-[60]);
 * - no celular sobe de baixo; no PC fica no centro;
 * - altura limitada à tela visível (88dvh, ou 88vh sem suporte a dvh): o
 *   conteúdo rola e o rodapé com os botões fica sempre à vista;
 * - Esc e o X fecham (quando podeFechar), Tab não sai da janela e o foco
 *   volta para quem abriu (useDialogoAcessivel).
 * Clicar no fundo escuro não fecha, para não perder o que foi digitado.
 */
export default function JanelaSobreposta({
  titulo,
  aoFechar,
  podeFechar = true,
  icone,
  largura = 'md',
  rodape,
  rotuloFechar = 'Fechar',
  children,
}: {
  titulo: ReactNode;
  aoFechar: () => void;
  /** false enquanto uma ação está em andamento: Esc e o X não fecham. */
  podeFechar?: boolean;
  /** Ícone opcional antes do título. */
  icone?: ReactNode;
  /** Largura máxima no PC. */
  largura?: 'sm' | 'md' | 'lg';
  /** Botões do fim, fora da área que rola. */
  rodape?: ReactNode;
  /** Rótulo acessível do X. */
  rotuloFechar?: string;
  children: ReactNode;
}) {
  const painelRef = useRef<HTMLDivElement>(null);
  const idTitulo = useId();
  useDialogoAcessivel(painelRef, { aoFechar, podeFechar });

  const larguraPc = largura === 'sm' ? 'sm:max-w-sm' : largura === 'lg' ? 'sm:max-w-lg' : 'sm:max-w-md';

  return (
    <div className="fixed inset-0 z-[90] bg-black/50 flex items-end sm:items-center justify-center sm:p-4">
      <div
        ref={painelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={idTitulo}
        className={`w-full ${larguraPc} bg-white rounded-t-2xl sm:rounded-2xl shadow-xl flex flex-col max-h-[88vh] supports-[height:100dvh]:max-h-[88dvh]`}
      >
        <div className="flex items-center gap-2 pl-4 pr-2 py-1.5 border-b border-gray-100 flex-shrink-0">
          {icone}
          <h2 id={idTitulo} className="flex-1 text-base font-bold text-gray-900">
            {titulo}
          </h2>
          <button
            type="button"
            onClick={aoFechar}
            disabled={!podeFechar}
            aria-label={rotuloFechar}
            className="w-11 h-11 rounded-full hover:bg-gray-100 flex items-center justify-center disabled:opacity-50"
          >
            <X className="w-5 h-5 text-gray-500" aria-hidden="true" />
          </button>
        </div>

        <div className="flex-1 min-h-0 overflow-y-auto px-4 py-3">{children}</div>

        {rodape && <div className="flex-shrink-0 border-t border-gray-100 px-4 pt-3 pb-4">{rodape}</div>}
      </div>
    </div>
  );
}
