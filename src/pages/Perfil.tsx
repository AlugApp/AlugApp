import React, { useEffect, useState } from "react";
import { supabase } from "../lib/supabaseClient";
import { useAuth } from "../contexts/AuthContext";
import AvaliacoesUsuario from "../components/AvaliacoesUsuario";
import CentralAjuda from "../components/CentralAjuda";
import { confirmar } from "../lib/dialogo";
import {
  Star, Edit2, Package, HelpCircle, LogOut,
  ShieldCheck, Bell, Shield, CreditCard,
  User, ChevronRight,
  Eye, EyeOff, X, Trash2, Receipt, Heart, FileText,
} from "lucide-react";
import Cabecalho from "../components/Cabecalho";
import ConfigNotificacoes from "../components/ConfigNotificacoes";
import { useFavoritos } from "../contexts/FavoritosContext";
import { usePreferenciasNotificacao } from "../contexts/PreferenciasNotificacaoContext";
import { contarDesligadas } from "../lib/preferenciasNotificacao";
import { validarSenha } from "../lib/validacoes";
import {
  buscarMinhaContaRecebedor,
  ContaRecebedorResumo,
  iniciarOAuthMercadoPago,
  textoTaxaAlugappLocador,
} from "../lib/pagamentos";
import { isNativeApp } from "../lib/deepLink";
import { useTaxaAlugapp } from "../hooks/useTaxaAlugapp";

type Tab = "informacoes" | "seguranca" | "pagamentos";
type MessageState = { type: "success" | "error"; text: string } | null;

interface PerfilProps {
  onGoBack: () => void;
  onLogout: () => void;
  onGoToEditar: () => void;
  onGoToMyAnnouncements: () => void;
  onGoToAdmin?: () => void;
  onGoToHistorico: () => void;
  onGoToPagamentos: () => void;
  onGoToFavoritos: () => void;
}

export default function Perfil({ onGoBack, onLogout, onGoToEditar, onGoToMyAnnouncements, onGoToAdmin, onGoToHistorico, onGoToPagamentos, onGoToFavoritos }: PerfilProps) {
  const favoritos = useFavoritos();
  const { user, profile, signOut, isAdmin } = useAuth();
  const [tab, setTab] = useState<Tab>("informacoes");
  const taxaAlugapp = useTaxaAlugapp();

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
  const [contaMp, setContaMp] = useState<ContaRecebedorResumo | null>(null);
  const [oauthLoading, setOauthLoading] = useState(false);

  useEffect(() => {
    buscarMinhaContaRecebedor("mercadopago").then(setContaMp);
  }, []);

  const handleConectarMp = async () => {
    if (oauthLoading) return;
    setOauthLoading(true);
    const { authorizeUrl, error } = await iniciarOAuthMercadoPago(
      undefined,
      isNativeApp() ? "app" : "web"
    );
    setOauthLoading(false);
    if (authorizeUrl) {
      window.location.assign(authorizeUrl);
    } else if (error) {
      setSenhaMsg({ type: "error", text: error });
    }
  };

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

  // ─── Stats dinâmicos ──────────────────────────────────────────────────────
  const [itemCount, setItemCount] = useState<number | null>(null);
  const [aluguelCount, setAluguelCount] = useState<number | null>(null);
  const [avaliacaoMedia, setAvaliacaoMedia] = useState<number | null>(null);
  const [showAjuda, setShowAjuda] = useState(false);
  const [showNotificacoes, setShowNotificacoes] = useState(false);
  const prefsNotificacao = usePreferenciasNotificacao();
  const notificacoesDesligadas = prefsNotificacao ? contarDesligadas(prefsNotificacao.prefs) : 0;

  useEffect(() => {
    if (!user?.id || !profile?.id) return;

    // Itens: idlocador é UUID do auth
    supabase
      .from("item")
      .select("iditem", { count: "exact", head: true })
      .eq("idlocador", user.id)
      .is("excluido_em", null)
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
      } else if (error.message.includes('aluguel em andamento')) {
        setDeleteError(error.message);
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
    const erroSenha = validarSenha(senhaForm.nova);
    if (erroSenha) {
      setSenhaMsg({ type: "error", text: erroSenha });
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
    if (!mfaFactors[0]) return;
    const desativar = await confirmar({
      titulo: "Desativar a verificação em duas etapas?",
      mensagem: "Sua conta volta a pedir só a senha para entrar.",
      textoConfirmar: "Desativar",
      tom: "perigo",
    });
    if (!desativar) return;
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
      <Cabecalho />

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
                  <div className="border border-gray-200 rounded-xl p-4 space-y-3 bg-white">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <p className="text-sm font-semibold text-gray-900">
                          Conta de Recebimento (Mercado Pago)
                        </p>
                        <p className="text-xs text-gray-500 mt-0.5">
                          Necessária para receber aluguéis diretamente na sua conta. Quem aluga paga o valor do anúncio mais a tarifa do Pix ou do cartão. {textoTaxaAlugappLocador(undefined, taxaAlugapp)}
                        </p>
                      </div>
                      <span
                        className={`text-[11px] font-semibold px-2.5 py-0.5 rounded-full whitespace-nowrap ${
                          contaMp?.conectada
                            ? "bg-green-100 text-green-700"
                            : contaMp?.status === "revogada"
                              ? "bg-red-100 text-red-700"
                              : "bg-amber-100 text-amber-700"
                        }`}
                      >
                        {contaMp?.conectada
                          ? "Conectada"
                          : contaMp?.status === "revogada"
                            ? "Reconectar"
                            : "Não conectada"}
                      </span>
                    </div>
                    {contaMp?.conectada && contaMp.resumo?.label && (
                      <p className="text-xs text-gray-600 bg-gray-50 px-3 py-2 rounded-lg">
                        Conta vinculada: <strong>{contaMp.resumo.label}</strong>
                      </p>
                    )}
                    <button
                      type="button"
                      onClick={handleConectarMp}
                      disabled={oauthLoading}
                      className="w-full py-2.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold transition disabled:opacity-60"
                    >
                      {oauthLoading
                        ? "Redirecionando para o Mercado Pago..."
                        : contaMp?.conectada
                          ? "Reconectar ou trocar conta Mercado Pago"
                          : "Conectar conta Mercado Pago"}
                    </button>
                  </div>

                  <div className="bg-blue-50 border border-blue-200 rounded-xl p-4 flex items-start gap-3">
                    <CreditCard className="w-5 h-5 text-blue-600 flex-shrink-0 mt-0.5" />
                    <div>
                      <p className="text-sm font-semibold text-blue-900">Pagamentos via Mercado Pago</p>
                      <p className="text-xs text-blue-700 mt-0.5">
                        Os pagamentos de aluguel (Pix e cartão de crédito) são processados com segurança no checkout oficial do Mercado Pago diretamente pelo Chat quando sua solicitação é aceita.
                      </p>
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={onGoToPagamentos}
                    className="w-full flex items-center justify-between gap-3 border rounded-xl px-4 py-3 text-sm text-gray-700 hover:bg-gray-50 transition"
                  >
                    <span className="flex items-center gap-3 text-left">
                      <Package className="w-5 h-5 text-gray-500 flex-shrink-0" />
                      <span>
                        <span className="block font-semibold text-gray-900">Histórico de pagamentos</span>
                        <span className="block text-xs text-gray-500">O que você pagou e o que recebeu pelos seus itens</span>
                      </span>
                    </span>
                    <ChevronRight className="w-4 h-4 text-gray-400 flex-shrink-0" />
                  </button>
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

                  {/* Notificações (#202): abre a tela de configuração por cima do Perfil */}
                  <button
                    type="button"
                    onClick={() => setShowNotificacoes(true)}
                    className="w-full flex items-center justify-between gap-3 border rounded-xl px-4 py-3 text-sm text-gray-700 hover:bg-gray-50 transition"
                  >
                    <span className="flex items-center gap-3">
                      <Bell className="w-5 h-5 text-gray-500" />
                      Notificações
                    </span>
                    <span className="flex items-center gap-2">
                      <span className={`font-semibold text-xs px-2 py-0.5 rounded-full ${
                        notificacoesDesligadas === 0 ? "bg-green-100 text-green-700" : "bg-amber-100 text-amber-700"
                      }`}>
                        {notificacoesDesligadas === 0
                          ? "Todas ligadas"
                          : notificacoesDesligadas === 1 ? "1 desligada" : `${notificacoesDesligadas} desligadas`}
                      </span>
                      <ChevronRight className="w-4 h-4 text-gray-400" />
                    </span>
                  </button>

                  {/* Termos de Uso */}
                  <a
                    href="https://alugapp.vercel.app/termos-de-uso.html"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="w-full flex items-center gap-3 border rounded-xl px-4 py-3 text-sm text-gray-700 hover:bg-gray-50 transition"
                  >
                    <FileText className="w-5 h-5 text-gray-500" />
                    Termos de Uso
                  </a>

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
              {favoritos?.ativo && (
                <button
                  onClick={onGoToFavoritos}
                  className="w-full flex items-center justify-between px-5 py-4 text-sm text-gray-700 hover:bg-gray-50 transition"
                >
                  <span className="flex items-center gap-3">
                    <Heart className="w-5 h-5 text-red-500" />
                    Favoritos
                  </span>
                  {favoritos.total > 0 && (
                    <span className="text-xs font-semibold text-gray-500 bg-gray-100 px-2 py-0.5 rounded-full">
                      {favoritos.total}
                    </span>
                  )}
                </button>
              )}
              <button
                onClick={onGoToHistorico}
                className="w-full flex items-center gap-3 px-5 py-4 text-sm text-gray-700 hover:bg-gray-50 transition"
              >
                <Package className="w-5 h-5 text-gray-500" />
                Histórico de aluguéis
              </button>
              <button
                onClick={onGoToPagamentos}
                className="w-full flex items-center gap-3 px-5 py-4 text-sm text-gray-700 hover:bg-gray-50 transition"
              >
                <Receipt className="w-5 h-5 text-gray-500" />
                Histórico de pagamentos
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
      {showNotificacoes && <ConfigNotificacoes onFechar={() => setShowNotificacoes(false)} />}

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
              <p className="text-sm text-gray-600">Esta ação é <strong>irreversível</strong>. Sem aluguéis com contrato, todos os seus dados são apagados.</p>
              <p className="text-xs text-gray-500">Se você tiver aluguéis com contrato, a conta é anonimizada: seus dados pessoais saem do perfil, e o contrato, os pagamentos e as mensagens desses aluguéis ficam guardados por 5 anos depois do fim do aluguel, como dizem os Termos de Uso. Com um aluguel em andamento, conclua ou cancele antes de excluir.</p>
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
