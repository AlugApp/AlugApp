import React, { useEffect, useState, useCallback, useRef, useMemo } from 'react';
import { supabase } from '../lib/supabaseClient';
import LocalAluguel from '../components/LocalAluguel';
import { Modalidade, ROTULO_MODALIDADE } from '../lib/localAluguel';
import { nomeCanalUnico, ouvirSolicitacoes } from '../lib/realtime';
import { useAuth } from '../contexts/AuthContext';
import { censurarTexto } from '../lib/censura';
import {
  precisaAcaoUsuario,
  STATUS_ALUGUEL_CONFIG,
  STATUS_TERMINAIS,
} from '../lib/aluguel';
import {
  abrirConversaItem,
  agruparPorPessoa,
  CHAVE_NOVA_CONVERSA,
  conversaAberta,
  ConversaItem,
  conversasVisiveis,
  criarRascunho,
  DestinoMensagem,
  destinoDaMensagem,
  ehRascunho,
  lerNovaConversa,
  maisAntigaPrimeiro,
} from '../lib/conversas';
import {
  buscarMinhaContaRecebedor,
  buscarTarifasPagamento,
  calcularOpcoesPagamento,
  calcularRecebimentoLocador,
  ContaRecebedorResumo,
  formatarCentavosBRL,
  formatarPercentualBps,
  iniciarOAuthMercadoPago,
  iniciarPagamentoMercadoPago,
  locadorSolicitacaoTemContaMP,
  reaisParaCentavos,
  solicitarEstornoMercadoPago,
  TARIFAS_FALLBACK_PADRAO,
  TarifaPagamentoConfig,
  taxaAlugappDasTarifas,
  textoTaxaAlugappLocador,
} from '../lib/pagamentos';
import { isNativeApp } from '../lib/deepLink';
import { LINK_RESERVA_VALE_MS, reservarJanela } from '../lib/janelaExterna';
import JanelaSobreposta from '../components/JanelaSobreposta';
import { ErroCarregar } from '../components/HistoricoPecas';
import {
  agruparMensagensPorDia,
  chaveMensagem,
  formatarDataHoraCompleta,
  formatarDataHoraEnvio,
  ordenarMensagensCronologicamente,
} from '../lib/chatMensagens';
import {
  ArrowLeft,
  Send,
  CheckCircle,
  MessageSquare,
  Clock,
  Camera,
  CreditCard,
  Star,
  AlertTriangle,
  ExternalLink,
  XCircle,
  ShieldCheck,
  Bell,
  BellOff,
  EllipsisVertical,
  Trash2,
  FileText,
} from 'lucide-react';
import ModalContrato from '../components/ModalContrato';
import RegistroProvas from '../components/RegistroProvas';
import ListaProvas from '../components/ListaProvas';
import type { MomentoProva } from '../lib/evidencias';
import {
  aceitarContrato,
  buscarContrato,
  buscarResumosContratos,
  ContratoAluguel,
  MENSAGEM_ERRO_ABRIR,
  ResumoContrato,
  usaProvasNovas,
} from '../lib/contrato';
import ModeracaoChat, { CanalModeracao } from './ModeracaoChat';
import { avisar, confirmar } from '../lib/dialogo';
import {
  CONFIRMACAO_APAGAR_CONVERSA,
  MENSAGEM_NAO_APAGA_COM_ALUGUEL,
  PreferenciaConversa,
  apagarConversa,
  carregarPreferencias,
  conversaVisivel,
  conversasDepoisDeApagar,
  mensagensDepoisDeApagar,
  silenciarConversa,
  solicitacoesDepoisDeApagar,
  temAluguelEmAberto,
} from '../lib/conversaPreferencia';
import Cabecalho from '../components/Cabecalho';
import PerfilPublico from '../components/PerfilPublico';
import { useTratarVoltar } from '../hooks/useTratarVoltar';
import SeloReputacao from '../components/SeloReputacao';
import { tituloSobre } from '../lib/reputacao';
import { LIMITES_TEXTO } from '../lib/limites';
import { validarImagem } from '../lib/validacoes';
import ReclamacoesDoAluguel from '../components/reclamacao/ReclamacoesDoAluguel';
import { MENSAGEM_DESISTENCIA_EM_ABERTO } from '../lib/reclamacoes';
import FaixaContaRestrita from '../components/FaixaContaRestrita';
import {
  DETALHE_RESTRICAO_LOCADOR,
  DETALHE_RESTRICAO_LOCATARIO,
  MENSAGEM_CONTA_RESTRITA,
  MENSAGEM_PEDIDO_NAO_ACEITAVEL,
  MinhaRestricao,
  buscarMinhaRestricao,
  pedidoPodeSerAceito,
} from '../lib/restricao';
import { TIPOS_AVISO_RESTRICAO } from '../lib/preferenciasNotificacao';

interface Solicitacao {
  idsolicitacao: number;
  iditem: number | null;
  idlocador: number;
  idlocatario: number;
  data_inicio_prevista: string;
  data_fim_prevista: string;
  valor_total_previsto: number;
  status: string;
  observacoes?: string | null;
  modalidade_entrega?: Modalidade;
  eh_moderacao?: boolean;
  pagamento_expira_em?: string | null;
  foto_antes_url?: string | null;
  foto_recebimento_url?: string | null;
  foto_devolucao_url?: string | null;
  /** Hash do contrato aceito no pedido (RF049); nulo em pedido antigo, sem contrato. */
  hash_contrato_visto?: string | null;
  /** Marcos gravados pelo servidor (contrato v3): entrega registrada e devolução informada. */
  entrega_registrada_em?: string | null;
  devolucao_informada_em?: string | null;
  item?: {
    nome: string;
    foto_url?: string;
    permite_parcelamento?: boolean;
    max_parcelas?: number;
  };
  locador_user?: { fullName: string; avatar_url?: string };
  locatario_user?: { fullName: string; avatar_url?: string };
}

interface Mensagem {
  idmensagem: number;
  /** Mensagem do chat do aluguel (tabela mensagem). */
  idsolicitacao?: number;
  /** Mensagem da conversa antes do aluguel (tabela mensagem_conversa). */
  idconversa?: number;
  idremetente: number;
  conteudo: string;
  criado_em: string;
}

type PerfilResumo = { fullName: string; avatar_url?: string };

/** Conversa antes do aluguel (issue #184), com nome e foto do item e os perfis. */
interface Conversa extends ConversaItem {
  item?: {
    nome: string;
    foto_url?: string;
    permite_parcelamento?: boolean;
    max_parcelas?: number;
  };
  locador_user?: PerfilResumo | null;
  interessado_user?: PerfilResumo | null;
}

interface ConversaGroup {
  otherId: number;
  otherUser: PerfilResumo | null;
  solicitacoes: Solicitacao[];
  conversas: Conversa[];
  needsAction: boolean;
  myRole: 'locador' | 'locatario';
}

interface ConversaAberta {
  otherId: number;
  otherUser: PerfilResumo | null;
  myRole: 'locador' | 'locatario';
  solicitacoes: Solicitacao[];
  conversas: Conversa[];
}

interface ChatProps {
  onGoBack: () => void;
  onGoToPerfil: () => void;
  onGoToMyAnnouncements: () => void;
  /** Abre um anúncio a partir do perfil público da pessoa (#200). */
  onOpenItem?: (id: number) => void;
}

/** Provas obrigatórias (contrato v2 ou maior, RF050): o momento e a mudança de status de cada um. */
type MomentoObrigatorio = 'entrega' | 'recebimento' | 'devolucao';
const MOMENTO_DO_MODO: Record<'antes' | 'recebimento' | 'devolucao', MomentoObrigatorio> = {
  antes: 'entrega',
  recebimento: 'recebimento',
  devolucao: 'devolucao',
};
const TRANSICAO_DO_MOMENTO: Record<MomentoObrigatorio, { de: string; para: string; erro: string }> = {
  entrega: { de: 'aprovado', para: 'aguardando_entrega', erro: 'Erro ao registrar a entrega' },
  recebimento: { de: 'aguardando_entrega', para: 'em_andamento', erro: 'Erro ao confirmar recebimento' },
  devolucao: { de: 'em_andamento', para: 'aguardando_devolucao', erro: 'Erro ao registrar devolução' },
};
/** Status em que qualquer parte pode registrar prova extra (momento livre). */
const STATUS_PROVA_EXTRA = new Set(['aprovado', 'aguardando_entrega', 'em_andamento', 'aguardando_devolucao']);
/** Antes do pagamento ainda não há provas. */
const STATUS_SEM_PROVAS = new Set(['pendente', 'aguardando_pagamento', 'rejeitado']);
/** Foto do estado do item (pedido sem contrato ou com contrato v1): a etapa de cada modo. */
const TRANSICAO_DA_FOTO = {
  antes: { de: 'aprovado', para: 'aguardando_entrega', campo: 'foto_antes_url', erro: 'Erro ao registrar foto' },
  recebimento: { de: 'aguardando_entrega', para: 'em_andamento', campo: 'foto_recebimento_url', erro: 'Erro ao confirmar recebimento' },
  devolucao: { de: 'em_andamento', para: 'aguardando_devolucao', campo: 'foto_devolucao_url', erro: 'Erro ao registrar devolução' },
} as const;

/** Falha ao ler a lista do Chat (o texto cru do navegador, "Failed to fetch", não vai para a tela). */
export const MENSAGEM_ERRO_LISTA_CHAT = 'Não foi possível carregar suas conversas. Confira a conexão e tente de novo.';
/** A mudança de status não pegou: o aluguel já estava em outra etapa. */
export const MENSAGEM_ALUGUEL_MUDOU =
  'Este aluguel mudou enquanto você estava na tela. A situação foi atualizada; confira antes de continuar.';
/** Intervalo mínimo entre duas releituras ao voltar para a aba ou o app. */
const INTERVALO_RELEITURA_AO_VOLTAR_MS = 5000;
/** Distância do fim da conversa (px) em que a mensagem nova ainda rola a tela. */
const PERTO_DO_FIM_PX = 120;

/** Texto que voltou para o campo de uma conversa depois de um envio que falhou com outra conversa aberta. */
export const MENSAGEM_TEXTO_NAO_ENVIADO =
  'A mensagem que você escreveu aqui não foi enviada. O texto voltou para o campo: confira a conexão e envie de novo.';

/**
 * Checkout gerado agora há pouco, só na memória da tela: cada "Pagar" chama o
 * servidor de novo (que confere o status e o prazo do pedido). O link fica à
 * mostra para o caso de a aba não ter chegado ao Mercado Pago (no PWA instalado
 * isso pode acontecer sem aviso) e sai quando o status do pedido muda ou depois
 * de LINK_RESERVA_VALE_MS.
 */
interface CheckoutGerado {
  url: string;
  metodo: string;
  /** Status do pedido quando o link foi gerado. */
  status: string;
  /** false: o navegador bloqueou a aba (o link vira o botão principal). */
  abriu: boolean;
}

/** A pessoa de uma conversa aberta (o mesmo outro, no mesmo papel). */
const chaveConversa = (c: { myRole: string; otherId: number } | null) => (c ? `${c.myRole}:${c.otherId}` : null);

const fmtBRL = (v: number) =>
  new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(v);
const fmtDate = (d: string) =>
  new Date(d + 'T12:00:00').toLocaleDateString('pt-BR');

/** Uma linha por pessoa: aluguéis e conversas antes do aluguel com ela (ordem em agruparPorPessoa). */
function groupByOther(
  sols: Solicitacao[],
  conversas: Conversa[],
  meuId: number,
  myRole: 'locador' | 'locatario'
): ConversaGroup[] {
  return agruparPorPessoa(sols, conversas, meuId, myRole).map((g) => {
    const sol = g.solicitacoes[0];
    const conv = g.conversas[0];
    const otherUser =
      (myRole === 'locador'
        ? sol?.locatario_user ?? conv?.interessado_user
        : sol?.locador_user ?? conv?.locador_user) ?? null;
    const needsAction = g.solicitacoes.some((s) => precisaAcaoUsuario(s.status, myRole));
    return { otherId: g.otherId, otherUser, solicitacoes: g.solicitacoes, conversas: g.conversas, needsAction, myRole };
  });
}

export default function Chat({ onGoBack, onGoToPerfil, onGoToMyAnnouncements, onOpenItem }: ChatProps) {
  const { profile, isAdmin } = useAuth();

  const [solicitacoes, setSolicitacoes] = useState<Solicitacao[]>([]);
  const [conversas, setConversas] = useState<Conversa[]>([]);
  // Conversas que já têm mensagem. Conversa sem mensagem não aparece para ninguém (#210).
  const [comMensagem, setComMensagem] = useState<Set<number>>(new Set());
  const comMensagemRef = useRef(comMensagem);
  comMensagemRef.current = comMensagem;
  // "Conversar" na tela do item: rascunho até a primeira mensagem (só existe nesta tela).
  const [rascunho, setRascunho] = useState<Conversa | null>(null);
  const [abrirRascunhoCom, setAbrirRascunhoCom] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);
  const [queryError, setQueryError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionSuccess, setActionSuccess] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<'pedidos' | 'requisicoes'>('pedidos');
  const [selectedConversa, setSelectedConversa] = useState<ConversaAberta | null>(null);
  const [responding, setResponding] = useState<number | null>(null);
  const [payingSolId, setPayingSolId] = useState<number | null>(null);
  // Trava síncrona do "Pagar": dois toques seguidos não geram duas preferências.
  const pagandoRef = useRef(false);
  // Último checkout gerado de cada aluguel (só na memória; ver CheckoutGerado).
  const [checkoutGerados, setCheckoutGerados] = useState<Record<number, CheckoutGerado>>({});
  const prazosCheckout = useRef<Record<number, number>>({});
  const [tarifas, setTarifas] = useState<TarifaPagamentoConfig[]>([...TARIFAS_FALLBACK_PADRAO]);
  const [selectedMetodos, setSelectedMetodos] = useState<Record<number, string>>({});
  const [minhaContaMp, setMinhaContaMp] = useState<ContaRecebedorResumo | null>(null);
  const [locadorMpPorSol, setLocadorMpPorSol] = useState<Record<number, boolean>>({});
  const [oauthPromptSolId, setOauthPromptSolId] = useState<number | null>(null);
  // Contrato (RF049): resumo por pedido (valor de reposição) e o contrato aberto no modal.
  const [contratos, setContratos] = useState<Record<number, ResumoContrato>>({});
  const [contratoAberto, setContratoAberto] = useState<{
    idsolicitacao: number;
    contrato: ContratoAluguel;
    modo: 'aceitar' | 'ver';
  } | null>(null);
  const [abrindoContrato, setAbrindoContrato] = useState<number | null>(null);
  const [enviandoContrato, setEnviandoContrato] = useState(false);
  const [erroContrato, setErroContrato] = useState<string | null>(null);
  const [oauthLoading, setOauthLoading] = useState(false);

  const [mensagens, setMensagens] = useState<Mensagem[]>([]);
  const [msgInput, setMsgInput] = useState('');
  const [sendingMsg, setSendingMsg] = useState(false);
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const campoMensagemRef = useRef<HTMLInputElement>(null);
  const botaoEnviarRef = useRef<HTMLButtonElement>(null);
  // Rolagem da conversa (M51): a mensagem nova só leva ao fim quem já está perto dele.
  const pertoDoFimRef = useRef(true);
  const ultimaMensagemRef = useRef<string | null>(null);

  const [showFotoModal, setShowFotoModal] = useState(false);
  const [fotoModalMode, setFotoModalMode] = useState<'antes' | 'recebimento' | 'devolucao' | null>(null);
  const [fotoFile, setFotoFile] = useState<File | null>(null);
  const [fotoPreview, setFotoPreview] = useState<string | null>(null);
  const [uploadingFoto, setUploadingFoto] = useState(false);
  const [fotoError, setFotoError] = useState<string | null>(null);
  const [activeSolForFoto, setActiveSolForFoto] = useState<number | null>(null);
  // "Informar Devolução sem Foto" em andamento (da confirmação até a resposta do banco).
  const [informandoSemFoto, setInformandoSemFoto] = useState(false);

  // Provas (RF050, contrato v2 ou maior): registro de um momento e tela de verificação.
  const [provasAbertas, setProvasAbertas] = useState<{
    idsolicitacao: number;
    momento: MomentoProva;
    exigeVideo: boolean;
  } | null>(null);
  const [listaProvasDe, setListaProvasDe] = useState<number | null>(null);
  const [abrindoProvas, setAbrindoProvas] = useState<number | null>(null);
  // Aluguéis com o estorno da desistência em aberto (lidos por ReclamacoesDoAluguel):
  // a entrega e o recebimento não começam, para nenhuma prova ser gravada à toa.
  const [desistenciaAberta, setDesistenciaAberta] = useState<ReadonlySet<number>>(() => new Set());
  const marcarDesistencia = useCallback((id: number, aberta: boolean) => {
    setDesistenciaAberta((atual) => {
      if (atual.has(id) === aberta) return atual;
      const nova = new Set(atual);
      if (aberta) nova.add(id);
      else nova.delete(id);
      return nova;
    });
  }, []);
  // Pedido de leitura nova das reclamações e estornos de um aluguel (refreshKey
  // de ReclamacoesDoAluguel): estorno da desistência que falhou não muda o
  // status do aluguel, então nada chega pela assinatura de solicitacao_aluguel.
  const [releituras, setReleituras] = useState<Record<number, number>>({});
  const relerReclamacoes = useCallback((id: number) => {
    setReleituras((atual) => ({ ...atual, [id]: (atual[id] ?? 0) + 1 }));
  }, []);

  // Canal Direto de Moderação (issue #96): separado das solicitações de aluguel
  const [canalModeracao, setCanalModeracao] = useState<CanalModeracao | null>(null);
  const [canaisModeracao, setCanaisModeracao] = useState<(CanalModeracao & { ultima: string })[]>([]);

  // Avaliação pós-aluguel (M11)
  const [avaliadasSet, setAvaliadasSet] = useState<Set<number>>(new Set());
  const [reviewSol, setReviewSol] = useState<Solicitacao | null>(null);
  const [reviewNota, setReviewNota] = useState<number>(5);
  const [reviewComentario, setReviewComentario] = useState('');
  const [reviewSending, setReviewSending] = useState(false);
  const [reviewError, setReviewError] = useState<string | null>(null);

  // Apagar e silenciar conversa (#199): preferências por pessoa.
  const [prefs, setPrefs] = useState<Map<number, PreferenciaConversa>>(new Map());
  const [prefsDisponivel, setPrefsDisponivel] = useState(false);
  const [menuConversa, setMenuConversa] = useState(false);
  // Perfil público (#200): tocar na foto ou no nome no topo da conversa.
  const [perfilAberto, setPerfilAberto] = useState<number | null>(null);
  // Restrição por acordo descumprido (RF052): quem está restrito não aceita pedido.
  const [restricao, setRestricao] = useState<MinhaRestricao | null>(null);
  const contaRestrita = Boolean(restricao?.restrito);
  // Relida a cada carga do Chat, ao voltar para o app, quando as reclamações de
  // um aluguel são relidas e com os avisos de restrição aplicada ou removida.
  // Os pedidos feitos juntos viram uma leitura só, e só a resposta da leitura
  // mais recente vale (uma resposta atrasada não traz de volta a faixa).
  const leituraRestricao = useRef(0);
  const restricaoAgendada = useRef<number | null>(null);
  const relerRestricao = useCallback(() => {
    if (restricaoAgendada.current !== null) return;
    restricaoAgendada.current = window.setTimeout(() => {
      restricaoAgendada.current = null;
      const esta = ++leituraRestricao.current;
      buscarMinhaRestricao().then((r) => {
        if (esta === leituraRestricao.current) setRestricao(r);
      });
    }, 0);
  }, []);
  useEffect(
    () => () => {
      if (restricaoAgendada.current !== null) window.clearTimeout(restricaoAgendada.current);
      restricaoAgendada.current = null;
      // Resposta que chegue depois de sair do Chat não grava nada.
      leituraRestricao.current += 1;
    },
    []
  );

  // ── Carregar todas as solicitações ─────────────────────────────────────────
  // Cada leitura ganha um número e só a mais recente grava na tela: com rede
  // lenta, a resposta atrasada de uma leitura antiga não volta um cartão para
  // "Pendente" depois de uma leitura mais nova. Sair do Chat invalida todas.
  const leituraLista = useRef(0);
  // Já houve leitura boa: uma leitura em segundo plano que falha não troca a
  // lista mostrada pelo erro.
  const listaCarregada = useRef(false);
  // A leitura mais recente (ver load).
  const leituraMaisNova = useRef<Promise<void> | null>(null);
  useEffect(
    () => () => {
      leituraLista.current += 1;
      leituraMaisNova.current = null;
    },
    []
  );

  const load = useCallback((silent = false): Promise<void> => {
    if (!profile?.id) return Promise.resolve();
    const meuId = profile.id;
    const esta = ++leituraLista.current;
    const vigente = () => esta === leituraLista.current;
    // Leitura que ficou velha espera a mais nova (que pode, por sua vez, esperar
    // outra): quem fez `await load(true)` só segue com a tela já atualizada.
    const daMaisNova = () => leituraMaisNova.current ?? undefined;
    const falhou = () => {
      if (!silent || !listaCarregada.current) setQueryError(MENSAGEM_ERRO_LISTA_CHAT);
      setLoading(false);
    };

    const ler = async (): Promise<void> => {
      if (!silent) setLoading(true);
      // Em paralelo e sem segurar a tela.
      relerRestricao();

      const [solRes, convRes] = await Promise.all([
        supabase
          .from('solicitacao_aluguel')
          .select('*')
          .or(`idlocador.eq.${meuId},idlocatario.eq.${meuId}`)
          .order('idsolicitacao', { ascending: false }),
        supabase
          .from('conversa_item')
          .select('*')
          .or(`idinteressado.eq.${meuId},idlocador.eq.${meuId}`)
          .order('idconversa', { ascending: false }),
      ]);
      if (!vigente()) return daMaisNova();

      const { data: solData, error } = solRes;
      if (error) {
        falhou();
        return;
      }
      // Sem a migration 20261205 a tabela não existe: o Chat segue só com os aluguéis.
      const convData: any[] = convRes.error ? [] : convRes.data || [];
      const sols: any[] = solData || [];
      if (sols.length === 0 && convData.length === 0) {
        setSolicitacoes([]);
        setConversas([]);
        setQueryError(null);
        listaCarregada.current = true;
        setLoading(false);
        return;
      }

      const itemIds = Array.from(
        new Set(
          [...sols.map((s: any) => s.iditem), ...convData.map((c: any) => c.iditem)].filter(
            (id: any) => id !== null && id !== undefined
          )
        )
      );
      const userIds = Array.from(
        new Set([
          ...sols.map((s: any) => s.idlocador),
          ...sols.map((s: any) => s.idlocatario),
          ...convData.map((c: any) => c.idlocador),
          ...convData.map((c: any) => c.idinteressado),
        ])
      );
      const convIds = convData.map((c: any) => c.idconversa);

      let itemsRes: { data: any[] | null; error?: any } = itemIds.length > 0
        ? await supabase.from('item').select('iditem, nome, permite_parcelamento, max_parcelas').in('iditem', itemIds)
        : { data: [] };
      if (itemsRes.error && itemIds.length > 0) {
        itemsRes = await supabase.from('item').select('iditem, nome').in('iditem', itemIds);
      }

      const [usersRes, fotosRes, avalsRes, msgConvRes, tarifasCarregadas, contaMp] = await Promise.all([
        supabase.from('perfil_publico').select('id, fullName, avatar_url').in('id', userIds),
        itemIds.length > 0 ? supabase.from('fotoitem').select('iditem, url_foto').in('iditem', itemIds) : Promise.resolve({ data: [] }),
        supabase.from('avaliacao').select('idsolicitacao').eq('idavaliador', meuId),
        convIds.length > 0
          ? supabase.from('mensagem_conversa').select('idconversa').in('idconversa', convIds)
          : Promise.resolve({ data: [] }),
        buscarTarifasPagamento(),
        buscarMinhaContaRecebedor('mercadopago'),
      ]);
      if (!vigente()) return daMaisNova();

      // Só cresce: uma leitura que chegue atrasada não esconde a conversa que acabou de ganhar mensagem.
      const idsComMensagem = (msgConvRes.data || []).map((m: any) => Number(m.idconversa));
      setComMensagem((prev) =>
        idsComMensagem.every((id) => prev.has(id)) ? prev : new Set([...Array.from(prev), ...idsComMensagem])
      );
      setTarifas(tarifasCarregadas);
      // Consulta que falhou não vira "conta não conectada" (fica o que já se sabia).
      if (!contaMp.erro) setMinhaContaMp(contaMp);
      setConversas(
        convData.map((c: any) => ({
          ...c,
          item: {
            nome: itemsRes.data?.find((i: any) => i.iditem === c.iditem)?.nome ?? '—',
            foto_url: fotosRes.data?.find((f: any) => f.iditem === c.iditem)?.url_foto,
          },
          locador_user: usersRes.data?.find((u: any) => u.id === c.idlocador) ?? null,
          interessado_user: usersRes.data?.find((u: any) => u.id === c.idinteressado) ?? null,
        }))
      );

      const solReais = sols.filter((s: any) => !s.eh_moderacao && s.status !== 'moderacao');
      const merged: Solicitacao[] = solReais.map((s: any) => {
        const itemInfo = itemsRes.data?.find((i: any) => i.iditem === s.iditem);
        return {
          ...s,
          item: {
            nome: itemInfo?.nome ?? '—',
            foto_url: fotosRes.data?.find((f: any) => f.iditem === s.iditem)?.url_foto,
            permite_parcelamento: Boolean(itemInfo?.permite_parcelamento),
            max_parcelas: Number(itemInfo?.max_parcelas ?? 1),
          },
          locador_user: usersRes.data?.find((u: any) => u.id === s.idlocador) ?? null,
          locatario_user: usersRes.data?.find((u: any) => u.id === s.idlocatario) ?? null,
        };
      });

      // Resumo dos contratos e conta MP dos locadores em paralelo. Só pedidos
      // feitos com contrato têm hash; os antigos seguem sem contrato. Se a
      // leitura dos contratos falhar, vem vazia e o resto da tela carrega.
      const agPagamento = merged.filter((s) => s.status === 'aguardando_pagamento');
      const [resumosContratos, checks] = await Promise.all([
        buscarResumosContratos(merged.filter((s) => s.hash_contrato_visto).map((s) => s.idsolicitacao)),
        Promise.all(
          agPagamento.map(async (s) => [s.idsolicitacao, await locadorSolicitacaoTemContaMP(s.idsolicitacao)] as const)
        ),
      ]);
      if (!vigente()) return daMaisNova();
      setContratos(resumosContratos);
      // Checagem que falhou (null) não trava o "Pagar" com um motivo que pode ser
      // falso: fica o que já se sabia e, sem nada, o servidor responde no "Pagar".
      const conhecidos = checks.filter((c): c is readonly [number, boolean] => c[1] !== null);
      if (conhecidos.length > 0) {
        setLocadorMpPorSol((prev) => {
          const next = { ...prev };
          for (const [sid, ok] of conhecidos) next[sid] = ok;
          return next;
        });
      }

      const avaliadas = new Set<number>();
      (avalsRes.data || []).forEach((a: any) => {
        if (a.idsolicitacao) avaliadas.add(Number(a.idsolicitacao));
      });
      setAvaliadasSet(avaliadas);
      setSolicitacoes(merged);
      setQueryError(null);
      listaCarregada.current = true;
      setLoading(false);
    };

    const promessa = ler();
    leituraMaisNova.current = promessa;
    return promessa;
  }, [profile?.id, relerRestricao]);

  useEffect(() => {
    load();
  }, [load]);

  // Checkout gerado sai da tela depois de LINK_RESERVA_VALE_MS (só o daquele
  // link: um gerado depois, para o mesmo aluguel, tem o próprio prazo).
  const esquecerCheckout = useCallback((id: number, url: string) => {
    setCheckoutGerados((prev) => {
      if (prev[id]?.url !== url) return prev;
      const next = { ...prev };
      delete next[id];
      return next;
    });
  }, []);
  useEffect(() => {
    const prazos = prazosCheckout.current;
    return () => Object.values(prazos).forEach((t) => window.clearTimeout(t));
  }, []);
  // O status do pedido mudou (ação na tela, Realtime ou lista relida): o link
  // gerado antes não vale mais e sai.
  useEffect(() => {
    setCheckoutGerados((prev) => {
      const vencidos = Object.keys(prev)
        .map(Number)
        .filter((id) => solicitacoes.find((s) => s.idsolicitacao === id)?.status !== prev[id].status);
      if (vencidos.length === 0) return prev;
      const next = { ...prev };
      vencidos.forEach((id) => delete next[id]);
      return next;
    });
  }, [solicitacoes]);

  // Realtime para mudanças de status/novas solicitações (M8)
  useEffect(() => {
    if (!profile?.id) return;
    const solChannel = supabase.channel(nomeCanalUnico(`chat-sols-realtime-${profile.id}`));
    ouvirSolicitacoes(solChannel, profile.id, () => load(true));
    solChannel.subscribe();

    // Conversas antes do aluguel: conversa nova, encerrada ou com a primeira mensagem.
    const convChannel = supabase
      .channel(`chat-conversas-${profile.id}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'conversa_item' }, () => load(true))
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'mensagem_conversa' }, (payload) => {
        const idconversa = Number((payload.new as any)?.idconversa);
        if (!comMensagemRef.current.has(idconversa)) load(true);
      })
      .subscribe();

    return () => {
      supabase.removeChannel(solChannel);
      supabase.removeChannel(convChannel);
    };
  }, [profile?.id, load]);

  // Avisos que não mudam o status do aluguel (RF051, RF052). Aviso de um
  // aluguel (por exemplo, o estorno da desistência que falhou, avisado ao
  // locador quando quem alugou desiste) relê as reclamações e os estornos dele;
  // aviso de restrição aplicada ou removida relê a restrição. Ao voltar para a
  // aba ou o app, os aluguéis são relidos (load relê a restrição junto; as
  // reclamações já se releem sozinhas): quem pagou o Pix e voltou não fica
  // com "Ag. Pagamento" e o "Pagar" ativo, porque o Realtime pode ter perdido
  // a mudança enquanto a tela estava em segundo plano. Voltas seguidas viram
  // uma releitura a cada INTERVALO_RELEITURA_AO_VOLTAR_MS, e a última volta
  // sempre relê (a releitura fica agendada para o fim do intervalo).
  const ultimaReleituraAoVoltar = useRef(0);
  useEffect(() => {
    if (!profile?.id) return;
    const meuId = profile.id;
    const avisosChannel = supabase
      .channel(`chat-avisos-${meuId}`)
      .on(
        'postgres_changes',
        { event: 'INSERT', schema: 'public', table: 'notificacoes_app', filter: `idusuario=eq.${meuId}` },
        (payload) => {
          const aviso = payload.new as { idusuario?: number; idsolicitacao?: number | null; tipo?: string } | null;
          if (!aviso || Number(aviso.idusuario) !== meuId) return;
          if (aviso.tipo && TIPOS_AVISO_RESTRICAO.has(aviso.tipo)) relerRestricao();
          if (aviso.idsolicitacao) relerReclamacoes(Number(aviso.idsolicitacao));
        }
      )
      .subscribe();

    let releituraAgendada: number | null = null;
    const reler = () => {
      releituraAgendada = null;
      ultimaReleituraAoVoltar.current = Date.now();
      load(true);
    };
    const aoVoltar = () => {
      if (document.visibilityState !== 'visible') return;
      const espera = ultimaReleituraAoVoltar.current + INTERVALO_RELEITURA_AO_VOLTAR_MS - Date.now();
      if (espera <= 0) reler();
      else if (releituraAgendada === null) releituraAgendada = window.setTimeout(reler, espera);
    };
    document.addEventListener('visibilitychange', aoVoltar);

    return () => {
      supabase.removeChannel(avisosChannel);
      document.removeEventListener('visibilitychange', aoVoltar);
      if (releituraAgendada !== null) window.clearTimeout(releituraAgendada);
    };
  }, [profile?.id, relerRestricao, relerReclamacoes, load]);

  // Preferências das conversas (#199). A conversa apagada reaparece quando o
  // banco desliga "oculta" (mensagem, pedido ou conversa nova).
  const carregarPrefs = useCallback(async () => {
    if (!profile?.id) return;
    const r = await carregarPreferencias(profile.id);
    setPrefsDisponivel(r.disponivel);
    setPrefs(r.porPessoa);
  }, [profile?.id]);

  useEffect(() => {
    if (!profile?.id) return;
    carregarPrefs();
    const prefsChannel = supabase
      .channel(`chat-preferencias-${profile.id}`)
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'conversa_preferencia', filter: `idusuario=eq.${profile.id}` },
        () => carregarPrefs()
      )
      .subscribe();
    return () => {
      supabase.removeChannel(prefsChannel);
    };
  }, [profile?.id, carregarPrefs]);

  // Canais de moderação visíveis: o próprio (usuário comum) ou todos (admin).
  const loadModeracao = useCallback(async () => {
    if (!profile?.id) return;
    const { data } = await supabase
      .from('mensagem_moderacao')
      .select('idusuario, criado_em')
      .order('criado_em', { ascending: false })
      .limit(500);
    if (!data || data.length === 0) { setCanaisModeracao([]); return; }

    const ultimaPorCanal = new Map<number, string>();
    data.forEach((m: any) => { if (!ultimaPorCanal.has(m.idusuario)) ultimaPorCanal.set(m.idusuario, m.criado_em); });
    const ids = Array.from(ultimaPorCanal.keys());
    const { data: perfis } = await supabase.from('perfil_publico').select('id, fullName, avatar_url').in('id', ids);

    setCanaisModeracao(ids.map(id => {
      const p = perfis?.find((u: any) => u.id === id);
      return { idusuario: id, nome: p?.fullName ?? 'Usuário', avatar_url: p?.avatar_url ?? null, ultima: ultimaPorCanal.get(id)! };
    }));
  }, [profile?.id]);

  useEffect(() => { loadModeracao(); }, [loadModeracao]);

  // Botão voltar (Android e navegador), como o "Voltar" do topo: o canal de
  // moderação e a conversa aberta voltam para a lista de conversas.
  useTratarVoltar(() => {
    setCanalModeracao(null);
    loadModeracao();
  }, canalModeracao !== null, 'tela');
  useTratarVoltar(() => setSelectedConversa(null), selectedConversa !== null && canalModeracao === null, 'tela');
  // O menu da conversa fecha antes da conversa.
  useTratarVoltar(() => setMenuConversa(false), menuConversa && selectedConversa !== null);

  // Abre o Canal Direto de Moderação iniciado pelo administrador (painel Admin → "Conversar").
  // Não cria solicitação de aluguel: as mensagens ficam em mensagem_moderacao (issue #96).
  useEffect(() => {
    const targetUserIdStr = sessionStorage.getItem('open_chat_user_id');
    if (!targetUserIdStr || !profile?.id) return;
    const nome = sessionStorage.getItem('open_chat_user_name') || 'Usuário';
    sessionStorage.removeItem('open_chat_user_id');
    sessionStorage.removeItem('open_chat_user_name');
    setCanalModeracao({ idusuario: Number(targetUserIdStr), nome });
  }, [profile?.id]);

  const visiveis = useMemo(() => conversasVisiveis(conversas, comMensagem, rascunho), [conversas, comMensagem, rascunho]);

  // Sincroniza solicitacoes da conversa aberta quando o estado global muda
  useEffect(() => {
    if (!selectedConversa || !profile?.id) return;
    const { myRole, otherId } = selectedConversa;
    const filtered = solicitacoes.filter((s) =>
      myRole === 'locador'
        ? s.idlocador === profile.id && s.idlocatario === otherId
        : s.idlocatario === profile.id && s.idlocador === otherId
    );
    const sorted = [...filtered].sort((a, b) => a.idsolicitacao - b.idsolicitacao);
    const convs = visiveis
      .filter((c) =>
        myRole === 'locador'
          ? c.idlocador === profile.id && c.idinteressado === otherId
          : c.idinteressado === profile.id && c.idlocador === otherId
      )
      .sort(maisAntigaPrimeiro);
    setSelectedConversa((prev) => (prev ? { ...prev, solicitacoes: sorted, conversas: convs } : null));
  }, [solicitacoes, visiveis]); // eslint-disable-line react-hooks/exhaustive-deps

  // Pelos ids: quando o rascunho vira a conversa real, a quantidade não muda.
  const idsConversasDaTela = selectedConversa?.conversas.map((c) => c.idconversa).join(',');

  // A conversa aberta agora. Depois de um await, a pessoa pode ter trocado de
  // conversa: janela (contrato, conexão do Mercado Pago, provas) de um pedido
  // que não está mais na tela não abre por cima da outra conversa.
  const conversaAtualRef = useRef(selectedConversa);
  conversaAtualRef.current = selectedConversa;
  const pedidoNaTela = (id: number) =>
    Boolean(conversaAtualRef.current?.solicitacoes.some((s) => s.idsolicitacao === id));

  // ── Mensagens + Realtime ao abrir conversa ─────────────────────────────────
  // Junta as mensagens dos aluguéis (mensagem) e das conversas antes do aluguel
  // (mensagem_conversa) com a mesma pessoa, em ordem de envio. Ao trocar de
  // pessoa a lista começa vazia, e a resposta de uma conversa que já saiu da
  // tela não grava nada: com rede lenta, as mensagens de A não aparecem em B.
  const pessoaDasMensagens = useRef<string | null>(null);
  // Texto de um envio que falhou depois que a pessoa saiu da conversa, por
  // conversa (chaveConversa): volta para o campo quando ela abre a conversa de novo.
  const textosNaoEnviados = useRef(new Map<string, string>());
  const chaveAberta = chaveConversa(selectedConversa);
  useEffect(() => {
    if (!chaveAberta) return;
    const texto = textosNaoEnviados.current.get(chaveAberta);
    if (texto === undefined) return;
    textosNaoEnviados.current.delete(chaveAberta);
    setMsgInput((atual) => (atual.trim() ? `${texto} ${atual}` : texto));
    setActionError(MENSAGEM_TEXTO_NAO_ENVIADO);
  }, [chaveAberta]);
  useEffect(() => {
    const pessoa = chaveConversa(selectedConversa);
    if (pessoa !== pessoaDasMensagens.current) {
      pessoaDasMensagens.current = pessoa;
      setMensagens([]);
    }
    if (!selectedConversa) return;
    const solIds = selectedConversa.solicitacoes.map((s) => s.idsolicitacao);
    // O rascunho ainda não existe no banco: não tem mensagem para buscar.
    const convIds = selectedConversa.conversas.map((c) => c.idconversa).filter((id) => !ehRascunho(id));
    if (solIds.length === 0 && convIds.length === 0) {
      setMensagens([]);
      return;
    }

    let ativo = true;
    Promise.all([
      solIds.length > 0
        ? supabase
            .from('mensagem')
            .select('idmensagem, idsolicitacao, idremetente, conteudo, criado_em')
            .in('idsolicitacao', solIds)
        : Promise.resolve({ data: [] as Mensagem[] }),
      convIds.length > 0
        ? supabase
            .from('mensagem_conversa')
            .select('idmensagem, idconversa, idremetente, conteudo, criado_em')
            .in('idconversa', convIds)
        : Promise.resolve({ data: [] as Mensagem[] }),
    ]).then(([doAluguel, daConversa]) => {
      if (!ativo) return;
      // Junta com o que já está na tela da mesma pessoa (a mensagem recém-enviada
      // e as que chegaram pelo Realtime durante a leitura); a ordenação tira as repetidas.
      setMensagens((prev) =>
        ordenarMensagensCronologicamente([
          ...prev,
          ...((doAluguel.data as Mensagem[]) || []),
          ...((daConversa.data as Mensagem[]) || []),
        ])
      );
    });

    const adicionar = (payload: { new: unknown }) => {
      if (!ativo) return;
      const nova = payload.new as Mensagem;
      setMensagens((prev) => ordenarMensagensCronologicamente([...prev, nova]));
    };
    const channels = [
      ...solIds.map((solId) =>
        supabase
          .channel(`chat-sol-${solId}`)
          .on(
            'postgres_changes',
            { event: 'INSERT', schema: 'public', table: 'mensagem', filter: `idsolicitacao=eq.${solId}` },
            adicionar
          )
          .subscribe()
      ),
      ...convIds.map((convId) =>
        supabase
          .channel(`chat-conversa-${convId}`)
          .on(
            'postgres_changes',
            { event: 'INSERT', schema: 'public', table: 'mensagem_conversa', filter: `idconversa=eq.${convId}` },
            adicionar
          )
          .subscribe()
      ),
    ];

    return () => {
      ativo = false;
      channels.forEach((ch) => supabase.removeChannel(ch));
    };
  }, [
    selectedConversa?.otherId,
    selectedConversa?.myRole,
    selectedConversa?.solicitacoes.length,
    idsConversasDaTela,
  ]);

  // Mensagem nova leva ao fim da conversa só quando a pessoa já está perto
  // dele ou quando a mensagem é dela: quem está lá em cima, no cartão do
  // aluguel, digitando uma contraproposta, não perde o lugar. Ao abrir a
  // conversa (primeira leitura), vai para as mais recentes, como antes.
  const aoRolarConversa = (e: React.UIEvent<HTMLDivElement>) => {
    const el = e.currentTarget;
    pertoDoFimRef.current = el.scrollHeight - el.scrollTop - el.clientHeight <= PERTO_DO_FIM_PX;
  };
  useEffect(() => {
    const ultima = mensagens[mensagens.length - 1];
    const chave = ultima ? chaveMensagem(ultima) : null;
    const anterior = ultimaMensagemRef.current;
    ultimaMensagemRef.current = chave;
    if (!ultima || chave === anterior) return;
    if (anterior === null || ultima.idremetente === profile?.id || pertoDoFimRef.current) {
      messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [mensagens, profile?.id]);

  // ── Agrupamentos por aba ────────────────────────────────────────────────────
  // Nas duas abas só entram conversas com mensagem (#210); em Minhas
  // Requisições entra também o rascunho aberto agora pela tela do item.
  const pedidos = useMemo(
    () => (profile?.id ? groupByOther(solicitacoes, visiveis, profile.id, 'locador') : []),
    [solicitacoes, visiveis, profile?.id]
  );

  const requisicoes = useMemo(
    () => (profile?.id ? groupByOther(solicitacoes, visiveis, profile.id, 'locatario') : []),
    [solicitacoes, visiveis, profile?.id]
  );

  const openConversa = (group: ConversaGroup) => {
    const sorted = [...group.solicitacoes].sort((a, b) => a.idsolicitacao - b.idsolicitacao);
    const convs = [...group.conversas].sort(maisAntigaPrimeiro);
    setSelectedConversa({
      otherId: group.otherId,
      otherUser: group.otherUser,
      myRole: group.myRole,
      solicitacoes: sorted,
      conversas: convs,
    });
    setActionError(null);
    setActionSuccess(null);
    setMsgInput('');
    setMenuConversa(false);
    setPerfilAberto(null);
  };

  // Botão "Conversar" da tela do item (#210): abre a conversa sem criar nada no
  // banco. Se já existe conversa com mensagem sobre o item, abre essa.
  useEffect(() => {
    if (loading || !profile?.id) return;
    const bruto = sessionStorage.getItem(CHAVE_NOVA_CONVERSA);
    if (!bruto) return;
    sessionStorage.removeItem(CHAVE_NOVA_CONVERSA);
    const nova = lerNovaConversa(bruto);
    if (!nova || nova.idlocador === profile.id) return;
    setRascunho(criarRascunho(nova, profile.id));
    setActiveTab('requisicoes');
    setAbrirRascunhoCom(nova.idlocador);
  }, [loading, profile?.id]);

  useEffect(() => {
    if (abrirRascunhoCom === null) return;
    const grupo = requisicoes.find((g) => g.otherId === abrirRascunhoCom);
    if (!grupo) return;
    setAbrirRascunhoCom(null);
    openConversa(grupo);
  }, [abrirRascunhoCom, requisicoes]); // eslint-disable-line react-hooks/exhaustive-deps

  // Saiu da conversa sem enviar nada: o rascunho some.
  const conversaFechada = selectedConversa === null;
  useEffect(() => {
    if (conversaFechada && abrirRascunhoCom === null) setRascunho(null);
  }, [conversaFechada]); // eslint-disable-line react-hooks/exhaustive-deps

  // Abre a conversa de um aluguel: o escolhido no Histórico ou em Criar
  // Anúncio ("Abrir conversa", sessionStorage) e o do acordo da conta restrita.
  const abrirAluguel = (alvo: number) => {
    if (!profile?.id) return;
    const sol = solicitacoes.find((s) => s.idsolicitacao === alvo);
    if (!sol) return;
    const souLocador = sol.idlocador === profile.id;
    const outro = souLocador ? sol.idlocatario : sol.idlocador;
    const grupo = (souLocador ? pedidos : requisicoes).find((g) => g.otherId === outro);
    if (!grupo) return;
    setActiveTab(souLocador ? 'pedidos' : 'requisicoes');
    openConversa(grupo);
  };

  useEffect(() => {
    const alvo = Number(sessionStorage.getItem('open_chat_sol_id'));
    if (!alvo || loading || !profile?.id) return;
    sessionStorage.removeItem('open_chat_sol_id');
    abrirAluguel(alvo);
  }, [loading, solicitacoes, pedidos, requisicoes, profile?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  // ── Apagar e silenciar (#199) ───────────────────────────────────────────────
  const guardarPref = (pref: PreferenciaConversa) =>
    setPrefs((prev) => new Map(prev).set(pref.idoutro, pref));

  const handleApagarConversa = async () => {
    if (!selectedConversa || !profile?.id) return;
    setMenuConversa(false);
    if (temAluguelEmAberto(selectedConversa.solicitacoes)) {
      await avisar({ titulo: 'Não dá para apagar agora', mensagem: MENSAGEM_NAO_APAGA_COM_ALUGUEL, tom: 'erro' });
      return;
    }
    const confirmou = await confirmar({
      titulo: 'Apagar esta conversa?',
      mensagem: CONFIRMACAO_APAGAR_CONVERSA,
      textoConfirmar: 'Apagar',
      tom: 'perigo',
    });
    if (!confirmou) return;
    const resultado = await apagarConversa(profile.id, selectedConversa.otherId);
    if (!resultado.ok) {
      await avisar({ titulo: 'Não foi possível apagar', mensagem: resultado.mensagem, tom: 'erro' });
      return;
    }
    guardarPref(resultado.preferencia);
    setSelectedConversa(null);
    await avisar({
      titulo: 'Conversa apagada',
      mensagem: 'Ela volta para a lista se chegar mensagem ou pedido novo, só com o que for novo.',
      tom: 'sucesso',
    });
  };

  const handleSilenciarConversa = async () => {
    if (!selectedConversa || !profile?.id) return;
    setMenuConversa(false);
    const silenciar = !prefs.get(selectedConversa.otherId)?.silenciada;
    const resultado = await silenciarConversa(profile.id, selectedConversa.otherId, silenciar);
    if (!resultado.ok) {
      setActionError(resultado.mensagem);
      return;
    }
    guardarPref(resultado.preferencia);
    setActionError(null);
    setActionSuccess(
      silenciar
        ? 'Conversa silenciada: você não recebe mais aviso de mensagem nova desta pessoa.'
        : 'Pronto: os avisos de mensagem nova desta pessoa voltaram.'
    );
  };

  // ── Ações de status ─────────────────────────────────────────────────────────
  const applyStatus = (id: number, novoStatus: string, extra?: Partial<Solicitacao>) => {
    setSolicitacoes((prev) =>
      prev.map((s) => (s.idsolicitacao === id ? { ...s, status: novoStatus, ...extra } : s))
    );
  };

  // Muda o status só se ele ainda for o esperado (de). O .select() devolve as
  // linhas alteradas: sem nenhuma, o aluguel já estava em outra etapa (a outra
  // parte agiu, o pagamento caiu, abriram uma reclamação) e a tela não pode
  // mostrar um status que o banco não gravou.
  const mudarStatus = async (
    id: number,
    de: string,
    campos: Record<string, unknown>
  ): Promise<'ok' | 'mudou' | { erro: string }> => {
    const { data, error } = await supabase
      .from('solicitacao_aluguel')
      .update(campos)
      .eq('idsolicitacao', id)
      .eq('status', de)
      .select('idsolicitacao');
    if (error) return { erro: error.message };
    if (!Array.isArray(data) || data.length === 0) return 'mudou';
    return 'ok';
  };

  // Relê os aluguéis e avisa que a etapa mudou antes de a ação pegar.
  const avisarAluguelMudou = async () => {
    setActionSuccess(null);
    setActionError(MENSAGEM_ALUGUEL_MUDOU);
    await load(true);
  };

  const handleConectarMercadoPago = async (idsolicitacao?: number) => {
    if (oauthLoading) return;
    setOauthLoading(true);
    setActionError(null);
    const nativo = isNativeApp();
    const { authorizeUrl, error } = await iniciarOAuthMercadoPago(
      idsolicitacao,
      nativo ? 'app' : 'web'
    );
    setOauthLoading(false);
    if (error || !authorizeUrl) {
      setActionError(error || 'Não foi possível iniciar a conexão com o Mercado Pago.');
      return;
    }
    window.location.assign(authorizeUrl);
  };

  // Lê o contrato do pedido. Falha de leitura (ou contrato que não aparece)
  // avisa na tela e devolve null: nunca vira "pedido sem contrato".
  const lerContrato = async (id: number): Promise<ContratoAluguel | null> => {
    try {
      const contrato = await buscarContrato(id);
      if (contrato) return contrato;
    } catch {
      // segue para o aviso
    }
    setActionError(MENSAGEM_ERRO_ABRIR);
    return null;
  };

  const handleResponder = async (sol: Solicitacao, novoStatus: 'aguardando_pagamento' | 'rejeitado') => {
    if (responding !== null) return;
    const id = sol.idsolicitacao;

    // "Rejeitar" fica ao lado de "Aceitar" e encerra o pedido de vez: pergunta antes.
    if (novoStatus === 'rejeitado') {
      const rejeitar = await confirmar({
        titulo: 'Rejeitar este pedido?',
        mensagem: 'O pedido de aluguel é encerrado e não pode ser reaberto.',
        textoConfirmar: 'Rejeitar pedido',
        textoCancelar: 'Voltar',
        tom: 'perigo',
      });
      if (!rejeitar) return;
    }

    setResponding(id);
    setActionError(null);

    if (novoStatus === 'aguardando_pagamento') {
      // Conta restrita (RF052): nem abre o contrato; o servidor também recusa.
      if (contaRestrita) {
        setActionError(MENSAGEM_CONTA_RESTRITA);
        setResponding(null);
        return;
      }
      // Quem pediu ficou restrito depois do pedido: o servidor recusa o aceite.
      // Avisa antes de abrir o contrato, sem dizer o motivo.
      if (!(await pedidoPodeSerAceito(id))) {
        setActionError(MENSAGEM_PEDIDO_NAO_ACEITAVEL);
        setResponding(null);
        return;
      }
      const contaAtual = await buscarMinhaContaRecebedor('mercadopago');
      // Consulta que falhou (rede) não é "não conectada": não pede para
      // conectar quem já está conectado; segue e o servidor recusa o aceite
      // se faltar a conta (aí a janela de conexão abre, em atualizarStatusPedido).
      if (!contaAtual.erro) {
        setMinhaContaMp(contaAtual);
        if (!contaAtual.conectada) {
          if (pedidoNaTela(id)) setOauthPromptSolId(id);
          setResponding(null);
          return;
        }
      }
      // Pedido com contrato (RF049, tem hash): o locador lê e aceita antes de
      // aceitar o pedido. Pedido antigo, sem hash, segue direto como antes.
      if (sol.hash_contrato_visto) {
        const contrato = await lerContrato(id);
        if (!contrato) {
          setResponding(null);
          return;
        }
        if (!contrato.aceite_locador_em) {
          if (pedidoNaTela(id)) {
            setErroContrato(null);
            setContratoAberto({ idsolicitacao: id, contrato, modo: 'aceitar' });
          }
          setResponding(null);
          return;
        }
      }
    }

    await atualizarStatusPedido(id, novoStatus);
    setResponding(null);
  };

  // Contrato aceito pelo locador: grava o aceite e só então aceita o pedido.
  const handleAceitarContrato = async (hash: string) => {
    if (!contratoAberto || enviandoContrato) return;
    const id = contratoAberto.idsolicitacao;
    setEnviandoContrato(true);
    setErroContrato(null);
    const r = await aceitarContrato(id, hash);
    setEnviandoContrato(false);
    if (!r.ok) {
      setErroContrato(r.erro ?? null);
      return;
    }
    setContratoAberto(null);
    setResponding(id);
    await atualizarStatusPedido(id, 'aguardando_pagamento');
    setResponding(null);
  };

  // "Ver contrato" em qualquer cartão de pedido com contrato (com o anexo, se já existe).
  const handleVerContrato = async (id: number) => {
    if (abrindoContrato !== null) return;
    setAbrindoContrato(id);
    setActionError(null);
    const contrato = await lerContrato(id);
    setAbrindoContrato(null);
    if (!contrato || !pedidoNaTela(id)) return;
    setErroContrato(null);
    setContratoAberto({ idsolicitacao: id, contrato, modo: 'ver' });
  };

  const atualizarStatusPedido = async (id: number, novoStatus: 'aguardando_pagamento' | 'rejeitado') => {
    const r = await mudarStatus(id, 'pendente', { status: novoStatus });

    if (r === 'mudou') {
      await avisarAluguelMudou();
    } else if (r !== 'ok') {
      if (r.erro.toLowerCase().includes('conecte sua conta mercado pago')) {
        if (pedidoNaTela(id)) setOauthPromptSolId(id);
      } else {
        setActionError(`Não foi possível atualizar a solicitação: ${r.erro}`);
      }
    } else {
      await load(true);
    }
  };

  // "Pagar" (A14). Na web, a aba do checkout abre no próprio toque e só depois
  // vai para o link (o Safari do iPhone bloqueia em silêncio a aba aberta
  // depois do await; lib/janelaExterna). Cada toque chama o servidor, que
  // confere se o pedido ainda está aguardando pagamento e dentro do prazo. O
  // botão fica travado enquanto o link é gerado.
  const handlePagarMercadoPago = async (sol: Solicitacao, metodoEscolhido: string) => {
    if (pagandoRef.current || payingSolId !== null) return;
    const idsolicitacao = sol.idsolicitacao;
    const nativo = isNativeApp();
    setActionError(null);

    // Antes de qualquer await (no app não reserva nada: lib/janelaExterna).
    const janela = reservarJanela('Abrindo o pagamento no Mercado Pago...');
    pagandoRef.current = true;
    setPayingSolId(idsolicitacao);

    const { data, error, codigo } = await iniciarPagamentoMercadoPago(
      idsolicitacao,
      metodoEscolhido,
      nativo ? 'app' : 'web'
    );
    if (error || !data?.checkout_url) {
      janela.fechar();
      setActionError(error || 'Não foi possível gerar o link de pagamento.');
      if (codigo === 'locador_sem_mp') {
        setLocadorMpPorSol((prev) => ({ ...prev, [idsolicitacao]: false }));
      }
      pagandoRef.current = false;
      setPayingSolId(null);
      return;
    }

    const url = data.checkout_url;
    const abriu = janela.navegar(url);
    setCheckoutGerados((prev) => ({
      ...prev,
      [idsolicitacao]: { url, metodo: metodoEscolhido, status: sol.status, abriu },
    }));
    window.clearTimeout(prazosCheckout.current[idsolicitacao]);
    prazosCheckout.current[idsolicitacao] = window.setTimeout(
      () => esquecerCheckout(idsolicitacao, url),
      LINK_RESERVA_VALE_MS
    );
    if (nativo) {
      // No app o checkout abre no navegador do sistema e volta por deep link ao terminar.
      setActionSuccess('Checkout aberto no navegador. Ao concluir o pagamento, você volta automaticamente para o AlugApp.');
    }
    pagandoRef.current = false;
    setPayingSolId(null);
  };

  const handleCancelar = async (sol: Solicitacao) => {
    if (responding !== null) return;

    const jaPago = sol.status === 'aprovado' || sol.status === 'aguardando_entrega';
    const cancelar = await confirmar(
      jaPago
        ? {
            titulo: 'Cancelar e pedir estorno?',
            mensagem: 'Este aluguel já pode estar pago. O cancelamento pede o estorno oficial no Mercado Pago.',
            textoConfirmar: 'Cancelar e estornar',
            textoCancelar: 'Voltar',
            tom: 'perigo',
          }
        : {
            titulo: 'Cancelar esta solicitação?',
            mensagem: 'O pedido de aluguel é encerrado e não pode ser reaberto.',
            textoConfirmar: 'Cancelar solicitação',
            textoCancelar: 'Voltar',
            tom: 'perigo',
          }
    );
    if (!cancelar) return;

    setResponding(sol.idsolicitacao);
    setActionError(null);
    setActionSuccess(null);

    if (jaPago) {
      const { error: refundErr, codigo } = await solicitarEstornoMercadoPago(sol.idsolicitacao);
      if (!refundErr) {
        await load(true);
        setActionSuccess(
          'Estorno oficial processado no Mercado Pago! O pedido foi cancelado e o comprovante já está disponível no Histórico de Pagamentos.'
        );
        setResponding(null);
        return;
      }
      if (codigo === 'estorno_bloqueado_moderacao' || !refundErr.toLowerCase().includes('nenhum pagamento')) {
        // O estorno que falhou pode ter virado um estorno automático em aberto
        // sem mudar o status do aluguel: relê o Chat e os estornos deste
        // aluguel, para a entrega e o recebimento não começarem.
        await load(true);
        relerReclamacoes(sol.idsolicitacao);
        setActionError(refundErr);
        setResponding(null);
        return;
      }
    }

    const r = await mudarStatus(sol.idsolicitacao, sol.status, { status: 'cancelado' });

    if (r === 'ok') {
      applyStatus(sol.idsolicitacao, 'cancelado');
    } else if (r === 'mudou') {
      await avisarAluguelMudou();
    } else {
      setActionError(`Erro ao cancelar solicitação: ${r.erro}`);
    }
    setResponding(null);
  };

  // Sem foto, quem alugou fica sem comprovante do estado em que devolveu: pergunta
  // antes. Da confirmação até a resposta do banco, a janela não fecha.
  const handleInformarDevolucaoSemFoto = async (id: number) => {
    if (responding !== null || informandoSemFoto) return;
    setInformandoSemFoto(true);
    const semFoto = await confirmar({
      titulo: 'Informar a devolução sem foto?',
      mensagem:
        'Sem a foto, você fica sem comprovante do estado em que devolveu o item. Confirme só se já entregou o item de volta ao locador.',
      textoConfirmar: 'Informar sem foto',
      textoCancelar: 'Voltar',
    });
    if (!semFoto) {
      setInformandoSemFoto(false);
      return;
    }
    setResponding(id);
    setFotoError(null);
    setActionError(null);

    const r = await mudarStatus(id, 'em_andamento', { status: 'aguardando_devolucao' });

    if (r === 'ok') {
      applyStatus(id, 'aguardando_devolucao');
      closeFotoModal();
    } else if (r === 'mudou') {
      closeFotoModal();
      await avisarAluguelMudou();
    } else {
      // Na janela, onde a pessoa está (o aviso da conversa fica atrás dela).
      setFotoError(`Erro ao informar devolução: ${r.erro}`);
    }
    setResponding(null);
    setInformandoSemFoto(false);
  };

  const handleConfirmarDevolucao = async (id: number) => {
    if (responding !== null) return;
    const devolvido = await confirmar({
      titulo: 'Confirmar a devolução?',
      mensagem: 'Confirme só depois de receber o item e conferir que ele está nas condições combinadas. O aluguel será concluído.',
      textoConfirmar: 'Confirmar devolução',
    });
    if (!devolvido) return;
    setResponding(id);
    setActionError(null);

    const r = await mudarStatus(id, 'aguardando_devolucao', { status: 'concluido' });

    if (r === 'ok') {
      applyStatus(id, 'concluido');
    } else if (r === 'mudou') {
      await avisarAluguelMudou();
    } else {
      setActionError(`Erro ao concluir devolução: ${r.erro}`);
    }
    setResponding(null);
  };

  // ── Modal de foto (entrega, recebimento, devolução) ─────────────────────────
  const openFotoModal = (mode: 'antes' | 'recebimento' | 'devolucao', solId: number) => {
    setFotoModalMode(mode);
    setActiveSolForFoto(solId);
    setFotoFile(null);
    setFotoPreview(null);
    setFotoError(null);
    setShowFotoModal(true);
  };

  // Entrega, recebimento e devolução: contrato v2 ou maior usa as provas novas
  // (RF050); pedido sem contrato ou com contrato v1 abre o modal de foto de sempre.
  const abrirRegistroEstado = async (mode: 'antes' | 'recebimento' | 'devolucao', sol: Solicitacao) => {
    const id = sol.idsolicitacao;
    if (abrindoProvas !== null) return;
    if (mode !== 'devolucao' && desistenciaAberta.has(id)) {
      setActionError(MENSAGEM_DESISTENCIA_EM_ABERTO);
      return;
    }
    const resumo = contratos[id];
    if (!sol.hash_contrato_visto || (resumo && !usaProvasNovas(resumo))) {
      openFotoModal(mode, id);
      return;
    }
    let exigeVideo = Boolean(resumo?.exige_video);
    if (!resumo) {
      // Resumo não carregou: lê o contrato antes de escolher (nunca chuta a versão).
      setAbrindoProvas(id);
      setActionError(null);
      const contrato = await lerContrato(id);
      setAbrindoProvas(null);
      if (!contrato || !pedidoNaTela(id)) return;
      if (!usaProvasNovas(contrato)) {
        openFotoModal(mode, id);
        return;
      }
      exigeVideo = Boolean(contrato.exige_video);
    }
    setActionError(null);
    setProvasAbertas({ idsolicitacao: id, momento: MOMENTO_DO_MODO[mode], exigeVideo });
  };

  // Provas do momento registradas: a mesma mudança de status de hoje, sem foto_*_url.
  const concluirProvas = async () => {
    if (!provasAbertas) return;
    const { idsolicitacao: id, momento } = provasAbertas;
    setProvasAbertas(null);
    const transicao = TRANSICAO_DO_MOMENTO[momento as MomentoObrigatorio];
    if (!transicao) return;
    setResponding(id);
    setActionError(null);
    const r = await mudarStatus(id, transicao.de, { status: transicao.para });
    if (r === 'ok') {
      applyStatus(id, transicao.para);
    } else if (r === 'mudou') {
      await avisarAluguelMudou();
    } else {
      setActionError(`${transicao.erro}: ${r.erro}`);
    }
    setResponding(null);
  };

  const closeFotoModal = () => {
    setShowFotoModal(false);
    setFotoFile(null);
    setFotoPreview(null);
    setFotoError(null);
    setActiveSolForFoto(null);
  };

  const handleFotoSelect = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    e.target.value = '';
    const erro = validarImagem(file);
    if (erro) {
      setFotoError(erro);
      return;
    }
    setFotoError(null);
    setFotoFile(file);
    setFotoPreview(URL.createObjectURL(file));
  };

  const handleFotoSubmit = async () => {
    if (!fotoFile || !fotoModalMode || activeSolForFoto === null) return;
    setUploadingFoto(true);
    setFotoError(null);

    const suffix = fotoModalMode;
    const fileName = `rental/${activeSolForFoto}-${suffix}-${Date.now()}`;
    const { error: uploadError } = await supabase.storage.from('items').upload(fileName, fotoFile);
    if (uploadError) {
      setFotoError('Erro ao enviar a foto. Tente novamente.');
      setUploadingFoto(false);
      return;
    }

    const {
      data: { publicUrl },
    } = supabase.storage.from('items').getPublicUrl(fileName);

    const t = TRANSICAO_DA_FOTO[fotoModalMode];
    const r = await mudarStatus(activeSolForFoto, t.de, { [t.campo]: publicUrl, status: t.para });
    if (r === 'ok') {
      applyStatus(activeSolForFoto, t.para, { [t.campo]: publicUrl });
      closeFotoModal();
    } else if (r === 'mudou') {
      closeFotoModal();
      await avisarAluguelMudou();
    } else {
      setFotoError(`${t.erro}: ${r.erro}`);
    }
    setUploadingFoto(false);
  };

  // ── Avaliação pós-aluguel (M11) ─────────────────────────────────────────────
  const handleEnviarAvaliacao = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!reviewSol || !profile?.id || reviewSending) return;
    setReviewSending(true);
    setReviewError(null);

    const avaliadoId = reviewSol.idlocador === profile.id ? reviewSol.idlocatario : reviewSol.idlocador;
    const comentarioLimpo = reviewComentario.trim() ? censurarTexto(reviewComentario.trim()) : null;

    const { error } = await supabase.from('avaliacao').insert({
      idsolicitacao: reviewSol.idsolicitacao,
      idavaliador: profile.id,
      idavaliado: avaliadoId,
      nota: reviewNota,
      comentario: comentarioLimpo,
    });

    if (error) {
      setReviewError(`Não foi possível enviar a avaliação: ${error.message}`);
      setReviewSending(false);
      return;
    }

    setAvaliadasSet((prev) => new Set(prev).add(reviewSol.idsolicitacao));
    setReviewSol(null);
    setReviewComentario('');
    setReviewNota(5);
    setReviewSending(false);
  };

  // ── Enviar mensagem ─────────────────────────────────────────────────────────
  const handleSend = async () => {
    const texto = msgInput.trim();
    if (!texto || !selectedConversa || !profile?.id || sendingMsg) return;

    let destino: DestinoMensagem = destinoDaMensagem(selectedConversa.solicitacoes, selectedConversa.conversas);
    if (!destino) return;

    const textoCensurado = censurarTexto(texto);
    setSendingMsg(true);
    setActionError(null);
    setActionSuccess(null);
    setMsgInput('');

    // O envio é de uma conversa; a pessoa pode trocar de conversa no meio dele.
    const conversaDoEnvio = chaveConversa(selectedConversa);
    const nomeDaConversa = selectedConversa.otherUser?.fullName || 'a outra pessoa';
    const aindaNaConversa = () => chaveConversa(conversaAtualRef.current) === conversaDoEnvio;
    // Falhou: o texto volta para o campo, antes do que a pessoa já digitou
    // depois. Se ela já está em outra conversa (ou na lista), o texto fica
    // guardado e volta quando ela abrir esta conversa de novo; o aviso diz de
    // qual conversa é a mensagem.
    const devolverTexto = (motivo: string) => {
      if (aindaNaConversa()) {
        setMsgInput((atual) => (atual.trim() ? `${texto} ${atual}` : texto));
        setActionError(motivo);
        return;
      }
      if (conversaDoEnvio) {
        const guardado = textosNaoEnviados.current.get(conversaDoEnvio);
        textosNaoEnviados.current.set(conversaDoEnvio, guardado ? `${guardado} ${texto}` : texto);
      }
      setActionError(
        `A mensagem para ${nomeDaConversa} não foi enviada. O texto ficou guardado: abra a conversa com ${nomeDaConversa} para enviar de novo.`
      );
    };
    // O campo não fica desabilitado durante o envio (no celular o teclado fecharia
    // a cada mensagem); se o foco saiu dele por causa do envio, volta.
    const devolverFoco = () => {
      if (!aindaNaConversa()) return;
      const focado = document.activeElement;
      if (!focado || focado === document.body || focado === botaoEnviarRef.current) campoMensagemRef.current?.focus();
    };

    // Primeira mensagem de uma conversa nova: só agora ela é criada no banco (#210).
    let criouConversa = false;
    if (destino.tipo === 'conversa' && ehRascunho(destino.idconversa)) {
      const idRascunho = destino.idconversa;
      const doRascunho = selectedConversa.conversas.find((c) => c.idconversa === idRascunho);
      const aberta = doRascunho
        ? await abrirConversaItem(doRascunho.iditem)
        : ({ ok: false, mensagem: 'Não foi possível abrir a conversa.' } as const);
      if (!aberta.ok) {
        devolverTexto(aberta.mensagem);
        setSendingMsg(false);
        devolverFoco();
        return;
      }
      destino = { tipo: 'conversa', idconversa: aberta.idconversa };
      criouConversa = true;
    }

    const { data: novaMsg, error } =
      destino.tipo === 'aluguel'
        ? await supabase
            .from('mensagem')
            .insert({ idsolicitacao: destino.idsolicitacao, idremetente: profile.id, conteudo: textoCensurado })
            .select('idmensagem, idsolicitacao, idremetente, conteudo, criado_em')
            .single()
        : await supabase
            .from('mensagem_conversa')
            .insert({ idconversa: destino.idconversa, idremetente: profile.id, conteudo: textoCensurado })
            .select('idmensagem, idconversa, idremetente, conteudo, criado_em')
            .single();

    if (!error && destino.tipo === 'conversa') {
      const idconversa = destino.idconversa;
      setComMensagem((prev) => new Set(prev).add(idconversa));
    }

    if (error) {
      devolverTexto(`Erro ao enviar mensagem: ${error.message}`);
    } else if (novaMsg && aindaNaConversa()) {
      // Só na conversa do envio: a de outra pessoa aberta agora não ganha a mensagem.
      setMensagens((prev) => ordenarMensagensCronologicamente([...prev, novaMsg as Mensagem]));
    }
    if (!error && criouConversa) {
      // Traz a conversa real; ela toma o lugar do rascunho na tela.
      await load(true);
      setRascunho(null);
    }
    setSendingMsg(false);
    devolverFoco();
  };

  /* ══════════════════════════════════════════════════════════════════════════
     Canal Direto de Moderação
  ══════════════════════════════════════════════════════════════════════════ */
  if (canalModeracao) {
    return (
      <ModeracaoChat
        canal={canalModeracao}
        onVoltar={() => { setCanalModeracao(null); loadModeracao(); }}
      />
    );
  }

  /* ══════════════════════════════════════════════════════════════════════════
     Tela de detalhe da conversa
  ══════════════════════════════════════════════════════════════════════════ */
  if (selectedConversa) {
    const { otherUser, myRole, solicitacoes: todasSols, conversas: todasConversas } = selectedConversa;
    // Aberto enquanto houver aluguel em andamento ou conversa antes do aluguel aberta.
    const canChat = destinoDaMensagem(todasSols, todasConversas) !== null;
    // Conversa apagada (#199): mostra só o que veio depois.
    const pref = prefs.get(selectedConversa.otherId);
    const convSols = solicitacoesDepoisDeApagar(todasSols, pref);
    const convConversas = conversasDepoisDeApagar(todasConversas, pref);
    const mensagensVisiveis = mensagensDepoisDeApagar(mensagens, pref);
    const papelDoOutro =
      myRole === 'locador' ? (convSols.length > 0 ? 'Locatário' : 'Interessado') : 'Locador';
    const resumoConversa = [
      convSols.length > 0 ? `${convSols.length} ${convSols.length === 1 ? 'aluguel' : 'aluguéis'}` : null,
      convConversas.length > 0 ? `conversa sobre ${convConversas[convConversas.length - 1].item?.nome ?? 'o item'}` : null,
    ]
      .filter(Boolean)
      .join(' · ');

    // z-[60]: a conversa é uma camada própria; sem z-index, a câmera, o contrato,
    // as provas e a reclamação abertos aqui ficavam atrás da barra inferior (z-50).
    return (
      <div className="fixed top-0 left-0 right-0 bottom-16 z-[60] bg-gray-50 flex flex-col">
        <Cabecalho />
        {/* Header */}
        <header className="flex-shrink-0 bg-white border-b border-gray-200 px-4 py-3 flex items-center gap-3">
          <button
            onClick={() => setSelectedConversa(null)}
            aria-label="Voltar"
            className="p-2 hover:bg-gray-100 rounded-full"
          >
            <ArrowLeft className="w-5 h-5 text-gray-700" />
          </button>
          <button
            type="button"
            onClick={() => setPerfilAberto(selectedConversa.otherId)}
            aria-label={`Ver perfil de ${otherUser?.fullName || 'Usuário'}${pref?.silenciada ? ' (conversa silenciada)' : ''}`}
            className="flex items-center gap-3 flex-1 min-w-0 text-left rounded-xl -my-1 py-1 -ml-1 pl-1 hover:bg-gray-50 transition"
          >
            <span className="w-10 h-10 rounded-full bg-blue-100 flex items-center justify-center overflow-hidden flex-shrink-0">
              {otherUser?.avatar_url ? (
                <img src={otherUser.avatar_url} alt="" className="w-full h-full object-cover" />
              ) : (
                <span className="text-blue-600 font-bold text-base">
                  {otherUser?.fullName?.charAt(0) || '?'}
                </span>
              )}
            </span>
            <span className="block flex-1 min-w-0">
              <span className="text-sm font-bold text-gray-900 flex items-center gap-1.5">
                <span className="truncate">{otherUser?.fullName || 'Usuário'}</span>
                {pref?.silenciada && <BellOff className="w-3.5 h-3.5 text-gray-400 flex-shrink-0" aria-label="Conversa silenciada" />}
              </span>
              <span className="block text-xs text-gray-500 truncate">
                {papelDoOutro}{resumoConversa ? ` · ${resumoConversa}` : ''}
              </span>
            </span>
          </button>
          {prefsDisponivel && (
            <div className="relative flex-shrink-0">
              <button
                onClick={() => setMenuConversa((aberto) => !aberto)}
                aria-label="Opções da conversa"
                aria-haspopup="menu"
                aria-expanded={menuConversa}
                className="p-2 hover:bg-gray-100 rounded-full"
              >
                <EllipsisVertical className="w-5 h-5 text-gray-600" />
              </button>
              {menuConversa && (
                <>
                  <div className="fixed inset-0 z-20" onClick={() => setMenuConversa(false)} aria-hidden="true" />
                  <div role="menu" className="absolute right-0 top-full mt-1 z-30 w-64 bg-white rounded-xl shadow-lg border border-gray-100 py-1">
                    <button
                      role="menuitem"
                      onClick={handleSilenciarConversa}
                      className="w-full flex items-center gap-2.5 px-4 py-2.5 text-sm text-gray-700 hover:bg-gray-50 text-left"
                    >
                      {pref?.silenciada ? <Bell className="w-4 h-4 text-gray-500" /> : <BellOff className="w-4 h-4 text-gray-500" />}
                      {pref?.silenciada ? 'Voltar a avisar' : 'Silenciar conversa'}
                    </button>
                    <button
                      role="menuitem"
                      onClick={handleApagarConversa}
                      className="w-full flex items-start gap-2.5 px-4 py-2.5 text-sm text-red-600 hover:bg-red-50 text-left"
                    >
                      <Trash2 className="w-4 h-4 mt-0.5 flex-shrink-0" />
                      <span>
                        Apagar conversa
                        {temAluguelEmAberto(todasSols) && (
                          <span className="block text-[11px] text-gray-500 font-normal">
                            Só depois que o pedido ou o aluguel terminar
                          </span>
                        )}
                      </span>
                    </button>
                  </div>
                </>
              )}
            </div>
          )}
        </header>

        {actionError && (
          <div className="mx-4 mt-3 p-3 rounded-xl bg-red-50 border border-red-200 text-red-700 text-xs font-medium flex items-center justify-between gap-2">
            <span className="flex items-center gap-1.5">
              <AlertTriangle className="w-4 h-4 flex-shrink-0" />
              {actionError}
            </span>
            <button onClick={() => setActionError(null)} className="font-bold text-red-500">
              ✕
            </button>
          </div>
        )}

        {actionSuccess && (
          <div className="mx-4 mt-3 p-3 rounded-xl bg-green-50 border border-green-200 text-green-700 text-xs font-medium flex items-center justify-between gap-2">
            <span className="flex items-center gap-1.5">
              <CheckCircle className="w-4 h-4 flex-shrink-0" />
              {actionSuccess}
            </span>
            <button onClick={() => setActionSuccess(null)} className="font-bold text-green-600">
              ✕
            </button>
          </div>
        )}

        {/* Área de scroll */}
        <div className="flex-1 overflow-y-auto" onScroll={aoRolarConversa}>
          {/* Cards das conversas antes do aluguel e de cada solicitação (mais antigos no topo) */}
          <div className="p-4 space-y-3">
            {convConversas.map((c) => {
              const aberta = conversaAberta(c);
              const nova = ehRascunho(c.idconversa);
              return (
                <div
                  key={`conversa-${c.idconversa}`}
                  className="bg-white rounded-2xl border border-gray-200 shadow-sm px-4 py-3"
                >
                  <div className="flex items-center gap-3">
                    <div className="w-12 h-12 rounded-xl bg-gray-100 flex-shrink-0 overflow-hidden">
                      {c.item?.foto_url && (
                        <img src={c.item.foto_url} alt="Item" className="w-full h-full object-cover" />
                      )}
                    </div>
                    <div className="flex-1 min-w-0">
                      <p className="text-sm font-bold text-gray-900 truncate">{c.item?.nome}</p>
                      <p className="text-xs text-gray-500 mt-0.5">
                        {nova
                          ? 'Conversa antes do aluguel · nova'
                          : `Conversa antes do aluguel · desde ${new Date(c.criado_em).toLocaleDateString('pt-BR')}`}
                      </p>
                    </div>
                    <span
                      className={`text-[10px] font-bold px-2.5 py-1 rounded-full flex-shrink-0 ${
                        aberta ? 'text-blue-700 bg-blue-50' : 'text-gray-500 bg-gray-100'
                      }`}
                    >
                      {aberta ? 'Aberta' : 'Encerrada'}
                    </span>
                  </div>
                  <p className="text-[11px] text-gray-500 mt-2">
                    {nova
                      ? 'Escreva sua dúvida abaixo. A conversa só fica no seu Chat depois que você enviar a primeira mensagem.'
                      : aberta
                      ? myRole === 'locatario'
                        ? 'Tire suas dúvidas aqui. Para alugar, volte ao anúncio e toque em Solicitar.'
                        : 'Pergunta sobre o seu anúncio. Ainda não há pedido de aluguel.'
                      : 'Encerrada depois da devolução do aluguel ou da exclusão do anúncio.'}
                  </p>
                </div>
              );
            })}
            {convSols.map((sol) => {
              const isLocador = myRole === 'locador';
              const isResponding = responding === sol.idsolicitacao;
              const isPaying = payingSolId === sol.idsolicitacao;
              const st = STATUS_ALUGUEL_CONFIG[sol.status] ?? {
                label: sol.status,
                color: 'text-gray-500',
                bg: 'bg-gray-100',
              };
              const isTerminal = STATUS_TERMINAIS.has(sol.status);
              const resumoContrato = contratos[sol.idsolicitacao];
              const provasNovas = usaProvasNovas(resumoContrato);
              const comVideo = provasNovas && Boolean(resumoContrato?.exige_video);
              const abrindoEste = abrindoProvas === sol.idsolicitacao;
              const travadoDesistencia = desistenciaAberta.has(sol.idsolicitacao);

              return (
                <div
                  key={sol.idsolicitacao}
                  className="bg-white rounded-2xl border border-gray-200 shadow-sm overflow-hidden"
                >
                  {/* Cabeçalho do card */}
                  <div className="flex items-center gap-3 px-4 pt-4 pb-3">
                    <div className="w-12 h-12 rounded-xl bg-gray-100 flex-shrink-0 overflow-hidden">
                      {sol.item?.foto_url && (
                        <img
                          src={sol.item.foto_url}
                          alt="Item"
                          className="w-full h-full object-cover"
                        />
                      )}
                    </div>
                    <div className="flex-1 min-w-0">
                      <p className="text-sm font-bold text-gray-900 truncate">{sol.item?.nome}</p>
                      {!sol.eh_moderacao && (
                        <>
                          <p className="text-xs text-gray-500 mt-0.5">
                            {fmtDate(sol.data_inicio_prevista)} → {fmtDate(sol.data_fim_prevista)}
                            {sol.modalidade_entrega && ` · ${ROTULO_MODALIDADE[sol.modalidade_entrega]}`}
                          </p>
                          <p className="text-sm font-bold text-blue-700 mt-0.5">
                            {fmtBRL(sol.valor_total_previsto)}
                          </p>
                          {isLocador && (sol.status === 'pendente' || sol.status === 'aguardando_pagamento') && (() => {
                            // Antes de escolher o meio de pagamento: a maior taxa (pior caso para o locador).
                            const taxaAlugapp = taxaAlugappDasTarifas(tarifas);
                            const { taxaAlugappCentavos, valorLocadorCentavos } = calcularRecebimentoLocador(
                              reaisParaCentavos(sol.valor_total_previsto || 0),
                              taxaAlugapp.bps
                            );
                            return (
                              <p className="text-[11px] text-gray-600 mt-0.5">
                                Você recebe {taxaAlugapp.variaPorMeio ? 'pelo menos ' : ''}<strong className="text-gray-800">{formatarCentavosBRL(valorLocadorCentavos)}</strong>
                                {' '}(taxa do AlugApp de {taxaAlugapp.variaPorMeio ? 'até ' : ''}{formatarPercentualBps(taxaAlugapp.bps)}: {formatarCentavosBRL(taxaAlugappCentavos)})
                              </p>
                            );
                          })()}
                        </>
                      )}
                    </div>
                    <span
                      className={`text-[10px] font-bold px-2.5 py-1 rounded-full flex-shrink-0 ${st.color} ${st.bg}`}
                    >
                      {st.label}
                    </span>
                  </div>

                  {sol.observacoes && (
                    <div className="mx-4 mb-3 p-2.5 bg-gray-50 rounded-xl border border-gray-100 text-xs text-gray-600">
                      <span className="font-semibold text-gray-700">Observações: </span>
                      {sol.observacoes}
                    </div>
                  )}

                  {!sol.eh_moderacao && contratos[sol.idsolicitacao] && (
                    <div className="mx-4 mb-3 p-3 bg-amber-50 rounded-xl border border-amber-200 space-y-2">
                      <p className="text-xs text-amber-900 leading-relaxed">
                        <span className="font-bold">
                          Valor de reposição: {fmtBRL(contratos[sol.idsolicitacao].valor_reposicao_centavos / 100)}
                        </span>{' '}
                        — se o item se perder, não voltar ou quebrar sem conserto, quem alugou paga esse valor ao dono; se tiver conserto, paga o conserto até esse valor.
                      </p>
                      <button
                        type="button"
                        onClick={() => handleVerContrato(sol.idsolicitacao)}
                        disabled={abrindoContrato === sol.idsolicitacao}
                        className="w-full py-2 text-xs font-semibold text-amber-900 bg-white border border-amber-200 hover:bg-amber-100 rounded-xl transition flex items-center justify-center gap-1.5 disabled:opacity-50"
                      >
                        <FileText className="w-3.5 h-3.5" />
                        {abrindoContrato === sol.idsolicitacao ? 'Abrindo...' : 'Ver contrato'}
                      </button>
                    </div>
                  )}

                  {/* Provas (RF050): só em contrato v2 ou maior, depois do pagamento */}
                  {!sol.eh_moderacao && provasNovas && !STATUS_SEM_PROVAS.has(sol.status) && (
                    <div className="mx-4 mb-3 flex gap-2">
                      <button
                        type="button"
                        onClick={() => setListaProvasDe(sol.idsolicitacao)}
                        className="flex-1 py-2 text-xs font-semibold text-blue-700 bg-blue-50 hover:bg-blue-100 border border-blue-100 rounded-xl transition flex items-center justify-center gap-1.5"
                      >
                        <ShieldCheck className="w-3.5 h-3.5" aria-hidden="true" />
                        Ver provas
                      </button>
                      {STATUS_PROVA_EXTRA.has(sol.status) && (
                        <button
                          type="button"
                          onClick={() =>
                            setProvasAbertas({
                              idsolicitacao: sol.idsolicitacao,
                              momento: 'livre',
                              exigeVideo: Boolean(resumoContrato?.exige_video),
                            })
                          }
                          className="flex-1 py-2 text-xs font-semibold text-gray-700 bg-white hover:bg-gray-50 border border-gray-200 rounded-xl transition flex items-center justify-center gap-1.5"
                        >
                          <Camera className="w-3.5 h-3.5" aria-hidden="true" />
                          Registrar prova extra
                        </button>
                      )}
                    </div>
                  )}

                  {!sol.eh_moderacao && <LocalAluguel idSolicitacao={sol.idsolicitacao} status={sol.status} />}

                  {/* Fatos sobre quem pediu (RF054), para o locador decidir o pedido */}
                  {sol.status === 'pendente' && isLocador && !sol.eh_moderacao && (
                    <SeloReputacao
                      idUsuario={sol.idlocatario}
                      titulo={tituloSobre(sol.locatario_user?.fullName)}
                      className="mx-4 mb-3 p-3 bg-gray-50 rounded-xl border border-gray-100"
                    />
                  )}

                  {/* Ações (somente para status não terminais e não-moderação) */}
                  {!isTerminal && !sol.eh_moderacao && (
                    <div className="px-4 pb-4 space-y-2">
                      {/* PENDENTE */}
                      {/* Conta restrita (RF052): o locador não aceita; o pedido de quem alugou fica parado. */}
                      {sol.status === 'pendente' && contaRestrita && (
                        <FaixaContaRestrita
                          restricao={restricao}
                          onAbrirAluguel={abrirAluguel}
                          detalhe={isLocador ? DETALHE_RESTRICAO_LOCADOR : DETALHE_RESTRICAO_LOCATARIO}
                        />
                      )}
                      {sol.status === 'pendente' && isLocador && (
                        <div className="flex gap-2">
                          <button
                            onClick={() => handleResponder(sol, 'rejeitado')}
                            disabled={isResponding}
                            className="flex-1 py-2 text-sm font-semibold text-red-600 bg-red-50 hover:bg-red-100 rounded-xl transition disabled:opacity-50"
                          >
                            {isResponding ? '...' : 'Rejeitar'}
                          </button>
                          <button
                            onClick={() => handleResponder(sol, 'aguardando_pagamento')}
                            disabled={isResponding || contaRestrita}
                            title={contaRestrita ? MENSAGEM_CONTA_RESTRITA : undefined}
                            className="flex-1 py-2 text-sm font-semibold text-white bg-blue-600 hover:bg-blue-700 rounded-xl transition disabled:opacity-50"
                          >
                            {isResponding ? '...' : 'Aceitar'}
                          </button>
                        </div>
                      )}
                      {sol.status === 'pendente' && !isLocador && (
                        <div className="space-y-2">
                          <p className="text-xs text-yellow-600 font-medium text-center bg-yellow-50 py-1.5 rounded-lg flex items-center justify-center gap-1">
                            <Clock className="w-3.5 h-3.5" /> Aguardando resposta do locador...
                          </p>
                          <button
                            onClick={() => handleCancelar(sol)}
                            disabled={isResponding}
                            className="w-full py-1.5 text-xs font-semibold text-gray-500 bg-gray-100 hover:bg-gray-200 rounded-xl transition disabled:opacity-50"
                          >
                            {isResponding ? 'Cancelando...' : 'Cancelar Solicitação'}
                          </button>
                        </div>
                      )}

                      {/* AGUARDANDO PAGAMENTO */}
                      {sol.status === 'aguardando_pagamento' && isLocador && (
                        <div className="space-y-2">
                          {minhaContaMp && !minhaContaMp.conectada && (
                            <div className="bg-red-50 border border-red-200 rounded-xl p-3 space-y-2">
                              <p className="text-xs text-red-800 font-medium">
                                Conecte sua conta do Mercado Pago para receber este aluguel diretamente. A taxa do AlugApp ({taxaAlugappDasTarifas(tarifas).variaPorMeio ? 'até ' : ''}{formatarPercentualBps(taxaAlugappDasTarifas(tarifas).bps)}) é descontada do valor que você recebe.
                              </p>
                              <button
                                type="button"
                                onClick={() => handleConectarMercadoPago(sol.idsolicitacao)}
                                disabled={oauthLoading}
                                className="w-full py-2 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 rounded-lg transition disabled:opacity-50"
                              >
                                {oauthLoading ? 'Redirecionando...' : 'Conectar Mercado Pago para liberar pagamento'}
                              </button>
                            </div>
                          )}
                          <p className="text-xs text-amber-700 font-medium bg-amber-50 py-2 px-3 rounded-lg flex items-center gap-1.5">
                            <Clock className="w-3.5 h-3.5 flex-shrink-0" />
                            Aceito! Aguardando o locatário efetuar o pagamento via Mercado Pago
                            {sol.pagamento_expira_em
                              ? ` (até ${new Date(sol.pagamento_expira_em).toLocaleString('pt-BR')})`
                              : '.'}
                          </p>
                          <button
                            onClick={() => handleCancelar(sol)}
                            disabled={isResponding}
                            className="w-full py-1.5 text-xs font-semibold text-gray-500 bg-gray-100 hover:bg-gray-200 rounded-xl transition disabled:opacity-50"
                          >
                            {isResponding ? 'Cancelando...' : 'Cancelar Solicitação'}
                          </button>
                        </div>
                      )}
                      {sol.status === 'aguardando_pagamento' && !isLocador && (() => {
                        const baseCents = reaisParaCentavos(sol.valor_total_previsto || 0);
                        const opcoes = calcularOpcoesPagamento(baseCents, tarifas, {
                          permiteParcelamento: Boolean(sol.item?.permite_parcelamento),
                          maxParcelas: Number(sol.item?.max_parcelas ?? 1),
                        });
                        const metodoSelecionado =
                          selectedMetodos[sol.idsolicitacao] ?? opcoes[0]?.metodo ?? 'pix';
                        const opcaoAtiva =
                          opcoes.find((o) => o.metodo === metodoSelecionado) ?? opcoes[0];
                        const locadorPronto = locadorMpPorSol[sol.idsolicitacao] !== false;
                        // Checkout gerado agora há pouco para este meio, com o pedido no mesmo status.
                        const gerado = checkoutGerados[sol.idsolicitacao];
                        const linkDoMeio =
                          gerado && gerado.status === sol.status && gerado.metodo === metodoSelecionado ? gerado : null;
                        const abaBloqueada = Boolean(linkDoMeio && !linkDoMeio.abriu);

                        return (
                          <div className="space-y-2.5">
                            <p className="text-xs text-amber-700 font-medium bg-amber-50 py-2 px-3 rounded-lg">
                              Pedido aceito! Escolha como prefere pagar pelo Mercado Pago
                              {sol.pagamento_expira_em
                                ? ` (prazo: ${new Date(sol.pagamento_expira_em).toLocaleString('pt-BR')})`
                                : '.'}
                            </p>

                            {!locadorPronto && (
                              <p className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-2">
                                O locador ainda precisa concluir a conexão da conta de recebimento (Mercado Pago) para liberar este pagamento.
                              </p>
                            )}

                            {opcoes.length > 0 && (
                              <div className="space-y-1.5">
                                {opcoes.map((op) => {
                                  const ativo = op.metodo === metodoSelecionado;
                                  return (
                                    <button
                                      key={op.metodo}
                                      type="button"
                                      onClick={() =>
                                        setSelectedMetodos((prev) => ({
                                          ...prev,
                                          [sol.idsolicitacao]: op.metodo,
                                        }))
                                      }
                                      // Enquanto o link é gerado, o meio não muda (o link é do meio escolhido no toque).
                                      disabled={isPaying}
                                      className={`w-full text-left border rounded-xl p-2.5 transition flex items-center justify-between gap-2 disabled:opacity-60 ${
                                        ativo
                                          ? 'border-blue-600 bg-blue-50/70'
                                          : 'border-gray-200 bg-white hover:border-gray-300'
                                      }`}
                                    >
                                      <div className="min-w-0">
                                        <p className="text-xs font-bold text-gray-900">{op.rotulo}</p>
                                        <p className="text-[11px] text-gray-500">
                                          Tarifa do {op.rotulo}: {formatarPercentualBps(op.aliquotaGatewayBps)}
                                          {op.detalheParcelamento ? ` · ${op.detalheParcelamento}` : ''}
                                        </p>
                                      </div>
                                      <span className="text-xs font-bold text-blue-700 whitespace-nowrap">
                                        {formatarCentavosBRL(op.valorTotalCentavos)}
                                      </span>
                                    </button>
                                  );
                                })}

                                {opcaoAtiva && (
                                  <div className="bg-gray-50 border border-gray-200 rounded-xl p-2.5 text-[11px] text-gray-600 space-y-1">
                                    <div className="flex justify-between">
                                      <span>Valor do aluguel</span>
                                      <span>{formatarCentavosBRL(opcaoAtiva.valorAnuncioCentavos)}</span>
                                    </div>
                                    <div className="flex justify-between">
                                      <span>Tarifa do {opcaoAtiva.rotulo} ({formatarPercentualBps(opcaoAtiva.aliquotaGatewayBps)})</span>
                                      <span>{formatarCentavosBRL(opcaoAtiva.taxaGatewayEstimadaCentavos)}</span>
                                    </div>
                                    <div className="flex justify-between pt-1 border-t border-gray-200 font-bold text-gray-900 text-xs">
                                      <span>Total</span>
                                      <span>{formatarCentavosBRL(opcaoAtiva.valorTotalCentavos)}</span>
                                    </div>
                                  </div>
                                )}
                              </div>
                            )}

                            {abaBloqueada && linkDoMeio ? (
                              // O navegador bloqueou a aba aberta pelo app: o link gerado vira o
                              // botão principal (o toque no link abre direto, sem bloqueio).
                              <>
                                <p role="status" className="text-xs text-blue-800 bg-blue-50 border border-blue-200 rounded-lg px-3 py-2">
                                  O navegador não abriu o pagamento sozinho. Toque no botão abaixo para abrir.
                                </p>
                                <a
                                  href={linkDoMeio.url}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="w-full py-2.5 text-sm font-semibold text-white bg-blue-600 hover:bg-blue-700 rounded-xl transition flex items-center justify-center gap-2"
                                >
                                  <ExternalLink className="w-4 h-4" aria-hidden="true" />
                                  {opcaoAtiva ? `Abrir o pagamento (${opcaoAtiva.rotulo})` : 'Abrir o pagamento'}
                                </a>
                              </>
                            ) : (
                              <button
                                onClick={() => handlePagarMercadoPago(sol, metodoSelecionado)}
                                disabled={isPaying || isResponding || !locadorPronto}
                                className="w-full py-2.5 text-sm font-semibold text-white bg-blue-600 hover:bg-blue-700 rounded-xl transition flex items-center justify-center gap-2 disabled:opacity-50"
                              >
                                <CreditCard className="w-4 h-4" />
                                {isPaying
                                  ? 'Gerando checkout...'
                                  : opcaoAtiva
                                    ? `Pagar ${formatarCentavosBRL(opcaoAtiva.valorTotalCentavos)} (${opcaoAtiva.rotulo})`
                                    : 'Pagar com Mercado Pago'}
                              </button>
                            )}
                            {linkDoMeio && !abaBloqueada && (
                              // No PWA instalado a aba pode não chegar ao checkout sem dar sinal.
                              <a
                                href={linkDoMeio.url}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="w-full py-1.5 text-[11px] font-semibold text-blue-700 underline hover:text-blue-800 flex items-center justify-center gap-1"
                              >
                                <ExternalLink className="w-3 h-3" aria-hidden="true" />
                                Se o pagamento não abriu, toque aqui
                              </a>
                            )}
                            <button
                              onClick={() => handleCancelar(sol)}
                              disabled={isResponding}
                              className="w-full py-1.5 text-xs font-semibold text-gray-500 bg-gray-100 hover:bg-gray-200 rounded-xl transition disabled:opacity-50"
                            >
                              {isResponding ? 'Cancelando...' : 'Cancelar Pedido'}
                            </button>
                          </div>
                        );
                      })()}

                      {/* APROVADO (Pago) */}
                      {sol.status === 'aprovado' && isLocador && (
                        <div className="space-y-2">
                          <p className="text-xs text-blue-700 font-medium bg-blue-50 py-2 px-3 rounded-lg flex items-center gap-1.5">
                            <CheckCircle className="w-3.5 h-3.5 flex-shrink-0" />
                            {provasNovas
                              ? `Pagamento confirmado! Antes da entrega, registre o estado do item com a câmera do app (foto${comVideo ? ' e vídeo' : ''}).`
                              : 'Pagamento confirmado! Registre o estado atual do item antes da entrega.'}
                          </p>
                          {travadoDesistencia && (
                            <p role="status" className="text-xs text-orange-800 bg-orange-50 py-2 px-3 rounded-lg">
                              {MENSAGEM_DESISTENCIA_EM_ABERTO}
                            </p>
                          )}
                          <button
                            onClick={() => abrirRegistroEstado('antes', sol)}
                            disabled={abrindoEste || travadoDesistencia}
                            className="w-full py-2.5 text-sm font-semibold text-white bg-blue-600 hover:bg-blue-700 rounded-xl transition flex items-center justify-center gap-2 disabled:opacity-50"
                          >
                            <Camera className="w-4 h-4" />{' '}
                            {abrindoEste ? 'Abrindo...' : provasNovas ? 'Registrar provas da entrega' : 'Fotografar Estado do Item'}
                          </button>
                          <button
                            onClick={() => handleCancelar(sol)}
                            disabled={isResponding}
                            className="w-full py-1.5 text-xs font-semibold text-red-600 bg-red-50 hover:bg-red-100 rounded-xl transition disabled:opacity-50 flex items-center justify-center gap-1"
                          >
                            <XCircle className="w-3.5 h-3.5" />
                            {isResponding ? 'Processando...' : 'Cancelar e Estornar'}
                          </button>
                        </div>
                      )}
                      {sol.status === 'aprovado' && !isLocador && (
                        <div className="space-y-2">
                          <p className="text-xs text-green-700 font-medium flex items-center justify-center gap-1.5 bg-green-50 py-2 px-3 rounded-lg">
                            <CheckCircle className="w-4 h-4" /> Aprovado e pago! Aguardando o locador registrar o estado do item.
                          </p>
                          <button
                            onClick={() => handleCancelar(sol)}
                            disabled={isResponding}
                            className="w-full py-1.5 text-xs font-semibold text-red-600 bg-red-50 hover:bg-red-100 rounded-xl transition disabled:opacity-50"
                          >
                            {isResponding ? 'Processando...' : 'Cancelar e Solicitar Estorno'}
                          </button>
                        </div>
                      )}

                      {/* AGUARDANDO ENTREGA */}
                      {sol.status === 'aguardando_entrega' && isLocador && (
                        <div className="space-y-2">
                          {sol.foto_antes_url && (
                            <div>
                              <p className="text-xs text-gray-500 mb-1.5 font-medium">Estado registrado:</p>
                              <img
                                src={sol.foto_antes_url}
                                alt="Estado antes"
                                className="w-full h-36 object-cover rounded-xl"
                              />
                            </div>
                          )}
                          <p className="text-xs text-yellow-700 font-medium bg-yellow-50 py-2 px-3 rounded-lg flex items-center gap-1.5">
                            <Clock className="w-3.5 h-3.5 flex-shrink-0" /> Aguardando o locatário confirmar o recebimento.
                          </p>
                          <button
                            onClick={() => handleCancelar(sol)}
                            disabled={isResponding}
                            className="w-full py-1.5 text-xs font-semibold text-red-600 bg-red-50 hover:bg-red-100 rounded-xl transition disabled:opacity-50"
                          >
                            {isResponding ? 'Processando...' : 'Cancelar e Estornar'}
                          </button>
                        </div>
                      )}
                      {sol.status === 'aguardando_entrega' && !isLocador && (
                        <div className="space-y-2">
                          {sol.foto_antes_url && (
                            <div>
                              <p className="text-xs text-gray-500 mb-1.5 font-medium">Estado antes da entrega:</p>
                              <img
                                src={sol.foto_antes_url}
                                alt="Estado antes"
                                className="w-full h-36 object-cover rounded-xl"
                              />
                            </div>
                          )}
                          <p className="text-xs text-blue-700 font-medium bg-blue-50 py-2 px-3 rounded-lg">
                            {provasNovas
                              ? `O locador registrou o estado do item. Ao receber, confirme o recebimento registrando o estado do item com a câmera do app (foto${comVideo ? ' e vídeo' : ''}).`
                              : 'O locador preparou o item. Confirme o recebimento com uma foto.'}
                          </p>
                          {travadoDesistencia && (
                            <p role="status" className="text-xs text-orange-800 bg-orange-50 py-2 px-3 rounded-lg">
                              {MENSAGEM_DESISTENCIA_EM_ABERTO}
                            </p>
                          )}
                          <button
                            onClick={() => abrirRegistroEstado('recebimento', sol)}
                            disabled={abrindoEste || travadoDesistencia}
                            className="w-full py-2.5 text-sm font-semibold text-white bg-blue-600 hover:bg-blue-700 rounded-xl transition flex items-center justify-center gap-2 disabled:opacity-50"
                          >
                            <Camera className="w-4 h-4" /> {abrindoEste ? 'Abrindo...' : 'Confirmar Recebimento'}
                          </button>
                          <p className="text-xs text-gray-500 text-center">
                            Se o item não for entregue, peça ao locador para cancelar. Nesta etapa o
                            estorno é feito pelo locador.
                          </p>
                        </div>
                      )}

                      {/* EM ANDAMENTO */}
                      {sol.status === 'em_andamento' && isLocador && (
                        <div className="space-y-2">
                          {sol.foto_antes_url && (
                            <div>
                              <p className="text-xs text-gray-500 mb-1.5 font-medium">Estado antes da entrega:</p>
                              <img
                                src={sol.foto_antes_url}
                                alt="Estado antes"
                                className="w-full h-28 object-cover rounded-xl"
                              />
                            </div>
                          )}
                          {sol.foto_recebimento_url && (
                            <div>
                              <p className="text-xs text-gray-500 mb-1.5 font-medium">Confirmação do locatário:</p>
                              <img
                                src={sol.foto_recebimento_url}
                                alt="Confirmação"
                                className="w-full h-28 object-cover rounded-xl"
                              />
                            </div>
                          )}
                          <p className="text-xs text-indigo-700 font-medium bg-indigo-50 py-2 px-3 rounded-lg">
                            Item em uso. Devolução prevista para {fmtDate(sol.data_fim_prevista)}.
                          </p>
                        </div>
                      )}
                      {sol.status === 'em_andamento' && !isLocador && (
                        <div className="space-y-2">
                          {sol.foto_antes_url && (
                            <div>
                              <p className="text-xs text-gray-500 mb-1.5 font-medium">Estado antes da entrega:</p>
                              <img
                                src={sol.foto_antes_url}
                                alt="Estado antes"
                                className="w-full h-28 object-cover rounded-xl"
                              />
                            </div>
                          )}
                          <p className="text-xs text-indigo-700 font-medium bg-indigo-50 py-2 px-3 rounded-lg">
                            Item em uso. Devolução prevista para {fmtDate(sol.data_fim_prevista)}.
                          </p>
                          <button
                            onClick={() => abrirRegistroEstado('devolucao', sol)}
                            disabled={isResponding || abrindoEste}
                            className="w-full py-2.5 text-sm font-semibold text-white bg-green-600 hover:bg-green-700 rounded-xl transition disabled:opacity-50 flex items-center justify-center gap-2"
                          >
                            {abrindoEste ? 'Abrindo...' : '↩ Informar Devolução'}
                          </button>
                        </div>
                      )}

                      {/* AGUARDANDO DEVOLUÇÃO (M5) */}
                      {sol.status === 'aguardando_devolucao' && isLocador && (
                        <div className="space-y-2">
                          {sol.foto_devolucao_url && (
                            <div>
                              <p className="text-xs text-gray-500 mb-1.5 font-medium">Foto da devolução enviada:</p>
                              <img
                                src={sol.foto_devolucao_url}
                                alt="Devolução"
                                className="w-full h-28 object-cover rounded-xl"
                              />
                            </div>
                          )}
                          <p className="text-xs text-purple-700 font-medium bg-purple-50 py-2 px-3 rounded-lg">
                            O locatário informou a devolução. Confira o estado do item e confirme para concluir.
                          </p>
                          <button
                            onClick={() => handleConfirmarDevolucao(sol.idsolicitacao)}
                            disabled={isResponding}
                            className="w-full py-2.5 text-sm font-semibold text-white bg-green-600 hover:bg-green-700 rounded-xl transition disabled:opacity-50 flex items-center justify-center gap-2"
                          >
                            <CheckCircle className="w-4 h-4" />
                            {isResponding ? 'Concluindo...' : 'Confirmar Devolução e Concluir'}
                          </button>
                        </div>
                      )}
                      {sol.status === 'aguardando_devolucao' && !isLocador && (
                        <div className="space-y-2">
                          {sol.foto_devolucao_url && (
                            <div>
                              <p className="text-xs text-gray-500 mb-1.5 font-medium">Foto enviada na devolução:</p>
                              <img
                                src={sol.foto_devolucao_url}
                                alt="Devolução"
                                className="w-full h-28 object-cover rounded-xl"
                              />
                            </div>
                          )}
                          <p className="text-xs text-purple-700 font-medium bg-purple-50 py-2 px-3 rounded-lg flex items-center justify-center gap-1.5">
                            <Clock className="w-3.5 h-3.5" /> Devolução informada! Aguardando vistoria e confirmação do locador.
                          </p>
                        </div>
                      )}
                    </div>
                  )}

                  {/* Reclamação (RF051, contrato v3 ou maior) e estornos automáticos */}
                  {!sol.eh_moderacao && profile?.id && (
                    <ReclamacoesDoAluguel
                      aluguel={sol}
                      meuId={profile.id}
                      onAtualizarAluguel={() => load(true)}
                      onDesistenciaEmAberto={(aberta) => marcarDesistencia(sol.idsolicitacao, aberta)}
                      refreshKey={releituras[sol.idsolicitacao] ?? 0}
                      versaoContrato={contratos[sol.idsolicitacao]?.versao_numero ?? null}
                      onRecarregar={relerRestricao}
                    />
                  )}

                  {/* Avaliação pós-aluguel (M11) */}
                  {sol.status === 'concluido' && !sol.eh_moderacao && (
                    <div className="px-4 pb-4">
                      {avaliadasSet.has(sol.idsolicitacao) ? (
                        <p className="text-xs text-green-700 font-medium bg-green-50 py-2 px-3 rounded-lg flex items-center justify-center gap-1.5">
                          <CheckCircle className="w-3.5 h-3.5" /> Avaliação enviada!
                        </p>
                      ) : (
                        <button
                          onClick={() => {
                            setReviewSol(sol);
                            setReviewNota(5);
                            setReviewComentario('');
                            setReviewError(null);
                          }}
                          className="w-full py-2 text-xs font-semibold text-amber-700 bg-amber-50 hover:bg-amber-100 border border-amber-200 rounded-xl transition flex items-center justify-center gap-1.5"
                        >
                          <Star className="w-3.5 h-3.5 fill-amber-400 text-amber-500" />
                          Avaliar {isLocador ? 'Locatário' : 'Locador'}
                        </button>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>

          {/* Separador de mensagens */}
          <div className="flex items-center px-4 py-1 gap-2">
            <div className="flex-1 h-px bg-gray-200" />
            <span className="text-[10px] text-gray-400 font-medium tracking-wide uppercase">
              mensagens
            </span>
            <div className="flex-1 h-px bg-gray-200" />
          </div>

          {/* Balões de mensagens hierarquizados por dia e horário de envio */}
          <div className="px-4 py-3 space-y-3">
            {pref?.apagada_em && (
              <p className="text-center text-[11px] text-gray-400">
                Você apagou esta conversa em {new Date(pref.apagada_em).toLocaleDateString('pt-BR')}. O que veio antes não aparece mais aqui.
              </p>
            )}
            {mensagensVisiveis.length === 0 && (
              <p className="text-center text-xs text-gray-400 py-4">
                {canChat ? 'Nenhuma mensagem ainda. Diga olá!' : 'Sem mensagens nesta conversa.'}
              </p>
            )}
            {(() => {
              const gruposDia = agruparMensagensPorDia(mensagensVisiveis);
              // Cada mensagem pertence a um aluguel (s<id>) ou a uma conversa antes do aluguel (c<id>).
              const vinculoDe = (m: Mensagem) =>
                m.idconversa != null ? `c${m.idconversa}` : `s${m.idsolicitacao}`;
              const itemPorVinculo = new Map<string, string>([
                ...convSols.map((s): [string, string] => [
                  `s${s.idsolicitacao}`,
                  s.item?.nome || `Solicitação #${s.idsolicitacao}`,
                ]),
                ...convConversas.map((c): [string, string] => [
                  `c${c.idconversa}`,
                  `${c.item?.nome || 'Item'} · antes do aluguel`,
                ]),
              ]);
              const mostrarVinculoItem = convSols.length + convConversas.length > 1;
              let ultimoRemetente: number | null = null;
              let ultimoVinculo: string | null = null;

              return gruposDia.map((grupo) => (
                <div key={grupo.diaKey} className="space-y-2">
                  <div className="flex justify-center py-1">
                    <span className="text-[11px] font-semibold text-gray-500 bg-gray-200/70 px-3 py-0.5 rounded-full">
                      {grupo.diaLabel}
                    </span>
                  </div>

                  {grupo.mensagens.map((msg) => {
                    const isOwn = msg.idremetente === profile?.id;
                    const vinculo = vinculoDe(msg);
                    const mudouRemetente = ultimoRemetente !== msg.idremetente;
                    const mudouSolicitacao = mostrarVinculoItem && ultimoVinculo !== vinculo;
                    ultimoRemetente = msg.idremetente;
                    ultimoVinculo = vinculo;

                    const remetenteNome = isOwn ? 'Você' : otherUser?.fullName || 'Usuário';
                    const itemVinculado = itemPorVinculo.get(vinculo);
                    const enviadoLabel = formatarDataHoraEnvio(msg.criado_em);
                    const enviadoTooltip = formatarDataHoraCompleta(msg.criado_em);

                    return (
                      <div key={chaveMensagem(msg)} className={`flex flex-col ${isOwn ? 'items-end' : 'items-start'}`}>
                        {(mudouRemetente || mudouSolicitacao) && (
                          <div className="flex items-center gap-1.5 mb-1 px-1 text-[11px] text-gray-500">
                            <span className="font-semibold">{remetenteNome}</span>
                            {mostrarVinculoItem && itemVinculado && (
                              <span className="text-[10px] bg-gray-200/80 text-gray-600 px-2 py-0.5 rounded-full truncate max-w-[180px]">
                                {itemVinculado}
                              </span>
                            )}
                          </div>
                        )}
                        <div
                          className={`max-w-[78%] px-3.5 py-2 rounded-2xl shadow-sm ${
                            isOwn
                              ? 'bg-blue-600 text-white rounded-br-sm'
                              : 'bg-white text-gray-800 border border-gray-200 rounded-bl-sm'
                          }`}
                        >
                          <p className="text-sm leading-snug break-words">{msg.conteudo}</p>
                          <p
                            title={enviadoTooltip}
                            className={`text-[10px] mt-1 text-right ${isOwn ? 'text-blue-200' : 'text-gray-400'}`}
                          >
                            Enviada {enviadoLabel}
                          </p>
                        </div>
                      </div>
                    );
                  })}
                </div>
              ));
            })()}
            <div ref={messagesEndRef} />
          </div>
        </div>

        {/* Barra de input */}
        <div className="flex-shrink-0 bg-white border-t border-gray-200 px-3 py-2.5 flex gap-2 items-center">
          {/* Durante o envio só o botão trava: o campo desabilitado perderia o foco e o teclado do celular fecharia. */}
          <input maxLength={LIMITES_TEXTO.mensagemChat}
            ref={campoMensagemRef}
            type="text"
            placeholder={
              canChat
                ? 'Digite uma mensagem...'
                : convConversas.length > 0
                ? 'Conversa encerrada'
                : 'Sem aluguel ativo'
            }
            disabled={!canChat}
            value={msgInput}
            onChange={(e) => setMsgInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                handleSend();
              }
            }}
            className="flex-1 bg-gray-100 rounded-full px-4 py-2 text-sm focus:outline-none disabled:opacity-40 focus:ring-2 focus:ring-blue-400"
          />
          <button
            ref={botaoEnviarRef}
            onClick={handleSend}
            // Tocar no botão não tira o foco do campo (o teclado continua aberto).
            onMouseDown={(e) => e.preventDefault()}
            aria-label="Enviar mensagem"
            disabled={!canChat || !msgInput.trim() || sendingMsg}
            className="w-10 h-10 bg-blue-600 rounded-full flex items-center justify-center text-white disabled:opacity-40 transition hover:bg-blue-700 flex-shrink-0"
          >
            <Send className="w-4 h-4" />
          </button>
        </div>

        {/* Modal de upload de foto */}
        {showFotoModal && (() => {
          // Enviando a foto ou informando sem foto: nada fecha a janela até a resposta.
          const fotoOcupada = uploadingFoto || informandoSemFoto;
          return (
            <JanelaSobreposta
              titulo={
                fotoModalMode === 'antes'
                  ? 'Estado do Item'
                  : fotoModalMode === 'recebimento'
                  ? 'Confirmar Recebimento'
                  : 'Registrar Devolução'
              }
              aoFechar={closeFotoModal}
              podeFechar={!fotoOcupada}
              rodape={
                <div className="flex flex-col gap-2">
                  <div className="flex gap-3">
                    <button
                      type="button"
                      onClick={closeFotoModal}
                      disabled={fotoOcupada}
                      className="flex-1 py-3 border border-gray-200 rounded-xl text-gray-700 font-medium disabled:opacity-50"
                    >
                      Cancelar
                    </button>
                    <button
                      type="button"
                      onClick={handleFotoSubmit}
                      disabled={!fotoFile || fotoOcupada}
                      className="flex-1 py-3 bg-blue-600 text-white rounded-xl font-semibold disabled:opacity-50 transition"
                    >
                      {uploadingFoto ? 'Enviando...' : 'Confirmar com Foto'}
                    </button>
                  </div>
                  {fotoModalMode === 'devolucao' && activeSolForFoto !== null && !fotoFile && (
                    <button
                      type="button"
                      onClick={() => handleInformarDevolucaoSemFoto(activeSolForFoto)}
                      disabled={responding !== null || fotoOcupada}
                      className="w-full py-2.5 text-xs font-semibold text-gray-600 bg-gray-100 hover:bg-gray-200 rounded-xl transition disabled:opacity-50"
                    >
                      {informandoSemFoto && responding !== null ? 'Informando...' : 'Informar Devolução sem Foto'}
                    </button>
                  )}
                </div>
              }
            >
              <p className="text-sm text-gray-500 mb-4">
                {fotoModalMode === 'antes'
                  ? 'Fotografe o item para registrar seu estado antes da entrega.'
                  : fotoModalMode === 'recebimento'
                  ? 'Fotografe o item recebido para confirmar a entrega.'
                  : 'Envie uma foto do item devolvido (recomendado como comprovante) ou informe a devolução diretamente.'}
              </p>
              {fotoPreview ? (
                <div className="relative mb-2">
                  <img src={fotoPreview} alt="Preview" className="w-full h-52 object-cover rounded-xl" />
                  <button
                    type="button"
                    onClick={() => {
                      setFotoFile(null);
                      setFotoPreview(null);
                    }}
                    disabled={fotoOcupada}
                    aria-label="Remover a foto"
                    className="absolute top-2 right-2 bg-red-500 text-white rounded-full w-9 h-9 flex items-center justify-center text-sm font-bold shadow disabled:opacity-50"
                  >
                    ✕
                  </button>
                </div>
              ) : (
                <label className="flex w-full h-44 border-2 border-dashed border-gray-200 rounded-xl flex-col items-center justify-center cursor-pointer hover:border-blue-400 mb-2 transition">
                  <input
                    type="file"
                    accept="image/*"
                    capture="environment"
                    className="hidden"
                    onChange={handleFotoSelect}
                  />
                  <Camera className="w-10 h-10 text-gray-300 mb-2" />
                  <span className="text-sm text-gray-400">Toque para tirar ou escolher foto</span>
                </label>
              )}
              {fotoError && (
                <p role="alert" className="text-xs text-red-600 mt-2 text-center">
                  {fotoError}
                </p>
              )}
            </JanelaSobreposta>
          );
        })()}

        {/* Modal de Avaliação pós-aluguel (M11) */}
        {reviewSol && (
          <JanelaSobreposta
            titulo="Avaliar Experiência"
            aoFechar={() => setReviewSol(null)}
            podeFechar={!reviewSending}
            rodape={
              <div className="flex gap-3">
                <button
                  type="button"
                  onClick={() => setReviewSol(null)}
                  disabled={reviewSending}
                  className="flex-1 py-2.5 border border-gray-200 rounded-xl text-gray-700 font-medium text-sm disabled:opacity-50"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  form="chat-form-avaliacao"
                  disabled={reviewSending}
                  className="flex-1 py-2.5 bg-blue-600 text-white rounded-xl font-semibold text-sm hover:bg-blue-700 transition disabled:opacity-50"
                >
                  {reviewSending ? 'Enviando...' : 'Enviar Avaliação'}
                </button>
              </div>
            }
          >
            <form id="chat-form-avaliacao" onSubmit={handleEnviarAvaliacao} className="space-y-4">
              <p className="text-xs text-gray-500">
                Item: <strong>{reviewSol.item?.nome}</strong>
              </p>

              <div className="flex items-center justify-center gap-2 py-2">
                {[1, 2, 3, 4, 5].map((n) => (
                  <button
                    key={n}
                    type="button"
                    onClick={() => setReviewNota(n)}
                    aria-label={`Nota ${n} de 5`}
                    aria-pressed={n === reviewNota}
                    className="p-1 transition transform hover:scale-110"
                  >
                    <Star
                      className={`w-8 h-8 ${
                        n <= reviewNota ? 'text-yellow-400 fill-yellow-400' : 'text-gray-300'
                      }`}
                    />
                  </button>
                ))}
              </div>

              <div>
                <label htmlFor="chat-avaliacao-comentario" className="text-xs font-semibold text-gray-600 block mb-1">
                  Comentário (opcional)
                </label>
                <textarea
                  id="chat-avaliacao-comentario"
                  value={reviewComentario}
                  onChange={(e) => setReviewComentario(e.target.value)}
                  placeholder="Conte como foi o atendimento e o estado do item..."
                  maxLength={LIMITES_TEXTO.comentarioAvaliacao}
                  className="w-full border border-gray-200 rounded-xl p-3 text-sm min-h-24 focus:outline-none focus:ring-2 focus:ring-blue-500"
                />
              </div>

              {reviewError && (
                <p role="alert" className="text-xs text-red-600 text-center">
                  {reviewError}
                </p>
              )}
            </form>
          </JanelaSobreposta>
        )}

        {/* Janela da conexão com o Mercado Pago ao aceitar aluguel */}
        {oauthPromptSolId !== null && (
          <JanelaSobreposta
            titulo="Conecte seu Mercado Pago"
            icone={<CreditCard className="w-5 h-5 text-blue-600 flex-shrink-0" aria-hidden="true" />}
            aoFechar={() => setOauthPromptSolId(null)}
            podeFechar={!oauthLoading}
            rodape={
              <div className="flex gap-3">
                <button
                  type="button"
                  onClick={() => setOauthPromptSolId(null)}
                  disabled={oauthLoading}
                  className="flex-1 py-2.5 border border-gray-200 rounded-xl text-gray-700 font-medium text-sm disabled:opacity-50"
                >
                  Agora não
                </button>
                <button
                  type="button"
                  onClick={() => handleConectarMercadoPago(oauthPromptSolId)}
                  disabled={oauthLoading}
                  className="flex-1 py-2.5 bg-blue-600 text-white rounded-xl font-semibold text-sm hover:bg-blue-700 transition disabled:opacity-50"
                >
                  {oauthLoading ? 'Abrindo...' : 'Conectar Mercado Pago'}
                </button>
              </div>
            }
          >
            <div className="space-y-3">
              <p className="text-xs text-gray-500">Receba direto na sua conta sem bitributação</p>
              <p className="text-xs text-gray-600 leading-relaxed">
                No AlugApp, o pagamento do aluguel cai <strong>direto na sua conta do Mercado Pago</strong>. Quem aluga paga o valor do anúncio mais a tarifa do Pix ou do cartão. {textoTaxaAlugappLocador(undefined, taxaAlugappDasTarifas(tarifas))} Conecte sua conta uma única vez para aceitar esta solicitação.
              </p>
              {actionError && (
                <p role="alert" className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-xl px-3 py-2">
                  {actionError}
                </p>
              )}
            </div>
          </JanelaSobreposta>
        )}
        {perfilAberto !== null && (
          <PerfilPublico idUsuario={perfilAberto} onFechar={() => setPerfilAberto(null)} onOpenItem={onOpenItem} />
        )}

        {/* Contrato do pedido (RF049): aceite do locador ou só leitura */}
        {contratoAberto && (
          <ModalContrato
            key={`${contratoAberto.modo}-${contratoAberto.contrato.hash_sha256}`}
            texto={contratoAberto.contrato.texto}
            hash={contratoAberto.contrato.hash_sha256}
            modo={contratoAberto.modo}
            rotuloAceite="Aceitar contrato e pedido"
            onAceitar={handleAceitarContrato}
            onFechar={() => { if (!enviandoContrato) { setContratoAberto(null); setErroContrato(null); } }}
            anexo={contratoAberto.contrato.anexo_identificacao}
            valorReposicao={fmtBRL(contratoAberto.contrato.valor_reposicao_centavos / 100)}
            enviando={enviandoContrato}
            erro={erroContrato}
          />
        )}

        {/* Provas (RF050): registro de um momento ou prova extra */}
        {provasAbertas && profile?.id && (
          <RegistroProvas
            key={`${provasAbertas.idsolicitacao}-${provasAbertas.momento}`}
            idsolicitacao={provasAbertas.idsolicitacao}
            momento={provasAbertas.momento}
            autor={profile.id}
            exigeVideo={provasAbertas.exigeVideo}
            onConcluido={provasAbertas.momento === 'livre' ? () => undefined : concluirProvas}
            onFechar={() => setProvasAbertas(null)}
          />
        )}

        {/* Tela de verificação das provas do aluguel */}
        {listaProvasDe !== null && (
          <ListaProvas
            idsolicitacao={listaProvasDe}
            autores={{
              ...(profile?.id ? { [profile.id]: profile.fullName || 'Você' } : {}),
              [selectedConversa.otherId]: otherUser?.fullName || 'Usuário',
            }}
            onFechar={() => setListaProvasDe(null)}
          />
        )}
      </div>
    );
  }

  /* ══════════════════════════════════════════════════════════════════════════
     Lista de conversas
  ══════════════════════════════════════════════════════════════════════════ */
  // Conversas apagadas (#199) somem da lista até chegar novidade.
  const pedidosVisiveis = pedidos.filter((c) => conversaVisivel(prefs.get(c.otherId)));
  const requisicoesVisiveis = requisicoes.filter((c) => conversaVisivel(prefs.get(c.otherId)));
  const currentList = activeTab === 'pedidos' ? pedidosVisiveis : requisicoesVisiveis;
  const pedidosBadge = pedidosVisiveis.filter((c) => c.needsAction).length;
  const reqBadge = requisicoesVisiveis.filter((c) => c.needsAction).length;

  return (
    <div className="min-h-screen bg-white pb-20">
      <Cabecalho />
      <header className="bg-white border-b border-gray-100 px-4 py-4 sticky top-0 z-10 shadow-sm">
        <h1 className="text-xl font-bold text-gray-900">Chat</h1>
      </header>

      {/* Tabs */}
      <div className="flex border-b border-gray-200 sticky top-[65px] z-10 bg-white">
        <button
          onClick={() => setActiveTab('pedidos')}
          className={`flex-1 py-3 text-sm font-semibold flex items-center justify-center gap-1.5 border-b-2 transition ${
            activeTab === 'pedidos' ? 'text-blue-600 border-blue-600' : 'text-gray-500 border-transparent'
          }`}
        >
          Pedidos Recebidos
          {pedidosBadge > 0 && (
            <span className="bg-red-500 text-white text-[9px] font-bold rounded-full min-w-[16px] h-4 flex items-center justify-center px-1">
              {pedidosBadge}
            </span>
          )}
        </button>
        <button
          onClick={() => setActiveTab('requisicoes')}
          className={`flex-1 py-3 text-sm font-semibold flex items-center justify-center gap-1.5 border-b-2 transition ${
            activeTab === 'requisicoes' ? 'text-blue-600 border-blue-600' : 'text-gray-500 border-transparent'
          }`}
        >
          Minhas Requisições
          {reqBadge > 0 && (
            <span className="bg-red-500 text-white text-[9px] font-bold rounded-full min-w-[16px] h-4 flex items-center justify-center px-1">
              {reqBadge}
            </span>
          )}
        </button>
      </div>

      {/* Canais de moderação (issue #96) */}
      {canaisModeracao.length > 0 && (
        <div className="border-b border-gray-200 bg-amber-50/40">
          <p className="px-4 pt-3 pb-1 text-[10px] font-bold uppercase tracking-wide text-amber-700">
            {isAdmin ? 'Canais de moderação' : 'Moderação'}
          </p>
          <div className="divide-y divide-amber-100">
            {canaisModeracao.map(c => {
              const meuCanal = c.idusuario === profile?.id;
              return (
                <button
                  key={c.idusuario}
                  onClick={() => setCanalModeracao(meuCanal ? { ...c, nome: 'Moderação AlugApp' } : c)}
                  className="w-full px-4 py-3 flex items-center gap-3 hover:bg-amber-50 transition text-left"
                >
                  <div className="w-10 h-10 rounded-full bg-amber-100 flex items-center justify-center flex-shrink-0">
                    <ShieldCheck className="w-5 h-5 text-amber-600" />
                  </div>
                  <div className="flex-1 min-w-0">
                    <h3 className="text-sm font-bold text-gray-900 truncate">
                      {meuCanal ? 'Moderação AlugApp' : c.nome}
                    </h3>
                    <p className="text-xs text-gray-500">
                      Última mensagem em {new Date(c.ultima).toLocaleDateString('pt-BR')}
                    </p>
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      )}

      {loading ? (
        <div className="p-4 space-y-3">
          {[1, 2, 3].map((i) => (
            <div key={i} className="flex items-center gap-3 animate-pulse">
              <div className="w-12 h-12 rounded-full bg-gray-200" />
              <div className="flex-1 space-y-2">
                <div className="h-4 bg-gray-200 rounded w-1/3" />
                <div className="h-3 bg-gray-200 rounded w-1/2" />
              </div>
            </div>
          ))}
        </div>
      ) : queryError ? (
        <div className="m-4">
          <ErroCarregar texto={queryError} onTentar={() => load()} />
        </div>
      ) : currentList.length === 0 ? (
        <div className="p-8 text-center text-gray-500">
          <MessageSquare className="w-12 h-12 text-gray-300 mx-auto mb-3" />
          <p className="font-medium text-gray-700">
            {activeTab === 'pedidos' ? 'Nenhum pedido recebido ainda.' : 'Nenhuma requisição enviada ainda.'}
          </p>
          <p className="text-sm mt-1 text-gray-400">
            {activeTab === 'pedidos'
              ? 'Quando alguém pedir ou perguntar sobre um dos seus itens, aparecerá aqui.'
              : 'Quando você pedir um item ou tocar em Conversar num anúncio, aparecerá aqui.'}
          </p>
        </div>
      ) : (
        <div className="divide-y divide-gray-100">
          {currentList.map((conv) => {
            const newest = conv.solicitacoes[0];
            const conversaRecente = conv.conversas[0];
            const st = newest
              ? STATUS_ALUGUEL_CONFIG[newest.status] ?? {
                  label: newest.status,
                  color: 'text-gray-500',
                  bg: 'bg-gray-100',
                }
              : conversaAberta(conversaRecente)
              ? { label: 'Conversa antes do aluguel', color: 'text-blue-600', bg: 'bg-blue-50' }
              : { label: 'Conversa encerrada', color: 'text-gray-500', bg: 'bg-gray-100' };
            const extraCount = newest ? conv.solicitacoes.length - 1 : 0;
            const temPerguntaAberta = !!newest && conv.conversas.some(conversaAberta);

            return (
              <button
                key={conv.otherId}
                onClick={() => openConversa(conv)}
                className="w-full px-4 py-4 flex items-center gap-3 hover:bg-gray-50 transition text-left"
              >
                <div className="relative flex-shrink-0">
                  <div className="w-12 h-12 rounded-full bg-blue-100 flex items-center justify-center overflow-hidden">
                    {conv.otherUser?.avatar_url ? (
                      <img
                        src={conv.otherUser.avatar_url}
                        alt="Avatar"
                        className="w-full h-full object-cover"
                      />
                    ) : (
                      <span className="text-blue-600 font-bold text-lg">
                        {conv.otherUser?.fullName?.charAt(0) || '?'}
                      </span>
                    )}
                  </div>
                  {conv.needsAction && (
                    <span className="absolute -top-1 -right-1 w-4 h-4 bg-red-500 border-2 border-white rounded-full" />
                  )}
                </div>
                <div className="flex-1 min-w-0">
                  <div className="flex justify-between items-baseline mb-0.5">
                    <h3 className="text-sm font-bold text-gray-900 truncate flex items-center gap-1.5">
                      <span className="truncate">{conv.otherUser?.fullName || 'Usuário'}</span>
                      {prefs.get(conv.otherId)?.silenciada && (
                        <BellOff className="w-3.5 h-3.5 text-gray-400 flex-shrink-0" aria-label="Conversa silenciada" />
                      )}
                    </h3>
                    <span className="text-[10px] text-gray-400 flex-shrink-0 ml-2">
                      {newest
                        ? fmtDate(newest.data_inicio_prevista)
                        : new Date(conversaRecente.criado_em).toLocaleDateString('pt-BR')}
                    </span>
                  </div>
                  <p className="text-xs text-gray-600 truncate">
                    {newest ? newest.item?.nome : conversaRecente.item?.nome}
                    {extraCount > 0 && (
                      <span className="text-gray-400 ml-1">
                        +{extraCount} {extraCount === 1 ? 'aluguel' : 'aluguéis'}
                      </span>
                    )}
                    {temPerguntaAberta && <span className="text-blue-600 ml-1">· conversa aberta</span>}
                  </p>
                  <p className={`text-[10px] mt-1 font-semibold ${st.color}`}>● {st.label}</p>
                </div>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
