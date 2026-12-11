import { supabase } from './supabaseClient';
import type { UserProfile } from '../contexts/AuthContext';

/**
 * Versão vigente dos Termos de Uso (RF047). Tem de ser igual à de
 * public.termos_versao_vigente() no banco; ao publicar uma versão nova dos
 * Termos, mudar os dois juntos e todos terão de aceitar de novo.
 */
export const VERSAO_TERMOS = '2026-12-v4';

/** Endereço do AlugApp na web. */
export const URL_SITE = 'https://alugapp.vercel.app';

export const URL_TERMOS = `${URL_SITE}/termos-de-uso.html`;

/**
 * Sem perfil quem decide é a tela de completar o perfil, não esta. Coluna
 * ausente (undefined: banco ainda sem a migração 20261215) não bloqueia
 * ninguém; só null ou outra versão pedem o aceite.
 */
export function precisaAceitarTermos(
  profile: Pick<UserProfile, 'aceite_termos_versao'> | null,
): boolean {
  if (!profile || profile.aceite_termos_versao === undefined) return false;
  return profile.aceite_termos_versao !== VERSAO_TERMOS;
}

/** Registra o aceite da versão vigente; data e hora vêm do servidor. */
export async function aceitarTermos(): Promise<{ ok: true } | { ok: false; erro: string }> {
  const { error } = await supabase.rpc('aceitar_termos', { p_versao: VERSAO_TERMOS });
  if (error) return { ok: false, erro: 'Não foi possível registrar o aceite. Tente novamente.' };
  return { ok: true };
}
