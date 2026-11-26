import { supabase } from './supabaseClient';
import { extrairErroEdgeFunction } from './pagamentos';
import { User } from '@supabase/supabase-js';
import { UserProfile } from '../contexts/AuthContext';

import revokedAdminsData from '../config/revoked_admins.json';

// Lista de e-mails de administradores autorizados por padrão
const DEFAULT_ADMIN_EMAILS: string[] = [
  'mateusjoaquim10@gmail.com',
  'lucascarmonab@gmail.com',
  'paniaguacaua@gmail.com',
  'pedro.martins@firstdecision.com.br',
];

function isRpcIndisponivel(error: { code?: string; message?: string } | null | undefined): boolean {
  if (!error) return false;
  return (
    error.code === 'PGRST202' ||
    error.code === '42883' ||
    /could not find the function/i.test(error.message ?? '')
  );
}

/**
 * Recupera os e-mails de administradores cuja permissão foi revogada via configuração de repositório
 */
export function getRevokedAdmins(): string[] {
  const fileRevoked: string[] = Array.isArray(revokedAdminsData) ? (revokedAdminsData as string[]) : [];
  return Array.from(new Set(fileRevoked.map((e) => e.trim().toLowerCase())));
}

/**
 * Verifica se o e-mail teve o papel de admin revogado
 */
export function isRevokedAdmin(email?: string | null): boolean {
  if (!email) return false;
  return getRevokedAdmins().includes(email.trim().toLowerCase());
}

/**
 * Mantida por compatibilidade; promoções dinâmicas agora residem exclusivamente no banco (tabela admins)
 */
export function getPromotedAdmins(): string[] {
  return [];
}

/**
 * Obtém a lista de e-mails com privilégios de administrador (filtrando revogados)
 */
export function getAdminEmails(): string[] {
  const envEmails = process.env.REACT_APP_ADMIN_EMAILS
    ? process.env.REACT_APP_ADMIN_EMAILS.split(',').map((e) => e.trim().toLowerCase())
    : [];

  const revoked = getRevokedAdmins();
  const all = [...DEFAULT_ADMIN_EMAILS, ...envEmails];
  return Array.from(new Set(all.map((e) => e.toLowerCase()))).filter((e) => !revoked.includes(e));
}

/**
 * Busca no servidor a lista real de e-mails administradores registrados na tabela public.admins.
 */
export async function listarAdminsServidor(): Promise<string[]> {
  try {
    const { data, error } = await supabase.rpc('admin_listar_admins');
    if (error) {
      if (isRpcIndisponivel(error)) {
        return getAdminEmails();
      }
      return getAdminEmails();
    }

    const emails = Array.isArray(data)
      ? data
          .map((row: { email?: string }) => String(row?.email ?? '').trim().toLowerCase())
          .filter((e) => Boolean(e) && !isRevokedAdmin(e))
      : [];

    return emails.length > 0 ? Array.from(new Set(emails)) : getAdminEmails();
  } catch {
    return getAdminEmails();
  }
}

async function alterarAdminServidor(params: {
  email: string;
  fullName?: string;
  senhaAdmin: string;
  acao: 'promover' | 'revogar';
}): Promise<{ success: boolean; message: string }> {
  const email = params.email.trim().toLowerCase();
  const senhaAdmin = params.senhaAdmin.trim();

  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return { success: false, message: 'E-mail de usuário inválido.' };
  }

  if (!senhaAdmin) {
    return {
      success: false,
      message: 'Informe a senha de segurança de administrador para autorizar esta operação.',
    };
  }

  try {
    const { data, error } = await supabase.functions.invoke('admin-promover-usuario', {
      body: {
        email,
        acao: params.acao,
        senhaAdmin,
      },
    });

    if (error) {
      const msg = await extrairErroEdgeFunction(
        error,
        params.acao === 'promover'
          ? 'Falha ao promover administrador no servidor.'
          : 'Falha ao revogar administrador no servidor.'
      );
      return { success: false, message: msg };
    }

    if (data?.error) {
      return { success: false, message: String(data.error) };
    }

    return {
      success: true,
      message:
        data?.message ||
        (params.acao === 'promover'
          ? `Usuário ${params.fullName || email} promovido a Administrador com sucesso.`
          : `Privilégios de administrador de ${params.fullName || email} revogados com sucesso.`),
    };
  } catch (err) {
    return {
      success: false,
      message:
        err instanceof Error
          ? err.message
          : 'Erro ao comunicar com o servidor administrativo.',
    };
  }
}

/**
 * Promove um usuário a Administrador via Edge Function (valida JWT + admin + senha mestra no servidor)
 */
export async function promoteToAdmin(target: {
  id?: number;
  auth_id?: string;
  email: string;
  fullName?: string;
  senhaAdmin: string;
}): Promise<{ success: boolean; message: string }> {
  return alterarAdminServidor({
    email: target.email,
    fullName: target.fullName,
    senhaAdmin: target.senhaAdmin,
    acao: 'promover',
  });
}

/**
 * Revoga privilégios de administrador de um usuário via Edge Function no servidor
 */
export async function demoteAdmin(target: {
  email: string;
  fullName?: string;
  senhaAdmin: string;
}): Promise<{ success: boolean; message: string }> {
  return alterarAdminServidor({
    email: target.email,
    fullName: target.fullName,
    senhaAdmin: target.senhaAdmin,
    acao: 'revogar',
  });
}

/**
 * Verifica se um usuário possui papel de administrador (RBAC).
 * Checa metadados do Supabase Auth, perfil do banco e lista autorizada.
 */
export function isAdmin(
  user?: Partial<User> | null,
  profile?: Partial<UserProfile> | null
): boolean {
  if (!user && !profile) return false;

  const email = (user?.email || profile?.email || '').trim().toLowerCase();

  // Se o usuário teve a permissão revogada via script ou ação administrativa, nega imediatamente
  if (email && isRevokedAdmin(email)) {
    return false;
  }

  // 1. Verifica app_metadata do Supabase Auth. user_metadata NÃO é usado:
  //    o próprio usuário pode alterá-lo com supabase.auth.updateUser().
  const appRole = (user?.app_metadata as any)?.role;
  if (appRole === 'admin') return true;

  // 2. Verifica propriedades no perfil se existirem
  if (profile?.role === 'admin' || profile?.is_admin === true) return true;

  // 3. Verifica correspondência por e-mail na lista autorizada
  if (email && getAdminEmails().includes(email)) return true;

  return false;
}

// ─── Moderação de Usuários (Banimento no servidor) ─────────────────────────────

/**
 * Mantida por compatibilidade; banimentos agora residem exclusivamente no banco (users.is_banned)
 */
export function getBannedIdentifiers(): string[] {
  return [];
}

/**
 * Verifica se o perfil retornado pelo servidor está banido (nunca confia em localStorage)
 */
export function isUserBanned(target?: unknown): boolean {
  if (typeof target === 'object' && target !== null) {
    return Boolean((target as { is_banned?: boolean }).is_banned);
  }
  return false;
}

/**
 * Bane um usuário exclusivamente no banco via RPC SECURITY DEFINER (users.is_banned = true).
 * REGRA ESTRITA DE PROTEÇÃO: É estritamente proibido banir contas de administradores.
 */
export async function banUser(target: {
  id?: number;
  auth_id?: string;
  email: string;
  fullName?: string;
}): Promise<{ success: boolean; message: string }> {
  const email = target.email.trim().toLowerCase();

  if (isAdmin({ email }, { email })) {
    return {
      success: false,
      message: 'Ação não permitida: Não é possível banir um usuário administrador.',
    };
  }

  if (!target.id || !Number.isInteger(target.id)) {
    return {
      success: false,
      message: 'ID do usuário inválido para banimento.',
    };
  }

  try {
    const { error } = await supabase.rpc('admin_definir_banimento', {
      p_iduser: target.id,
      p_banido: true,
    });
    if (error) {
      return {
        success: false,
        message: error.message || 'Não foi possível banir o usuário no servidor.',
      };
    }
  } catch (err) {
    return {
      success: false,
      message: err instanceof Error ? err.message : 'Erro ao banir o usuário no servidor.',
    };
  }

  return { success: true, message: `Usuário ${target.fullName || email} banido com sucesso.` };
}

/**
 * Remove o banimento de um usuário exclusivamente no banco via RPC SECURITY DEFINER (users.is_banned = false)
 */
export async function unbanUser(target: {
  id?: number;
  auth_id?: string;
  email: string;
}): Promise<{ success: boolean; message: string }> {
  const email = target.email.trim().toLowerCase();

  if (!target.id || !Number.isInteger(target.id)) {
    return {
      success: false,
      message: 'ID do usuário inválido para revogar banimento.',
    };
  }

  try {
    const { error } = await supabase.rpc('admin_definir_banimento', {
      p_iduser: target.id,
      p_banido: false,
    });
    if (error) {
      return {
        success: false,
        message: error.message || 'Não foi possível revogar o banimento no servidor.',
      };
    }
  } catch (err) {
    return {
      success: false,
      message: err instanceof Error ? err.message : 'Erro ao revogar o banimento no servidor.',
    };
  }

  return { success: true, message: `Banimento de ${email} revogado com sucesso.` };
}

// ─── Moderação de Anúncios ───────────────────────────────────────────────────

/**
 * Exclusão forçada de anúncio com remoção cascateada de integridade referencial no servidor.
 */
export async function forceDeleteItem(iditem: number): Promise<{ success: boolean; message: string }> {
  try {
    const { data: rpcSuccess, error: rpcErr } = await supabase.rpc('admin_delete_item', {
      p_iditem: iditem,
    });

    if (rpcErr) {
      return {
        success: false,
        message: rpcErr.message || 'Não foi possível excluir o anúncio no servidor.',
      };
    }

    if (!rpcSuccess) {
      return {
        success: false,
        message: 'A exclusão do anúncio não foi confirmada pelo servidor.',
      };
    }

    return { success: true, message: 'Anúncio removido com sucesso pela moderação.' };
  } catch (err: any) {
    return { success: false, message: err?.message || 'Erro inesperado ao excluir anúncio.' };
  }
}

// ─── Exclusão Definitiva de Contas de Usuários ──────────────────────────────

/**
 * Exclusão definitiva de conta de usuário com remoção de vínculos em cascata no servidor.
 * Proteção estrita: Não permite excluir contas de administradores.
 */
export async function deleteUserAccount(target: {
  id: number;
  email: string;
  fullName?: string;
}): Promise<{ success: boolean; message: string }> {
  try {
    const email = target.email.trim().toLowerCase();
    if (isAdmin({ email }, { email })) {
      return {
        success: false,
        message: 'Ação não permitida: Não é possível excluir a conta de um administrador.',
      };
    }

    const { data: rpcSuccess, error: rpcErr } = await supabase.rpc('admin_delete_user', {
      p_iduser: target.id,
    });

    if (rpcErr) {
      return {
        success: false,
        message: rpcErr.message || 'Não foi possível excluir a conta no servidor.',
      };
    }

    if (!rpcSuccess) {
      return {
        success: false,
        message: 'A exclusão da conta não foi confirmada pelo servidor.',
      };
    }

    return {
      success: true,
      message: `Conta de ${target.fullName || email} excluída definitivamente.`,
    };
  } catch (err: any) {
    return { success: false, message: err?.message || 'Erro inesperado ao excluir conta.' };
  }
}

// ─── Moderação de Avaliações ─────────────────────────────────────────────────

/**
 * Remove uma avaliação cadastrada na plataforma via RPC administrativa
 */
export async function deleteAvaliacao(idavaliacao: number): Promise<{ success: boolean; message: string }> {
  try {
    const { data: rpcSuccess, error: rpcErr } = await supabase.rpc('admin_delete_avaliacao', {
      p_idavaliacao: idavaliacao,
    });

    if (rpcErr) {
      return {
        success: false,
        message: rpcErr.message || 'Erro ao remover avaliação no servidor.',
      };
    }

    if (!rpcSuccess) {
      return {
        success: false,
        message: 'A exclusão da avaliação não foi confirmada pelo servidor.',
      };
    }

    return { success: true, message: 'Avaliação removida com sucesso.' };
  } catch (err: any) {
    return { success: false, message: err?.message || 'Erro ao remover avaliação.' };
  }
}

// ─── Gestão de Preços e Descontos ─────────────────────────────────────────────

/**
 * Atualização forçada de preços e aplicação/remoção de descontos via RPC com log de auditoria no servidor
 */
export async function updateItemPricing(
  iditem: number,
  params: {
    diario: number;
    semana: number;
    mensal: number;
    desconto_percentual?: number | null;
  }
): Promise<{ success: boolean; message: string }> {
  try {
    const { error: rpcErr } = await supabase.rpc('admin_atualizar_precos_item', {
      p_iditem: iditem,
      p_diario: params.diario,
      p_semana: params.semana,
      p_mensal: params.mensal,
      p_desconto_percentual: params.desconto_percentual ?? null,
    });

    if (!rpcErr) {
      return { success: true, message: 'Preços e desconto atualizados com sucesso.' };
    }

    if (!isRpcIndisponivel(rpcErr)) {
      return { success: false, message: `Erro ao atualizar valores: ${rpcErr.message}` };
    }

    // Fallback controlado caso a migration 20261126 ainda não tenha sido aplicada no banco
    const updatePayload: Record<string, any> = {
      valor_aluguel_diario: params.diario,
      valor_aluguel_semana: params.semana,
      valor_aluguel_mensal: params.mensal,
      desconto_percentual: params.desconto_percentual ?? null,
    };

    const { error } = await supabase
      .from('item')
      .update(updatePayload)
      .eq('iditem', iditem)
      .select('iditem')
      .single();

    if (error) {
      return { success: false, message: `Erro ao atualizar valores: ${error.message}` };
    }

    return { success: true, message: 'Preços e desconto atualizados com sucesso.' };
  } catch (err: any) {
    return { success: false, message: err?.message || 'Erro inesperado ao atualizar preços.' };
  }
}

/**
 * Marca um alerta operacional do Mercado Pago como resolvido no servidor
 */
export async function resolverAlertaMp(id: number): Promise<{ success: boolean; message: string }> {
  try {
    const { error: rpcErr } = await supabase.rpc('admin_resolver_alerta_mp', { p_id: id });
    if (!rpcErr) {
      return { success: true, message: 'Alerta marcado como resolvido.' };
    }

    if (!isRpcIndisponivel(rpcErr)) {
      return { success: false, message: rpcErr.message || 'Erro ao resolver alerta.' };
    }

    const { error } = await supabase.from('mp_alertas').update({ resolvido: true }).eq('id', id);
    if (error) {
      return { success: false, message: error.message || 'Erro ao resolver alerta.' };
    }
    return { success: true, message: 'Alerta marcado como resolvido.' };
  } catch (err: any) {
    return { success: false, message: err?.message || 'Erro ao resolver alerta.' };
  }
}

// ─── Sistema de Log de Ações da Ferramenta (Auditoria Server-Side Imutável) ──

export interface AdminAuditLog {
  id: string;
  timestamp: string;
  admin_email: string;
  action:
    | 'delete_item'
    | 'delete_user'
    | 'ban_user'
    | 'unban_user'
    | 'promote_admin'
    | 'demote_admin'
    | 'update_price'
    | 'delete_review'
    | 'resolve_mp_alert';
  target: string;
  details?: string;
}

/**
 * Carrega os logs imutáveis de auditoria diretamente da tabela server-side public.admin_audit_logs
 */
export async function listarLogsAuditoriaAdmin(): Promise<AdminAuditLog[]> {
  try {
    const { data, error } = await supabase
      .from('admin_audit_logs')
      .select('id, criado_em, admin_email, acao, alvo, detalhes')
      .order('criado_em', { ascending: false })
      .limit(300);

    if (error || !Array.isArray(data)) {
      return [];
    }

    return data.map((row: any) => ({
      id: String(row.id),
      timestamp: String(row.criado_em ?? ''),
      admin_email: String(row.admin_email ?? ''),
      action: row.acao as AdminAuditLog['action'],
      target: String(row.alvo ?? ''),
      details: row.detalhes ? String(row.detalhes) : undefined,
    }));
  } catch {
    return [];
  }
}

/** @deprecated Mantida apenas por compatibilidade; logs agora residem exclusivamente no banco. */
export function getAdminAuditLogs(): AdminAuditLog[] {
  return [];
}

/** @deprecated Mantida apenas por compatibilidade; escrita de auditoria ocorre apenas no servidor. */
export function addAdminAuditLog(_entry: {
  admin_email: string;
  action: AdminAuditLog['action'];
  target: string;
  details?: string;
}): void {
  // No-op: auditoria gravada exclusivamente via SECURITY DEFINER / service_role no servidor.
}

/** @deprecated Mantida apenas por compatibilidade; logs de auditoria são imutáveis no servidor. */
export function clearAdminAuditLogs(): void {
  // No-op
}
