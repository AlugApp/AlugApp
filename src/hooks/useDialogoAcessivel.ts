import { RefObject, useEffect, useRef } from 'react';

const FOCAVEIS = 'button, input, a[href], textarea, select, video[controls], [tabindex]:not([tabindex="-1"])';

/**
 * Janela sobre a tela (o mesmo comportamento do ModalContrato): ao abrir, o
 * foco vai para dentro (focoInicial ou o primeiro controle); Esc fecha
 * quando podeFechar; Tab não sai da janela; ao fechar, o foco volta para
 * quem abriu. Com ativo = false (outra janela por cima), nada disso vale.
 */
export function useDialogoAcessivel(
  painelRef: RefObject<HTMLElement | null>,
  opcoes: {
    aoFechar: () => void;
    podeFechar?: boolean;
    ativo?: boolean;
    focoInicial?: RefObject<HTMLElement | null>;
  },
) {
  const { ativo = true } = opcoes;
  // A tela de trás recria aoFechar a cada render; o efeito lê sempre o atual.
  const aoFecharRef = useRef(opcoes.aoFechar);
  aoFecharRef.current = opcoes.aoFechar;
  const podeFecharRef = useRef(opcoes.podeFechar ?? true);
  podeFecharRef.current = opcoes.podeFechar ?? true;
  const focoInicialRef = opcoes.focoInicial;

  useEffect(() => {
    if (!ativo) return undefined;
    const origem = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const painel = painelRef.current;
    const inicial = focoInicialRef?.current ?? painel?.querySelector<HTMLElement>(FOCAVEIS) ?? null;
    inicial?.focus();

    const aoTeclar = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (podeFecharRef.current) {
          e.preventDefault();
          aoFecharRef.current();
        }
        return;
      }
      const atual = painelRef.current;
      if (e.key !== 'Tab' || !atual) return;
      const focaveis = Array.from(atual.querySelectorAll<HTMLElement>(FOCAVEIS)).filter(
        (el) => !el.hasAttribute('disabled'),
      );
      if (focaveis.length === 0) return;
      const primeiro = focaveis[0];
      const ultimo = focaveis[focaveis.length - 1];
      const ativoAgora = document.activeElement;
      const fora = !atual.contains(ativoAgora);
      if (e.shiftKey && (ativoAgora === primeiro || fora)) {
        e.preventDefault();
        ultimo.focus();
      } else if (!e.shiftKey && (ativoAgora === ultimo || fora)) {
        e.preventDefault();
        primeiro.focus();
      }
    };
    document.addEventListener('keydown', aoTeclar);
    return () => {
      document.removeEventListener('keydown', aoTeclar);
      if (origem && origem.isConnected) origem.focus();
    };
  }, [ativo, painelRef, focoInicialRef]);
}
