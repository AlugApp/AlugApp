import React, { useState, useCallback } from 'react';
import { supabase } from '../lib/supabaseClient';
import AceitePrivacidade from '../components/AceitePrivacidade';
import { maskCPF, maskPhone, maskDate, maskCEP, validateCPF } from '../lib/validacoes';
import { useAuth } from '../contexts/AuthContext';
import { Loader2, LogOut } from 'lucide-react';
import { LIMITES_TEXTO } from '../lib/limites';
import { VERSAO_TERMOS } from '../lib/termos';

const UFS = ['AC','AL','AP','AM','BA','CE','DF','ES','GO','MA','MT','MS','MG','PA','PB','PR','PE','PI','RJ','RN','RS','RO','RR','SC','SP','SE','TO'];

// Índice único do CPF em users (20261130_cpf_criptografado_aceite.sql).
const INDICE_CPF = 'users_cpf_hash_key';
const MSG_CPF_REPETIDO = 'CPF já cadastrado. Utilize outro CPF ou faça login.';

const inputClass ='w-full bg-gray-100 rounded-xl px-4 py-3 text-gray-800 placeholder-gray-400 focus:outline-none focus:ring-2 focus:ring-blue-500 text-sm';

export default function CompletarPerfil() {
  const { user, refreshProfile } = useAuth();

  const googleName = user?.user_metadata?.full_name || user?.user_metadata?.name || '';
  const googleEmail = user?.email || '';
  const googleAvatar = user?.user_metadata?.avatar_url || '';

  const [formData, setFormData] = useState({
    fullName: googleName,
    cpf: '',
    birthDate: '',
    phone: '',
    gender: '',
    cep: '',
    rua: '',
    numero: '',
    complemento: '',
    bairro: '',
    cidade: '',
    estado: '',
  });

  const [aceite, setAceite] = useState(false);
  const [loading, setLoading] = useState(false);
  const [cepLoading, setCepLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const fetchCep = useCallback(async (digits: string) => {
    if (digits.length !== 8) return;
    setCepLoading(true);
    try {
      const res = await fetch(`https://viacep.com.br/ws/${digits}/json/`);
      const data = await res.json();
      if (!data.erro) {
        setFormData((prev) => ({
          ...prev,
          rua: data.logradouro || prev.rua,
          bairro: data.bairro || prev.bairro,
          cidade: data.localidade || prev.cidade,
          estado: data.uf || prev.estado,
        }));
      }
    } catch {}
    finally { setCepLoading(false); }
  }, []);

  const handleChange = (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => {
    const { name, value } = e.target;
    let v = value;
    if (name === 'cpf') v = maskCPF(value);
    else if (name === 'birthDate') v = maskDate(value);
    else if (name === 'phone') v = maskPhone(value);
    else if (name === 'cep') {
      v = maskCEP(value);
      const digits = value.replace(/\D/g, '');
      if (digits.length === 8) fetchCep(digits);
    } else if (name === 'numero') v = v.replace(/\D/g, '').slice(0, 6);
    setFormData((prev) => ({ ...prev, [name]: v }));
    setError(null);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (!aceite) { setError('Para criar a conta, aceite a Política de Privacidade.'); return; }

    // CPF
    const cpfDigits = formData.cpf.replace(/\D/g, '');
    if (cpfDigits.length !== 11) { setError('CPF deve ter 11 dígitos.'); return; }
    if (!validateCPF(formData.cpf)) { setError('CPF inválido. Verifique os dígitos e tente novamente.'); return; }

    // Telefone
    const phoneDigits = formData.phone.replace(/\D/g, '');
    const ddd = parseInt(phoneDigits.substring(0, 2));
    if (phoneDigits.length !== 11) { setError('Número de celular inválido. Use o formato (XX) 9XXXX-XXXX.'); return; }
    if (ddd < 11 || ddd > 99) { setError('DDD inválido. Verifique o número de telefone.'); return; }
    if (phoneDigits[2] !== '9') { setError('Número de celular inválido. O dígito após o DDD deve ser 9.'); return; }

    // CEP
    const cepDigits = formData.cep.replace(/\D/g, '');
    if (cepDigits.length !== 8) { setError('CEP deve ter 8 dígitos.'); return; }

    // Data de nascimento
    const dateParts = formData.birthDate.split('/');
    const [dStr, mStr, yStr] = dateParts;
    const parsedDate = dateParts.length === 3 ? new Date(`${yStr}-${mStr}-${dStr}`) : null;
    if (!parsedDate || isNaN(parsedDate.getTime()) || yStr?.length !== 4
        || parseInt(mStr) < 1 || parseInt(mStr) > 12
        || parseInt(dStr) < 1 || parseInt(dStr) > 31) {
      setError('Data de nascimento inválida. Use o formato dd/mm/aaaa.');
      return;
    }
    const isoDate = `${yStr}-${mStr}-${dStr}`;

    // Sessão aberta sem o usuário carregado: antes, o envio travava em "SALVANDO...".
    const authId = user?.id;
    if (!authId) {
      setError('Sua conta ainda está carregando. Aguarde um instante e tente de novo.');
      return;
    }

    setLoading(true);

    // CPF duplicado: o banco não responde se um CPF existe (seria um oráculo
    // do CPF mascarado do contrato); o índice único users_cpf_hash_key recusa
    // o repetido ao gravar, e o erro 23505 vira a mensagem abaixo.

    // Telefone duplicado
    const { data: phoneExists } = await supabase.rpc('cadastro_existe', { p_phone: formData.phone });
    if (phoneExists) { setError('Número de celular já cadastrado. Utilize outro número ou faça login.'); setLoading(false); return; }

    const perfil = {
      auth_id: authId,
      fullName: formData.fullName,
      email: googleEmail,
      cpf: formData.cpf,
      birthDate: isoDate,
      phone: formData.phone,
      gender: formData.gender,
      cep: formData.cep,
      rua: formData.rua,
      numero: formData.numero,
      complemento: formData.complemento || null,
      bairro: formData.bairro,
      cidade: formData.cidade,
      estado: formData.estado,
    };
    const salvar = (dados: object) => supabase.from('users').upsert([dados], { onConflict: 'auth_id' });
    // o banco grava a hora dele no lugar da enviada
    const agora = new Date().toISOString();
    const comPrivacidade = { ...perfil, aceite_privacidade_em: agora };
    // A caixa aceita também os Termos de Uso; o banco só aceita a versão vigente.
    let { error: dbError } = await salvar({
      ...comPrivacidade, aceite_termos_em: agora, aceite_termos_versao: VERSAO_TERMOS,
    });
    // Banco ainda sem a migração 20261215: as colunas dos Termos não existem.
    if (dbError?.code === 'PGRST204') ({ error: dbError } = await salvar(comPrivacidade));
    // Banco ainda sem a migração 20261130: a coluna do aceite não existe.
    if (dbError?.code === 'PGRST204') ({ error: dbError } = await salvar(perfil));

    if (dbError) {
      const msg = dbError.message.toLowerCase();
      // 23505 = chave repetida; o nome do índice vem na mensagem e a coluna, nos detalhes.
      const ondeRepetiu = `${msg} ${(dbError.details ?? '').toLowerCase()}`;
      const duplicado = dbError.code === '23505' || msg.includes('duplicate key');
      let text = 'Erro ao salvar perfil. Tente novamente.';
      if (duplicado && (ondeRepetiu.includes(INDICE_CPF) || ondeRepetiu.includes('cpf'))) text = MSG_CPF_REPETIDO;
      else if (duplicado && ondeRepetiu.includes('phone')) text = 'Número de celular já cadastrado. Utilize outro número ou faça login.';
      else if (duplicado) text = 'Dados duplicados. Verifique CPF e telefone informados.';
      else if (msg.includes('date/time') || msg.includes('out of range')) text = 'Data de nascimento inválida. Verifique o formato dd/mm/aaaa.';
      else if (msg.includes('null value') || msg.includes('not null')) text = 'Preencha todos os campos obrigatórios.';
      setError(text);
      setLoading(false);
      return;
    }

    await refreshProfile();
    setLoading(false);
  };

  return (
    <div className="min-h-screen bg-white md:flex md:items-center md:justify-center md:bg-gray-100 md:p-4">
      <div className="md:flex w-full md:max-w-5xl md:bg-white md:rounded-3xl md:shadow-xl md:overflow-hidden">

        {/* TOPO MOBILE / PAINEL ESQUERDO DESKTOP */}
        <div className="bg-blue-700 px-6 py-5 flex items-center gap-3 md:w-64 md:flex-shrink-0 md:flex-col md:items-stretch md:p-8 md:relative">
          <img src="/AlugApp-Branco.png" alt="AlugApp" className="w-10 h-10 md:w-20 md:h-20 md:self-start" />

          {googleAvatar ? (
            <img
              src={googleAvatar}
              alt={googleName}
              className="w-10 h-10 md:w-16 md:h-16 rounded-full border-2 md:border-4 border-white shadow-md md:hidden"
              onError={(e) => { (e.target as HTMLImageElement).style.display = 'none'; }}
            />
          ) : (
            <div className="w-10 h-10 rounded-full bg-blue-500 border-2 border-white flex items-center justify-center text-white text-sm font-bold md:hidden">
              {googleName.charAt(0).toUpperCase()}
            </div>
          )}
          <div className="flex-1 min-w-0 md:hidden">
            <p className="text-white font-semibold text-sm leading-tight truncate">{googleName}</p>
            <p className="text-blue-200 text-xs truncate">{googleEmail}</p>
          </div>

          <button
            type="button"
            onClick={async () => {
              await supabase.rpc('cleanup_orphaned_auth_user', { p_email: googleEmail });
              await supabase.auth.signOut();
            }}
            className="flex items-center gap-1.5 text-blue-200 hover:text-white text-xs transition flex-shrink-0 md:self-start"
          >
            <LogOut className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Cancelar cadastro</span>
          </button>

          <div className="hidden md:flex md:flex-col md:justify-center md:flex-1 gap-5">
            <div className="flex flex-col items-center gap-3">
              {googleAvatar ? (
                <img
                  src={googleAvatar}
                  alt={googleName}
                  className="w-16 h-16 rounded-full border-4 border-white shadow-md"
                  onError={(e) => { (e.target as HTMLImageElement).style.display = 'none'; }}
                />
              ) : (
                <div className="w-16 h-16 rounded-full bg-blue-500 border-4 border-white flex items-center justify-center text-white text-2xl font-bold">
                  {googleName.charAt(0).toUpperCase()}
                </div>
              )}
              <div className="text-center">
                <p className="text-white font-semibold text-sm leading-tight">{googleName}</p>
                <p className="text-blue-200 text-xs mt-0.5 break-all">{googleEmail}</p>
              </div>
            </div>

            <div className="border-t border-blue-500 pt-5">
              <h2 className="text-2xl font-extrabold text-white leading-tight mb-3">
                Quase lá!
              </h2>
              <p className="text-blue-200 text-sm leading-relaxed">
                Complete seu perfil para começar a usar o AlugApp.
              </p>
            </div>
          </div>
        </div>

        {/* FORMULÁRIO */}
        <div className="flex-1 px-6 py-6 md:p-8 md:overflow-y-auto">
          <h2 className="text-2xl md:text-3xl font-bold text-gray-900 text-center mb-1">Complete seu perfil</h2>
          <p className="text-xs text-gray-400 text-center mb-4">Campos com <span className="text-red-500 font-semibold">*</span> são obrigatórios</p>

          {error && (
            <div className="mb-4 p-3 rounded-xl bg-red-50 text-red-600 text-sm font-medium text-center">{error}</div>
          )}

          <p className="text-center text-gray-400 text-sm mb-5">Conectado via Google</p>

          <form onSubmit={handleSubmit} className="space-y-3">

            {/* Nome */}
            <input maxLength={LIMITES_TEXTO.nomeCompleto}
              type="text" name="fullName" value={formData.fullName} onChange={handleChange}
              placeholder="Nome Completo*" className={inputClass} required disabled={loading}
            />

            {/* CPF | Telefone */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <input
                type="text" name="cpf" value={formData.cpf} onChange={handleChange}
                placeholder="CPF*" className={inputClass} required disabled={loading}
              />
              <input
                type="tel" name="phone" value={formData.phone} onChange={handleChange}
                placeholder="Telefone*" className={inputClass} required disabled={loading}
              />
            </div>

            {/* Data de nascimento | Gênero */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <input
                type="text" name="birthDate" value={formData.birthDate} onChange={handleChange}
                placeholder="dd/mm/aaaa*" className={inputClass} required disabled={loading}
              />
              <div className="relative">
                <select
                  name="gender" value={formData.gender} onChange={handleChange}
                  className={`${inputClass} appearance-none pr-10`} required disabled={loading}
                >
                  <option value="">Gênero*</option>
                  <option value="male">Masculino</option>
                  <option value="female">Feminino</option>
                  <option value="other">Outro</option>
                </select>
                <div className="absolute right-0 top-0 h-full w-10 bg-blue-700 rounded-r-xl flex items-center justify-center pointer-events-none">
                  <svg className="w-4 h-4 text-white" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
                  </svg>
                </div>
              </div>
            </div>

            {/* ENDEREÇO */}
            <div className="border-t border-gray-200 pt-3">
              <p className="text-xs font-semibold text-gray-500 uppercase tracking-wider mb-3">Endereço</p>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 mb-3">
                <div className="relative">
                  <input
                    type="text" name="cep" value={formData.cep} onChange={handleChange}
                    placeholder="CEP*" className={inputClass} required disabled={loading}
                  />
                  {cepLoading && <Loader2 className="absolute right-3 top-1/2 -translate-y-1/2 w-4 h-4 text-blue-500 animate-spin" />}
                </div>
                <input maxLength={LIMITES_TEXTO.rua}
                  type="text" name="rua" value={formData.rua} onChange={handleChange}
                  placeholder="Rua / Logradouro*" className={`${inputClass} sm:col-span-2`} required disabled={loading}
                />
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 mb-3">
                <input maxLength={LIMITES_TEXTO.numero}
                  type="text" name="numero" value={formData.numero} onChange={handleChange}
                  placeholder="Número*" className={inputClass} required disabled={loading}
                />
                <input maxLength={LIMITES_TEXTO.complemento}
                  type="text" name="complemento" value={formData.complemento} onChange={handleChange}
                  placeholder="Complemento" className={inputClass} disabled={loading}
                />
                <input maxLength={LIMITES_TEXTO.bairro}
                  type="text" name="bairro" value={formData.bairro} onChange={handleChange}
                  placeholder="Bairro*" className={`${inputClass} col-span-2 sm:col-span-1`} required disabled={loading}
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <input maxLength={LIMITES_TEXTO.cidade}
                  type="text" name="cidade" value={formData.cidade} onChange={handleChange}
                  placeholder="Cidade*" className={inputClass} required disabled={loading}
                />
                <div className="relative">
                  <select
                    name="estado" value={formData.estado} onChange={handleChange}
                    className={`${inputClass} appearance-none pr-10`} required disabled={loading}
                  >
                    <option value="">Estado*</option>
                    {UFS.map((uf) => <option key={uf} value={uf}>{uf}</option>)}
                  </select>
                  <div className="absolute right-0 top-0 h-full w-10 bg-blue-700 rounded-r-xl flex items-center justify-center pointer-events-none">
                    <svg className="w-4 h-4 text-white" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
                    </svg>
                  </div>
                </div>
              </div>
            </div>

            <AceitePrivacidade marcado={aceite} onChange={setAceite} disabled={loading} />

            <button
              type="submit" disabled={loading}
              className="w-full py-3 rounded-full bg-blue-700 text-white font-bold text-base tracking-widest hover:bg-blue-800 transition disabled:opacity-60 flex items-center justify-center gap-2 mt-2"
            >
              {loading ? <><Loader2 className="w-5 h-5 animate-spin" /> SALVANDO...</> : 'CONCLUIR CADASTRO'}
            </button>
          </form>
        </div>

      </div>
    </div>
  );
}
