import React, { useEffect, useState } from "react";
import { supabase } from "../lib/supabaseClient";
import { useAuth } from "../contexts/AuthContext";
import { STATUS_ALUGUEL_CONFIG } from "../lib/aluguel";
import { formatarFormaPagamentoMP, formatarStatusPagamentoMP } from "../lib/pagamentos";
import AvaliacoesUsuario from "../components/AvaliacoesUsuario";
import CentralAjuda from "../components/CentralAjuda";
import {
  Star, Edit2, Package, HelpCircle, LogOut,
  ShieldCheck, Bell, Shield, CreditCard,
  User,
  Eye, EyeOff, X, Trash2,
} from "lucide-react";

type Tab = "informacoes" | "seguranca" | "pagamentos";
type MessageState = { type: "success" | "error"; text: string } | null;

interface PerfilProps {
  onGoBack: () => void;
  onLogout: () => void;
  onGoToEditar: () => void;
  onGoToMyAnnouncements: () => void;
  onGoToAdmin?: () => void;
}

export default function Perfil({ onGoBack, onLogout, onGoToEditar, onGoToMyAnnouncements, onGoToAdmin }: PerfilProps) {
  const { user, profile, signOut, isAdmin } = useAuth();
  const [tab, setTab] = useState<Tab>("informacoes");

  // ─── Alterar Senha ────────────────────────────────────────────────────────
  const [showSenha, setShowSenha] = useState(false);
  const [senhaForm, setSenhaForm] = useState({ atual: "", nova: "", confirmar: "" });
  const [showAtual, setShowAtual] = useState(false);
  const [showNova, setShowNova] = useState(false);
  const [showConfirmar, setShowConfirmar] = useState(false);
  const [senhaLoading, setSenhaLoading] = useState(false);
  const [senhaMsg, setSenhaMsg] = useState<MessageState>(null);

  // ─── MFA ──────────────────────────────────────────────────────────────────
  const [showDeleteModal, setShowDeleteModal] = useState(false);
  const [deletePassword, setDeletePassword] = useState('');
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [deleteLoading, setDeleteLoading] = useState(false);
  const [mfaFactors, setMfaFactors] = useState<any[]>([]);
  const [mfaLoading, setMfaLoading] = useState(false);
  const [showMfa, setShowMfa] = useState(false);
  const [mfaEnrollData, setMfaEnrollData] = useState<any>(null);
  const [mfaCode, setMfaCode] = useState("");
  const [mfaMsg, setMfaMsg] = useState<MessageState>(null);

  // Carrega fatores MFA quando entra na aba Segurança
  // Também limpa fatores "unverified" que ficaram pendentes de tentativas anteriores
  useEffect(() => {
    if (tab === "seguranca") {
      supabase.auth.mfa.listFactors().then(async ({ data }: any) => {
        const all = data?.totp ?? [];
        const verified = all.filter((f: any) => f.status === "verified");
        const unverified = all.filter((f: any) => f.status === "unverified");

        // Limpa fatores pendentes de tentativas anteriores
        for (const f of unverified) {
          await supabase.auth.mfa.unenroll({ factorId: f.id });
        }

        setMfaFactors(verified);
      });
    }
  }, [tab]);

  // ─── Histórico de Aluguéis (M11) & Pagamentos (M12) ────────────────────────
  const [showHistorico, setShowHistorico] = useState(false);
  const [historicoLoading, setHistoricoLoading] = useState(false);
  const [historicoLista, setHistoricoLista] = useState<any[]>([]);
  const [historicoFiltro, setHistoricoFiltro] = useState<"todos" | "locador" | "locatario">("todos");
  const [pagamentosLista, setPagamentosLista] = useState<any[]>([]);
  const [pagamentosLoading, setPagamentosLoading] = useState(false);

  const loadHistorico = async () => {
    if (!profile?.id) return;
    setShowHistorico(true);
    setHistoricoLoading(true);
    const { data } = await supabase
      .from("solicitacao_aluguel")
      .select("idsolicitacao, iditem, idlocador, idlocatario, data_inicio_prevista, data_fim_prevista, valor_total_previsto, status, eh_moderacao, item(nome)")
      .or(`idlocador.eq.${profile.id},idlocatario.eq.${profile.id}`)
      .order("idsolicitacao", { ascending: false });
    setHistoricoLista(((data as any[]) || []).filter((s) => !s.eh_moderacao && s.status !== "moderacao"));
    setHistoricoLoading(false);
  };

  useEffect(() => {
    if (tab !== "pagamentos" || !profile?.id) return;
    let ativo = true;
    setPagamentosLoading(true);

    (async () => {
      let { data: pagRows, error } = await supabase
        .from("pagamento")
        .select(
          "idsolicitacao, mp_payment_id, status_mp, valor_centavos, metodo_pagamento, tipo_pagamento, cartao_ultimos4, pago_em, atualizado_em"
        )
        .order("atualizado_em", { ascending: false })
        .limit(20);

      // Compatibilidade caso a coluna cartao_ultimos4 ainda não tenha sido aplicada no SQL Editor
      if (error) {
        const retry = await supabase
          .from("pagamento")
          .select(
            "idsolicitacao, mp_payment_id, status_mp, valor_centavos, metodo_pagamento, tipo_pagamento, pago_em, atualizado_em"
          )
          .order("atualizado_em", { ascending: false })
          .limit(20);
        pagRows = (retry.data as any[]) || [];
      }

      const lista = (pagRows as any[]) || [];
      const solIds = Array.from(
        new Set(lista.map((p) => p.idsolicitacao).filter((v) => v !== null && v !== undefined))
      );

      let solMap = new Map<number, { item_nome?: string; idlocador?: number }>();
      let locadorMap = new Map<number, string>();

      if (solIds.length > 0) {
        const { data: sols } = await supabase
          .from("solicitacao_aluguel")
          .select("idsolicitacao, idlocador, item(nome)")
          .in("idsolicitacao", solIds);

        const locadorIds = Array.from(
          new Set(((sols as any[]) || []).map((s) => s.idlocador).filter(Boolean))
        );

        if (locadorIds.length > 0) {
          const { data: locadores } = await supabase
            .from("perfil_publico")
            .select("id, fullName")
            .in("id", locadorIds);
          ((locadores as any[]) || []).forEach((u) => {
            if (u?.id) locadorMap.set(u.id, u.fullName || "Locador");
          });
        }

        ((sols as any[]) || []).forEach((s) => {
          const itemObj = Array.isArray(s.item) ? s.item[0] : s.item;
          solMap.set(s.idsolicitacao, {
            item_nome: itemObj?.nome,
            idlocador: s.idlocador,
          });
        });
      }

      const enriquecida = lista.map((p) => {
        const info = solMap.get(p.idsolicitacao);
        return {
          ...p,
          item_nome: info?.item_nome || `Solicitação #${p.idsolicitacao}`,
          locador_nome: info?.idlocador ? locadorMap.get(info.idlocador) ?? null : null,
          data_exibicao: p.pago_em || p.atualizado_em,
        };
      });

      if (ativo) {
        setPagamentosLista(enriquecida);
        setPagamentosLoading(false);
      }
    })();

    return () => {
      ativo = false;
    };
  }, [tab, profile?.id]);

  // ─── Stats dinâmicos ──────────────────────────────────────────────────────
  const [itemCount, setItemCount] = useState<number | null>(null);
  const [aluguelCount, setAluguelCount] = useState<number | null>(null);
  const [avaliacaoMedia, setAvaliacaoMedia] = useState<number | null>(null);
  const [showAjuda, setShowAjuda] = useState(false);

  useEffect(() => {
    if (!user?.id || !profile?.id) return;

    // Itens: idlocador é UUID do auth
    supabase
      .from("item")
      .select("iditem", { count: "exact", head: true })
      .eq("idlocador", user.id)
      .then(({ count }) => setItemCount(count ?? 0));

    // Aluguéis: idlocatario é bigint do users
    supabase
      .from("solicitacao_aluguel")
      .select("idsolicitacao", { count: "exact", head: true })
      .eq("idlocatario", profile.id)
      .then(({ count }) => setAluguelCount(count ?? 0));

    // Avaliação média: idavaliado é bigint do users, nota de 1-5
    supabase
      .from("avaliacao")
      .select("nota")
      .eq("idavaliado", profile.id)
      .then(({ data }) => {
        if (data && data.length > 0) {
          const avg = data.reduce((s, r) => s + r.nota, 0) / data.length;
          setAvaliacaoMedia(Math.round(avg * 10) / 10);
        } else {
          setAvaliacaoMedia(null);
        }
      });
  }, [user?.id, profile?.id]);

  // ─── Membro desde ─────────────────────────────────────────────────────────
  const membroDesde = user?.created_at
    ? new Date(user.created_at).toLocaleDateString("pt-BR", { month: "long", year: "numeric" })
    : null;

  const isMfaActive = mfaFactors.length > 0;
  const isEmailVerified = !!user?.email_confirmed_at;

  const genderLabel: Record<string, string> = { male: "Masculino", female: "Feminino", other: "Outro" };

  // ─── Logout ───────────────────────────────────────────────────────────────
  const handleLogout = async () => {
    await signOut();
    onLogout();
  };

  const handleDeleteAccount = () => {
    setDeletePassword('');
    setDeleteError(null);
    setShowDeleteModal(true);
  };

  const isOAuthUser = user?.app_metadata?.provider !== 'email';

  const confirmDeleteAccount = async () => {
    if (!isOAuthUser && !deletePassword) { setDeleteError('Digite sua senha.'); return; }
    setDeleteLoading(true);
    setDeleteError(null);
    const { error } = await supabase.rpc('delete_user_account', { input_password: deletePassword });
    if (error) {
      if (error.message.includes('Senha incorreta')) {
        setDeleteError('Senha incorreta. Tente novamente.');
      } else {
        setDeleteError('Erro ao deletar conta. Tente novamente.');
      }
      setDeleteLoading(false);
      return;
    }
    await signOut();
    onLogout();
  };

  // ─── Alterar Senha ────────────────────────────────────────────────────────
  const handleAlterarSenha = async (e: React.FormEvent) => {
    e.preventDefault();
    setSenhaMsg(null);

    if (senhaForm.nova !== senhaForm.confirmar) {
      setSenhaMsg({ type: "error", text: "As senhas novas não coincidem." });
      return;
    }
    if (senhaForm.nova.length < 6) {
      setSenhaMsg({ type: "error", text: "A nova senha deve ter pelo menos 6 caracteres." });
      return;
    }
    if (!/[A-Z]/.test(senhaForm.nova) || !/[0-9]/.test(senhaForm.nova)) {
      setSenhaMsg({ type: "error", text: "A nova senha deve ter pelo menos 1 letra maiúscula e 1 número." });
      return;
    }

    setSenhaLoading(true);
    try {
      // 1. Verifica a senha atual via re-autenticação
      const { error: verifyError } = await supabase.auth.signInWithPassword({
        email: user!.email!,
        password: senhaForm.atual,
      });

      if (verifyError) {
        setSenhaMsg({ type: "error", text: "Senha atual incorreta." });
        return;
      }

      // 2. Atualiza via Auth (senha hasheada automaticamente)
      const { error: updateError } = await supabase.auth.updateUser({
        password: senhaForm.nova,
      });

      if (updateError) {
        setSenhaMsg({ type: "error", text: "Erro ao atualizar a senha. Tente novamente." });
        return;
      }

      setSenhaMsg({ type: "success", text: "Senha alterada com sucesso!" });
      setSenhaForm({ atual: "", nova: "", confirmar: "" });
      setTimeout(() => setShowSenha(false), 1500);
    } finally {
      setSenhaLoading(false);
    }
  };

  // ─── MFA: Cancelar enrollment pendente ────────────────────────────────────
  const cancelMfaEnroll = async () => {
    // Remove o fator não verificado para que o usuário possa tentar novamente
    if (mfaEnrollData?.id) {
      await supabase.auth.mfa.unenroll({ factorId: mfaEnrollData.id });
    }
    setShowMfa(false);
    setMfaEnrollData(null);
    setMfaCode("");
    setMfaMsg(null);
  };

  // ─── MFA: Iniciar Enrollment ──────────────────────────────────────────────
  const handleMfaEnroll = async () => {
    setMfaLoading(true);
    setMfaMsg(null);
    setMfaCode("");

    // Limpa qualquer fator pendente antes de criar um novo
    const { data: existing } = await supabase.auth.mfa.listFactors();
    const unverified = existing?.totp?.filter((f: any) => f.status === "unverified") ?? [];
    for (const f of unverified) {
      await supabase.auth.mfa.unenroll({ factorId: f.id });
    }

    const { data, error } = await supabase.auth.mfa.enroll({ factorType: "totp" });
    if (error) {
      setMfaMsg({ type: "error", text: error.message });
      setMfaLoading(false);
      return;
    }

    setMfaEnrollData(data);
    setShowMfa(true);
    setMfaLoading(false);
  };

  // ─── MFA: Confirmar código ────────────────────────────────────────────────
  const handleMfaVerify = async (e: React.FormEvent) => {
    e.preventDefault();
    setMfaLoading(true);
    setMfaMsg(null);

    const { data: challenge, error: chError } = await supabase.auth.mfa.challenge({
      factorId: mfaEnrollData.id,
    });

    if (chError || !challenge) {
      setMfaMsg({ type: "error", text: "Erro ao gerar challenge. Tente novamente." });
      setMfaLoading(false);
      return;
    }

    const { error: verifyError } = await supabase.auth.mfa.verify({
      factorId: mfaEnrollData.id,
      challengeId: challenge.id,
      code: mfaCode,
    });

    if (verifyError) {
      setMfaMsg({ type: "error", text: "Código inválido. Verifique e tente novamente." });
    } else {
      setMfaMsg({ type: "success", text: "Verificação em duas etapas ativada!" });
      setMfaFactors([{ id: mfaEnrollData.id, status: "verified" }]);
      setTimeout(() => { setShowMfa(false); setMfaEnrollData(null); }, 1500);
    }
    setMfaLoading(false);
  };

  // ─── MFA: Desativar ───────────────────────────────────────────────────────
  const handleMfaUnenroll = async () => {
    if (!mfaFactors[0] || !window.confirm("Deseja desativar a verificação em duas etapas?")) return;
    setMfaLoading(true);
    const { error } = await supabase.auth.mfa.unenroll({ factorId: mfaFactors[0].id });
    if (!error) setMfaFactors([]);
    setMfaLoading(false);
  };

  const tabLabels: Record<Tab, string> = {
    informacoes: "Informações",
    seguranca: "Segurança",
    pagamentos: "Pagamentos",
  };

  return (
    <div className="min-h-screen bg-gray-100 flex flex-col">

      {/* HEADER */}
      <header className="bg-white px-4 py-3 md:px-0 md:py-0 flex items-center shadow-sm flex-shrink-0">
        <img src="/AlugApp-Azul.png" alt="AlugApp" className="w-10 h-10 md:w-20 md:h-20" />
        <span className="text-lg md:text-2xl font-bold text-blue-600 ml-1 md:-ml-0">AlugApp</span>
      </header>

      {/* SCROLLABLE CONTENT */}
      <div className="flex-1 overflow-y-auto pb-24 px-4 py-6">
        <div className="max-w-4xl mx-auto space-y-4">

          {/* PROFILE CARD */}
          <div className="bg-white rounded-xl overflow-hidden shadow-sm">

            {/* Blue banner */}
            <div className="h-24 bg-blue-700" />

            {/* Avatar + Info */}
            <div className="px-6 pb-5 relative">

              {/* Avatar */}
              <div className="relative inline-block -mt-9 mb-3">
                <div className="w-16 h-16 rounded-full border-4 border-white shadow bg-blue-100 flex items-center justify-center overflow-hidden">
                  {(profile?.avatar_url || user?.user_metadata?.avatar_url) ? (
                    <img
                      src={profile?.avatar_url || user?.user_metadata?.avatar_url}
                      alt="Foto de perfil"
                      className="w-full h-full object-cover"
                    />
                  ) : (
                    <User className="w-8 h-8 text-blue-600" />
                  )}
                </div>
                <span className="absolute bottom-0.5 right-0 w-4 h-4 bg-green-500 rounded-full border-2 border-white" />
              </div>

              {/* Edit button */}
              <button
                onClick={onGoToEditar}
                className="absolute top-4 right-6 flex items-center gap-1.5 border border-gray-300 rounded-lg px-3 py-1.5 text-sm text-gray-700 hover:bg-gray-50 transition"
              >
                <Edit2 className="w-3.5 h-3.5" />
                Editar Perfil
              </button>

              {/* Name */}
              <div className="flex items-center gap-2 mb-1">
                <h2 className="text-lg font-bold text-gray-900">{profile?.fullName || "Usuário"}</h2>
                {isAdmin && (
                  <span className="inline-flex items-center gap-1 text-[11px] font-bold px-2 py-0.5 rounded-full bg-blue-100 text-blue-800 border border-blue-200">
                    <Shield className="w-3 h-3 text-blue-700" /> Admin
                  </span>
                )}
              </div>
              {membroDesde && (
                <p className="text-sm text-gray-500 mb-4">Membro desde {membroDesde}</p>
              )}

              {/* Stats */}
              <div className="flex gap-8 text-sm">
                <div>
                  <div className="flex items-center gap-1 font-bold text-gray-900">
                    <Star className="w-4 h-4 text-yellow-400 fill-yellow-400" />
                    {avaliacaoMedia !== null ? avaliacaoMedia : "—"}
                  </div>
                  <p className="text-gray-400 text-xs">Avaliação</p>
                </div>
                <div>
                  <p className="font-bold text-gray-900">{aluguelCount ?? "—"}</p>
                  <p className="text-gray-400 text-xs">Aluguéis</p>
                </div>
                <div>
                  <p className="font-bold text-gray-900">{itemCount ?? "—"}</p>
                  <p className="text-gray-400 text-xs">Itens</p>
                </div>
              </div>
            </div>

            {/* TABS */}
            <div className="border-t flex text-sm font-medium">
              {(["informacoes", "seguranca", "pagamentos"] as Tab[]).map((t) => (
                <button
                  key={t}
                  onClick={() => setTab(t)}
                  className={`flex-1 py-3 border-b-2 transition ${
                    tab === t
                      ? "border-blue-600 text-blue-600"
                      : "border-transparent text-gray-500 hover:text-gray-700"
                  }`}
                >
                  {tabLabels[t]}
                </button>
              ))}
            </div>

            {/* TAB CONTENT */}
            <div className="px-6 py-5">

              {/* INFORMAÇÕES */}
              {tab === "informacoes" && (
                <div className="space-y-4 text-sm">
                  <div>
                    <p className="text-gray-400 text-xs mb-0.5">E-mail</p>
                    <div className="flex items-center gap-2">
                      <span className="text-gray-800">{profile?.email || user?.email || "—"}</span>
                      {/* Badge de verificação real */}
                      {isEmailVerified ? (
                        <span className="bg-green-100 text-green-700 text-xs font-semibold px-2 py-0.5 rounded-full">
                          Verificado
                        </span>
                      ) : (
                        <span className="bg-yellow-100 text-yellow-700 text-xs font-semibold px-2 py-0.5 rounded-full">
                          Pendente
                        </span>
                      )}
                    </div>
                  </div>
                  <div>
                    <p className="text-gray-400 text-xs mb-0.5">Telefone</p>
                    <span className="text-gray-800">{profile?.phone || "—"}</span>
                  </div>
                  <div className="grid grid-cols-2 gap-4">
                    <div>
                      <p className="text-gray-400 text-xs mb-0.5">CPF</p>
                      <span className="text-gray-800">{profile?.cpf || "—"}</span>
                    </div>
                    <div>
                      <p className="text-gray-400 text-xs mb-0.5">Data de Nascimento</p>
                      <span className="text-gray-800">
                        {profile?.birthDate
                          ? new Date(profile.birthDate + "T00:00:00").toLocaleDateString("pt-BR")
                          : "—"}
                      </span>
                    </div>
                  </div>
                  <div>
                    <p className="text-gray-400 text-xs mb-0.5">Gênero</p>
                    <span className="text-gray-800">{profile?.gender ? genderLabel[profile.gender] ?? profile.gender : "—"}</span>
                  </div>
                  <div>
                    <p className="text-gray-400 text-xs mb-0.5">Endereço</p>
                    <span className="text-gray-800 flex flex-col">
                      {profile?.rua ? (
                        <>
                          <span>{profile.rua}{profile.numero ? `, ${profile.numero}` : ''}{profile.complemento ? ` - ${profile.complemento}` : ''}</span>
                          <span>{profile.bairro ? `${profile.bairro} — ` : ''}{profile.cidade ?? ''}{profile.estado ? `/${profile.estado}` : ''}{profile.cep ? ` · CEP ${profile.cep}` : ''}</span>
                        </>
                      ) : "—"}
                    </span>
                  </div>
                </div>
              )}

              {/* PAGAMENTOS */}
              {tab === "pagamentos" && (
                <div className="space-y-4">
                  <div className="bg-blue-50 border border-blue-200 rounded-xl p-4 flex items-start gap-3">
                    <CreditCard className="w-5 h-5 text-blue-600 flex-shrink-0 mt-0.5" />
                    <div>
                      <p className="text-sm font-semibold text-blue-900">Pagamentos via Mercado Pago</p>
                      <p className="text-xs text-blue-700 mt-0.5">
                        Os pagamentos de aluguel (Pix, cartão de crédito e saldo) são processados com segurança no checkout oficial do Mercado Pago diretamente pelo Chat quando sua solicitação é aceita.
                      </p>
                    </div>
                  </div>

                  <div>
                    <h4 className="text-xs font-semibold text-gray-500 uppercase tracking-wider mb-2">
                      Histórico de Tentativas e Pagamentos
                    </h4>
                    {pagamentosLoading ? (
                      <p className="text-xs text-gray-400 py-3">Carregando pagamentos...</p>
                    ) : pagamentosLista.length === 0 ? (
                      <p className="text-xs text-gray-400 py-3 text-center bg-gray-50 rounded-xl">
                        Nenhum pagamento registrado até o momento.
                      </p>
                    ) : (
                      <div className="space-y-2">
                        {pagamentosLista.map((p, idx) => {
                          const statusInfo = formatarStatusPagamentoMP(p.status_mp);
                          const formaPagamento = formatarFormaPagamentoMP(
                            p.metodo_pagamento,
                            p.tipo_pagamento,
                            p.cartao_ultimos4
                          );
                          const dataFmt = p.data_exibicao
                            ? new Date(p.data_exibicao).toLocaleString("pt-BR", {
                                day: "2-digit",
                                month: "2-digit",
                                year: "numeric",
                                hour: "2-digit",
                                minute: "2-digit",
                              })
                            : null;

                          return (
                            <div
                              key={p.mp_payment_id || `${p.idsolicitacao}-${idx}`}
                              className="border rounded-xl p-3 flex items-start justify-between gap-3 text-xs"
                            >
                              <div className="min-w-0 space-y-0.5">
                                <p className="font-bold text-gray-900 text-sm truncate">
                                  {p.item_nome}
                                </p>
                                {p.locador_nome && (
                                  <p className="text-gray-600 font-medium truncate">
                                    Locador: {p.locador_nome}
                                  </p>
                                )}
                                <p className="text-gray-500">
                                  {formaPagamento}
                                  {dataFmt ? ` · ${dataFmt}` : ""}
                                </p>
                                {p.mp_payment_id && (
                                  <p className="text-[11px] text-gray-400 truncate">
                                    MP #{p.mp_payment_id}
                                  </p>
                                )}
                              </div>
                              <div className="text-right flex-shrink-0">
                                <p className="font-bold text-gray-900 mb-1">
                                  R$ {(Number(p.valor_centavos || 0) / 100).toFixed(2).replace(".", ",")}
                                </p>
                                <span
                                  className={`px-2 py-0.5 rounded-full font-semibold ${statusInfo.className}`}
                                >
                                  {statusInfo.label}
                                </span>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                </div>
              )}

              {/* SEGURANÇA */}
              {tab === "seguranca" && (
                <div className="space-y-2">
                  {/* Alterar Senha */}
                  <button
                    onClick={() => { setSenhaMsg(null); setSenhaForm({ atual: "", nova: "", confirmar: "" }); setShowSenha(true); }}
                    className="w-full flex items-center gap-3 border rounded-xl px-4 py-3 text-sm text-gray-700 hover:bg-gray-50 transition"
                  >
                    <Shield className="w-5 h-5 text-gray-500" />
                    Alterar Senha
                  </button>

                  {/* Notificações */}
                  <button className="w-full flex items-center gap-3 border rounded-xl px-4 py-3 text-sm text-gray-700 hover:bg-gray-50 transition">
                    <Bell className="w-5 h-5 text-gray-500" />
                    Notificações
                  </button>

                  {/* Política de Privacidade */}
                  <a
                    href="https://alugapp.vercel.app/politica-privacidade.html"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="w-full flex items-center gap-3 border rounded-xl px-4 py-3 text-sm text-gray-700 hover:bg-gray-50 transition"
                  >
                    <ShieldCheck className="w-5 h-5 text-gray-500" />
                    Política de Privacidade
                  </a>

                  {/* Deletar Conta */}
                  <button
                    onClick={handleDeleteAccount}
                    className="w-full flex items-center gap-3 border border-red-200 rounded-xl px-4 py-3 text-sm text-red-600 hover:bg-red-50 transition"
                  >
                    <Trash2 className="w-5 h-5" />
                    Deletar Conta
                  </button>

                  {/* MFA — agora funcional */}
                  <button
                    onClick={isMfaActive ? handleMfaUnenroll : handleMfaEnroll}
                    disabled={mfaLoading}
                    className="w-full flex items-center justify-between gap-3 border rounded-xl px-4 py-3 text-sm text-gray-700 hover:bg-gray-50 transition disabled:opacity-60"
                  >
                    <div className="flex items-center gap-3">
                      <ShieldCheck className="w-5 h-5 text-gray-500" />
                      Verificação em Duas Etapas
                    </div>
                    <span className={`font-semibold text-xs px-2 py-0.5 rounded-full ${
                      isMfaActive
                        ? "bg-green-100 text-green-700"
                        : "bg-gray-100 text-gray-500"
                    }`}>
                      {mfaLoading ? "..." : isMfaActive ? "Ativado" : "Desativado"}
                    </span>
                  </button>
                </div>
              )}
            </div>
          </div>

          {/* AÇÕES RÁPIDAS */}
          <div className="bg-white rounded-xl shadow-sm overflow-hidden">
            <div className="px-5 py-4 border-b">
              <h3 className="font-bold text-gray-900">Ações Rápidas</h3>
            </div>
            <div className="divide-y">
              {isAdmin && (
                <button
                  onClick={onGoToAdmin}
                  className="w-full flex items-center justify-between px-5 py-4 text-sm font-semibold text-blue-800 bg-blue-50/70 hover:bg-blue-100/70 transition"
                >
                  <div className="flex items-center gap-3">
                    <Shield className="w-5 h-5 text-blue-600" />
                    <span>Painel de Administração</span>
                  </div>
                  <span className="text-[11px] px-2.5 py-0.5 rounded-full bg-blue-600 text-white font-bold tracking-wide">
                    ADMIN
                  </span>
                </button>
              )}
              <button
                onClick={loadHistorico}
                className="w-full flex items-center gap-3 px-5 py-4 text-sm text-gray-700 hover:bg-gray-50 transition"
              >
                <Package className="w-5 h-5 text-gray-500" />
                Histórico de Aluguéis
              </button>
              <button
                onClick={() => setShowAjuda(true)}
                className="w-full flex items-center gap-3 px-5 py-4 text-sm text-gray-700 hover:bg-gray-50 transition"
              >
                <HelpCircle className="w-5 h-5 text-gray-500" />
                Central de Ajuda
              </button>
              <button
                onClick={handleLogout}
                className="w-full flex items-center gap-3 px-5 py-4 text-sm text-red-600 bg-red-50 hover:bg-red-100 transition"
              >
                <LogOut className="w-5 h-5" />
                Sair da Conta
              </button>
            </div>
          </div>

          {profile?.id && (
            <div className="bg-white rounded-2xl shadow-sm p-5">
              <AvaliacoesUsuario idUsuario={profile.id} />
            </div>
          )}

        </div>
      </div>

      {showAjuda && <CentralAjuda onClose={() => setShowAjuda(false)} />}

      {/* ─── MODAL HISTÓRICO DE ALUGUÉIS (M11) ───────────────────────────────── */}
      {showHistorico && (
        <div className="fixed inset-0 bg-black/40 flex items-center justify-center p-4 z-50">
          <div className="bg-white rounded-2xl w-full max-w-lg max-h-[85vh] flex flex-col shadow-xl overflow-hidden">
            <div className="flex items-center justify-between px-6 py-4 border-b">
              <h2 className="text-lg font-bold text-gray-900">Histórico de Aluguéis</h2>
              <button onClick={() => setShowHistorico(false)} className="text-gray-400 hover:text-gray-600">
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="px-6 pt-3 pb-2 flex gap-2 border-b bg-gray-50">
              {(["todos", "locador", "locatario"] as const).map((f) => (
                <button
                  key={f}
                  onClick={() => setHistoricoFiltro(f)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition ${
                    historicoFiltro === f ? "bg-blue-600 text-white" : "bg-white text-gray-600 border"
                  }`}
                >
                  {f === "todos" ? "Todos" : f === "locador" ? "Como Locador" : "Como Locatário"}
                </button>
              ))}
            </div>
            <div className="flex-1 overflow-y-auto p-6 space-y-3">
              {historicoLoading ? (
                <p className="text-sm text-gray-400 text-center py-8">Carregando histórico...</p>
              ) : (
                (() => {
                  const lista = historicoLista.filter((s) =>
                    historicoFiltro === "todos"
                      ? true
                      : historicoFiltro === "locador"
                      ? s.idlocador === profile?.id
                      : s.idlocatario === profile?.id
                  );
                  if (lista.length === 0) {
                    return <p className="text-sm text-gray-400 text-center py-8">Nenhum aluguel encontrado.</p>;
                  }
                  return lista.map((s) => {
                    const st = STATUS_ALUGUEL_CONFIG[s.status] ?? { label: s.status, badgeCls: "bg-gray-100 text-gray-600" };
                    const papel = s.idlocador === profile?.id ? "Locador" : "Locatário";
                    return (
                      <div key={s.idsolicitacao} className="border border-gray-200 rounded-xl p-3 flex items-center justify-between gap-3">
                        <div className="min-w-0">
                          <p className="text-sm font-bold text-gray-900 truncate">
                            {s.item?.nome ?? `Item #${s.iditem}`}
                          </p>
                          <p className="text-xs text-gray-500">
                            {papel} · {new Date(s.data_inicio_prevista + "T12:00:00").toLocaleDateString("pt-BR")} →{" "}
                            {new Date(s.data_fim_prevista + "T12:00:00").toLocaleDateString("pt-BR")}
                          </p>
                          <p className="text-xs font-bold text-blue-700 mt-0.5">
                            R$ {Number(s.valor_total_previsto).toFixed(2)}
                          </p>
                        </div>
                        <span className={`text-[11px] font-semibold px-2.5 py-1 rounded-full flex-shrink-0 ${st.badgeCls}`}>
                          {st.label}
                        </span>
                      </div>
                    );
                  });
                })()
              )}
            </div>
          </div>
        </div>
      )}

      {/* ─── MODAL DELETAR CONTA ─────────────────────────────────────────────── */}
      {showDeleteModal && (
        <div className="fixed inset-0 bg-black/40 flex items-center justify-center p-4 z-50">
          <div className="bg-white rounded-2xl w-full max-w-sm shadow-xl">
            <div className="flex items-center justify-between px-6 py-4 border-b">
              <h2 className="text-lg font-bold text-red-600">Deletar Conta</h2>
              <button onClick={() => setShowDeleteModal(false)} className="text-gray-400 hover:text-gray-600">
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="px-6 py-5 space-y-4">
              <p className="text-sm text-gray-600">Esta ação é <strong>irreversível</strong>. Todos os seus dados serão removidos permanentemente.</p>
              {isOAuthUser
                ? <p className="text-xs text-gray-400 mt-1">Você entrou via Google — nenhuma senha é necessária. Clique em <strong>Deletar</strong> para confirmar.</p>
                : <p className="text-sm text-gray-600 mt-1">Digite sua senha para confirmar.</p>
              }
              {deleteError && (
                <div className="p-3 rounded-xl bg-red-50 text-red-600 text-sm text-center font-medium">{deleteError}</div>
              )}
              {user?.app_metadata?.provider === 'email' && (
                <input
                  type="password"
                  placeholder="Digite sua senha"
                  value={deletePassword}
                  onChange={(e) => setDeletePassword(e.target.value)}
                  disabled={deleteLoading}
                  className="w-full bg-gray-100 rounded-xl px-4 py-3 text-sm text-gray-800 placeholder-gray-400 focus:outline-none focus:ring-2 focus:ring-red-400"
                />
              )}
              <div className="flex gap-3">
                <button onClick={() => setShowDeleteModal(false)}
                  className="flex-1 border rounded-xl py-2.5 text-sm text-gray-700 font-medium hover:bg-gray-50 transition">
                  Cancelar
                </button>
                <button onClick={confirmDeleteAccount} disabled={deleteLoading}
                  className="flex-1 bg-red-600 text-white rounded-xl py-2.5 text-sm font-semibold hover:bg-red-700 transition disabled:opacity-60">
                  {deleteLoading ? 'Verificando...' : 'Deletar'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ─── MODAL ALTERAR SENHA ─────────────────────────────────────────────── */}
      {showSenha && (
        <div className="fixed inset-0 bg-black/40 flex items-center justify-center p-4 z-50">
          <div className="bg-white rounded-2xl w-full max-w-sm shadow-xl">

            <div className="flex items-center justify-between px-6 py-4 border-b">
              <h2 className="text-lg font-bold text-gray-900">Alterar Senha</h2>
              <button onClick={() => setShowSenha(false)} className="text-gray-400 hover:text-gray-600">
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleAlterarSenha} className="px-6 py-5 space-y-4">

              {senhaMsg && (
                <div className={`p-3 rounded-xl text-sm text-center font-medium ${
                  senhaMsg.type === "success" ? "bg-green-50 text-green-700" : "bg-red-50 text-red-600"
                }`}>
                  {senhaMsg.text}
                </div>
              )}

              {/* Senha atual */}
              <div className="relative">
                <input
                  type={showAtual ? "text" : "password"}
                  placeholder="Senha atual"
                  value={senhaForm.atual}
                  onChange={(e) => setSenhaForm({ ...senhaForm, atual: e.target.value })}
                  required
                  disabled={senhaLoading}
                  className="w-full bg-gray-100 rounded-xl px-4 py-3 pr-10 text-sm text-gray-800 placeholder-gray-400 focus:outline-none focus:ring-2 focus:ring-blue-500"
                />
                <button type="button" aria-label="Mostrar ou ocultar senha" onClick={() => setShowAtual(!showAtual)}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-blue-600">
                  {showAtual ? <EyeOff className="w-5 h-5" /> : <Eye className="w-5 h-5" />}
                </button>
              </div>

              {/* Nova senha */}
              <div className="relative">
                <input
                  type={showNova ? "text" : "password"}
                  placeholder="Nova senha"
                  value={senhaForm.nova}
                  onChange={(e) => setSenhaForm({ ...senhaForm, nova: e.target.value })}
                  required
                  disabled={senhaLoading}
                  className="w-full bg-gray-100 rounded-xl px-4 py-3 pr-10 text-sm text-gray-800 placeholder-gray-400 focus:outline-none focus:ring-2 focus:ring-blue-500"
                />
                <button type="button" aria-label="Mostrar ou ocultar senha" onClick={() => setShowNova(!showNova)}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-blue-600">
                  {showNova ? <EyeOff className="w-5 h-5" /> : <Eye className="w-5 h-5" />}
                </button>
              </div>

              {/* Confirmar nova senha */}
              <div className="relative">
                <input
                  type={showConfirmar ? "text" : "password"}
                  placeholder="Confirmar nova senha"
                  value={senhaForm.confirmar}
                  onChange={(e) => setSenhaForm({ ...senhaForm, confirmar: e.target.value })}
                  required
                  disabled={senhaLoading}
                  className="w-full bg-gray-100 rounded-xl px-4 py-3 pr-10 text-sm text-gray-800 placeholder-gray-400 focus:outline-none focus:ring-2 focus:ring-blue-500"
                />
                <button type="button" aria-label="Mostrar ou ocultar senha" onClick={() => setShowConfirmar(!showConfirmar)}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-blue-600">
                  {showConfirmar ? <EyeOff className="w-5 h-5" /> : <Eye className="w-5 h-5" />}
                </button>
              </div>

              <p className="text-xs text-gray-400">Mínimo 6 caracteres, 1 maiúscula e 1 número.</p>

              <div className="flex gap-3 pt-1">
                <button type="button" onClick={() => setShowSenha(false)}
                  className="flex-1 border rounded-xl py-2.5 text-sm text-gray-700 font-medium hover:bg-gray-50 transition">
                  Cancelar
                </button>
                <button type="submit" disabled={senhaLoading}
                  className="flex-1 bg-blue-600 text-white rounded-xl py-2.5 text-sm font-semibold hover:bg-blue-700 transition disabled:opacity-60">
                  {senhaLoading ? "Salvando..." : "Salvar"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ─── MODAL MFA ENROLLMENT ────────────────────────────────────────────── */}
      {showMfa && mfaEnrollData && (
        <div className="fixed inset-0 bg-black/40 flex items-center justify-center p-4 z-50">
          <div className="bg-white rounded-2xl w-full max-w-sm shadow-xl">

            <div className="flex items-center justify-between px-6 py-4 border-b">
              <h2 className="text-lg font-bold text-gray-900">Ativar Duas Etapas</h2>
              <button onClick={cancelMfaEnroll}
                className="text-gray-400 hover:text-gray-600">
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="px-6 py-5 space-y-4">
              <p className="text-sm text-gray-600 leading-relaxed">
                Escaneie o QR Code com <strong>Google Authenticator</strong>, <strong>Authy</strong> ou qualquer app TOTP:
              </p>

              {/* QR Code — Supabase retorna data URI SVG */}
              <div className="flex justify-center">
                <img
                  src={mfaEnrollData.totp.qr_code}
                  alt="QR Code para MFA"
                  className="w-48 h-48 border rounded-xl p-2"
                />
              </div>

              {/* Chave manual */}
              <div className="bg-gray-50 rounded-xl p-3">
                <p className="text-xs text-gray-400 mb-1">Ou insira a chave manualmente:</p>
                <code className="text-xs text-gray-700 break-all font-mono">
                  {mfaEnrollData.totp.secret}
                </code>
              </div>

              {mfaMsg && (
                <div className={`p-3 rounded-xl text-sm text-center font-medium ${
                  mfaMsg.type === "success" ? "bg-green-50 text-green-700" : "bg-red-50 text-red-600"
                }`}>
                  {mfaMsg.text}
                </div>
              )}

              {/* Campo de verificação */}
              <form onSubmit={handleMfaVerify} className="space-y-3">
                <p className="text-sm text-gray-600">
                  Após escanear, insira o código de 6 dígitos gerado pelo app:
                </p>
                <input
                  type="text"
                  inputMode="numeric"
                  maxLength={6}
                  value={mfaCode}
                  onChange={(e) => setMfaCode(e.target.value.replace(/\D/g, ""))}
                  placeholder="000000"
                  className="w-full bg-gray-100 rounded-xl px-4 py-3 text-center text-2xl tracking-widest text-gray-800 focus:outline-none focus:ring-2 focus:ring-blue-500"
                  required
                  disabled={mfaLoading}
                />
                <div className="flex gap-3">
                  <button
                    type="button"
                    onClick={cancelMfaEnroll}
                    className="flex-1 border rounded-xl py-2.5 text-sm text-gray-700 font-medium hover:bg-gray-50 transition"
                  >
                    Cancelar
                  </button>
                  <button
                    type="submit"
                    disabled={mfaLoading || mfaCode.length !== 6}
                    className="flex-1 bg-blue-600 text-white rounded-xl py-2.5 text-sm font-semibold hover:bg-blue-700 transition disabled:opacity-60"
                  >
                    {mfaLoading ? "Verificando..." : "Ativar"}
                  </button>
                </div>
              </form>
            </div>
          </div>
        </div>
      )}

    </div>
  );
}
