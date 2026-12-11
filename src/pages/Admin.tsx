import React, { useEffect, useState, useCallback, useMemo } from 'react';
import { supabase } from '../lib/supabaseClient';
import { useAuth } from '../contexts/AuthContext';
import {
  isAdmin,
  banUser,
  unbanUser,
  forceDeleteItem,
  deleteUserAccount,
  deleteAvaliacao,
  updateItemPricing,
  promoteToAdmin,
  demoteAdmin,
  listarAdminsServidor,
  listarLogsAuditoriaAdmin,
  listarTarifasPagamento,
  atualizarTarifaPagamento,
  lerRascunhoTarifa,
  mudancasTarifa,
  sincronizarTarifasMercadoPago,
  resolverAlertaMp,
  listarCategoriasVideo,
  definirSugereVideo,
  listarDenunciasAbertas,
  agruparDenunciasPorAvaliacao,
  decidirDenunciaAvaliacao,
  removerRestricao,
  AdminAuditLog,
  DenunciaAvaliacao,
  TarifaPagamentoAdmin,
} from '../lib/admin';
import { rotuloMotivoDenuncia } from '../lib/avaliacoes';
import { STATUS_ALUGUEL_CONFIG } from '../lib/aluguel';
import { avisar, confirmar } from '../lib/dialogo';
import Cabecalho from '../components/Cabecalho';
import AdminReclamacoes from '../components/AdminReclamacoes';
import JanelaSobreposta from '../components/JanelaSobreposta';
import { ErroCarregar } from '../components/HistoricoPecas';
import {
  Shield,
  ShieldAlert,
  ArrowLeft,
  Users,
  Package,
  Search,
  Trash2,
  UserX,
  UserCheck,
  Edit3,
  Percent,
  MessageSquare,
  RefreshCw,
  AlertTriangle,
  CheckCircle,
  Tag,
  Repeat,
  Star,
  FileText,
  Calendar,
  Flag,
  Lock,
  LockOpen,
} from 'lucide-react';
import { LIMITES_TEXTO, VALOR_MAXIMO_MENSAL, VALOR_MAXIMO_SEMANAL, validarValorDiaria } from '../lib/limites';

interface AdminProps {
  onGoBack: () => void;
  onGoToPerfil: () => void;
  onGoToChatWithUser?: (userId: number, userName: string) => void;
  onOpenItem?: (id: number) => void;
}

interface UserItem {
  id: number;
  auth_id: string;
  fullName: string;
  email: string;
  cpf?: string;
  phone?: string;
  cidade?: string;
  estado?: string;
  created_at?: string;
  avatar_url?: string;
  item_count?: number;
  is_banned?: boolean;
  /** Restrição por acordo descumprido (RF052); nulo = conta livre. */
  restrito_por_acordo_desde?: string | null;
}

interface ItemRecord {
  iditem: number;
  nome: string;
  descricao?: string;
  valor_aluguel_diario: number;
  valor_aluguel_semana: number;
  valor_aluguel_mensal: number;
  desconto_percentual?: number | null;
  disponivel: boolean;
  excluido_em?: string | null;
  idlocador: string;
  created_at: string;
  foto_url?: string;
  locador_name?: string;
  locador_email?: string;
  locador_id?: number;
}

interface RentalRecord {
  idtransacao?: number;
  idsolicitacao: number;
  iditem: number;
  item_nome: string;
  item_foto?: string;
  locador_nome: string;
  locador_email: string;
  locatario_nome: string;
  locatario_email: string;
  data_inicio: string;
  data_fim: string;
  valor_total: number;
  status: string;
  status_pagamento?: string;
  status_devolucao?: string;
  data_criacao: string;
}

interface ReviewRecord {
  idavaliacao: number;
  idavaliador: number;
  idavaliado: number;
  avaliador_nome: string;
  avaliador_email: string;
  avaliado_nome: string;
  avaliado_email: string;
  comentario: string;
  nota: number;
  data_avaliacao: string;
}

const fmtBRL = (v: number) =>
  new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(v);

/**
 * Leituras do painel que podem falhar sozinhas. Cada uma avisa na sua seção,
 * em vez de virar uma lista vazia ("nenhum log", "nenhuma tarifa") em silêncio.
 * Usuários e anúncios não estão aqui: são a base de todas as abas (ver erroBase).
 */
type SecaoLeitura =
  | 'fotos'
  | 'alugueis'
  | 'transacoes'
  | 'avaliacoes'
  | 'logs'
  | 'tarifas'
  | 'categorias'
  | 'admins'
  | 'alertas';

/** Aviso de leitura que falhou numa parte da aba, com "Tentar de novo". */
function AvisoSecao({ texto, onTentar }: { texto: string; onTentar: () => void }) {
  return (
    <div
      role="alert"
      className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-xl px-3 py-2 flex flex-wrap items-center justify-between gap-2"
    >
      <span className="flex items-center gap-1.5">
        <AlertTriangle size={13} className="flex-shrink-0" aria-hidden="true" />
        {texto}
      </span>
      <button type="button" onClick={onTentar} className="font-semibold underline hover:text-red-900">
        Tentar de novo
      </button>
    </div>
  );
}

/** Erro de uma ação dentro da janela, junto dos botões (sempre à vista). */
function ErroJanela({ id, texto }: { id: string; texto: string }) {
  return (
    <p
      id={id}
      role="alert"
      className="mb-3 text-xs text-red-700 bg-red-50 border border-red-200 rounded-xl px-3 py-2 text-center"
    >
      {texto}
    </p>
  );
}

export default function Admin({
  onGoBack,
  onGoToChatWithUser,
  onOpenItem,
}: AdminProps) {
  const { user, profile } = useAuth();
  const [tab, setTab] = useState<'items' | 'users' | 'rentals' | 'reviews' | 'logs'>('items');
  const [loading, setLoading] = useState(true);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  // Listas de dados
  const [usersList, setUsersList] = useState<UserItem[]>([]);
  const [adminEmails, setAdminEmails] = useState<Set<string>>(new Set());
  const [itemsList, setItemsList] = useState<ItemRecord[]>([]);
  const [rentalsList, setRentalsList] = useState<RentalRecord[]>([]);
  const [reviewsList, setReviewsList] = useState<ReviewRecord[]>([]);
  const [denunciasAbertas, setDenunciasAbertas] = useState<DenunciaAvaliacao[]>([]);
  // A leitura das denúncias falhou: avisa em vez de mostrar "Só denunciadas (0)".
  const [erroDenuncias, setErroDenuncias] = useState(false);
  // Usuários ou anúncios não carregaram: nenhuma aba é confiável, a tela mostra o erro.
  const [erroBase, setErroBase] = useState(false);
  // Outras leituras que falharam na última carga (cada seção avisa a sua).
  const [errosLeitura, setErrosLeitura] = useState<Set<SecaoLeitura>>(new Set());
  const [auditLogsList, setAuditLogsList] = useState<AdminAuditLog[]>([]);
  const [mpAlertas, setMpAlertas] = useState<any[]>([]);
  const [tarifasPagamento, setTarifasPagamento] = useState<TarifaPagamentoAdmin[]>([]);
  const [tarifaRascunho, setTarifaRascunho] = useState<
    Record<number, { gatewayPct: string; plataformaPct: string; fixaReais: string; ativo: boolean }>
  >({});
  const [salvandoTarifaId, setSalvandoTarifaId] = useState<number | null>(null);
  const [sincronizandoTarifas, setSincronizandoTarifas] = useState(false);
  const [categoriasVideo, setCategoriasVideo] = useState<
    Array<{ idcategoria: number; nome_categoria: string; sugere_video: boolean }>
  >([]);
  const [salvandoCategoriaId, setSalvandoCategoriaId] = useState<number | null>(null);

  // Filtros
  const [searchUsers, setSearchUsers] = useState('');
  const [searchItems, setSearchItems] = useState('');
  const [searchRentals, setSearchRentals] = useState('');
  const [searchReviews, setSearchReviews] = useState('');
  const [soDenunciadas, setSoDenunciadas] = useState(false);
  const [searchLogs, setSearchLogs] = useState('');

  // Modais de Anúncios
  const [editingItem, setEditingItem] = useState<ItemRecord | null>(null);
  const [editPrices, setEditPrices] = useState({
    diario: 0,
    semana: 0,
    mensal: 0,
    desconto: 0,
  });
  const [savingPrices, setSavingPrices] = useState(false);
  // Erro da validação ou do servidor: fica na janela, com os valores digitados.
  const [erroPrecos, setErroPrecos] = useState<string | null>(null);
  const [deletingItemId, setDeletingItemId] = useState<number | null>(null);
  const [deletingItemName, setDeletingItemName] = useState('');
  const [erroExcluirAnuncio, setErroExcluirAnuncio] = useState<string | null>(null);

  // Modal de Exclusão de Conta de Usuário
  const [deletingUserTarget, setDeletingUserTarget] = useState<UserItem | null>(null);
  const [erroExcluirConta, setErroExcluirConta] = useState<string | null>(null);

  // Modal "Remover restrição" (RF052): sempre com motivo. O erro fica no
  // modal, com o motivo digitado, até tentar de novo ou cancelar.
  const [restricaoTarget, setRestricaoTarget] = useState<UserItem | null>(null);
  const [motivoRestricao, setMotivoRestricao] = useState('');
  const [erroRestricao, setErroRestricao] = useState<string | null>(null);

  // Modal de Promoção / Revogação de Administrador
  const [adminActionTarget, setAdminActionTarget] = useState<{
    user: UserItem;
    acao: 'promover' | 'revogar';
  } | null>(null);
  const [authPassword, setAuthPassword] = useState('');
  const [authError, setAuthError] = useState<string | null>(null);
  const [authLoading, setAuthLoading] = useState(false);

  const isUserEmailAdmin = useCallback(
    (email?: string | null) => {
      const normalized = (email || '').trim().toLowerCase();
      if (!normalized) return false;
      return adminEmails.has(normalized) || isAdmin({ email: normalized }, { email: normalized });
    },
    [adminEmails]
  );

  // Sem a lista de admins do servidor não dá para saber quem é admin: banir,
  // excluir conta e mudar o papel ficam fora até a lista carregar (senão um
  // admin apareceria como usuário comum, com "Banir" e lixeira).
  const adminsConfirmados = !errosLeitura.has('admins');

  // Modal de decisão sobre avaliação: "Remover" (com ou sem denúncia) e
  // "Manter" (só com denúncia aberta). Com denúncia, pede o motivo.
  const [reviewAction, setReviewAction] = useState<{
    rev: ReviewRecord;
    acao: 'remover' | 'manter';
    iddenuncia: number | null;
    totalDenuncias: number;
  } | null>(null);
  const [motivoDecisao, setMotivoDecisao] = useState('');
  // Erro da decisão: fica no modal, com o motivo digitado, até tentar de novo ou cancelar.
  const [erroDecisao, setErroDecisao] = useState<string | null>(null);

  const [actionInProgress, setActionInProgress] = useState(false);

  // ─── Carregar todos os dados do painel ──────────────────────────────────────
  // Não limpa o feedback: toda ação grava a mensagem e logo recarrega o painel,
  // e limpar aqui apagava o aviso de sucesso ou de erro antes de aparecer.
  const loadData = useCallback(async () => {
    setLoading(true);
    const erros = new Set<SecaoLeitura>();

    try {
      // 1. Carrega Usuários
      const { data: usersData, error: usersErr } = await supabase
        .from('users')
        .select('*')
        .order('id', { ascending: false });

      if (usersErr) throw usersErr;

      // 2. Carrega Itens e Fotos
      const { data: itemsData, error: itemsErr } = await supabase
        .from('item')
        .select('*')
        .order('iditem', { ascending: false });

      if (itemsErr) throw itemsErr;

      const itemIds = (itemsData || []).map((i: any) => i.iditem);
      const { data: fotosData, error: fotosErr } = await supabase
        .from('fotoitem')
        .select('iditem, url_foto, ordem_exibicao')
        .in('iditem', itemIds);
      if (fotosErr) erros.add('fotos');

      const fotoMap = new Map<number, string>();
      (fotosData || []).forEach((f: any) => {
        if (!fotoMap.has(f.iditem) || f.ordem_exibicao === 1) {
          fotoMap.set(f.iditem, f.url_foto);
        }
      });

      const itemCountMap = new Map<string, number>();
      (itemsData || []).forEach((i: any) => {
        if (i.idlocador) {
          itemCountMap.set(i.idlocador, (itemCountMap.get(i.idlocador) || 0) + 1);
        }
      });

      const userByAuthId = new Map<string, any>();
      const userById = new Map<number, any>();
      (usersData || []).forEach((u: any) => {
        if (u.auth_id) userByAuthId.set(u.auth_id, u);
        if (u.id) userById.set(u.id, u);
      });

      const itemMap = new Map<number, any>();
      (itemsData || []).forEach((it: any) => {
        itemMap.set(it.iditem, it);
      });

      const formattedUsers: UserItem[] = (usersData || []).map((u: any) => ({
        ...u,
        item_count: itemCountMap.get(u.auth_id) || 0,
      }));

      const formattedItems: ItemRecord[] = (itemsData || []).map((i: any) => {
        const loc = userByAuthId.get(i.idlocador);
        return {
          iditem: i.iditem,
          nome: i.nome,
          descricao: i.descricao,
          valor_aluguel_diario: Number(i.valor_aluguel_diario || 0),
          valor_aluguel_semana: Number(i.valor_aluguel_semana || 0),
          valor_aluguel_mensal: Number(i.valor_aluguel_mensal || 0),
          desconto_percentual:
            i.desconto_percentual !== null && i.desconto_percentual !== undefined
              ? Number(i.desconto_percentual)
              : null,
          disponivel: !!i.disponivel,
          excluido_em: i.excluido_em ?? null,
          idlocador: i.idlocador,
          created_at: i.created_at,
          foto_url: fotoMap.get(i.iditem),
          locador_name: loc?.fullName || 'Usuário Desconhecido',
          locador_email: loc?.email || '',
          locador_id: loc?.id,
        };
      });

      // 3. Carrega Aluguéis em Transação (solicitacao_aluguel + transacao_aluguel)
      const { data: solData, error: solErr } = await supabase
        .from('solicitacao_aluguel')
        .select('*')
        .order('idsolicitacao', { ascending: false });
      if (solErr) erros.add('alugueis');

      const { data: transData, error: transErr } = await supabase
        .from('transacao_aluguel')
        .select('*')
        .order('idtransacao', { ascending: false });
      if (transErr) erros.add('transacoes');

      const transBySolId = new Map<number, any>();
      (transData || []).forEach((t: any) => {
        if (t.idsolicitacao) transBySolId.set(t.idsolicitacao, t);
      });

      const formattedRentals: RentalRecord[] = (solData || [])
        .filter((s: any) => !s.eh_moderacao && s.status !== 'moderacao')
        .map((s: any) => {
        const tr = transBySolId.get(s.idsolicitacao);
        const it = itemMap.get(s.iditem);
        const loc = userById.get(s.idlocador);
        const locat = userById.get(s.idlocatario);

        return {
          idsolicitacao: s.idsolicitacao,
          idtransacao: tr?.idtransacao,
          iditem: s.iditem,
          item_nome: it?.nome || `Item #${s.iditem}`,
          item_foto: fotoMap.get(s.iditem),
          locador_nome: loc?.fullName || 'Locador',
          locador_email: loc?.email || '',
          locatario_nome: locat?.fullName || 'Locatário',
          locatario_email: locat?.email || '',
          data_inicio: tr?.data_inicio_real || s.data_inicio_prevista || '',
          data_fim: tr?.data_fim_real || s.data_fim_prevista || '',
          valor_total: Number(tr?.valor_final || s.valor_total_previsto || 0),
          status: s.status || 'pendente',
          status_pagamento: tr?.status_pagamento,
          status_devolucao: tr?.status_devolucao,
          data_criacao: s.data_solicitacao || tr?.data_criacao || '',
        };
      });

      // 4. Carrega Avaliações
      const { data: avData, error: avErr } = await supabase
        .from('avaliacao')
        .select('*')
        .order('idavaliacao', { ascending: false });
      if (avErr) erros.add('avaliacoes');

      const formattedReviews: ReviewRecord[] = (avData || []).map((a: any) => {
        const avaliador = userById.get(a.idavaliador);
        const avaliado = userById.get(a.idavaliado);
        return {
          idavaliacao: a.idavaliacao,
          idavaliador: a.idavaliador,
          idavaliado: a.idavaliado,
          avaliador_nome: avaliador?.fullName || `Usuário #${a.idavaliador}`,
          avaliador_email: avaliador?.email || '',
          avaliado_nome: avaliado?.fullName || `Usuário #${a.idavaliado}`,
          avaliado_email: avaliado?.email || '',
          comentario: a.comentario || '',
          nota: Number(a.nota || 0),
          data_avaliacao: a.data_avaliacao || '',
        };
      });

      const [adminsServer, logsServer, tarifasServer, categoriasServer, denunciasServer] = await Promise.all([
        listarAdminsServidor(),
        listarLogsAuditoriaAdmin(),
        listarTarifasPagamento(),
        listarCategoriasVideo(),
        listarDenunciasAbertas(),
      ]);

      if (adminsServer === null) erros.add('admins');
      if (logsServer === null) erros.add('logs');
      if (tarifasServer === null) erros.add('tarifas');
      if (categoriasServer === null) erros.add('categorias');

      setUsersList(formattedUsers);
      // Sem a lista nova, fica a anterior (se houver); as ações que dependem
      // dela ficam fora enquanto errosLeitura tiver 'admins'.
      if (adminsServer !== null) setAdminEmails(new Set(adminsServer));
      setItemsList(formattedItems);
      setRentalsList(formattedRentals);
      setReviewsList(formattedReviews);
      setDenunciasAbertas(denunciasServer ?? []);
      setErroDenuncias(denunciasServer === null);
      setAuditLogsList(logsServer ?? []);
      setTarifasPagamento(tarifasServer ?? []);
      setCategoriasVideo(categoriasServer ?? []);
      const rascunho: Record<number, { gatewayPct: string; plataformaPct: string; fixaReais: string; ativo: boolean }> = {};
      (tarifasServer ?? []).forEach((t) => {
        rascunho[t.id] = {
          gatewayPct: (t.aliquota_gateway_bps / 100).toFixed(2),
          plataformaPct: (t.aliquota_plataforma_bps / 100).toFixed(2),
          fixaReais: (t.tarifa_fixa_centavos / 100).toFixed(2),
          ativo: t.ativo,
        };
      });
      setTarifaRascunho(rascunho);

      try {
        const { data: alertasData, error: alertasErr } = await supabase
          .from('mp_alertas')
          .select('*')
          .eq('resolvido', false)
          .order('criado_em', { ascending: false })
          .limit(20);
        if (alertasErr) erros.add('alertas');
        setMpAlertas(alertasErr ? [] : (alertasData as any[]) || []);
      } catch {
        erros.add('alertas');
        setMpAlertas([]);
      }

      setErrosLeitura(erros);
      setErroBase(false);
    } catch (err: any) {
      // Usuários ou anúncios: sem eles as abas mostrariam listas vazias ou nomes
      // trocados, então a tela inteira mostra o erro com "Tentar novamente".
      console.error('[Admin] Erro ao carregar dados:', err);
      setErroBase(true);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadData();
  }, [loadData]);

  // ─── Ações de Moderação de Usuários (Ban / Unban) ────────────────────────────

  const handleBanToggle = async (targetUser: UserItem) => {
    // Sem a lista de admins, banir fica fora (poderia ser um admin); desbanir
    // continua: o servidor não deixa banir admin, então quem está banido não é admin.
    if (!adminsConfirmados && !targetUser.is_banned) return;
    const isTargetAdmin = isUserEmailAdmin(targetUser.email);
    if (isTargetAdmin) {
      await avisar({
        titulo: 'Operação proibida',
        mensagem: 'Administradores do sistema não podem ser banidos.',
        tom: 'erro',
      });
      return;
    }

    const currentlyBanned = Boolean(targetUser.is_banned);
    if (currentlyBanned) {
      const revogar = await confirmar({
        titulo: 'Revogar banimento?',
        mensagem: `${targetUser.fullName} volta a ter acesso à plataforma.`,
        textoConfirmar: 'Revogar banimento',
      });
      if (!revogar) return;
      setActionInProgress(true);
      const res = await unbanUser({ id: targetUser.id, auth_id: targetUser.auth_id, email: targetUser.email });
      setActionInProgress(false);
      setFeedback({ type: res.success ? 'success' : 'error', text: res.message });
      loadData();
    } else {
      const banir = await confirmar({
        titulo: `Banir ${targetUser.fullName}?`,
        mensagem: 'O usuário perde o acesso à plataforma na hora.',
        textoConfirmar: 'Banir usuário',
        tom: 'perigo',
      });
      if (!banir) return;
      setActionInProgress(true);
      const res = await banUser({
        id: targetUser.id,
        auth_id: targetUser.auth_id,
        email: targetUser.email,
        fullName: targetUser.fullName,
      });
      setActionInProgress(false);
      setFeedback({ type: res.success ? 'success' : 'error', text: res.message });
      loadData();
    }
  };

  // ─── Exclusão Definitiva de Conta ───────────────────────────────────────────

  const abrirExcluirConta = (u: UserItem) => {
    setErroExcluirConta(null);
    setDeletingUserTarget(u);
  };

  const fecharExcluirConta = () => {
    setDeletingUserTarget(null);
    setErroExcluirConta(null);
  };

  // O erro fica na janela (ela só fecha no sucesso), não na faixa do topo, fora da vista.
  const handleConfirmDeleteUser = async () => {
    if (!deletingUserTarget) return;
    if (!adminsConfirmados) {
      setErroExcluirConta('A lista de administradores não carregou. Atualize o painel e tente de novo.');
      return;
    }
    if (isUserEmailAdmin(deletingUserTarget.email)) {
      setErroExcluirConta('Ação não permitida: não é possível excluir a conta de um administrador.');
      return;
    }
    setActionInProgress(true);
    const res = await deleteUserAccount({
      id: deletingUserTarget.id,
      email: deletingUserTarget.email,
      fullName: deletingUserTarget.fullName,
    });
    setActionInProgress(false);
    if (!res.success) {
      setErroExcluirConta(res.message);
      return;
    }
    fecharExcluirConta();
    setFeedback({ type: 'success', text: res.message });
    loadData();
  };

  // ─── Remoção da Restrição por Acordo Descumprido (RF052) ────────────────────

  const abrirRemoverRestricao = (u: UserItem) => {
    setMotivoRestricao('');
    setErroRestricao(null);
    setRestricaoTarget(u);
  };

  const fecharRemoverRestricao = () => {
    setRestricaoTarget(null);
    setMotivoRestricao('');
    setErroRestricao(null);
  };

  const handleConfirmRemoverRestricao = async () => {
    if (!restricaoTarget) return;
    setActionInProgress(true);
    const res = await removerRestricao(restricaoTarget.id, motivoRestricao);
    setActionInProgress(false);
    if (res.success) {
      fecharRemoverRestricao();
      setFeedback({ type: 'success', text: res.message });
    } else {
      // Ex.: outro admin já tirou ou a dívida foi quitada. O modal fica com o motivo e a lista recarrega.
      setErroRestricao(res.message);
    }
    loadData();
  };

  // ─── Ações de Moderação de Anúncios ──────────────────────────────────────────

  const handleOpenDeleteModal = (item: ItemRecord) => {
    setErroExcluirAnuncio(null);
    setDeletingItemId(item.iditem);
    setDeletingItemName(item.nome);
  };

  const fecharExcluirAnuncio = () => {
    setDeletingItemId(null);
    setDeletingItemName('');
    setErroExcluirAnuncio(null);
  };

  // O erro fica na janela (ela só fecha no sucesso), não na faixa do topo, fora da vista.
  const handleConfirmDelete = async () => {
    if (!deletingItemId) return;
    setActionInProgress(true);
    const res = await forceDeleteItem(deletingItemId);
    setActionInProgress(false);
    if (!res.success) {
      setErroExcluirAnuncio(res.message);
      return;
    }
    fecharExcluirAnuncio();
    setFeedback({ type: 'success', text: res.message });
    loadData();
  };

  // ─── Promoção / Revogação de Administrador no Servidor (Edge Function) ──────
  const abrirAcaoAdmin = (u: UserItem, acao: 'promover' | 'revogar') => {
    setAdminActionTarget({ user: u, acao });
    setAuthPassword('');
    setAuthError(null);
  };

  const fecharAcaoAdmin = () => {
    setAdminActionTarget(null);
    setAuthPassword('');
    setAuthError(null);
  };

  const handleAdminRoleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!adminActionTarget) return;

    if (!adminsConfirmados) {
      setAuthError('A lista de administradores não carregou. Atualize o painel e tente de novo.');
      return;
    }

    if (!user?.email) {
      setAuthError('Sessão de administrador inválida.');
      return;
    }

    if (!authPassword.trim()) {
      setAuthError('Informe a senha de segurança de administrador.');
      return;
    }

    setAuthLoading(true);
    setAuthError(null);

    const { user: targetUser, acao } = adminActionTarget;
    const res =
      acao === 'promover'
        ? await promoteToAdmin({
            id: targetUser.id,
            auth_id: targetUser.auth_id,
            email: targetUser.email,
            fullName: targetUser.fullName,
            senhaAdmin: authPassword,
          })
        : await demoteAdmin({
            email: targetUser.email,
            fullName: targetUser.fullName,
            senhaAdmin: authPassword,
          });

    setAuthLoading(false);
    if (!res.success) {
      setAuthError(res.message);
      return;
    }

    fecharAcaoAdmin();
    setFeedback({ type: 'success', text: res.message });
    loadData();
  };

  // ─── Ações de Gestão de Preços e Descontos ────────────────────────────────────

  const handleOpenPriceModal = (item: ItemRecord) => {
    setErroPrecos(null);
    setEditingItem(item);
    setEditPrices({
      diario: item.valor_aluguel_diario,
      semana: item.valor_aluguel_semana,
      mensal: item.valor_aluguel_mensal,
      desconto: item.desconto_percentual || 0,
    });
  };

  const fecharPrecos = () => {
    setEditingItem(null);
    setErroPrecos(null);
  };

  const handleSavePrices = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingItem) return;
    // #197: diária maior que zero e menor que 1 milhão; semanal e mensal sem negativos e até 7 e 30 diárias.
    const erroDiaria = validarValorDiaria(Number(editPrices.diario));
    const semana = Number(editPrices.semana);
    const mensal = Number(editPrices.mensal);
    const foraDaFaixa = !(semana >= 0 && semana < VALOR_MAXIMO_SEMANAL && mensal >= 0 && mensal < VALOR_MAXIMO_MENSAL);
    if (erroDiaria || foraDaFaixa) {
      setErroPrecos(erroDiaria || 'O valor semanal vai de R$ 0,00 a R$ 6.999.999,99 e o mensal, de R$ 0,00 a R$ 29.999.999,99.');
      return;
    }
    setErroPrecos(null);
    setSavingPrices(true);

    const res = await updateItemPricing(editingItem.iditem, {
      diario: Number(editPrices.diario),
      semana: Number(editPrices.semana),
      mensal: Number(editPrices.mensal),
      desconto_percentual: editPrices.desconto > 0 ? Number(editPrices.desconto) : null,
    });

    setSavingPrices(false);
    if (!res.success) {
      // A janela fica aberta com os valores digitados, para corrigir ou tentar de novo.
      setErroPrecos(res.message);
      return;
    }
    fecharPrecos();
    setFeedback({ type: 'success', text: res.message });
    loadData();
  };

  // ─── Moderação de Avaliações ─────────────────────────────────────────────────

  // Denúncias abertas por avaliação (RF055).
  const denunciasPorAvaliacao = useMemo(
    () => agruparDenunciasPorAvaliacao(denunciasAbertas),
    [denunciasAbertas]
  );

  const totalAvaliacoesDenunciadas = useMemo(
    () => reviewsList.filter((rv) => denunciasPorAvaliacao.has(rv.idavaliacao)).length,
    [reviewsList, denunciasPorAvaliacao]
  );

  const abrirDecisaoAvaliacao = (rev: ReviewRecord, acao: 'remover' | 'manter') => {
    const grupo = denunciasPorAvaliacao.get(rev.idavaliacao);
    setMotivoDecisao('');
    setErroDecisao(null);
    setReviewAction({ rev, acao, iddenuncia: grupo ? grupo.ids[0] : null, totalDenuncias: grupo ? grupo.total : 0 });
  };

  const fecharDecisaoAvaliacao = () => {
    setReviewAction(null);
    setMotivoDecisao('');
    setErroDecisao(null);
  };

  // Com denúncia aberta, remover e manter passam pela decisão auditada (o
  // servidor encerra todas as denúncias da avaliação). Sem denúncia, "Remover"
  // continua a exclusão de antes.
  const handleConfirmReviewAction = async () => {
    if (!reviewAction) return;
    const { rev, acao, iddenuncia } = reviewAction;
    if (iddenuncia === null && acao === 'manter') {
      fecharDecisaoAvaliacao();
      return;
    }
    setActionInProgress(true);
    const res =
      iddenuncia !== null
        ? await decidirDenunciaAvaliacao(iddenuncia, acao, motivoDecisao)
        : await deleteAvaliacao(rev.idavaliacao);
    setActionInProgress(false);
    if (res.success) {
      fecharDecisaoAvaliacao();
      setFeedback({ type: 'success', text: res.message });
    } else {
      // Ex.: outro admin já decidiu. O modal fica com o motivo e a lista recarrega.
      setErroDecisao(res.message);
    }
    loadData();
  };

  // ─── Filtros de Listagem ─────────────────────────────────────────────────────

  const filteredItems = useMemo(() => {
    const q = searchItems.toLowerCase().trim();
    if (!q) return itemsList;
    return itemsList.filter(
      (item) =>
        item.nome.toLowerCase().includes(q) ||
        item.locador_name?.toLowerCase().includes(q) ||
        item.locador_email?.toLowerCase().includes(q)
    );
  }, [itemsList, searchItems]);

  const filteredUsers = useMemo(() => {
    const q = searchUsers.toLowerCase().trim();
    if (!q) return usersList;
    return usersList.filter(
      (u) =>
        u.fullName?.toLowerCase().includes(q) ||
        u.email?.toLowerCase().includes(q)
    );
  }, [usersList, searchUsers]);

  const filteredRentals = useMemo(() => {
    const q = searchRentals.toLowerCase().trim();
    if (!q) return rentalsList;
    return rentalsList.filter(
      (r) =>
        r.item_nome?.toLowerCase().includes(q) ||
        r.locador_nome?.toLowerCase().includes(q) ||
        r.locatario_nome?.toLowerCase().includes(q) ||
        r.status?.toLowerCase().includes(q)
    );
  }, [rentalsList, searchRentals]);

  const filteredReviews = useMemo(() => {
    const base = soDenunciadas
      ? reviewsList.filter((rv) => denunciasPorAvaliacao.has(rv.idavaliacao))
      : reviewsList;
    const q = searchReviews.toLowerCase().trim();
    if (!q) return base;
    return base.filter(
      (rv) =>
        rv.comentario?.toLowerCase().includes(q) ||
        rv.avaliador_nome?.toLowerCase().includes(q) ||
        rv.avaliado_nome?.toLowerCase().includes(q)
    );
  }, [reviewsList, searchReviews, soDenunciadas, denunciasPorAvaliacao]);

  const filteredLogs = useMemo(() => {
    const q = searchLogs.toLowerCase().trim();
    if (!q) return auditLogsList;
    return auditLogsList.filter(
      (lg) =>
        lg.admin_email?.toLowerCase().includes(q) ||
        lg.target?.toLowerCase().includes(q) ||
        lg.action?.toLowerCase().includes(q) ||
        lg.details?.toLowerCase().includes(q)
    );
  }, [auditLogsList, searchLogs]);

  const tentarDeNovo = () => {
    loadData();
  };
  // Durante uma nova tentativa as abas voltam a mostrar "Carregando...".
  const mostrarErroBase = erroBase && !loading;

  return (
    <div className="min-h-screen bg-slate-50 pb-20">
      <Cabecalho />
      {/* Header Escuro com Estilo Premium */}
      <div className="bg-slate-900 text-white shadow-lg sticky top-0 z-30 border-b border-slate-800">
        <div className="max-w-6xl mx-auto px-4 py-4">
          <div className="flex items-center justify-between gap-4">
            <div className="flex items-center gap-3">
              <button
                onClick={onGoBack}
                className="p-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 hover:text-white transition flex items-center justify-center"
                title="Voltar"
              >
                <ArrowLeft size={18} />
              </button>
              <div>
                <div className="flex items-center gap-2">
                  <span className="p-1 rounded-lg bg-purple-600/30 text-purple-400">
                    <Shield size={18} />
                  </span>
                  <h1 className="text-lg font-bold tracking-tight">Painel de Administração</h1>
                </div>
                <p className="text-xs text-slate-400">
                  Gerenciamento de anúncios, usuários, transações, avaliações e auditoria
                </p>
              </div>
            </div>

            <button
              onClick={() => { setFeedback(null); loadData(); }}
              disabled={loading}
              className="p-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 hover:text-white transition flex items-center gap-1.5 text-xs font-medium"
            >
              <RefreshCw size={15} className={loading ? 'animate-spin' : ''} />
              <span className="hidden sm:inline">Atualizar</span>
            </button>
          </div>

          {/* Abas */}
          <div className="flex gap-2 mt-4 overflow-x-auto pb-1 scrollbar-none">
            <button
              onClick={() => setTab('items')}
              className={`flex items-center gap-2 px-3.5 py-2 rounded-xl font-medium text-xs whitespace-nowrap transition ${
                tab === 'items'
                  ? 'bg-blue-600 text-white shadow-sm'
                  : 'text-slate-300 hover:bg-slate-800'
              }`}
            >
              <Package size={15} />
              <span>Anúncios ({itemsList.length})</span>
            </button>
            <button
              onClick={() => setTab('users')}
              className={`flex items-center gap-2 px-3.5 py-2 rounded-xl font-medium text-xs whitespace-nowrap transition ${
                tab === 'users'
                  ? 'bg-blue-600 text-white shadow-sm'
                  : 'text-slate-300 hover:bg-slate-800'
              }`}
            >
              <Users size={15} />
              <span>Usuários ({usersList.length})</span>
            </button>
            <button
              onClick={() => setTab('rentals')}
              className={`flex items-center gap-2 px-3.5 py-2 rounded-xl font-medium text-xs whitespace-nowrap transition ${
                tab === 'rentals'
                  ? 'bg-blue-600 text-white shadow-sm'
                  : 'text-slate-300 hover:bg-slate-800'
              }`}
            >
              <Repeat size={15} />
              <span>Aluguéis ({rentalsList.length})</span>
            </button>
            <button
              onClick={() => setTab('reviews')}
              className={`flex items-center gap-2 px-3.5 py-2 rounded-xl font-medium text-xs whitespace-nowrap transition ${
                tab === 'reviews'
                  ? 'bg-blue-600 text-white shadow-sm'
                  : 'text-slate-300 hover:bg-slate-800'
              }`}
            >
              <Star size={15} />
              <span>Avaliações ({reviewsList.length})</span>
            </button>
            <button
              onClick={() => setTab('logs')}
              className={`flex items-center gap-2 px-3.5 py-2 rounded-xl font-medium text-xs whitespace-nowrap transition ${
                tab === 'logs'
                  ? 'bg-blue-600 text-white shadow-sm'
                  : 'text-slate-300 hover:bg-slate-800'
              }`}
            >
              <FileText size={15} />
              <span>Logs ({auditLogsList.length})</span>
            </button>
          </div>
        </div>
      </div>

      {/* Conteúdo Principal */}
      <div className="max-w-6xl mx-auto px-4 py-6">
        {/* Feedback alert */}
        {feedback && (
          <div
            className={`mb-6 p-4 rounded-2xl flex items-center justify-between gap-3 text-sm font-medium ${
              feedback.type === 'success'
                ? 'bg-green-50 text-green-800 border border-green-200'
                : 'bg-red-50 text-red-800 border border-red-200'
            }`}
          >
            <div className="flex items-center gap-2">
              {feedback.type === 'success' ? (
                <CheckCircle size={18} className="text-green-600 flex-shrink-0" />
              ) : (
                <AlertTriangle size={18} className="text-red-600 flex-shrink-0" />
              )}
              <span>{feedback.text}</span>
            </div>
            <button
              onClick={() => setFeedback(null)}
              className="text-gray-400 hover:text-gray-600 text-base"
            >
              ✕
            </button>
          </div>
        )}

        {mostrarErroBase && (
          <ErroCarregar
            texto="Não foi possível carregar os usuários e os anúncios do painel. Verifique a conexão e tente de novo."
            onTentar={tentarDeNovo}
          />
        )}

        {/* ─── ABA 1: MODERAÇÃO DE ANÚNCIOS ─────────────────────────────────── */}
        {tab === 'items' && !mostrarErroBase && (
          <div className="space-y-4">
            <div className="bg-white border border-gray-200 rounded-2xl p-4 shadow-sm space-y-3">
              <div>
                <h3 className="text-sm font-bold text-gray-900 flex items-center gap-1.5">
                  <Tag size={15} className="text-blue-600" />
                  Categorias que sugerem vídeo
                </h3>
                <p className="text-xs text-gray-500 mt-0.5">
                  Anúncio novo de uma categoria ligada já vem com a caixa de vídeo obrigatório marcada. O locador pode desmarcar.
                </p>
              </div>
              {errosLeitura.has('categorias') ? (
                <AvisoSecao texto="Não foi possível carregar as categorias." onTentar={tentarDeNovo} />
              ) : categoriasVideo.length === 0 ? (
                <p className="text-xs text-gray-500">Nenhuma categoria carregada.</p>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-2">
                  {categoriasVideo.map((c) => (
                    <label
                      key={c.idcategoria}
                      className="flex items-center justify-between gap-2 rounded-xl border border-gray-200 bg-gray-50/70 px-3 py-2 text-xs cursor-pointer"
                    >
                      <span className="font-semibold text-gray-800">{c.nome_categoria}</span>
                      <input
                        type="checkbox"
                        role="switch"
                        aria-checked={c.sugere_video}
                        aria-label={`Sugerir vídeo em ${c.nome_categoria}`}
                        checked={c.sugere_video}
                        disabled={salvandoCategoriaId === c.idcategoria}
                        onChange={async (e) => {
                          const sugere = e.target.checked;
                          setSalvandoCategoriaId(c.idcategoria);
                          const res = await definirSugereVideo(c.idcategoria, sugere);
                          setSalvandoCategoriaId(null);
                          if (res.ok) {
                            setCategoriasVideo((prev) =>
                              prev.map((x) => (x.idcategoria === c.idcategoria ? { ...x, sugere_video: sugere } : x))
                            );
                          }
                          setFeedback(
                            res.ok
                              ? { type: 'success', text: `${c.nome_categoria}: ${sugere ? 'sugere vídeo' : 'não sugere vídeo'}.` }
                              : { type: 'error', text: res.erro || 'Não foi possível salvar a categoria.' }
                          );
                        }}
                        className="w-4 h-4 rounded border-gray-300 text-blue-600 focus:ring-blue-500"
                      />
                    </label>
                  ))}
                </div>
              )}
            </div>

            <div className="bg-white p-3 rounded-2xl border border-gray-200 shadow-sm flex items-center gap-3">
              <Search size={18} className="text-gray-400 ml-2" />
              <input maxLength={LIMITES_TEXTO.busca}
                type="text"
                value={searchItems}
                onChange={(e) => setSearchItems(e.target.value)}
                placeholder="Buscar anúncios por título ou anunciante..."
                className="w-full bg-transparent text-sm text-gray-800 placeholder-gray-400 focus:outline-none"
              />
            </div>

            {!loading && errosLeitura.has('fotos') && (
              <AvisoSecao texto="Não foi possível carregar as fotos dos anúncios." onTentar={tentarDeNovo} />
            )}

            {loading ? (
              <div className="p-12 text-center text-gray-500">
                <RefreshCw size={24} className="animate-spin mx-auto mb-2 text-blue-600" />
                Carregando catálogo de anúncios...
              </div>
            ) : filteredItems.length === 0 ? (
              <div className="bg-white p-12 text-center rounded-2xl border border-gray-200">
                <Package size={40} className="mx-auto text-gray-300 mb-2" />
                <p className="font-semibold text-gray-600">Nenhum anúncio encontrado.</p>
                <p className="text-xs text-gray-400 mt-1">Tente ajustar a sua busca.</p>
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {filteredItems.map((item) => {
                  const hasDiscount =
                    item.desconto_percentual && item.desconto_percentual > 0;
                  const discountedDaily = hasDiscount
                    ? item.valor_aluguel_diario * (1 - item.desconto_percentual! / 100)
                    : item.valor_aluguel_diario;

                  return (
                    <div
                      key={item.iditem}
                      className="bg-white rounded-2xl border border-gray-200 p-4 shadow-sm hover:shadow-md transition flex flex-col justify-between"
                    >
                      <div className="flex gap-3">
                        <div className="w-20 h-20 rounded-xl bg-gray-100 flex-shrink-0 overflow-hidden border border-gray-200">
                          {item.foto_url ? (
                            <img
                              src={item.foto_url}
                              alt={item.nome}
                              className="w-full h-full object-cover"
                            />
                          ) : (
                            <div className="w-full h-full flex items-center justify-center text-gray-300">
                              <Package size={24} />
                            </div>
                          )}
                        </div>

                        <div className="flex-1 min-w-0">
                          <div className="flex items-start justify-between gap-2">
                            <h3
                              onClick={() => onOpenItem?.(item.iditem)}
                              className="font-bold text-gray-900 text-sm truncate cursor-pointer hover:text-blue-600 transition"
                            >
                              {item.nome}
                            </h3>
                            <span
                              className={`text-[10px] font-semibold px-2 py-0.5 rounded-full ${
                                item.excluido_em
                                  ? 'bg-gray-200 text-gray-600'
                                  : item.disponivel
                                  ? 'bg-green-100 text-green-700'
                                  : 'bg-yellow-100 text-yellow-700'
                              }`}
                            >
                              {item.excluido_em ? 'Removido' : item.disponivel ? 'Disponível' : 'Em aluguel'}
                            </span>
                          </div>

                          <p className="text-xs text-gray-500 mt-0.5 truncate">
                            Por: <span className="font-medium text-gray-700">{item.locador_name}</span>
                          </p>

                          <div className="mt-2 flex items-center gap-2 flex-wrap">
                            <span className="text-xs font-bold text-blue-700">
                              {fmtBRL(discountedDaily)}/dia
                            </span>
                            {hasDiscount && (
                              <span className="text-[10px] line-through text-gray-400">
                                {fmtBRL(item.valor_aluguel_diario)}
                              </span>
                            )}
                            {hasDiscount && (
                              <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 flex items-center gap-0.5">
                                <Percent size={10} /> -{item.desconto_percentual}%
                              </span>
                            )}
                          </div>
                        </div>
                      </div>

                      <div className="mt-4 pt-3 border-t border-gray-100 flex items-center justify-between gap-2">
                        <button
                          onClick={() => handleOpenPriceModal(item)}
                          className="px-3 py-1.5 rounded-xl bg-gray-100 hover:bg-gray-200 text-gray-700 text-xs font-semibold flex items-center gap-1.5 transition"
                        >
                          <Edit3 size={14} />
                          <span>Preços & Desconto</span>
                        </button>

                        <button
                          onClick={() => handleOpenDeleteModal(item)}
                          className="px-3 py-1.5 rounded-xl bg-red-50 hover:bg-red-100 text-red-600 text-xs font-semibold flex items-center gap-1.5 transition border border-red-200"
                        >
                          <Trash2 size={14} />
                          <span>Excluir Anúncio</span>
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* ─── ABA 2: MODERAÇÃO DE USUÁRIOS ─────────────────────────────────── */}
        {tab === 'users' && !mostrarErroBase && (
          <div className="space-y-4">
            <div className="bg-white p-3 rounded-2xl border border-gray-200 shadow-sm flex items-center gap-3">
              <Search size={18} className="text-gray-400 ml-2" />
              <input maxLength={LIMITES_TEXTO.busca}
                type="text"
                value={searchUsers}
                onChange={(e) => setSearchUsers(e.target.value)}
                placeholder="Buscar por nome ou e-mail..."
                className="w-full bg-transparent text-sm text-gray-800 placeholder-gray-400 focus:outline-none"
              />
            </div>

            {!loading && !adminsConfirmados && (
              <AvisoSecao
                texto="Não foi possível carregar a lista de administradores. Banir, excluir conta e mudar quem é administrador ficam indisponíveis até a lista carregar."
                onTentar={tentarDeNovo}
              />
            )}

            {loading ? (
              <div className="p-12 text-center text-gray-500">
                <RefreshCw size={24} className="animate-spin mx-auto mb-2 text-blue-600" />
                Carregando lista de usuários...
              </div>
            ) : filteredUsers.length === 0 ? (
              <div className="bg-white p-12 text-center rounded-2xl border border-gray-200">
                <Users size={40} className="mx-auto text-gray-300 mb-2" />
                <p className="font-semibold text-gray-600">Nenhum usuário encontrado.</p>
              </div>
            ) : (
              <div className="bg-white rounded-2xl border border-gray-200 overflow-hidden shadow-sm">
                <div className="divide-y divide-gray-100">
                  {filteredUsers.map((u) => {
                    const isTargetAdmin = isUserEmailAdmin(u.email);
                    const isSelf = Boolean(
                      (profile?.id && u.id === profile.id) ||
                        (user?.email && u.email?.trim().toLowerCase() === user.email.trim().toLowerCase())
                    );
                    const isBanned = Boolean(u.is_banned);

                    return (
                      <div
                        key={u.id}
                        className={`p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4 transition ${
                          isBanned ? 'bg-red-50/40' : 'hover:bg-gray-50/80'
                        }`}
                      >
                        <div className="flex items-center gap-3">
                          <div className="w-11 h-11 rounded-full bg-slate-100 border border-slate-200 flex items-center justify-center font-bold text-slate-700 overflow-hidden flex-shrink-0">
                            {u.avatar_url ? (
                              <img
                                src={u.avatar_url}
                                alt={u.fullName}
                                className="w-full h-full object-cover"
                              />
                            ) : (
                              <span>{(u.fullName || 'U').charAt(0).toUpperCase()}</span>
                            )}
                          </div>

                          <div className="min-w-0">
                            <div className="flex items-center gap-2 flex-wrap">
                              <h4 className="font-bold text-gray-900 text-sm">{u.fullName}</h4>
                              {isTargetAdmin && (
                                <span className="bg-purple-100 text-purple-700 text-[10px] font-bold px-2 py-0.5 rounded-full flex items-center gap-1 border border-purple-200">
                                  <Shield size={10} /> Admin
                                </span>
                              )}
                              {isSelf && (
                                <span className="bg-blue-100 text-blue-700 text-[10px] font-bold px-2 py-0.5 rounded-full border border-blue-200">
                                  Você
                                </span>
                              )}
                              {isBanned && (
                                <span className="bg-red-100 text-red-700 text-[10px] font-bold px-2 py-0.5 rounded-full flex items-center gap-1 border border-red-200">
                                  <ShieldAlert size={10} /> Banido
                                </span>
                              )}
                            </div>
                            <p className="text-xs text-gray-500 truncate">{u.email}</p>
                            <p className="text-[11px] text-gray-400 mt-0.5">
                              {u.cidade ? `${u.cidade}/${u.estado || ''} • ` : ''}
                              {u.item_count || 0} anúncio(s) ativo(s)
                            </p>
                            {u.restrito_por_acordo_desde && (
                              <p className="text-[11px] text-red-700 font-semibold mt-0.5 flex items-center gap-1">
                                <Lock size={11} aria-hidden="true" />
                                Restrito desde{' '}
                                {new Date(u.restrito_por_acordo_desde).toLocaleString('pt-BR', {
                                  dateStyle: 'short',
                                  timeStyle: 'short',
                                })}
                              </p>
                            )}
                          </div>
                        </div>

                        {/* Ações para o usuário */}
                        <div className="flex items-center gap-2 flex-wrap sm:flex-nowrap justify-end">
                          {/* Chat direto com o usuário (não abre chat consigo mesmo) */}
                          {!isSelf && (
                            <button
                              onClick={() => onGoToChatWithUser?.(u.id, u.fullName)}
                              className="px-3 py-1.5 rounded-xl bg-blue-50 hover:bg-blue-100 text-blue-700 text-xs font-semibold flex items-center gap-1.5 transition border border-blue-200"
                              title="Abrir chat direto com o usuário"
                            >
                              <MessageSquare size={14} />
                              <span>Conversar</span>
                            </button>
                          )}

                          {/* Restrição por acordo descumprido (RF052): tirar, com motivo */}
                          {u.restrito_por_acordo_desde && !isSelf && (
                            <button
                              onClick={() => abrirRemoverRestricao(u)}
                              disabled={actionInProgress}
                              className="px-3 py-1.5 rounded-xl bg-red-50 hover:bg-red-100 text-red-700 text-xs font-semibold flex items-center gap-1.5 transition border border-red-200 disabled:opacity-50"
                              title="Tirar a restrição por acordo descumprido (com motivo, no log de auditoria)"
                            >
                              <LockOpen size={14} />
                              <span>Remover restrição</span>
                            </button>
                          )}

                          {/* Sem a lista de admins, só fica o que não depende de saber quem é
                              admin: Conversar, Remover restrição e Desbanir (o servidor não
                              deixa banir admin, então quem está banido não é admin). */}

                          {/* Promoção / Revogação de Administrador */}
                          {!adminsConfirmados ? null : !isTargetAdmin ? (
                            <button
                              onClick={() => abrirAcaoAdmin(u, 'promover')}
                              className="px-3 py-1.5 rounded-xl bg-purple-50 hover:bg-purple-100 text-purple-700 text-xs font-semibold flex items-center gap-1.5 transition border border-purple-200"
                              title="Promover este usuário a Administrador do sistema"
                            >
                              <Shield size={14} className="text-purple-600" />
                              <span>Tornar Admin</span>
                            </button>
                          ) : (
                            !isSelf && (
                              <button
                                onClick={() => abrirAcaoAdmin(u, 'revogar')}
                                className="px-3 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-semibold flex items-center gap-1.5 transition border border-slate-200"
                                title="Revogar privilégios de administrador"
                              >
                                <ShieldAlert size={14} className="text-slate-600" />
                                <span>Revogar Admin</span>
                              </button>
                            )
                          )}

                          {/* Banir / Desbanir */}
                          {isTargetAdmin ? (
                            <span
                              className="px-3 py-1.5 rounded-xl bg-gray-100 text-gray-400 text-xs font-medium cursor-not-allowed flex items-center gap-1.5"
                              title="Administradores não podem ser banidos"
                            >
                              <Shield size={14} />
                              <span>Admin Protegido</span>
                            </span>
                          ) : (
                            (adminsConfirmados || isBanned) && (
                            <button
                              onClick={() => handleBanToggle(u)}
                              disabled={actionInProgress}
                              className={`px-3 py-1.5 rounded-xl text-xs font-semibold flex items-center gap-1.5 transition ${
                                isBanned
                                  ? 'bg-green-50 hover:bg-green-100 text-green-700 border border-green-200'
                                  : 'bg-amber-50 hover:bg-amber-100 text-amber-700 border border-amber-200'
                              }`}
                            >
                              {isBanned ? (
                                <>
                                  <UserCheck size={14} />
                                  <span>Desbanir</span>
                                </>
                              ) : (
                                <>
                                  <UserX size={14} />
                                  <span>Banir Usuário</span>
                                </>
                              )}
                            </button>
                            )
                          )}

                          {/* Excluir Conta Definitivamente (apenas não-admins) */}
                          {adminsConfirmados && !isTargetAdmin && (
                            <button
                              onClick={() => abrirExcluirConta(u)}
                              className="p-1.5 rounded-xl text-red-500 hover:bg-red-50 transition border border-transparent hover:border-red-200"
                              title="Excluir conta definitivamente"
                              aria-label={`Excluir a conta de ${u.fullName}`}
                            >
                              <Trash2 size={16} />
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        )}

        {/* ─── ABA 3: MONITORAR ALUGUÉIS EM TRANSAÇÃO ───────────────────────── */}
        {tab === 'rentals' && !mostrarErroBase && (
          <div className="space-y-4">
            <div className="bg-white border border-gray-200 rounded-2xl p-4 shadow-sm space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h3 className="text-sm font-bold text-gray-900 flex items-center gap-1.5">
                    <Percent size={15} className="text-blue-600" />
                    Tarifas de Pagamento (Split Mercado Pago)
                  </h3>
                  <p className="text-xs text-gray-500 mt-0.5">
                    A tarifa do meio de pagamento é somada ao valor do anúncio no checkout. A taxa do AlugApp sai do valor do locador (marketplace_fee). A rotina diária confere os meios ativos e a taxa efetiva cobrada pelo Mercado Pago.
                  </p>
                </div>
                <button
                  type="button"
                  disabled={sincronizandoTarifas}
                  onClick={async () => {
                    setSincronizandoTarifas(true);
                    const res = await sincronizarTarifasMercadoPago();
                    setSincronizandoTarifas(false);
                    setFeedback({ type: res.success ? 'success' : 'error', text: res.message });
                    if (res.success) loadData();
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-blue-50 hover:bg-blue-100 text-blue-700 text-xs font-semibold border border-blue-200 disabled:opacity-50"
                >
                  <RefreshCw size={13} className={sincronizandoTarifas ? 'animate-spin' : ''} />
                  {sincronizandoTarifas ? 'Sincronizando...' : 'Sincronizar agora'}
                </button>
              </div>

              {errosLeitura.has('tarifas') ? (
                <AvisoSecao texto="Não foi possível carregar as tarifas de pagamento." onTentar={tentarDeNovo} />
              ) : tarifasPagamento.length === 0 ? (
                <p className="text-xs text-gray-500">Nenhuma tarifa carregada (execute a migration V1 no Supabase para editar aqui).</p>
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  {tarifasPagamento.map((t) => {
                    const draft = tarifaRascunho[t.id] ?? {
                      gatewayPct: (t.aliquota_gateway_bps / 100).toFixed(2),
                      plataformaPct: (t.aliquota_plataforma_bps / 100).toFixed(2),
                      fixaReais: (t.tarifa_fixa_centavos / 100).toFixed(2),
                      ativo: t.ativo,
                    };
                    return (
                      <div key={t.id} className="rounded-xl border border-gray-200 bg-gray-50/70 p-3 space-y-2.5 text-xs">
                        <div className="flex items-center justify-between gap-2">
                          <div>
                            <p className="font-bold text-gray-900">{t.rotulo}</p>
                            <p className="text-[11px] text-gray-500">
                              {t.gateway} · {t.metodo}
                              {t.sincronizado_em ? ` · Sincronizado em ${new Date(t.sincronizado_em).toLocaleDateString('pt-BR')}` : ''}
                            </p>
                          </div>
                          <label className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-gray-700 cursor-pointer">
                            <input
                              type="checkbox"
                              checked={draft.ativo}
                              onChange={(e) =>
                                setTarifaRascunho((prev) => ({
                                  ...prev,
                                  [t.id]: { ...draft, ativo: e.target.checked },
                                }))
                              }
                            />
                            Ativo
                          </label>
                        </div>

                        <div className="grid grid-cols-3 gap-2">
                          <label className="space-y-1">
                            <span className="block text-[11px] text-gray-600">Mercado Pago (%)</span>
                            <input
                              type="number"
                              step="0.01"
                              min="0"
                              max="30"
                              value={draft.gatewayPct}
                              onChange={(e) =>
                                setTarifaRascunho((prev) => ({
                                  ...prev,
                                  [t.id]: { ...draft, gatewayPct: e.target.value },
                                }))
                              }
                              className="w-full rounded-lg border border-gray-300 bg-white px-2 py-1 text-xs text-gray-900"
                            />
                          </label>
                          <label className="space-y-1">
                            <span className="block text-[11px] text-gray-600">AlugApp (%)</span>
                            <input
                              type="number"
                              step="0.01"
                              min="0"
                              max="50"
                              value={draft.plataformaPct}
                              onChange={(e) =>
                                setTarifaRascunho((prev) => ({
                                  ...prev,
                                  [t.id]: { ...draft, plataformaPct: e.target.value },
                                }))
                              }
                              className="w-full rounded-lg border border-gray-300 bg-white px-2 py-1 text-xs text-gray-900"
                            />
                          </label>
                          <label className="space-y-1">
                            <span className="block text-[11px] text-gray-600">Fixa (R$)</span>
                            <input
                              type="number"
                              step="0.01"
                              min="0"
                              max="500"
                              value={draft.fixaReais}
                              onChange={(e) =>
                                setTarifaRascunho((prev) => ({
                                  ...prev,
                                  [t.id]: { ...draft, fixaReais: e.target.value },
                                }))
                              }
                              className="w-full rounded-lg border border-gray-300 bg-white px-2 py-1 text-xs text-gray-900"
                            />
                          </label>
                        </div>

                        <div className="flex justify-end">
                          <button
                            type="button"
                            disabled={salvandoTarifaId === t.id}
                            onClick={async () => {
                              const lido = lerRascunhoTarifa(draft);
                              if (!lido.ok) {
                                await avisar({ titulo: 'Tarifa não salva', mensagem: lido.erro, tom: 'erro' });
                                return;
                              }
                              const mudancas = mudancasTarifa(t, { ...lido.tarifa, ativo: draft.ativo });
                              if (mudancas.length === 0) {
                                await avisar({ mensagem: 'Nenhuma alteração para salvar nesta tarifa.' });
                                return;
                              }
                              // Taxa do AlugApp zerada ou meio desativado pesam em todo checkout novo.
                              const sensivel =
                                (lido.tarifa.plataformaBps === 0 && t.aliquota_plataforma_bps > 0) || (t.ativo && !draft.ativo);
                              const salvar = await confirmar({
                                titulo: `Salvar a tarifa "${t.rotulo}"?`,
                                mensagem: `${mudancas.join('\n')}\n\nVale para os próximos pagamentos.`,
                                textoConfirmar: 'Salvar tarifa',
                                tom: sensivel ? 'perigo' : 'padrao',
                              });
                              if (!salvar) return;
                              setSalvandoTarifaId(t.id);
                              const res = await atualizarTarifaPagamento({
                                id: t.id,
                                aliquotaGatewayBps: lido.tarifa.gatewayBps,
                                aliquotaPlataformaBps: lido.tarifa.plataformaBps,
                                tarifaFixaCentavos: lido.tarifa.fixaCentavos,
                                ativo: draft.ativo,
                              });
                              setSalvandoTarifaId(null);
                              setFeedback({ type: res.success ? 'success' : 'error', text: res.message });
                              if (res.success) loadData();
                            }}
                            className="px-3 py-1 rounded-lg bg-slate-900 hover:bg-slate-800 text-white font-semibold disabled:opacity-50"
                          >
                            {salvandoTarifaId === t.id ? 'Salvando...' : 'Salvar tarifa'}
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Reclamações e estornos automáticos: só leitura (RF051). */}
            <AdminReclamacoes alugueis={rentalsList} />

            {!loading && errosLeitura.has('alertas') && (
              <AvisoSecao texto="Não foi possível carregar os alertas do Mercado Pago." onTentar={tentarDeNovo} />
            )}

            {mpAlertas.length > 0 && (
              <div className="bg-red-50 border border-red-200 rounded-2xl p-4 space-y-2">
                <p className="text-xs font-bold text-red-800 flex items-center gap-1.5">
                  <AlertTriangle size={15} />
                  {mpAlertas.length} alerta(s) operacional(is) do Mercado Pago em aberto
                </p>
                {mpAlertas.map((al) => (
                  <div
                    key={al.id}
                    className="bg-white rounded-xl p-3 border border-red-100 flex items-center justify-between gap-3 text-xs"
                  >
                    <div className="min-w-0">
                      <p className="font-bold text-gray-900">
                        [{al.severidade?.toUpperCase()}] {al.tipo}
                        {al.idsolicitacao ? ` · Solicitação #${al.idsolicitacao}` : ''}
                        {al.mp_payment_id ? ` · MP #${al.mp_payment_id}` : ''}
                      </p>
                      {al.detalhes && (
                        <p className="text-gray-500 font-mono text-[11px] truncate">
                          {JSON.stringify(al.detalhes)}
                        </p>
                      )}
                    </div>
                    <button
                      onClick={async () => {
                        const res = await resolverAlertaMp(al.id);
                        setFeedback({ type: res.success ? 'success' : 'error', text: res.message });
                        if (res.success) {
                          setMpAlertas((prev) => prev.filter((x) => x.id !== al.id));
                          loadData();
                        }
                      }}
                      className="px-2.5 py-1 rounded-lg bg-gray-100 hover:bg-gray-200 text-gray-700 font-semibold flex-shrink-0"
                    >
                      Resolver
                    </button>
                  </div>
                ))}
              </div>
            )}

            <div className="bg-white p-3 rounded-2xl border border-gray-200 shadow-sm flex items-center gap-3">
              <Search size={18} className="text-gray-400 ml-2" />
              <input maxLength={LIMITES_TEXTO.busca}
                type="text"
                value={searchRentals}
                onChange={(e) => setSearchRentals(e.target.value)}
                placeholder="Buscar por item, locador, locatário ou status..."
                className="w-full bg-transparent text-sm text-gray-800 placeholder-gray-400 focus:outline-none"
              />
            </div>

            {!loading && !errosLeitura.has('alugueis') && errosLeitura.has('transacoes') && (
              <AvisoSecao
                texto="Não foi possível carregar as transações: período, valor e status do pagamento podem estar incompletos."
                onTentar={tentarDeNovo}
              />
            )}

            {loading ? (
              <div className="p-12 text-center text-gray-500">
                <RefreshCw size={24} className="animate-spin mx-auto mb-2 text-blue-600" />
                Carregando transações e solicitações...
              </div>
            ) : errosLeitura.has('alugueis') ? (
              <ErroCarregar texto="Não foi possível carregar os aluguéis." onTentar={tentarDeNovo} />
            ) : filteredRentals.length === 0 ? (
              <div className="bg-white p-12 text-center rounded-2xl border border-gray-200">
                <Repeat size={40} className="mx-auto text-gray-300 mb-2" />
                <p className="font-semibold text-gray-600">Nenhum aluguel encontrado.</p>
                <p className="text-xs text-gray-400 mt-1">Nenhuma solicitação ou transação registrada.</p>
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {filteredRentals.map((r) => (
                  <div
                    key={r.idsolicitacao}
                    className="bg-white rounded-2xl border border-gray-200 p-4 shadow-sm hover:shadow-md transition flex flex-col justify-between"
                  >
                    <div>
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <span className="p-2 rounded-xl bg-blue-50 text-blue-600">
                            <Repeat size={18} />
                          </span>
                          <div>
                            <h4 className="font-bold text-gray-900 text-sm">{r.item_nome}</h4>
                            <p className="text-[11px] text-gray-400">Solicitação #{r.idsolicitacao}</p>
                          </div>
                        </div>

                        {(() => {
                          const st = STATUS_ALUGUEL_CONFIG[r.status];
                          return (
                            <span
                              className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${
                                st?.badgeCls ?? 'bg-yellow-100 text-yellow-700'
                              }`}
                            >
                              {st?.label ?? r.status}
                            </span>
                          );
                        })()}
                      </div>

                      <div className="mt-3 grid grid-cols-2 gap-2 text-xs">
                        <div className="bg-gray-50 p-2.5 rounded-xl border border-gray-100">
                          <p className="text-[10px] font-semibold text-gray-400 uppercase">Locador</p>
                          <p className="font-bold text-gray-800 truncate">{r.locador_nome}</p>
                          <p className="text-[11px] text-gray-500 truncate">{r.locador_email}</p>
                        </div>
                        <div className="bg-gray-50 p-2.5 rounded-xl border border-gray-100">
                          <p className="text-[10px] font-semibold text-gray-400 uppercase">Locatário</p>
                          <p className="font-bold text-gray-800 truncate">{r.locatario_nome}</p>
                          <p className="text-[11px] text-gray-500 truncate">{r.locatario_email}</p>
                        </div>
                      </div>

                      <div className="mt-3 pt-3 border-t border-gray-100 flex items-center justify-between text-xs">
                        <div className="flex items-center gap-1.5 text-gray-500">
                          <Calendar size={13} />
                          <span>
                            {r.data_inicio ? `${r.data_inicio} até ${r.data_fim}` : 'Período não definido'}
                          </span>
                        </div>
                        <div className="font-bold text-blue-700 text-sm">
                          {fmtBRL(r.valor_total)}
                        </div>
                      </div>

                      {(r.status_pagamento || r.status_devolucao) && (
                        <div className="mt-2 flex gap-2 text-[10px]">
                          {r.status_pagamento && (
                            <span className="px-2 py-0.5 rounded bg-slate-100 text-slate-700 font-medium">
                              Pagamento: {r.status_pagamento}
                            </span>
                          )}
                          {r.status_devolucao && (
                            <span className="px-2 py-0.5 rounded bg-slate-100 text-slate-700 font-medium">
                              Devolução: {r.status_devolucao}
                            </span>
                          )}
                        </div>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* ─── ABA 4: MODERAÇÃO DE AVALIAÇÕES ───────────────────────────────── */}
        {tab === 'reviews' && !mostrarErroBase && (
          <div className="space-y-4">
            <div className="bg-white p-3 rounded-2xl border border-gray-200 shadow-sm flex items-center gap-3">
              <Search size={18} className="text-gray-400 ml-2" />
              <input maxLength={LIMITES_TEXTO.busca}
                type="text"
                value={searchReviews}
                onChange={(e) => setSearchReviews(e.target.value)}
                placeholder="Buscar avaliações por comentário, avaliador ou avaliado..."
                className="w-full bg-transparent text-sm text-gray-800 placeholder-gray-400 focus:outline-none"
              />
              <button
                type="button"
                onClick={() => setSoDenunciadas((v) => !v)}
                aria-pressed={soDenunciadas}
                className={`px-3 py-1.5 rounded-xl text-xs font-semibold whitespace-nowrap flex items-center gap-1.5 border transition ${
                  soDenunciadas
                    ? 'bg-red-600 text-white border-red-600'
                    : 'bg-red-50 text-red-700 border-red-200 hover:bg-red-100'
                }`}
              >
                <Flag size={14} />
                <span>Só denunciadas ({totalAvaliacoesDenunciadas})</span>
              </button>
            </div>

            {erroDenuncias && (
              <p role="alert" className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-xl px-3 py-2">
                Não foi possível carregar as denúncias. Atualize a lista para tentar de novo.
              </p>
            )}

            {loading ? (
              <div className="p-12 text-center text-gray-500">
                <RefreshCw size={24} className="animate-spin mx-auto mb-2 text-blue-600" />
                Carregando avaliações...
              </div>
            ) : errosLeitura.has('avaliacoes') ? (
              <ErroCarregar texto="Não foi possível carregar as avaliações." onTentar={tentarDeNovo} />
            ) : filteredReviews.length === 0 ? (
              <div className="bg-white p-12 text-center rounded-2xl border border-gray-200">
                <Star size={40} className="mx-auto text-gray-300 mb-2" />
                <p className="font-semibold text-gray-600">
                  {soDenunciadas ? 'Nenhuma avaliação denunciada.' : 'Nenhuma avaliação encontrada.'}
                </p>
              </div>
            ) : (
              <div className="space-y-3">
                {filteredReviews.map((rev) => {
                  const denuncias = denunciasPorAvaliacao.get(rev.idavaliacao);
                  const detalhes = denuncias
                    ? denunciasAbertas.filter((d) => d.idavaliacao === rev.idavaliacao && d.detalhe)
                    : [];
                  return (
                  <div
                    key={rev.idavaliacao}
                    className={`bg-white rounded-2xl border p-4 shadow-sm hover:shadow-md transition flex flex-col sm:flex-row sm:items-center justify-between gap-4 ${
                      denuncias ? 'border-red-200' : 'border-gray-200'
                    }`}
                  >
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-2 mb-1">
                        <div className="flex text-amber-400">
                          {Array.from({ length: 5 }).map((_, i) => (
                            <Star
                              key={i}
                              size={14}
                              className={
                                i < (rev.nota <= 5 ? rev.nota : Math.round(rev.nota / 2))
                                  ? 'fill-amber-400 text-amber-400'
                                  : 'text-gray-300'
                              }
                            />
                          ))}
                        </div>
                        <span className="text-xs font-bold text-gray-800">
                          {rev.nota <= 5 ? `${rev.nota} / 5` : `${rev.nota} / 10`}
                        </span>
                        <span className="text-xs text-gray-400">•</span>
                        <span className="text-xs text-gray-500">
                          De: <strong className="text-gray-700">{rev.avaliador_nome}</strong> para:{' '}
                          <strong className="text-gray-700">{rev.avaliado_nome}</strong>
                        </span>
                      </div>

                      <p className="text-sm text-gray-700 italic bg-gray-50 p-2.5 rounded-xl border border-gray-100">
                        "{rev.comentario || 'Sem comentário de texto.'}"
                      </p>

                      <p className="text-[11px] text-gray-400 mt-1">
                        Data: {rev.data_avaliacao ? new Date(rev.data_avaliacao).toLocaleDateString('pt-BR') : '-'}
                      </p>

                      {denuncias && (
                        <div className="mt-2 text-xs text-red-800 bg-red-50 border border-red-200 rounded-xl p-2.5">
                          <p className="font-semibold flex items-center gap-1.5">
                            <Flag size={13} />
                            <span>
                              {denuncias.total === 1 ? '1 denúncia aberta' : `${denuncias.total} denúncias abertas`}:{' '}
                              {denuncias.motivos.map(rotuloMotivoDenuncia).join(', ')}
                            </span>
                          </p>
                          {detalhes.length > 0 && (
                            <ul className="mt-1 space-y-0.5 list-disc pl-5 text-red-700">
                              {detalhes.map((d) => (
                                <li key={d.id} className="break-words">{d.detalhe}</li>
                              ))}
                            </ul>
                          )}
                        </div>
                      )}
                    </div>

                    <div className="flex gap-2 self-end sm:self-center">
                      {denuncias && (
                        <button
                          type="button"
                          onClick={() => abrirDecisaoAvaliacao(rev, 'manter')}
                          className="px-3 py-1.5 rounded-xl bg-green-50 hover:bg-green-100 text-green-700 text-xs font-semibold flex items-center gap-1.5 transition border border-green-200"
                        >
                          <CheckCircle size={14} />
                          <span>Manter</span>
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => abrirDecisaoAvaliacao(rev, 'remover')}
                        className="px-3 py-1.5 rounded-xl bg-red-50 hover:bg-red-100 text-red-600 text-xs font-semibold flex items-center gap-1.5 transition border border-red-200"
                      >
                        <Trash2 size={14} />
                        <span>Remover</span>
                      </button>
                    </div>
                  </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* ─── ABA 5: LOG DE AÇÕES DA FERRAMENTA (AUDITORIA) ─────────────────── */}
        {tab === 'logs' && !mostrarErroBase && (
          <div className="space-y-4">
            <div className="bg-white p-3 rounded-2xl border border-gray-200 shadow-sm flex items-center justify-between gap-3">
              <div className="flex items-center gap-3 flex-1">
                <Search size={18} className="text-gray-400 ml-2" />
                <input maxLength={LIMITES_TEXTO.busca}
                  type="text"
                  value={searchLogs}
                  onChange={(e) => setSearchLogs(e.target.value)}
                  placeholder="Buscar nos logs por admin, ação ou alvo..."
                  className="w-full bg-transparent text-sm text-gray-800 placeholder-gray-400 focus:outline-none"
                />
              </div>

              <span className="px-3 py-1 rounded-xl bg-slate-100 text-slate-600 text-[11px] font-semibold whitespace-nowrap">
                Auditoria imutável (Servidor)
              </span>
            </div>

            {loading ? (
              <div className="p-12 text-center text-gray-500">
                <RefreshCw size={24} className="animate-spin mx-auto mb-2 text-blue-600" />
                Carregando logs de auditoria...
              </div>
            ) : errosLeitura.has('logs') ? (
              <ErroCarregar texto="Não foi possível carregar os logs de auditoria." onTentar={tentarDeNovo} />
            ) : filteredLogs.length === 0 ? (
              <div className="bg-white p-12 text-center rounded-2xl border border-gray-200">
                <FileText size={40} className="mx-auto text-gray-300 mb-2" />
                <p className="font-semibold text-gray-600">Nenhum log de auditoria registrado ainda.</p>
                <p className="text-xs text-gray-400 mt-1">
                  Ações como exclusão de anúncios, banimentos e promoções aparecerão aqui automaticamente.
                </p>
              </div>
            ) : (
              <div className="bg-white rounded-2xl border border-gray-200 overflow-hidden shadow-sm">
                <div className="divide-y divide-gray-100">
                  {filteredLogs.map((log) => {
                    const actionBadge = (() => {
                      switch (log.action) {
                        case 'delete_item':
                          return <span className="bg-red-100 text-red-700 text-[10px] font-bold px-2 py-0.5 rounded-full">Excluiu Anúncio</span>;
                        case 'delete_user':
                          return <span className="bg-red-100 text-red-700 text-[10px] font-bold px-2 py-0.5 rounded-full">Excluiu Usuário</span>;
                        case 'ban_user':
                          return <span className="bg-amber-100 text-amber-700 text-[10px] font-bold px-2 py-0.5 rounded-full">Baniu Usuário</span>;
                        case 'unban_user':
                          return <span className="bg-green-100 text-green-700 text-[10px] font-bold px-2 py-0.5 rounded-full">Desbaniu Usuário</span>;
                        case 'promote_admin':
                          return <span className="bg-purple-100 text-purple-700 text-[10px] font-bold px-2 py-0.5 rounded-full">Promoveu Admin</span>;
                        case 'demote_admin':
                          return <span className="bg-slate-100 text-slate-700 text-[10px] font-bold px-2 py-0.5 rounded-full">Revogou Admin</span>;
                        case 'update_price':
                          return <span className="bg-blue-100 text-blue-700 text-[10px] font-bold px-2 py-0.5 rounded-full">Alterou Preço</span>;
                        case 'delete_review':
                          return <span className="bg-orange-100 text-orange-700 text-[10px] font-bold px-2 py-0.5 rounded-full">Excluiu Avaliação</span>;
                        case 'keep_review':
                          return <span className="bg-green-100 text-green-700 text-[10px] font-bold px-2 py-0.5 rounded-full">Manteve Avaliação</span>;
                        case 'resolve_mp_alert':
                          return <span className="bg-teal-100 text-teal-700 text-[10px] font-bold px-2 py-0.5 rounded-full">Resolveu Alerta MP</span>;
                        case 'update_tarifa_pagamento':
                          return <span className="bg-indigo-100 text-indigo-700 text-[10px] font-bold px-2 py-0.5 rounded-full">Atualizou Tarifa MP</span>;
                        case 'update_categoria_video':
                          return <span className="bg-sky-100 text-sky-700 text-[10px] font-bold px-2 py-0.5 rounded-full">Alterou Vídeo da Categoria</span>;
                        default:
                          return <span className="bg-gray-100 text-gray-700 text-[10px] font-bold px-2 py-0.5 rounded-full">Ação</span>;
                      }
                    })();

                    return (
                      <div key={log.id} className="p-4 hover:bg-gray-50/60 transition flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                        <div className="flex-1">
                          <div className="flex items-center gap-2 flex-wrap mb-1">
                            {actionBadge}
                            <span className="text-xs font-bold text-gray-900">{log.target}</span>
                          </div>
                          <p className="text-xs text-gray-600">{log.details}</p>
                          <p className="text-[11px] text-gray-400 mt-1 flex items-center gap-1">
                            <span>Executado por: <strong className="text-gray-600">{log.admin_email}</strong></span>
                          </p>
                        </div>
                        <div className="text-[11px] text-gray-400 whitespace-nowrap self-end sm:self-center">
                          {new Date(log.timestamp).toLocaleString('pt-BR')}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Modal "Remover restrição" (RF052) */}
      {restricaoTarget && (
        <JanelaSobreposta
          titulo="Remover restrição?"
          icone={<LockOpen size={18} className="text-red-600" aria-hidden="true" />}
          largura="sm"
          aoFechar={fecharRemoverRestricao}
          podeFechar={!actionInProgress}
          rodape={
            <>
              {erroRestricao && <ErroJanela id="remover-restricao-erro" texto={erroRestricao} />}
              <div className="flex gap-2">
                <button
                  type="button"
                  disabled={actionInProgress}
                  onClick={fecharRemoverRestricao}
                  className="flex-1 py-2.5 rounded-xl border border-gray-200 text-gray-700 text-xs font-semibold hover:bg-gray-50 transition disabled:opacity-50"
                >
                  Cancelar
                </button>
                <button
                  type="button"
                  disabled={actionInProgress || !motivoRestricao.trim()}
                  aria-describedby={erroRestricao ? 'remover-restricao-erro' : undefined}
                  onClick={handleConfirmRemoverRestricao}
                  className="flex-1 py-2.5 rounded-xl bg-red-600 hover:bg-red-700 text-white text-xs font-semibold transition flex items-center justify-center gap-1.5 shadow-sm disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  {actionInProgress ? <RefreshCw size={14} className="animate-spin" /> : 'Remover restrição'}
                </button>
              </div>
            </>
          }
        >
          <p className="text-xs text-gray-500">
            {restricaoTarget.fullName} volta a pedir, aceitar pedidos e anunciar. As dívidas de agora continuam
            em aberto no Chat, mas não restringem de novo; um novo descumprimento restringe. A decisão fica no
            log de auditoria.
          </p>

          <div className="mt-4">
            <label htmlFor="motivo-remover-restricao" className="block text-xs font-semibold text-gray-700 mb-1">
              Motivo da remoção
            </label>
            <textarea
              id="motivo-remover-restricao"
              value={motivoRestricao}
              onChange={(e) => setMotivoRestricao(e.target.value)}
              maxLength={500}
              rows={3}
              disabled={actionInProgress}
              placeholder="Ex.: a dívida foi paga por fora e a outra parte confirmou ao suporte"
              className="w-full bg-gray-50 border border-gray-200 rounded-xl px-3 py-2 text-sm text-gray-800 focus:outline-none focus:ring-2 focus:ring-blue-500"
            />
          </div>
        </JanelaSobreposta>
      )}

      {/* ─── MODAL DE CONFIRMAÇÃO DE EXCLUSÃO DE ANÚNCIO ─────────────────────── */}
      {deletingItemId && (
        <JanelaSobreposta
          titulo="Excluir Anúncio Permanentemente?"
          icone={<Trash2 size={18} className="text-red-600" aria-hidden="true" />}
          largura="sm"
          aoFechar={fecharExcluirAnuncio}
          podeFechar={!actionInProgress}
          rodape={
            <>
              {erroExcluirAnuncio && <ErroJanela id="excluir-anuncio-erro" texto={erroExcluirAnuncio} />}
              <div className="flex gap-2">
                <button
                  type="button"
                  disabled={actionInProgress}
                  onClick={fecharExcluirAnuncio}
                  className="flex-1 py-2.5 rounded-xl border border-gray-200 text-gray-700 text-xs font-semibold hover:bg-gray-50 transition disabled:opacity-50"
                >
                  Cancelar
                </button>
                <button
                  type="button"
                  disabled={actionInProgress}
                  aria-describedby={erroExcluirAnuncio ? 'excluir-anuncio-erro' : undefined}
                  onClick={handleConfirmDelete}
                  className="flex-1 py-2.5 rounded-xl bg-red-600 text-white text-xs font-semibold hover:bg-red-700 transition flex items-center justify-center gap-1.5 shadow-sm disabled:opacity-50"
                >
                  {actionInProgress ? (
                    <RefreshCw size={14} className="animate-spin" />
                  ) : (
                    'Excluir'
                  )}
                </button>
              </div>
            </>
          }
        >
          <p className="text-xs text-gray-500">
            Você está prestes a remover o anúncio <strong>"{deletingItemName}"</strong>. Todas as fotos e mensagens associadas serão excluídas do banco de dados.
          </p>
        </JanelaSobreposta>
      )}

      {/* ─── MODAL DE CONFIRMAÇÃO DE EXCLUSÃO DE CONTA DE USUÁRIO ───────────── */}
      {deletingUserTarget && (
        <JanelaSobreposta
          titulo="Excluir Conta Definitivamente?"
          icone={<UserX size={18} className="text-red-600" aria-hidden="true" />}
          largura="sm"
          aoFechar={fecharExcluirConta}
          podeFechar={!actionInProgress}
          rodape={
            <>
              {erroExcluirConta && <ErroJanela id="excluir-conta-erro" texto={erroExcluirConta} />}
              <div className="flex gap-2">
                <button
                  type="button"
                  disabled={actionInProgress}
                  onClick={fecharExcluirConta}
                  className="flex-1 py-2.5 rounded-xl border border-gray-200 text-gray-700 text-xs font-semibold hover:bg-gray-50 transition disabled:opacity-50"
                >
                  Cancelar
                </button>
                <button
                  type="button"
                  disabled={actionInProgress}
                  aria-describedby={erroExcluirConta ? 'excluir-conta-erro' : undefined}
                  onClick={handleConfirmDeleteUser}
                  className="flex-1 py-2.5 rounded-xl bg-red-600 text-white text-xs font-semibold hover:bg-red-700 transition flex items-center justify-center gap-1.5 shadow-sm disabled:opacity-50"
                >
                  {actionInProgress ? (
                    <RefreshCw size={14} className="animate-spin" />
                  ) : (
                    'Confirmar Exclusão'
                  )}
                </button>
              </div>
            </>
          }
        >
          <p className="text-xs text-gray-500">
            Você está prestes a excluir a conta de <strong>"{deletingUserTarget.fullName}"</strong> ({deletingUserTarget.email}).
          </p>
          <p className="text-[11px] text-red-700 bg-red-50 p-2.5 rounded-xl border border-red-200 mt-3">
            Sem contratos, esta ação apaga sem volta os anúncios, fotos, mensagens e transações do usuário.
            Se a pessoa tiver contratos, a conta será anonimizada e os registros do aluguel ficam guardados por 5 anos depois do fim do aluguel.
            Conta com aluguel em andamento não pode ser excluída.
          </p>
        </JanelaSobreposta>
      )}

      {/* ─── MODAL DE DECISÃO SOBRE AVALIAÇÃO (REMOVER / MANTER) ─────────────── */}
      {reviewAction && (
        <JanelaSobreposta
          titulo={reviewAction.acao === 'remover' ? 'Remover avaliação?' : 'Manter avaliação?'}
          icone={
            reviewAction.acao === 'remover' ? (
              <Star size={18} className="text-red-600" aria-hidden="true" />
            ) : (
              <CheckCircle size={18} className="text-green-700" aria-hidden="true" />
            )
          }
          largura="sm"
          aoFechar={fecharDecisaoAvaliacao}
          podeFechar={!actionInProgress}
          rodape={
            <>
              {erroDecisao && <ErroJanela id="decisao-avaliacao-erro" texto={erroDecisao} />}
              <div className="flex gap-2">
                <button
                  type="button"
                  disabled={actionInProgress}
                  onClick={fecharDecisaoAvaliacao}
                  className="flex-1 py-2.5 rounded-xl border border-gray-200 text-gray-700 text-xs font-semibold hover:bg-gray-50 transition disabled:opacity-50"
                >
                  Cancelar
                </button>
                <button
                  type="button"
                  disabled={actionInProgress || (reviewAction.iddenuncia !== null && !motivoDecisao.trim())}
                  aria-describedby={erroDecisao ? 'decisao-avaliacao-erro' : undefined}
                  onClick={handleConfirmReviewAction}
                  className={`flex-1 py-2.5 rounded-xl text-white text-xs font-semibold transition flex items-center justify-center gap-1.5 shadow-sm disabled:opacity-50 disabled:cursor-not-allowed ${
                    reviewAction.acao === 'remover' ? 'bg-red-600 hover:bg-red-700' : 'bg-green-600 hover:bg-green-700'
                  }`}
                >
                  {actionInProgress ? (
                    <RefreshCw size={14} className="animate-spin" />
                  ) : reviewAction.acao === 'remover' ? (
                    'Remover'
                  ) : (
                    'Manter'
                  )}
                </button>
              </div>
            </>
          }
        >
          <p className="text-xs text-gray-500">
            {reviewAction.acao === 'manter'
              ? `A avaliação continua no perfil de ${reviewAction.rev.avaliado_nome}.`
              : `A avaliação sai do perfil de ${reviewAction.rev.avaliado_nome}.`}
            {reviewAction.iddenuncia !== null &&
              ` ${
                reviewAction.totalDenuncias === 1
                  ? 'A denúncia aberta dela é encerrada'
                  : `As ${reviewAction.totalDenuncias} denúncias abertas dela são encerradas`
              } e a decisão fica no log de auditoria.`}
          </p>

          {reviewAction.iddenuncia !== null && (
            <div className="mt-4">
              <label htmlFor="motivo-decisao-avaliacao" className="block text-xs font-semibold text-gray-700 mb-1">
                Motivo da decisão
              </label>
              <textarea
                id="motivo-decisao-avaliacao"
                value={motivoDecisao}
                onChange={(e) => setMotivoDecisao(e.target.value)}
                maxLength={500}
                rows={3}
                disabled={actionInProgress}
                placeholder={
                  reviewAction.acao === 'remover'
                    ? 'Ex.: ofensa ao usuário avaliado, viola os Termos'
                    : 'Ex.: crítica ao aluguel, não viola os Termos'
                }
                className="w-full bg-gray-50 border border-gray-200 rounded-xl px-3 py-2 text-sm text-gray-800 focus:outline-none focus:ring-2 focus:ring-blue-500"
              />
            </div>
          )}
        </JanelaSobreposta>
      )}

      {/* ─── MODAL DE EDIÇÃO DE PREÇOS E DESCONTO ───────────────────────────── */}
      {editingItem && (
        <JanelaSobreposta
          titulo="Gestão Forçada de Preços"
          icone={<Tag size={18} className="text-blue-600" aria-hidden="true" />}
          aoFechar={fecharPrecos}
          podeFechar={!savingPrices}
          rodape={
            <>
              {erroPrecos && <ErroJanela id="precos-erro" texto={erroPrecos} />}
              <div className="flex gap-2">
                <button
                  type="button"
                  disabled={savingPrices}
                  onClick={fecharPrecos}
                  className="flex-1 py-2.5 rounded-xl border border-gray-200 text-gray-700 text-xs font-semibold hover:bg-gray-50 transition disabled:opacity-50"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  form="form-precos-admin"
                  disabled={savingPrices}
                  aria-describedby={erroPrecos ? 'precos-erro' : undefined}
                  className="flex-1 py-2.5 rounded-xl bg-blue-600 text-white text-xs font-semibold hover:bg-blue-700 transition flex items-center justify-center gap-1.5 shadow-sm disabled:opacity-50"
                >
                  {savingPrices ? <RefreshCw size={14} className="animate-spin" /> : 'Salvar Alterações'}
                </button>
              </div>
            </>
          }
        >
          <p className="text-xs text-gray-500">
            Item: <strong>{editingItem.nome}</strong>
          </p>

          <form id="form-precos-admin" onSubmit={handleSavePrices} className="space-y-3 mt-4">
            <div>
              <label htmlFor="preco-diario-admin" className="block text-xs font-semibold text-gray-700 mb-1">
                Aluguel Diário (R$)
              </label>
              <input
                id="preco-diario-admin"
                type="number"
                step="0.01"
                min="0"
                max="999999.99"
                required
                disabled={savingPrices}
                value={editPrices.diario}
                onChange={(e) =>
                  setEditPrices({ ...editPrices, diario: parseFloat(e.target.value) || 0 })
                }
                className="w-full bg-gray-50 border border-gray-200 rounded-xl px-3 py-2 text-sm text-gray-800 focus:outline-none focus:ring-2 focus:ring-blue-500"
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label htmlFor="preco-semanal-admin" className="block text-xs font-semibold text-gray-700 mb-1">
                  Semanal (R$)
                </label>
                <input
                  id="preco-semanal-admin"
                  type="number"
                  step="0.01"
                  min="0"
                  max="6999999.99"
                  disabled={savingPrices}
                  value={editPrices.semana}
                  onChange={(e) =>
                    setEditPrices({ ...editPrices, semana: parseFloat(e.target.value) || 0 })
                  }
                  className="w-full bg-gray-50 border border-gray-200 rounded-xl px-3 py-2 text-sm text-gray-800 focus:outline-none focus:ring-2 focus:ring-blue-500"
                />
              </div>

              <div>
                <label htmlFor="preco-mensal-admin" className="block text-xs font-semibold text-gray-700 mb-1">
                  Mensal (R$)
                </label>
                <input
                  id="preco-mensal-admin"
                  type="number"
                  step="0.01"
                  min="0"
                  max="29999999.99"
                  disabled={savingPrices}
                  value={editPrices.mensal}
                  onChange={(e) =>
                    setEditPrices({ ...editPrices, mensal: parseFloat(e.target.value) || 0 })
                  }
                  className="w-full bg-gray-50 border border-gray-200 rounded-xl px-3 py-2 text-sm text-gray-800 focus:outline-none focus:ring-2 focus:ring-blue-500"
                />
              </div>
            </div>

            <div>
              <label htmlFor="desconto-admin" className="block text-xs font-semibold text-gray-700 mb-1">
                Desconto Percentual Promocional (%)
              </label>
              <div className="flex items-center gap-2">
                <input
                  id="desconto-admin"
                  type="number"
                  min="0"
                  max="99"
                  disabled={savingPrices}
                  value={editPrices.desconto}
                  onChange={(e) =>
                    setEditPrices({
                      ...editPrices,
                      desconto: Math.min(99, Math.max(0, parseInt(e.target.value) || 0)),
                    })
                  }
                  className="w-full bg-gray-50 border border-gray-200 rounded-xl px-3 py-2 text-sm text-gray-800 focus:outline-none focus:ring-2 focus:ring-blue-500"
                />
                <span className="text-xs text-gray-500 font-bold">%</span>
              </div>
              <p className="text-[11px] text-gray-400 mt-1">
                0 = sem desconto. O valor é salvo no campo <code>desconto_percentual</code>.
              </p>
            </div>
          </form>
        </JanelaSobreposta>
      )}

      {/* ─── MODAL DE PROMOÇÃO / REVOGAÇÃO DE ADMINISTRADOR COM SENHA NO SERVIDOR ─ */}
      {adminActionTarget && (
        <JanelaSobreposta
          titulo={
            adminActionTarget.acao === 'promover'
              ? 'Promover a Administrador'
              : 'Revogar Privilégios de Administrador'
          }
          icone={
            <Shield
              size={18}
              className={adminActionTarget.acao === 'promover' ? 'text-purple-600' : 'text-slate-700'}
              aria-hidden="true"
            />
          }
          aoFechar={fecharAcaoAdmin}
          podeFechar={!authLoading}
          rodape={
            <>
              {authError && <ErroJanela id="acao-admin-erro" texto={authError} />}
              <div className="flex gap-2">
                <button
                  type="button"
                  disabled={authLoading}
                  onClick={fecharAcaoAdmin}
                  className="flex-1 py-2.5 rounded-xl border border-gray-200 text-gray-700 text-xs font-semibold hover:bg-gray-50 transition disabled:opacity-50"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  form="form-acao-admin"
                  disabled={authLoading}
                  aria-describedby={authError ? 'acao-admin-erro' : undefined}
                  className={`flex-1 py-2.5 rounded-xl text-white text-xs font-semibold transition flex items-center justify-center gap-1.5 shadow-sm disabled:opacity-50 ${
                    adminActionTarget.acao === 'promover'
                      ? 'bg-purple-600 hover:bg-purple-700'
                      : 'bg-slate-700 hover:bg-slate-800'
                  }`}
                >
                  {authLoading ? (
                    <RefreshCw size={14} className="animate-spin" />
                  ) : adminActionTarget.acao === 'promover' ? (
                    'Confirmar e Promover'
                  ) : (
                    'Confirmar Revogação'
                  )}
                </button>
              </div>
            </>
          }
        >
          <p className="text-xs text-gray-500">
            {adminActionTarget.acao === 'promover' ? (
              <>
                Você está concedendo privilégios de <strong>Administrador do Sistema</strong> para{' '}
                <strong className="text-gray-800">{adminActionTarget.user.fullName}</strong> (
                {adminActionTarget.user.email}).
              </>
            ) : (
              <>
                Você está removendo os privilégios de <strong>Administrador do Sistema</strong> de{' '}
                <strong className="text-gray-800">{adminActionTarget.user.fullName}</strong> (
                {adminActionTarget.user.email}).
              </>
            )}
          </p>
          <p className="text-[11px] text-amber-700 bg-amber-50 p-2.5 rounded-xl border border-amber-200 mt-3">
            Administradores possuem acesso irrestrito ao painel, moderação de anúncios, banimento de contas e gestão de preços.
          </p>

          <form id="form-acao-admin" onSubmit={handleAdminRoleSubmit} className="mt-4">
            <label htmlFor="senha-acao-admin" className="block text-xs font-semibold text-gray-700 mb-1">
              Senha de Segurança de Administrador
            </label>
            <input
              id="senha-acao-admin"
              type="password"
              required
              autoComplete="current-password"
              placeholder="Digite a senha de segurança administrativa"
              value={authPassword}
              onChange={(e) => setAuthPassword(e.target.value)}
              disabled={authLoading}
              className="w-full bg-gray-50 border border-gray-200 rounded-xl px-3 py-2 text-sm text-gray-800 focus:outline-none focus:ring-2 focus:ring-purple-500"
            />
            <p className="text-[11px] text-gray-400 mt-1">
              Validada exclusivamente no servidor (funciona para contas com senha ou Google OAuth).
            </p>
          </form>
        </JanelaSobreposta>
      )}
    </div>
  );
}
