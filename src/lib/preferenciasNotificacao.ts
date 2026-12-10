import { supabase } from './supabaseClient';
import { ehErroTabelaAusente } from './favoritos';
import { isNativeApp } from './deepLink';

/**
 * Configuração das notificações (#202).
 *
 * Cada pessoa liga e desliga os avisos por tipo. A escolha fica na conta
 * (public.notificacao_preferencia) e vale no site e no app. Desligar um tipo
 * tira só o aviso que aparece na tela e o do navegador: o sino continua
 * guardando tudo. Regras no banco: supabase/migrations/20261212_notificacao_preferencia.sql.
 *
 * O aviso do navegador (com o AlugApp em outra aba) é escolha do aparelho,
 * porque a permissão é dada ao navegador. Fica no localStorage.
 */

export type CategoriaNotificacao = 'pedidos' | 'pagamentos' | 'mensagens' | 'favoritos';
export type PreferenciasNotificacao = Record<CategoriaNotificacao, boolean>;

export const PREFERENCIAS_PADRAO: PreferenciasNotificacao = {
  pedidos: true,
  pagamentos: true,
  mensagens: true,
  favoritos: true,
};

export const CATEGORIAS_NOTIFICACAO: Array<{ id: CategoriaNotificacao; titulo: string; descricao: string }> = [
  {
    id: 'pedidos',
    titulo: 'Pedidos e aluguéis',
    descricao: 'Pedido novo, aceito ou recusado, entrega, devolução, conclusão, cancelamento e o andamento das reclamações.',
  },
  {
    id: 'pagamentos',
    titulo: 'Pagamentos',
    descricao: 'Pagamento confirmado, estorno, prazo de pagamento vencido, disputa e o dinheiro dos acordos. Os avisos de prazo da reclamação e os de restrição da conta aparecem sempre.',

  },
  {
    id: 'mensagens',
    titulo: 'Mensagens',
    descricao: 'Mensagens do Chat e perguntas sobre os seus anúncios. Conversas silenciadas no Chat continuam sem aviso.',
  },
  {
    id: 'favoritos',
    titulo: 'Favoritos',
    descricao: 'Quando a diária de um item que você favoritou baixar.',
  },
];

// ── Regras puras (testadas em lib/__tests__/preferenciasNotificacao.test.ts) ──

const TIPOS_PAGAMENTO = new Set([
  'pagamento_aprovado', 'estorno_confirmado', 'estorno_parcial', 'pagamento_em_disputa', 'pagamento_expirado',
  // Reclamação (Entrega 3): dinheiro do acordo, estorno automático e restrição por dívida.
  'acordo_pagamento_pendente', 'acordo_cumprido', 'acordo_descumprido', 'por_fora_oferecido', 'por_fora_negado',
  'estorno_automatico_falhou', 'reclamacao_resolvida_mp', 'acordo_possivel_pagamento_em_dobro',
]);
const TIPOS_PEDIDO = new Set([
  'solicitacao_nova', 'solicitacao_aceita', 'solicitacao_recusada', 'entrega_pronta', 'entrega_confirmada',
  'devolucao_informada', 'aluguel_concluido', 'aluguel_cancelado',
  // Reclamação (Entrega 3): rito e confirmações automáticas.
  'reclamacao_aberta', 'reclamacao_proposta', 'reclamacao_acordo', 'reclamacao_sem_acordo',
  'reclamacao_devolucao_registrada', 'reclamacao_devolucao_contestada', 'reclamacao_pausada', 'reclamacao_retomada',
  'recebimento_confirmado_automatico', 'aluguel_concluido_automatico',
  // Restrição (Entrega 3): o locador do pedido pendente ficou restrito.
  'pedido_locador_indisponivel',
]);

/**
 * Avisos de prazo: não têm categoria e sempre aparecem, mesmo com tudo
 * desligado (perder um prazo muda o resultado da reclamação).
 */
export const TIPOS_AVISO_PRAZO: ReadonlySet<string> = new Set([
  'prazo_reclamacao_24h', 'prazo_reclamacao_vencido', 'confirmacao_automatica_24h', 'provas_serao_apagadas',
]);

/**
 * Avisos de restrição da conta: também sem categoria. Quem desliga
 * "Pagamentos" não pode deixar de saber que a conta ficou (ou deixou de
 * ficar) restrita.
 */
export const TIPOS_AVISO_RESTRICAO: ReadonlySet<string> = new Set(['restricao_aplicada', 'restricao_removida']);

/** Tipos que aparecem sempre, mesmo com todas as categorias desligadas. */
export const TIPOS_SEMPRE_AVISAM: ReadonlySet<string> = new Set([
  ...Array.from(TIPOS_AVISO_PRAZO), ...Array.from(TIPOS_AVISO_RESTRICAO),
]);

/**
 * Tipo de cada linha de public.notificacoes_app. Tipo desconhecido (criado
 * depois desta versão), aviso de prazo e aviso de restrição devolvem null e
 * sempre avisam.
 */
export function categoriaDoTipo(tipo: string): CategoriaNotificacao | null {
  if (TIPOS_SEMPRE_AVISAM.has(tipo)) return null;
  if (TIPOS_PAGAMENTO.has(tipo)) return 'pagamentos';
  if (TIPOS_PEDIDO.has(tipo)) return 'pedidos';
  if (tipo === 'conversa_nova') return 'mensagens';
  if (tipo === 'favorito_preco') return 'favoritos';
  return null;
}

/** Mudança de status do pedido: pagamento confirmado e estorno são "Pagamentos"; o resto, "Pedidos e aluguéis". */
export function categoriaDoStatus(status: string, foiEstornado = false): CategoriaNotificacao {
  if (status === 'aprovado') return 'pagamentos';
  if (status === 'cancelado' && foiEstornado) return 'pagamentos';
  return 'pedidos';
}

/** O aviso desse tipo pode aparecer? Sem tipo (null), sempre pode. */
export function notificacaoPermitida(
  prefs: PreferenciasNotificacao | null | undefined,
  categoria: CategoriaNotificacao | null
): boolean {
  if (!categoria) return true;
  return (prefs ?? PREFERENCIAS_PADRAO)[categoria] !== false;
}

/** Quantos tipos estão desligados (para o resumo no Perfil). */
export const contarDesligadas = (prefs: PreferenciasNotificacao) =>
  CATEGORIAS_NOTIFICACAO.filter((c) => prefs[c.id] === false).length;

/**
 * Mensagem nova na conversa antes do aluguel (#184): quem recebe o aviso?
 * - quem mandou não é avisado;
 * - a primeira pergunta do interessado já chega pelo sino (conversa_nova),
 *   então o pop-up dela vem de lá, sem repetir.
 */
export function deveAvisarMensagemConversa(dados: {
  eu: number;
  remetente: number;
  conversa: { idlocador: number; idinteressado: number };
  primeiraDoRemetente: boolean;
}): boolean {
  const { eu, remetente, conversa, primeiraDoRemetente } = dados;
  if (remetente === eu) return false;
  const participo = conversa.idlocador === eu || conversa.idinteressado === eu;
  if (!participo) return false;
  const primeiraPergunta = conversa.idlocador === eu && remetente === conversa.idinteressado && primeiraDoRemetente;
  return !primeiraPergunta;
}

// ── Guardado no aparelho ──

const chaveLocal = (idusuario: number) => `alugapp_notif_prefs_${idusuario}`;

function deObjeto(obj: any): PreferenciasNotificacao {
  return {
    pedidos: obj?.pedidos !== false,
    pagamentos: obj?.pagamentos !== false,
    mensagens: obj?.mensagens !== false,
    favoritos: obj?.favoritos !== false,
  };
}

export function lerPreferenciasLocais(idusuario: number): PreferenciasNotificacao {
  try {
    const salvo = window.localStorage.getItem(chaveLocal(idusuario));
    return salvo ? deObjeto(JSON.parse(salvo)) : { ...PREFERENCIAS_PADRAO };
  } catch {
    return { ...PREFERENCIAS_PADRAO };
  }
}

function gravarPreferenciasLocais(idusuario: number, prefs: PreferenciasNotificacao) {
  try {
    window.localStorage.setItem(chaveLocal(idusuario), JSON.stringify(prefs));
  } catch {
    // Navegação privada pode bloquear o localStorage; a conta continua valendo.
  }
}

// ── Banco ──

export type ResultadoCarregar = { disponivel: boolean; prefs: PreferenciasNotificacao };

/**
 * Preferências da conta. Sem a migration (disponivel = false), vale o que foi
 * guardado neste aparelho. Se a leitura falhar por outro motivo, usa a cópia
 * do aparelho até a próxima vez.
 */
export async function carregarPreferenciasNotificacao(idusuario: number): Promise<ResultadoCarregar> {
  const { data, error } = await supabase
    .from('notificacao_preferencia')
    .select('pedidos, pagamentos, mensagens, favoritos')
    .eq('idusuario', idusuario)
    .maybeSingle();
  if (error) {
    return { disponivel: !ehErroTabelaAusente(error), prefs: lerPreferenciasLocais(idusuario) };
  }
  const prefs = data ? deObjeto(data) : { ...PREFERENCIAS_PADRAO };
  gravarPreferenciasLocais(idusuario, prefs);
  return { disponivel: true, prefs };
}

export type ResultadoSalvar =
  | { ok: true; prefs: PreferenciasNotificacao; soNoAparelho: boolean }
  | { ok: false; mensagem: string };

export async function salvarPreferenciasNotificacao(
  idusuario: number,
  prefs: PreferenciasNotificacao,
  disponivel = true
): Promise<ResultadoSalvar> {
  if (!disponivel) {
    gravarPreferenciasLocais(idusuario, prefs);
    return { ok: true, prefs, soNoAparelho: true };
  }
  const { data, error } = await supabase
    .from('notificacao_preferencia')
    .upsert({ idusuario, ...prefs }, { onConflict: 'idusuario' })
    .select('pedidos, pagamentos, mensagens, favoritos')
    .single();
  if (error) {
    if (ehErroTabelaAusente(error)) {
      gravarPreferenciasLocais(idusuario, prefs);
      return { ok: true, prefs, soNoAparelho: true };
    }
    return { ok: false, mensagem: 'Não foi possível salvar: ' + error.message };
  }
  const salvas = deObjeto(data);
  gravarPreferenciasLocais(idusuario, salvas);
  return { ok: true, prefs: salvas, soNoAparelho: false };
}

// ── Aviso do navegador (só no site) ──

const CHAVE_NAVEGADOR = 'alugapp_notif_navegador';
const ARQUIVO_SW = '/sw-notificacoes.js';

export type SuporteNavegador = 'ok' | 'app' | 'sem-suporte';
export type PermissaoNavegador = 'default' | 'granted' | 'denied';

/** No app Android os avisos aparecem dentro do app; o WebView não tem aviso do navegador. */
export function suporteNavegador(): SuporteNavegador {
  if (isNativeApp()) return 'app';
  if (typeof window === 'undefined' || typeof (window as any).Notification !== 'function') return 'sem-suporte';
  return 'ok';
}

export function permissaoNavegador(): PermissaoNavegador {
  if (suporteNavegador() !== 'ok') return 'denied';
  return (window.Notification.permission as PermissaoNavegador) || 'default';
}

/** Ligado neste aparelho e com permissão do navegador. */
export function navegadorLigado(): boolean {
  if (suporteNavegador() !== 'ok' || permissaoNavegador() !== 'granted') return false;
  try {
    return window.localStorage.getItem(CHAVE_NAVEGADOR) === '1';
  } catch {
    return false;
  }
}

/** Service worker só para mostrar o aviso (Chrome no Android não aceita `new Notification`). Sem cache. */
async function registrarServiceWorker(): Promise<void> {
  try {
    if ('serviceWorker' in navigator) await navigator.serviceWorker.register(ARQUIVO_SW);
  } catch {
    // Sem service worker, o computador ainda mostra o aviso pelo `new Notification`.
  }
}

/** Pede a permissão (precisa vir de um toque da pessoa) e liga o aviso neste aparelho. */
export async function ligarNavegador(): Promise<'ligado' | 'negado' | 'sem-suporte'> {
  if (suporteNavegador() !== 'ok') return 'sem-suporte';
  let permissao = permissaoNavegador();
  if (permissao === 'default') {
    try {
      permissao = (await window.Notification.requestPermission()) as PermissaoNavegador;
    } catch {
      permissao = 'denied';
    }
  }
  if (permissao !== 'granted') return 'negado';
  try {
    window.localStorage.setItem(CHAVE_NAVEGADOR, '1');
  } catch {
    // sem localStorage, o aviso vale só até recarregar a página
  }
  await registrarServiceWorker();
  return 'ligado';
}

export function desligarNavegador(): void {
  try {
    window.localStorage.removeItem(CHAVE_NAVEGADOR);
  } catch {
    // nada a fazer
  }
}

/**
 * Mostra o aviso do sistema quando o AlugApp está aberto mas fora de vista
 * (outra aba ou janela minimizada). Com a tela à vista, o pop-up do app basta.
 */
export async function mostrarNotificacaoNavegador(titulo: string, corpo?: string): Promise<boolean> {
  if (!navegadorLigado()) return false;
  if (typeof document !== 'undefined' && document.visibilityState === 'visible') return false;
  const opcoes: NotificationOptions = { body: corpo, icon: '/logo192.png', badge: '/logo192.png', tag: titulo };
  try {
    const registro = 'serviceWorker' in navigator ? await navigator.serviceWorker.getRegistration() : undefined;
    if (registro) {
      await registro.showNotification(titulo, opcoes);
      return true;
    }
  } catch {
    // cai para o aviso direto
  }
  try {
    const aviso = new window.Notification(titulo, opcoes);
    aviso.onclick = () => {
      window.focus();
      aviso.close();
    };
    return true;
  } catch {
    return false;
  }
}
