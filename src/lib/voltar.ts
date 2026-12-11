/**
 * Botão voltar (A11 da varredura): o do Android, no app, e o do navegador, no
 * celular e no computador. Antes, o App trocava de tela só por estado: no app o
 * voltar não andava pelas telas e, no navegador, saía do site com tudo o que
 * estava aberto (formulário e janela perdiam o que foi digitado).
 *
 * Um toque no voltar é tratado nesta ordem:
 *  1. a janela de cima fecha, como no X ou no Esc (a confirmação do DialogoHost
 *     antes das outras janelas). Janela travada, com uma ação em andamento,
 *     segura o voltar sem fazer nada;
 *  2. o estado interno da tela que tem "voltar" próprio (a conversa aberta no
 *     Chat volta para a lista; o Cadastro volta para o Login);
 *  3. formulário alterado e não salvo pergunta antes de sair;
 *  4. a tela anterior (pilha de telas do App, ver empilharTela);
 *  5. no Início, sai: o app vai para segundo plano e o navegador sai do site.
 *
 * Os itens 1 a 3 se registram com registrarVoltar (pelos hooks useTratarVoltar
 * e useDialogoAcessivel); o App informa os itens 4 e 5 em iniciarVoltar.
 */
import { Capacitor } from '@capacitor/core';
import { App } from '@capacitor/app';

// ─── Quem trata o voltar ─────────────────────────────────────────────────────

/** Confirmação do DialogoHost, janela (modal) ou estado interno de uma tela. */
export type CamadaVoltar = 'tela' | 'janela' | 'dialogo';

/**
 * Trata um toque no voltar. `continuar` passa o voltar adiante, para quem está
 * abaixo (o formulário chama depois do "Sair sem salvar"); quem não chama
 * `continuar` encerra o voltar ali.
 */
export type TratadorVoltar = (continuar: () => void) => void;

interface Registro {
  tratar: TratadorVoltar;
  camada: CamadaVoltar;
  ordem: number;
}

// A confirmação abre por cima das janelas, e as janelas por cima da tela,
// mesmo quando a de baixo se registrou por último (efeitos rodam do filho para o pai).
const PESO: Record<CamadaVoltar, number> = { tela: 0, janela: 1, dialogo: 2 };

let registros: Registro[] = [];
let proximaOrdem = 1;

/** De cima para baixo: confirmações, janelas e estados de tela; na mesma camada, o mais novo primeiro. */
function fila(): Registro[] {
  return [...registros].sort((a, b) => PESO[b.camada] - PESO[a.camada] || b.ordem - a.ordem);
}

/** Registra quem trata o voltar enquanto estiver aberto; devolve a função que tira o registro. */
export function registrarVoltar(tratar: TratadorVoltar, camada: CamadaVoltar = 'janela'): () => void {
  const registro: Registro = { tratar, camada, ordem: proximaOrdem++ };
  registros = [...registros, registro];
  sincronizarHistorico();
  return () => {
    registros = registros.filter((r) => r !== registro);
  };
}

/** Telas do App (itens 4 e 5). */
export interface TelasVoltar {
  /** Volta para a tela anterior. false: já está no Início (ou fora da conta), não há para onde voltar. */
  voltarTela: () => boolean;
  /** Quantas telas há antes da atual (0 no Início e fora da conta). */
  profundidade: () => number;
}

let telas: TelasVoltar | null = null;

function executar(registro: Registro) {
  registro.tratar(() => {
    // O registro pode ter saído enquanto a confirmação estava aberta: aí o voltar acaba.
    const atual = fila();
    const i = atual.indexOf(registro);
    if (i < 0) return;
    const proximo = atual[i + 1];
    if (proximo) executar(proximo);
    else telas?.voltarTela();
  });
}

/**
 * Um toque no voltar. Devolve false quando o app não tem nada a desfazer
 * (Início, sem janela aberta): quem chamou deixa o app ou o site fechar.
 */
export function tratarVoltar(): boolean {
  const [topo] = fila();
  if (topo) {
    executar(topo);
    return true;
  }
  return telas?.voltarTela() ?? false;
}

// ─── Navegador ───────────────────────────────────────────────────────────────
// O navegador não pergunta antes de andar no histórico: o popstate chega
// depois. Por isso o site mantém uma entrada de histórico para cada coisa que
// o voltar desfaz (janela, estado de tela, tela anterior), todas no mesmo
// endereço. Cada entrada guarda a sua posição; um popstate para uma posição
// menor é um toque no voltar. As entradas nascem quando a janela abre ou a
// tela muda, quase sempre logo depois de um toque (o Chrome pula no voltar a
// entrada criada sem toque nenhum). As que sobram (janela fechada pelo X) não
// atrapalham: no Início, o voltar vai direto à primeira e sai do site.

const CHAVE = 'alugappVoltar';
/** Posição da entrada atual entre as do site (0 = a de baixo, a do carregamento). */
let posicao = 0;
let navegadorAtivo = false;
/** Saída do site em dois passos: primeiro até a entrada de baixo, depois o voltar de verdade. */
let saindo = false;

function posicaoDe(estado: unknown): number | null {
  const valor = estado && typeof estado === 'object' ? (estado as Record<string, unknown>)[CHAVE] : undefined;
  return typeof valor === 'number' && Number.isInteger(valor) && valor >= 0 ? valor : null;
}

function niveis(): number {
  return registros.length + Math.max(0, telas?.profundidade() ?? 0);
}

/** Cria as entradas de histórico que faltam para o que está aberto agora (no app não faz nada). */
export function sincronizarHistorico(): void {
  if (!navegadorAtivo || saindo) return;
  const alvo = niveis();
  while (posicao < alvo) {
    posicao += 1;
    window.history.pushState({ [CHAVE]: posicao }, '');
  }
}

function sairDoSite() {
  if (posicao > 0) {
    saindo = true;
    window.history.go(-posicao);
  } else {
    window.history.back();
  }
}

function aoMudarHistorico(e: PopStateEvent) {
  // Entrada sem a posição (outro código trocou o estado dela) conta como a de baixo.
  const nova = posicaoDe(e.state) ?? 0;
  if (saindo) {
    saindo = false;
    posicao = nova;
    window.history.back();
    return;
  }
  // Avançar (ou ficar no mesmo lugar) não é voltar.
  if (nova >= posicao) {
    posicao = nova;
    return;
  }
  posicao = nova;
  if (tratarVoltar()) {
    // Depois de o React fechar a janela ou trocar a tela: se o voltar não
    // desfez nada (janela travada, formulário que ficou), a entrada volta.
    window.setTimeout(sincronizarHistorico, 0);
    return;
  }
  sairDoSite();
}

function iniciarNavegador(): () => void {
  const atual = posicaoDe(window.history.state);
  if (atual === null) {
    const estado = window.history.state && typeof window.history.state === 'object' ? window.history.state : {};
    window.history.replaceState({ ...estado, [CHAVE]: 0 }, '');
    posicao = 0;
  } else {
    // Página recarregada: as entradas de antes continuam no histórico.
    posicao = atual;
  }
  // A rolagem não pula para a posição guardada na entrada: o conteúdo é do app, não do histórico.
  if ('scrollRestoration' in window.history) window.history.scrollRestoration = 'manual';
  navegadorAtivo = true;
  saindo = false;

  // Um toque repõe a entrada que faltar (ex.: o voltar em janela travada).
  const aoTocar = () => sincronizarHistorico();
  window.addEventListener('popstate', aoMudarHistorico);
  document.addEventListener('click', aoTocar, true);
  document.addEventListener('keydown', aoTocar, true);
  sincronizarHistorico();
  return () => {
    window.removeEventListener('popstate', aoMudarHistorico);
    document.removeEventListener('click', aoTocar, true);
    document.removeEventListener('keydown', aoTocar, true);
    navegadorAtivo = false;
  };
}

// ─── App Android ─────────────────────────────────────────────────────────────

function iniciarApp(): () => void {
  let ativo = true;
  // Com este ouvinte, o Capacitor deixa de tratar o voltar sozinho.
  const ouvinte = App.addListener('backButton', () => {
    if (!ativo || tratarVoltar()) return;
    // Início sem nada aberto: o app vai para segundo plano, como o voltar do
    // próprio Android faz desde o Android 12 (a tela inicial não é encerrada,
    // e o app reabre onde estava, sem carregar tudo de novo).
    void Promise.resolve()
      .then(() => App.minimizeApp())
      .catch(() => undefined);
  });
  return () => {
    ativo = false;
    void Promise.resolve(ouvinte).then((l) => l?.remove());
  };
}

/** Liga o botão voltar (no app, o do Android; na web, o do navegador). Devolve a função que desliga. */
export function iniciarVoltar(config: TelasVoltar): () => void {
  telas = config;
  const parar = Capacitor.isNativePlatform() ? iniciarApp() : iniciarNavegador();
  return () => {
    parar();
    if (telas === config) telas = null;
  };
}

// ─── Pilha de telas do App ───────────────────────────────────────────────────

export interface TelaPilha<M extends string = string> {
  modo: M;
  /** Anúncio da tela (detalhe ou edição). */
  item?: number | null;
}

export interface OpcoesPilha<M extends string> {
  /** O Início: fica sempre embaixo, e dele o voltar sai. */
  raiz: M;
  /** Telas que vão para o topo mesmo já estando na pilha (o detalhe do anúncio). */
  folhas?: readonly M[];
}

/**
 * Pilha depois de abrir `destino`:
 * - o Início zera a pilha (do Início, o voltar sai);
 * - a mesma tela só troca o anúncio (outro anúncio do mesmo anunciante): o
 *   voltar continua indo para a tela de origem;
 * - a folha (detalhe do anúncio) sai de onde estava e vai para o topo: o voltar
 *   leva sempre à tela de onde ela foi aberta;
 * - tela que já está na pilha corta o que estava por cima (o "Voltar ao perfil"
 *   do Histórico deixa a pilha como estava antes do Histórico, sem voltas);
 * - outra tela entra no topo.
 */
export function empilharTela<M extends string>(
  pilha: TelaPilha<M>[],
  destino: TelaPilha<M>,
  { raiz, folhas = [] }: OpcoesPilha<M>,
): TelaPilha<M>[] {
  if (destino.modo === raiz) {
    return pilha.length === 1 && pilha[0].modo === raiz ? pilha : [{ modo: raiz }];
  }
  const topo = pilha[pilha.length - 1];
  if (topo?.modo === destino.modo) {
    if (destino.item === undefined || destino.item === topo.item) return pilha;
    return [...pilha.slice(0, -1), destino];
  }
  if (folhas.includes(destino.modo)) {
    return [...pilha.filter((t) => t.modo !== destino.modo), destino];
  }
  const i = pilha.findIndex((t) => t.modo === destino.modo);
  if (i >= 0) return destino.item === undefined ? pilha.slice(0, i + 1) : [...pilha.slice(0, i), destino];
  return [...pilha, destino];
}

/** Pilha depois do voltar: sai a tela do topo; o Início fica. */
export function voltarPilha<T>(pilha: T[]): T[] {
  return pilha.length > 1 ? pilha.slice(0, -1) : pilha;
}

/** Pilha guardada na aba: só telas conhecidas, o Início embaixo e sem tela repetida. */
export function lerPilha<M extends string>(bruto: unknown, validos: readonly M[], opcoes: OpcoesPilha<M>): TelaPilha<M>[] {
  let pilha: TelaPilha<M>[] = [{ modo: opcoes.raiz }];
  for (const t of Array.isArray(bruto) ? bruto : []) {
    const modo = t && typeof t === 'object' ? (t as { modo?: unknown }).modo : undefined;
    if (typeof modo !== 'string' || !validos.includes(modo as M) || modo === opcoes.raiz) continue;
    const item = (t as { item?: unknown }).item;
    const tela: TelaPilha<M> = typeof item === 'number' && Number.isFinite(item) ? { modo: modo as M, item } : { modo: modo as M };
    pilha = empilharTela(pilha, tela, opcoes);
  }
  return pilha;
}
