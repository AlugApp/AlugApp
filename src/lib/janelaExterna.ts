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

/** Abre um endereço já conhecido no próprio toque. false se o navegador bloqueou. */
export function abrirNoToque(url: string): boolean {
  return reservarJanela().navegar(url);
}

/**
 * Último link de pagamento gerado (preferência do Mercado Pago), para o mesmo
 * pedido e o mesmo meio reaproveitarem o link em vez de criar outra
 * preferência a cada toque. Fica na sessionStorage: sobrevive a sair do Chat
 * e à aba recarregada pelo Safari, e some ao fechar a aba.
 */
export interface LinkPagamento {
  url: string;
  metodo: string;
  /** Prazo da preferência (o mesmo do pedido); outro prazo, outro link. */
  validade: string | null;
}

const PREFIXO_LINK = 'alugapp:link-pagamento:';

export function lerLinkPagamento(chave: string): LinkPagamento | null {
  try {
    const bruto = window.sessionStorage.getItem(PREFIXO_LINK + chave);
    if (!bruto) return null;
    const link = JSON.parse(bruto) as Partial<LinkPagamento>;
    if (typeof link.url !== 'string' || !link.url.startsWith('https://') || typeof link.metodo !== 'string') return null;
    return { url: link.url, metodo: link.metodo, validade: typeof link.validade === 'string' ? link.validade : null };
  } catch {
    return null;
  }
}

export function guardarLinkPagamento(chave: string, link: LinkPagamento): void {
  try {
    window.sessionStorage.setItem(PREFIXO_LINK + chave, JSON.stringify(link));
  } catch {
    // sem sessionStorage (modo privado antigo): o link fica só na tela
  }
}

/** O link guardado serve para este meio e este prazo? */
export function linkServe(link: LinkPagamento | null | undefined, metodo: string, validade: string | null): boolean {
  return Boolean(link && link.metodo === metodo && link.validade === (validade ?? null));
}
