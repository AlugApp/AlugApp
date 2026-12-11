import { isNativeApp } from './deepLink';

/**
 * Página externa (checkout do Mercado Pago, arquivo de uma prova) aberta por
 * um toque cujo endereço só chega depois de um await.
 *
 * Na web, o Safari do iPhone (e o Chrome, quando a resposta demora) bloqueia
 * em silêncio o window.open que roda depois do await, fora do toque. Por isso
 * a aba é aberta em branco no próprio toque (reservarJanela) e só depois vai
 * para o endereço (navegar). O window.open vai sem "noopener" porque, com
 * ele, o navegador devolve null e não há como levar a aba ao endereço; o
 * opener é zerado logo em seguida, que é o que o noopener faria (a página
 * aberta não alcança a aba do AlugApp).
 *
 * No app Android não há aba: o Capacitor manda o endereço externo para o
 * navegador do sistema, e uma janela em branco ali viraria a própria WebView.
 * Então no app nada é reservado e navegar() faz o mesmo window.open de antes.
 */
export interface JanelaReservada {
  /**
   * Leva a aba reservada ao endereço. Devolve false quando o navegador
   * bloqueou a aba (ou a pessoa já a fechou): mostre o link para ela tocar.
   */
  navegar(url: string): boolean;
  /** Fecha a aba reservada: o endereço não veio (erro ao gerar). */
  fechar(): void;
}

/** Abre a aba no próprio toque. Chame antes de qualquer await. */
export function reservarJanela(textoEspera = 'Abrindo...'): JanelaReservada {
  if (isNativeApp()) {
    return {
      navegar: (url) => {
        window.open(url, '_blank', 'noopener,noreferrer');
        return true;
      },
      fechar: () => undefined,
    };
  }

  let janela: Window | null = null;
  try {
    janela = window.open('', '_blank');
  } catch {
    janela = null;
  }
  if (janela) {
    try {
      janela.opener = null;
    } catch {
      // sem acesso: a aba já não é do AlugApp
    }
    try {
      janela.document.title = 'AlugApp';
      janela.document.body.textContent = textoEspera;
    } catch {
      // só o texto de espera; a navegação segue
    }
  }

  return {
    navegar(url) {
      if (!janela || janela.closed) return false;
      try {
        janela.location.replace(url);
        return true;
      } catch {
        return false;
      }
    },
    fechar() {
      try {
        janela?.close();
      } catch {
        // já fechada
      }
      janela = null;
    },
  };
}

/**
 * Por quanto tempo o link de um pagamento recém-gerado fica à mostra ("Se o
 * pagamento não abriu, toque aqui", ou o botão principal quando o navegador
 * bloqueou a aba). Fica só na memória da tela: um novo "Pagar" chama o servidor
 * de novo, que confere status, prazo e valor antes de gerar outro checkout.
 */
export const LINK_RESERVA_VALE_MS = 5 * 60 * 1000;
