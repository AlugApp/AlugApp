import { RefObject, useEffect, useRef } from 'react';
import { registrarVoltar } from '../lib/voltar';

const FOCAVEIS = 'button, input, a[href], textarea, select, video[controls], [tabindex]:not([tabindex="-1"])';
const JANELA_MODAL = '[aria-modal="true"]';

/**
 * Outra janela modal em que a tecla foi dada (a confirmação do DialogoHost
 * aberta sobre esta, ou outra janela por cima), ou null se a tecla é desta.
 */
function outraJanela(e: KeyboardEvent, painel: HTMLElement | null): Element | null {
  const nossa = painel ? painel.closest(JANELA_MODAL) ?? painel : null;
  for (const el of [e.target, document.activeElement]) {
    if (!(el instanceof Element)) continue;
    const janela = el.closest(JANELA_MODAL);
    if (janela && janela !== nossa) return janela;
  }
  return null;
}

/** Tab e Shift+Tab rodam entre os controles da janela, sem sair dela. */
function prenderTab(e: KeyboardEvent, janela: Element) {
  const focaveis = Array.from(janela.querySelectorAll<HTMLElement>(FOCAVEIS)).filter(
    (el) => !el.hasAttribute('disabled'),
  );
  if (focaveis.length === 0) return;
  const primeiro = focaveis[0];
  const ultimo = focaveis[focaveis.length - 1];
  const ativoAgora = document.activeElement;
  const fora = !janela.contains(ativoAgora);
  if (e.shiftKey && (ativoAgora === primeiro || fora)) {
    e.preventDefault();
    ultimo.focus();
  } else if (!e.shiftKey && (ativoAgora === ultimo || fora)) {
    e.preventDefault();
    primeiro.focus();
  }
}

/**
 * Janela sobre a tela (o mesmo comportamento do ModalContrato): ao abrir, o
 * foco vai para dentro (focoInicial ou o primeiro controle); Esc fecha
 * quando podeFechar; Tab não sai da janela; ao fechar, o foco volta para
 * quem abriu. O botão voltar (Android e navegador) faz o mesmo que o Esc:
 * fecha quando podeFechar e, travada, não faz nada (lib/voltar.ts).
 * Com ativo = false (outra janela por cima), nada disso vale.
 * Tecla dada dentro de outra janela modal (a confirmação do DialogoHost
 * aberta sobre esta) fica com ela: Esc é dela, e o Tab roda dentro dela em
 * vez de trazer o foco para esta janela, atrás.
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
      if (e.key !== 'Escape' && e.key !== 'Tab') return;
      const atual = painelRef.current;
      const outra = outraJanela(e, atual);
      if (outra) {
        // A confirmação do DialogoHost não prende o Tab: ele roda dentro dela.
        if (e.key === 'Tab' && !e.defaultPrevented) prenderTab(e, outra);
        return;
      }
      if (e.key === 'Escape') {
        if (podeFecharRef.current) {
          e.preventDefault();
          aoFecharRef.current();
        }
        return;
      }
      if (atual) prenderTab(e, atual);
    };
    document.addEventListener('keydown', aoTeclar);
    const pararVoltar = registrarVoltar(() => {
      if (podeFecharRef.current) aoFecharRef.current();
    }, 'janela');
    return () => {
      document.removeEventListener('keydown', aoTeclar);
      pararVoltar();
      if (origem && origem.isConnected) origem.focus();
    };
  }, [ativo, painelRef, focoInicialRef]);
}
