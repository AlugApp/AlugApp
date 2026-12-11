import { supabase } from './supabaseClient';
import { extrairErroEdgeFunction, formatarCentavosBRL, formatarPercentualBps } from './pagamentos';
import { User } from '@supabase/supabase-js';
import { UserProfile } from '../contexts/AuthContext';
import type { MotivoDenuncia } from './avaliacoes';

// Quem é admin está só no banco (tabela admins + is_admin()). O app não guarda
// mais e-mails de admin no código: tudo o que vai no código do site é público,
// e uma lista aqui não dá nem tira poder nenhum no servidor (#205).

function isRpcIndisponivel(error: { code?: string; message?: string } | null | undefined): boolean {
  if (!error) return false;
  return (
    error.code === 'PGRST202' ||
    error.code === '42883' ||
    /could not find the function/i.test(error.message ?? '')
  );
}

/**
 * Mantida por compatibilidade; promoções dinâmicas agora residem exclusivamente no banco (tabela admins)
 */
export function getPromotedAdmins(): string[] {
  return [];
}

/**
 * E-mails de admin opcionais da configuração do build (REACT_APP_ADMIN_EMAILS), só
 * para a tela; em produção fica vazio. A permissão de verdade vem de is_admin().
 */
export function getAdminEmails(): string[] {
  const envEmails = process.env.REACT_APP_ADMIN_EMAILS
    ? process.env.REACT_APP_ADMIN_EMAILS.split(',').map((e) => e.trim().toLowerCase())
    : [];
  return Array.from(new Set(envEmails.filter(Boolean)));
}

/**
 * Busca no servidor a lista real de e-mails administradores registrados na tabela public.admins.
 * Devolve null quando a leitura falha: sem a lista, o painel mostraria os
 * admins como usuários comuns (com "Banir", lixeira e "Tornar Admin"), então
 * a tela avisa e esconde essas ações até a lista carregar.
 */
export async function listarAdminsServidor(): Promise<string[] | null> {
  try {
    const { data, error } = await supabase.rpc('admin_listar_admins');
    if (error || !Array.isArray(data)) {
      return null;
    }

    const emails = data
      .map((row: { email?: string }) => String(row?.email ?? '').trim().toLowerCase())
      .filter(Boolean);

    return emails.length > 0 ? Array.from(new Set(emails)) : getAdminEmails();
  } catch {
    return null;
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

  // 1. Verifica app_metadata do Supabase Auth. user_metadata NÃO é usado:
  //    o próprio usuário pode alterá-lo com supabase.auth.updateUser().
  const appRole = (user?.app_metadata as any)?.role;
  if (appRole === 'admin') return true;

  // 2. Verifica propriedades no perfil se existirem
  if (profile?.role === 'admin' || profile?.is_admin === true) return true;

  // 3. Lista opcional do build (vazia em produção; ver getAdminEmails)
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
 * O servidor devolve 'excluido' ou, se o anúncio tiver aluguel com contrato,
 * 'excluido_logico' (o anúncio só sai do ar e o histórico fica guardado).
 */
export async function forceDeleteItem(iditem: number): Promise<{ success: boolean; message: string }> {
  try {
    const { data: resultado, error: rpcErr } = await supabase.rpc('admin_delete_item', {
      p_iditem: iditem,
    });

    if (rpcErr) {
      return {
        success: false,
        message: rpcErr.message || 'Não foi possível excluir o anúncio no servidor.',
      };
    }

    if (!resultado) {
      return {
        success: false,
        message: 'A exclusão do anúncio não foi confirmada pelo servidor.',
      };
    }

    if (resultado === 'excluido_logico') {
      return { success: true, message: 'Anúncio retirado do ar; o histórico com contrato foi mantido.' };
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
 * O servidor devolve 'excluido' ou, se a pessoa tiver aluguel com contrato,
 * 'anonimizado' (dados pessoais limpos, registros do aluguel guardados por 5 anos depois do fim do aluguel).
 */
export async function deleteUserAccount(target: {
  id: number;
  email: string;
  fullName?: string;
}): Promise<{ success: boolean; message: string }> {
  try {
    // Conta já anonimizada fica sem e-mail.
    const email = (target.email || '').trim().toLowerCase();
    if (isAdmin({ email }, { email })) {
      return {
        success: false,
        message: 'Ação não permitida: Não é possível excluir a conta de um administrador.',
      };
    }

    const { data: resultado, error: rpcErr } = await supabase.rpc('admin_delete_user', {
      p_iduser: target.id,
    });

    if (rpcErr) {
      return {
        success: false,
        message: rpcErr.message || 'Não foi possível excluir a conta no servidor.',
      };
    }

    if (!resultado) {
      return {
        success: false,
        message: 'A exclusão da conta não foi confirmada pelo servidor.',
      };
    }

    if (resultado === 'anonimizado') {
      return {
        success: true,
        message: `Conta de ${target.fullName || email} anonimizada: há contratos guardados por 5 anos depois do fim do aluguel.`,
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

// ─── Denúncias de Avaliação (RF055) ──────────────────────────────────────────

export interface DenunciaAvaliacao {
  id: number;
  /** Nulo quando a avaliação já foi apagada (a denúncia guarda a cópia). */
  idavaliacao: number | null;
  motivo: MotivoDenuncia;
  detalhe: string | null;
  criada_em: string;
}

/**
 * Denúncias ainda sem decisão, das mais antigas para as mais novas. Só o Admin
 * lê a tabela (RLS); quem denunciou não vem na lista. Devolve null quando a
 * leitura falha, para a tela avisar em vez de mostrar "nenhuma denúncia".
 */
export async function listarDenunciasAbertas(): Promise<DenunciaAvaliacao[] | null> {
  try {
    const { data, error } = await supabase
      .from('avaliacao_denuncia')
      .select('id, idavaliacao, motivo, detalhe, criada_em')
      .eq('status', 'aberta')
      .order('criada_em', { ascending: true });

    if (error || !Array.isArray(data)) {
      return null;
    }

    return data.map((row: any) => ({
      id: Number(row.id),
      idavaliacao: row.idavaliacao === null || row.idavaliacao === undefined ? null : Number(row.idavaliacao),
      motivo: row.motivo as MotivoDenuncia,
      detalhe: row.detalhe ? String(row.detalhe) : null,
      criada_em: String(row.criada_em ?? ''),
    }));
  } catch {
    return null;
  }
}

/** Junta as denúncias por avaliação: total, motivos (sem repetir) e ids, na ordem da lista. */
export function agruparDenunciasPorAvaliacao(
  lista: DenunciaAvaliacao[]
): Map<number, { total: number; motivos: MotivoDenuncia[]; ids: number[] }> {
  const grupos = new Map<number, { total: number; motivos: MotivoDenuncia[]; ids: number[] }>();
  lista.forEach((d) => {
    if (d.idavaliacao === null) return;
    const grupo = grupos.get(d.idavaliacao) ?? { total: 0, motivos: [], ids: [] };
    grupo.total += 1;
    if (!grupo.motivos.includes(d.motivo)) grupo.motivos.push(d.motivo);
    grupo.ids.push(d.id);
    grupos.set(d.idavaliacao, grupo);
  });
  return grupos;
}

/**
 * Decide uma denúncia pela RPC auditada admin_decidir_denuncia_avaliacao. O
 * servidor encerra todas as denúncias abertas da mesma avaliação; "remover"
 * também apaga a avaliação.
 */
export async function decidirDenunciaAvaliacao(
  iddenuncia: number,
  decisao: 'remover' | 'manter',
  motivo: string
): Promise<{ success: boolean; message: string }> {
  const texto = motivo.trim();
  if (!texto) {
    return { success: false, message: 'Informe o motivo.' };
  }

  try {
    const { error } = await supabase.rpc('admin_decidir_denuncia_avaliacao', {
      p_iddenuncia: iddenuncia,
      p_decisao: decisao,
      p_motivo: texto,
    });

    if (error) {
      return { success: false, message: error.message || 'Não foi possível registrar a decisão.' };
    }

    return {
      success: true,
      message:
        decisao === 'remover'
          ? 'Avaliação removida. As denúncias dela foram encerradas.'
          : 'Avaliação mantida. As denúncias dela foram encerradas.',
    };
  } catch (err: any) {
    return { success: false, message: err?.message || 'Não foi possível registrar a decisão.' };
  }
}

// ─── Restrição da conta por acordo descumprido (RF052) ───────────────────────

/**
 * Tira a restrição pela RPC auditada admin_remover_restricao. As dívidas da
 * pessoa continuam abertas (quitáveis no Chat), mas as dívidas dispensadas na
 * remoção não restringem de novo; um descumprimento novo restringe.
 */
export async function removerRestricao(
  idusuario: number,
  motivo: string
): Promise<{ success: boolean; message: string }> {
  const texto = motivo.trim();
  if (!texto) {
    return { success: false, message: 'Informe o motivo.' };
  }

  try {
    const { error } = await supabase.rpc('admin_remover_restricao', {
      p_idusuario: idusuario,
      p_motivo: texto,
    });

    if (error) {
      return { success: false, message: error.message || 'Não foi possível remover a restrição.' };
    }

    return { success: true, message: 'Restrição removida. A pessoa foi avisada.' };
  } catch (err: any) {
    return { success: false, message: err?.message || 'Não foi possível remover a restrição.' };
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

export interface TarifaPagamentoAdmin {
  id: number;
  gateway: string;
  metodo: string;
  rotulo: string;
  aliquota_plataforma_bps: number;
  aliquota_gateway_bps: number;
  tarifa_fixa_centavos: number;
  ativo: boolean;
  ordem: number;
  sincronizado_em: string | null;
  atualizado_em: string;
}

/**
 * Lista as configurações vigentes de tarifas por método de pagamento.
 * Devolve null quando a leitura falha, para a tela avisar em vez de mostrar "nenhuma tarifa".
 */
export async function listarTarifasPagamento(): Promise<TarifaPagamentoAdmin[] | null> {
  try {
    const { data, error } = await supabase
      .from('config_tarifas_pagamento')
      .select('id, gateway, metodo, rotulo, aliquota_plataforma_bps, aliquota_gateway_bps, tarifa_fixa_centavos, ativo, ordem, sincronizado_em, atualizado_em')
      .order('ordem', { ascending: true });

    if (error || !Array.isArray(data)) {
      return null;
    }

    return data.map((row: any) => ({
      id: Number(row.id),
      gateway: String(row.gateway ?? 'mercadopago'),
      metodo: String(row.metodo ?? ''),
      rotulo: String(row.rotulo ?? row.metodo ?? ''),
      aliquota_plataforma_bps: Number(row.aliquota_plataforma_bps ?? 1000),
      aliquota_gateway_bps: Number(row.aliquota_gateway_bps ?? 0),
      tarifa_fixa_centavos: Number(row.tarifa_fixa_centavos ?? 0),
      ativo: Boolean(row.ativo),
      ordem: Number(row.ordem ?? 0),
      sincronizado_em: row.sincronizado_em ?? null,
      atualizado_em: String(row.atualizado_em ?? ''),
    }));
  } catch {
    return null;
  }
}

/**
 * Atualiza uma tarifa de pagamento via RPC auditada admin_atualizar_tarifa_pagamento.
 */
export async function atualizarTarifaPagamento(params: {
  id: number;
  aliquotaGatewayBps: number;
  tarifaFixaCentavos?: number;
  ativo?: boolean;
  aliquotaPlataformaBps?: number;
}): Promise<{ success: boolean; message: string; tarifa?: TarifaPagamentoAdmin }> {
  try {
    const { data, error } = await supabase.rpc('admin_atualizar_tarifa_pagamento', {
      p_id: params.id,
      p_aliquota_gateway_bps: Math.round(params.aliquotaGatewayBps),
      p_tarifa_fixa_centavos: Math.round(params.tarifaFixaCentavos ?? 0),
      p_ativo: params.ativo ?? true,
      p_aliquota_plataforma_bps:
        params.aliquotaPlataformaBps !== undefined ? Math.round(params.aliquotaPlataformaBps) : null,
    });

    if (error) {
      return { success: false, message: error.message || 'Erro ao atualizar tarifa.' };
    }

    return {
      success: true,
      message: 'Tarifa atualizada com sucesso.',
      tarifa: data as TarifaPagamentoAdmin,
    };
  } catch (err: any) {
    return { success: false, message: err?.message || 'Erro inesperado ao atualizar tarifa.' };
  }
}

/** Campos da tarifa como o Admin digita: percentuais e reais em texto. */
export interface RascunhoTarifa {
  gatewayPct: string;
  plataformaPct: string;
  fixaReais: string;
  ativo: boolean;
}

export interface TarifaLida {
  gatewayBps: number;
  plataformaBps: number;
  fixaCentavos: number;
}

/** "4,99" ou "4.99" em centésimos (499). Vazio, negativo ou com 3 casas: null. */
function lerCentesimos(texto: string): number | null {
  const limpo = String(texto ?? '').trim().replace(',', '.');
  if (!/^\d+(\.\d{1,2})?$/.test(limpo)) return null;
  return Math.round(Number(limpo) * 100);
}

/**
 * Confere os campos da tarifa antes de salvar, com os limites de
 * admin_atualizar_tarifa_pagamento (20261206). Campo vazio é recusado:
 * Number('') é 0, e um campo apagado para redigitar zerava a taxa.
 */
export function lerRascunhoTarifa(
  rascunho: RascunhoTarifa,
): { ok: true; tarifa: TarifaLida } | { ok: false; erro: string } {
  const gatewayBps = lerCentesimos(rascunho.gatewayPct);
  if (gatewayBps === null || gatewayBps > 3000) {
    return { ok: false, erro: 'Mercado Pago (%): informe um número de 0 a 30, com até 2 casas decimais.' };
  }
  const plataformaBps = lerCentesimos(rascunho.plataformaPct);
  if (plataformaBps === null || plataformaBps > 5000) {
    return { ok: false, erro: 'AlugApp (%): informe um número de 0 a 50, com até 2 casas decimais.' };
  }
  const fixaCentavos = lerCentesimos(rascunho.fixaReais);
  if (fixaCentavos === null || fixaCentavos > 50000) {
    return { ok: false, erro: 'Fixa (R$): informe um valor de 0 a 500, com até 2 casas decimais.' };
  }
  return { ok: true, tarifa: { gatewayBps, plataformaBps, fixaCentavos } };
}

/** O que muda na tarifa, uma linha por campo ("AlugApp: 10% → 0%"), para a confirmação. */
export function mudancasTarifa(
  atual: Pick<TarifaPagamentoAdmin, 'aliquota_gateway_bps' | 'aliquota_plataforma_bps' | 'tarifa_fixa_centavos' | 'ativo'>,
  nova: TarifaLida & { ativo: boolean },
): string[] {
  const linhas: string[] = [];
  if (atual.aliquota_gateway_bps !== nova.gatewayBps) {
    linhas.push(`Mercado Pago: ${formatarPercentualBps(atual.aliquota_gateway_bps)} → ${formatarPercentualBps(nova.gatewayBps)}`);
  }
  if (atual.aliquota_plataforma_bps !== nova.plataformaBps) {
    linhas.push(`AlugApp: ${formatarPercentualBps(atual.aliquota_plataforma_bps)} → ${formatarPercentualBps(nova.plataformaBps)}`);
  }
  if (atual.tarifa_fixa_centavos !== nova.fixaCentavos) {
    linhas.push(`Fixa: ${formatarCentavosBRL(atual.tarifa_fixa_centavos)} → ${formatarCentavosBRL(nova.fixaCentavos)}`);
  }
  if (atual.ativo !== nova.ativo) {
    linhas.push(nova.ativo ? 'Volta a ser oferecida no pagamento' : 'Deixa de ser oferecida no pagamento');
  }
  return linhas;
}

/**
 * Categorias com a marca "sugere vídeo" (RF048): quando marcada, o anúncio novo
 * da categoria já nasce com a caixa de vídeo obrigatório marcada.
 * Devolve null quando a leitura falha, para a tela avisar em vez de mostrar "nenhuma categoria".
 */
export async function listarCategoriasVideo(): Promise<
  Array<{ idcategoria: number; nome_categoria: string; sugere_video: boolean }> | null
> {
  try {
    const { data, error } = await supabase
      .from('categoria')
      .select('idcategoria, nome_categoria, sugere_video')
      .order('nome_categoria', { ascending: true });
    if (error || !Array.isArray(data)) return null;
    return data.map((row: any) => ({
      idcategoria: Number(row.idcategoria),
      nome_categoria: String(row.nome_categoria ?? ''),
      sugere_video: Boolean(row.sugere_video),
    }));
  } catch {
    return null;
  }
}

/** Liga ou desliga a sugestão de vídeo da categoria pela RPC auditada admin_definir_sugere_video. */
export async function definirSugereVideo(idcategoria: number, sugere: boolean): Promise<{ ok: boolean; erro?: string }> {
  try {
    const { error } = await supabase.rpc('admin_definir_sugere_video', { p_idcategoria: idcategoria, p_sugere: sugere });
    if (error) return { ok: false, erro: error.message || 'Não foi possível salvar a categoria.' };
    return { ok: true };
  } catch (err: any) {
    return { ok: false, erro: err?.message || 'Não foi possível salvar a categoria.' };
  }
}

/**
 * Dispara a Edge Function mp-sync-tarifas para conciliar meios ativos e alíquotas reais do Mercado Pago.
 */
export async function sincronizarTarifasMercadoPago(): Promise<{
  success: boolean;
  message: string;
  divergencias?: number;
}> {
  try {
    const { data, error } = await supabase.functions.invoke('mp-sync-tarifas', {
      method: 'POST',
      body: {},
    });

    if (error) {
      const msg = await extrairErroEdgeFunction(error, 'Erro ao sincronizar tarifas com o Mercado Pago.');
      return { success: false, message: msg };
    }

    const divergencias = Array.isArray((data as any)?.divergencias_detectadas)
      ? (data as any).divergencias_detectadas.length
      : 0;

    return {
      success: true,
      message:
        divergencias > 0
          ? `Sincronizado com ${divergencias} divergência(s) detectada(s) nos alertas.`
          : 'Tarifas e meios de pagamento sincronizados com sucesso.',
      divergencias,
    };
  } catch (err: any) {
    return { success: false, message: err?.message || 'Erro inesperado ao sincronizar tarifas.' };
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
    | 'keep_review'
    | 'resolve_mp_alert'
    | 'update_tarifa_pagamento'
    | 'update_categoria_video';
  target: string;
  details?: string;
}

/**
 * Carrega os logs imutáveis de auditoria diretamente da tabela server-side public.admin_audit_logs.
 * Devolve null quando a leitura falha, para a tela avisar em vez de mostrar "nenhum log".
 */
export async function listarLogsAuditoriaAdmin(): Promise<AdminAuditLog[] | null> {
  try {
    const { data, error } = await supabase
      .from('admin_audit_logs')
      .select('id, criado_em, admin_email, acao, alvo, detalhes')
      .order('criado_em', { ascending: false })
      .limit(300);

    if (error || !Array.isArray(data)) {
      return null;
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
    return null;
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
