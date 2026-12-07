import React, { useEffect, useState, useCallback } from "react";
import { supabase } from "../lib/supabaseClient";
import { maskCPF, maskPhone, maskCEP, validarImagem, extensaoDaImagem } from '../lib/validacoes';
import { useAuth } from "../contexts/AuthContext";
import {
  ArrowLeft,
  User,
  Loader2,
  X,
} from "lucide-react";
import Cabecalho from "../components/Cabecalho";
import { LIMITES_TEXTO } from "../lib/limites";

interface EditarPerfilProps {
  onGoBack: () => void;
  onGoHome: () => void;
  onGoToMyAnnouncements: () => void;
}

// ─── Lista de UFs ─────────────────────────────────────────────────────────────

const UFS = [
  'AC','AL','AP','AM','BA','CE','DF','ES','GO','MA','MT','MS','MG',
  'PA','PB','PR','PE','PI','RJ','RN','RS','RO','RR','SC','SP','SE','TO',
];

const inputClass =
  "w-full border border-gray-300 rounded-lg px-3 py-2.5 text-sm text-gray-800 placeholder-gray-400 focus:outline-none focus:ring-2 focus:ring-blue-500";

export default function EditarPerfil({ onGoBack, onGoHome, onGoToMyAnnouncements }: EditarPerfilProps) {
  const { user, profile, refreshProfile } = useAuth();
  const [saving, setSaving] = useState(false);
  const [cepLoading, setCepLoading] = useState(false);
  const [avatarUploading, setAvatarUploading] = useState(false);
  const [avatarPreview, setAvatarPreview] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ type: "success" | "error"; text: string } | null>(null);
  const [msgFoto, setMsgFoto] = useState<string | null>(null);
  const [showEmailChange, setShowEmailChange] = useState(false);
  const [newEmail, setNewEmail] = useState("");
  const [emailMsg, setEmailMsg] = useState<{ type: "success" | "error"; text: string } | null>(null);
  const [emailSaving, setEmailSaving] = useState(false);

const [form, setForm] = useState({
    fullName: "",
    cpf: "",
    email: "",
    birthDate: "",
    phone: "",
    gender: "",
    bio: "",
    cep: "",
    rua: "",
    numero: "",
    complemento: "",
    bairro: "",
    cidade: "",
    estado: "",
  });

  const handleAvatarChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !user) return;
    e.target.value = '';
    setMsgFoto(null);
    const erroFoto = validarImagem(file);
    if (erroFoto) { setMsgFoto(erroFoto); return; }
    setAvatarUploading(true);
    const path = `${user.id}.${extensaoDaImagem(file)}`;
    const { error: upErr } = await supabase.storage.from('avatars').upload(path, file, { upsert: true });
    if (upErr) { setMsgFoto('Erro ao enviar foto.'); setAvatarUploading(false); return; }
    const { data: { publicUrl } } = supabase.storage.from('avatars').getPublicUrl(path);
    await supabase.from('users').update({ avatar_url: publicUrl }).eq('auth_id', user.id);
    setAvatarPreview(publicUrl);
    await refreshProfile();
    setAvatarUploading(false);
  };

  const handleAvatarRemove = async () => {
    if (!user) return;
    setAvatarUploading(true);
    await supabase.from('users').update({ avatar_url: null }).eq('auth_id', user.id);
    setAvatarPreview(null);
    await refreshProfile();
    setAvatarUploading(false);
  };

  // Carrega dados do perfil via AuthContext
  useEffect(() => {
    if (profile) {
      setAvatarPreview((profile as any).avatar_url || user?.user_metadata?.avatar_url || null);
      setForm({
        fullName: profile.fullName || "",
        cpf: profile.cpf || "",
        email: profile.email || "",
        birthDate: profile.birthDate || "",
        phone: profile.phone || "",
        gender: profile.gender || "",
        bio: (profile as any).bio || "",
        cep: profile.cep || "",
        rua: profile.rua || "",
        numero: profile.numero || "",
        complemento: profile.complemento || "",
        bairro: profile.bairro || "",
        cidade: profile.cidade || "",
        estado: profile.estado || "",
      });
    } else if (user) {
      setForm((prev) => ({ ...prev, email: user.email || "" }));
    }
  }, [profile, user]);

  // ─── ViaCEP ─────────────────────────────────────────────────────────────
  const fetchCep = useCallback(async (cepDigits: string) => {
    if (cepDigits.length !== 8) return;
    setCepLoading(true);
    try {
      const res = await fetch(`https://viacep.com.br/ws/${cepDigits}/json/`);
      const data = await res.json();
      if (!data.erro) {
        setForm((prev) => ({
          ...prev,
          rua: data.logradouro || prev.rua,
          bairro: data.bairro || prev.bairro,
          cidade: data.localidade || prev.cidade,
          estado: data.uf || prev.estado,
        }));
      }
    } catch {
      // silently ignore
    } finally {
      setCepLoading(false);
    }
  }, []);

  const handleChange = (
    e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>
  ) => {
    const { name, value } = e.target;
    let v = value;

    if (name === 'cpf') {
      v = maskCPF(value);
    } else if (name === 'phone') {
      v = maskPhone(value);
    } else if (name === 'cep') {
      v = maskCEP(value);
      const digits = value.replace(/\D/g, '');
      if (digits.length === 8) fetchCep(digits);
    } else if (name === 'numero') {
      v = v.replace(/\D/g, '').slice(0, 6);
    }

    setForm((prev) => ({ ...prev, [name]: v }));
    setMsg(null);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setMsg(null);

    if (!user) {
      setMsg({ type: "error", text: "Sessão expirada. Faça login novamente." });
      setSaving(false);
      return;
    }

    const { error } = await supabase
      .from("users")
      .update({
        fullName: form.fullName,
        phone: form.phone,
        gender: form.gender,
        cep: form.cep,
        rua: form.rua,
        numero: form.numero,
        complemento: form.complemento || null,
        bairro: form.bairro,
        cidade: form.cidade,
        estado: form.estado,
      })
      .eq("auth_id", user.id);

    if (error) {
      setMsg({ type: "error", text: "Erro ao salvar. Tente novamente." });
    } else {
      await refreshProfile();
      setMsg({ type: "success", text: "Perfil atualizado com sucesso!" });
      setTimeout(() => onGoBack(), 1200);
    }

    setSaving(false);
  };

  const handleEmailChange = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || !newEmail.trim()) return;
    if (newEmail === form.email) {
      setEmailMsg({ type: "error", text: "O novo e-mail é igual ao atual." });
      return;
    }
    if (!/^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$/.test(newEmail)) {
      setEmailMsg({ type: "error", text: "Insira um e-mail válido." });
      return;
    }
    setEmailSaving(true);
    setEmailMsg(null);
    const { error } = await supabase.auth.updateUser({ email: newEmail });
    if (error) {
      setEmailMsg({ type: "error", text: "Erro ao solicitar troca. Tente novamente." });
    } else {
      setEmailMsg({
        type: "success",
        text: `Confirmação enviada para ${form.email}. Clique no link recebido para confirmar a troca.`,
      });
      setNewEmail("");
      setShowEmailChange(false);
    }
    setEmailSaving(false);
  };

return (
    <div className="min-h-screen bg-gray-100 flex flex-col">

      {/* HEADER */}
      <Cabecalho />

      <div className="flex-1 overflow-y-auto pb-24 px-4 py-6">
        <div className="max-w-4xl mx-auto space-y-4">

          {/* CARD DO PERFIL */}
          <div className="bg-white rounded-xl overflow-hidden shadow-sm">

            {/* Banner azul com botões */}
            <div className="h-24 bg-blue-700 flex items-start justify-between px-5 py-4">
              <button
                type="button"
                onClick={onGoBack}
                className="flex items-center gap-1.5 text-white text-sm font-medium hover:text-blue-200 transition"
              >
                <ArrowLeft className="w-4 h-4" />
                Voltar
              </button>
            </div>

            {/* Avatar + título */}
            <div className="px-6 pb-5">
              <div className="relative inline-block -mt-9 mb-3">
                <label className="cursor-pointer block">
                  <div className="w-16 h-16 rounded-full border-4 border-white shadow bg-blue-100 flex items-center justify-center overflow-hidden">
                    {avatarUploading ? (
                      <Loader2 className="w-6 h-6 text-blue-400 animate-spin" />
                    ) : avatarPreview ? (
                      <img src={avatarPreview} alt="Foto" className="w-full h-full object-cover" />
                    ) : (
                      <User className="w-8 h-8 text-blue-600" />
                    )}
                  </div>
                  <span className="absolute bottom-0.5 right-0 w-5 h-5 bg-blue-600 rounded-full border-2 border-white flex items-center justify-center">
                    <svg className="w-2.5 h-2.5 text-white" fill="currentColor" viewBox="0 0 20 20">
                      <path d="M13.586 3.586a2 2 0 112.828 2.828l-.793.793-2.828-2.828.793-.793zM11.379 5.793L3 14.172V17h2.828l8.38-8.379-2.83-2.828z" />
                    </svg>
                  </span>
                  <input type="file" accept="image/*" className="hidden" onChange={handleAvatarChange} disabled={avatarUploading} />
                </label>
                {avatarPreview && !avatarUploading && (
                  <button
                    type="button"
                    onClick={handleAvatarRemove}
                    className="absolute -top-1 -left-1 w-5 h-5 bg-red-500 rounded-full border-2 border-white flex items-center justify-center hover:bg-red-600 transition"
                    title="Remover foto"
                  >
                    <X className="w-2.5 h-2.5 text-white" />
                  </button>
                )}
              </div>
              <p className="font-bold text-gray-900">Editar Perfil</p>
            </div>
          </div>

          {/* FORMULÁRIO */}
          <div className="bg-white rounded-xl shadow-sm p-6">

            {msgFoto && (
              <div role="alert" className="mb-5 p-3 rounded-xl text-sm text-center font-medium bg-red-50 text-red-600">
                {msgFoto}
              </div>
            )}

            <form id="editar-form" onSubmit={handleSave} className="space-y-4">

              {/* Nome Completo | CPF */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="text-xs font-semibold text-gray-700 mb-1 block">
                    Nome Completo <span className="text-red-500">*</span>
                  </label>
                  <input maxLength={LIMITES_TEXTO.nomeCompleto}
                    type="text"
                    name="fullName"
                    value={form.fullName}
                    onChange={handleChange}
                    placeholder="Nome completo"
                    className={inputClass}
                    required
                  />
                </div>
                <div>
                  <label className="text-xs font-semibold text-gray-400 mb-1 flex items-center gap-1">
                    CPF
                    <span className="text-xs font-normal text-gray-400 normal-case tracking-normal">(não editável)</span>
                  </label>
                  <input
                    type="text"
                    value={form.cpf}
                    readOnly
                    className="w-full border border-gray-200 rounded-lg px-3 py-2.5 text-sm text-gray-400 bg-gray-100 cursor-not-allowed select-none"
                  />
                </div>
              </div>

              {/* E-mail | Data de Nascimento */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="text-xs font-semibold text-gray-700 mb-1 flex items-center justify-between">
                    <span>E-mail</span>
                    <button
                      type="button"
                      onClick={() => { setShowEmailChange(!showEmailChange); setEmailMsg(null); setNewEmail(""); }}
                      className="text-xs text-blue-600 font-medium hover:underline normal-case tracking-normal"
                    >
                      {showEmailChange ? "Cancelar" : "Alterar"}
                    </button>
                  </label>
                  <input maxLength={LIMITES_TEXTO.email}
                    type="email"
                    value={form.email}
                    readOnly
                    className="w-full border border-gray-200 rounded-lg px-3 py-2.5 text-sm text-gray-400 bg-gray-100 cursor-not-allowed select-none"
                  />
                </div>
                <div>
                  <label className="text-xs font-semibold text-gray-400 mb-1 flex items-center gap-1">
                    Data de Nascimento
                    <span className="text-xs font-normal text-gray-400 normal-case tracking-normal">(não editável)</span>
                  </label>
                  <input
                    type="date"
                    value={form.birthDate}
                    readOnly
                    className="w-full border border-gray-200 rounded-lg px-3 py-2.5 text-sm text-gray-400 bg-gray-100 cursor-not-allowed"
                  />
                </div>
              </div>

              {/* Telefone | Gênero */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="text-xs font-semibold text-gray-700 mb-1 block">
                    Telefone <span className="text-red-500">*</span>
                  </label>
                  <input
                    type="tel"
                    name="phone"
                    value={form.phone}
                    onChange={handleChange}
                    placeholder="(00) 00000-0000"
                    className={inputClass}
                    required
                  />
                </div>
                <div>
                  <label className="text-xs font-semibold text-gray-700 mb-1 block">
                    Gênero <span className="text-red-500">*</span>
                  </label>
                  <div className="relative">
                    <select
                      name="gender"
                      value={form.gender}
                      onChange={handleChange}
                      className={`${inputClass} appearance-none pr-10`}
                      required
                    >
                      <option value="">Selecione</option>
                      <option value="male">Masculino</option>
                      <option value="female">Feminino</option>
                      <option value="other">Outro</option>
                    </select>
                    <div className="absolute right-0 top-0 h-full w-10 bg-blue-700 rounded-r-lg flex items-center justify-center pointer-events-none">
                      <svg className="w-4 h-4 text-white" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
                      </svg>
                    </div>
                  </div>
                </div>
              </div>

              {/* ── ENDEREÇO ──────────────────────────────────────────── */}
              <div className="border-t border-gray-200 pt-4 mt-2">
                <p className="text-xs font-semibold text-gray-500 uppercase tracking-wider mb-3">Endereço</p>

                {/* CEP | Rua */}
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 mb-4">
                  <div>
                    <label className="text-xs font-semibold text-gray-700 mb-1 block">
                      CEP <span className="text-red-500">*</span>
                    </label>
                    <div className="relative">
                      <input
                        type="text"
                        name="cep"
                        value={form.cep}
                        onChange={handleChange}
                        placeholder="CEP"
                        className={inputClass}
                        required
                      />
                      {cepLoading && (
                        <Loader2 className="absolute right-3 top-1/2 -translate-y-1/2 w-4 h-4 text-blue-500 animate-spin" />
                      )}
                    </div>
                  </div>
                  <div className="sm:col-span-2">
                    <label className="text-xs font-semibold text-gray-700 mb-1 block">
                      Rua / Logradouro <span className="text-red-500">*</span>
                    </label>
                    <input maxLength={LIMITES_TEXTO.rua}
                      type="text"
                      name="rua"
                      value={form.rua}
                      onChange={handleChange}
                      placeholder="Rua / Logradouro"
                      className={inputClass}
                      required
                    />
                  </div>
                </div>

                {/* Número | Complemento | Bairro */}
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-4 mb-4">
                  <div>
                    <label className="text-xs font-semibold text-gray-700 mb-1 block">
                      Número <span className="text-red-500">*</span>
                    </label>
                    <input maxLength={LIMITES_TEXTO.numero}
                      type="text"
                      name="numero"
                      value={form.numero}
                      onChange={handleChange}
                      placeholder="Nº"
                      className={inputClass}
                      required
                    />
                  </div>
                  <div>
                    <label className="text-xs font-semibold text-gray-700 mb-1 block">Complemento</label>
                    <input maxLength={LIMITES_TEXTO.complemento}
                      type="text"
                      name="complemento"
                      value={form.complemento}
                      onChange={handleChange}
                      placeholder="Apto, Bloco..."
                      className={inputClass}
                    />
                  </div>
                  <div className="col-span-2 sm:col-span-1">
                    <label className="text-xs font-semibold text-gray-700 mb-1 block">
                      Bairro <span className="text-red-500">*</span>
                    </label>
                    <input maxLength={LIMITES_TEXTO.bairro}
                      type="text"
                      name="bairro"
                      value={form.bairro}
                      onChange={handleChange}
                      placeholder="Bairro"
                      className={inputClass}
                      required
                    />
                  </div>
                </div>

                {/* Cidade | Estado */}
                <div className="grid grid-cols-2 gap-4">
                  <div>
                    <label className="text-xs font-semibold text-gray-700 mb-1 block">
                      Cidade <span className="text-red-500">*</span>
                    </label>
                    <input maxLength={LIMITES_TEXTO.cidade}
                      type="text"
                      name="cidade"
                      value={form.cidade}
                      onChange={handleChange}
                      placeholder="Cidade"
                      className={inputClass}
                      required
                    />
                  </div>
                  <div>
                    <label className="text-xs font-semibold text-gray-700 mb-1 block">
                      Estado <span className="text-red-500">*</span>
                    </label>
                    <div className="relative">
                      <select
                        name="estado"
                        value={form.estado}
                        onChange={handleChange}
                        className={`${inputClass} appearance-none pr-10`}
                        required
                      >
                        <option value="">UF</option>
                        {UFS.map((uf) => (
                          <option key={uf} value={uf}>{uf}</option>
                        ))}
                      </select>
                      <div className="absolute right-0 top-0 h-full w-10 bg-blue-700 rounded-r-lg flex items-center justify-center pointer-events-none">
                        <svg className="w-4 h-4 text-white" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
                        </svg>
                      </div>
                    </div>
                  </div>
                </div>
              </div>

              {/* Biografia */}
              <div>
                <label className="text-xs font-semibold text-gray-700 mb-1 block">Biografia</label>
                <textarea maxLength={LIMITES_TEXTO.bio}
                  name="bio"
                  value={form.bio}
                  onChange={handleChange}
                  placeholder="Conte um pouco sobre você..."
                  className={`${inputClass} min-h-[100px] resize-none`}
                />
              </div>

              {msg && (
                <div role={msg.type === "error" ? "alert" : "status"} className={`p-3 rounded-xl text-sm text-center font-medium ${
                  msg.type === "success" ? "bg-green-50 text-green-700" : "bg-red-50 text-red-600"
                }`}>
                  {msg.text}
                </div>
              )}

              {/* Salvar fica no fim do formulário, depois do último campo (#208). */}
              <div className="flex gap-3 pt-2">
                <button
                  type="button"
                  onClick={onGoBack}
                  className="flex-1 h-12 border border-gray-200 rounded-xl text-gray-700 font-semibold text-sm hover:bg-gray-50 transition"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="flex-1 h-12 bg-blue-600 text-white rounded-xl font-semibold text-sm hover:bg-blue-700 transition disabled:opacity-60 flex items-center justify-center gap-2"
                >
                  {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : null}
                  {saving ? "Salvando..." : "Salvar Alterações"}
                </button>
              </div>

            </form>
          </div>

          {/* SEÇÃO TROCA DE E-MAIL */}
          {showEmailChange && (
            <div className="bg-blue-50 border border-blue-200 rounded-xl p-5 mt-4">
              <h3 className="text-sm font-semibold text-blue-800 mb-1">Alterar E-mail</h3>
              <p className="text-xs text-blue-600 mb-3">
                Um link de confirmação será enviado para <strong>{form.email}</strong>. Clique nele para confirmar a troca.
              </p>
              {emailMsg && (
                <div className={`mb-3 p-3 rounded-lg text-xs font-medium ${emailMsg.type === "success" ? "bg-green-50 text-green-700" : "bg-red-50 text-red-600"}`}>
                  {emailMsg.text}
                </div>
              )}
              <form onSubmit={handleEmailChange} className="flex gap-2">
                <input maxLength={LIMITES_TEXTO.email}
                  type="email"
                  value={newEmail}
                  onChange={(e) => { setNewEmail(e.target.value); setEmailMsg(null); }}
                  placeholder="Novo e-mail"
                  className="flex-1 border border-blue-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 bg-white"
                  required
                  disabled={emailSaving}
                />
                <button
                  type="submit"
                  disabled={emailSaving || !newEmail.trim()}
                  className="px-4 py-2 bg-blue-600 text-white text-sm font-semibold rounded-lg hover:bg-blue-700 transition disabled:opacity-60"
                >
                  {emailSaving ? "Enviando..." : "Confirmar"}
                </button>
              </form>
            </div>
          )}

        </div>
      </div>

    </div>
  );
}
