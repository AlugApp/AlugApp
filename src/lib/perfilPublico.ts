import { supabase } from './supabaseClient';
import { ehErroColunaAusente } from './anuncios';

/**
 * Perfil público (#200): o que qualquer pessoa vê ao tocar na foto ou no nome
 * de alguém no Chat ou do anunciante na tela do item. Só dados públicos: a
 * view perfil_publico (nome, foto, mês de entrada), as avaliações e os
 * anúncios ativos. Migration: supabase/migrations/20261211_perfil_publico_membro_desde.sql.
 */

export interface PerfilPublico {
  id: number;
  auth_id: string | null;
  fullName: string;
  avatar_url: string | null;
  /** Primeiro dia do mês em que entrou ('AAAA-MM-DD'), ou null antes da migration. */
  membro_desde: string | null;
}

export interface AnuncioPublico {
  iditem: number;
  nome: string;
  valor_aluguel_diario: number;
  disponivel: boolean | null;
  nome_categoria: string | null;
  foto_url: string | null;
}

const MESES = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];

/** "há 3 meses", "há 1 ano e 2 meses"; null sem data. */
export function tempoNoAlugApp(membroDesde: string | null | undefined, hoje: Date = new Date()): string | null {
  if (!membroDesde || !/^\d{4}-\d{2}/.test(membroDesde)) return null;
  const ano = Number(membroDesde.slice(0, 4));
  const mes = Number(membroDesde.slice(5, 7)) - 1;
  const meses = Math.max(0, (hoje.getFullYear() - ano) * 12 + (hoje.getMonth() - mes));
  if (meses === 0) return 'chegou este mês';
  const anos = Math.floor(meses / 12);
  const resto = meses % 12;
  const txtAnos = anos === 1 ? '1 ano' : `${anos} anos`;
  const txtMeses = resto === 1 ? '1 mês' : `${resto} meses`;
  if (anos === 0) return `há ${txtMeses}`;
  return resto === 0 ? `há ${txtAnos}` : `há ${txtAnos} e ${txtMeses}`;
}

/** "No AlugApp desde novembro de 2026"; null sem data. */
export function membroDesdeTexto(membroDesde: string | null | undefined): string | null {
  if (!membroDesde || !/^\d{4}-\d{2}/.test(membroDesde)) return null;
  const mes = MESES[Number(membroDesde.slice(5, 7)) - 1];
  return mes ? `No AlugApp desde ${mes} de ${membroDesde.slice(0, 4)}` : null;
}

export async function carregarPerfilPublico(id: number): Promise<PerfilPublico | null> {
  // select('*'): sem a migration, a view ainda não tem membro_desde e o resto funciona.
  const { data, error } = await supabase.from('perfil_publico').select('*').eq('id', id).maybeSingle();
  if (error || !data) return null;
  const p: any = data;
  return {
    id: Number(p.id),
    auth_id: p.auth_id ?? null,
    fullName: p.fullName || 'Usuário',
    avatar_url: p.avatar_url ?? null,
    membro_desde: p.membro_desde ? String(p.membro_desde).slice(0, 10) : null,
  };
}

/** Anúncios que a pessoa tem no ar: não removidos e dentro da validade (#198). */
export async function carregarAnunciosAtivos(authId: string): Promise<AnuncioPublico[]> {
  const consultar = (comValidade: boolean) => {
    let q = supabase
      .from('item')
      .select('iditem, nome, valor_aluguel_diario, disponivel, categoria(nome_categoria)')
      .eq('idlocador', authId)
      .is('excluido_em', null);
    if (comValidade) q = q.gt('expira_em', new Date().toISOString());
    return q.order('created_at', { ascending: false });
  };
  let { data, error } = await consultar(true);
  if (ehErroColunaAusente(error)) ({ data, error } = await consultar(false));
  if (error || !data) return [];

  const ids = (data as any[]).map((i) => Number(i.iditem));
  const fotoPorItem = new Map<number, string>();
  if (ids.length > 0) {
    const { data: fotos } = await supabase
      .from('fotoitem')
      .select('iditem, url_foto, ordem_exibicao')
      .in('iditem', ids)
      .order('ordem_exibicao', { ascending: true });
    (fotos || []).forEach((f: any) => {
      if (!fotoPorItem.has(Number(f.iditem))) fotoPorItem.set(Number(f.iditem), f.url_foto);
    });
  }

  return (data as any[]).map((i) => ({
    iditem: Number(i.iditem),
    nome: i.nome ?? 'Anúncio',
    valor_aluguel_diario: Number(i.valor_aluguel_diario) || 0,
    disponivel: i.disponivel ?? null,
    nome_categoria: i.categoria?.nome_categoria ?? null,
    foto_url: fotoPorItem.get(Number(i.iditem)) ?? null,
  }));
}
