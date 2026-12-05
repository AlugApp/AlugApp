import { supabase } from './supabaseClient';
import { normalizarBusca } from './historico';

/**
 * Favoritos (#191): anúncios que a pessoa salvou para ver depois.
 * Tabela public.favorito (migration 20261207_favoritos.sql); a RLS deixa cada
 * pessoa ler, criar e apagar só os próprios favoritos.
 */

export type OrdemFavoritos = 'recentes' | 'antigos' | 'menor_preco' | 'maior_preco' | 'nome';

export const ORDENS_FAVORITOS: readonly OrdemFavoritos[] = ['recentes', 'antigos', 'menor_preco', 'maior_preco', 'nome'];

export const ROTULOS_ORDEM_FAVORITOS: Record<OrdemFavoritos, string> = {
  recentes: 'Favoritados recentemente',
  antigos: 'Favoritados há mais tempo',
  menor_preco: 'Menor preço',
  maior_preco: 'Maior preço',
  nome: 'Nome (A–Z)',
};

export type SituacaoFavorito = 'disponivel' | 'alugado' | 'removido';

export const ROTULOS_SITUACAO_FAVORITO: Record<SituacaoFavorito, string> = {
  disponivel: 'Disponível',
  alugado: 'Alugado no momento',
  removido: 'Anúncio removido',
};

export interface ItemFavorito {
  iditem: number;
  favoritado_em: string;
  /** Diária quando foi favoritado (null em favoritos antigos ou sem preço). */
  valor_ao_favoritar: number | null;
  nome: string;
  idcategoria: number | null;
  nome_categoria: string | null;
  valor_diario: number;
  foto_url: string | null;
  disponivel: boolean | null;
  excluido_em: string | null;
}

export interface FiltrosFavoritos {
  categoria: number | 'todas';
  busca: string;
  soDisponiveis: boolean;
}

export interface ContagemCategoria {
  idcategoria: number;
  nome: string;
  total: number;
}

// ── Regras puras (testadas em lib/__tests__/favoritos.test.ts) ──

export function situacaoFavorito(i: Pick<ItemFavorito, 'disponivel' | 'excluido_em'>): SituacaoFavorito {
  if (i.excluido_em) return 'removido';
  if (i.disponivel === false) return 'alugado';
  return 'disponivel';
}

/** Quanto a diária baixou desde que foi favoritado, em reais (0 se não baixou). */
export function quedaDePreco(i: Pick<ItemFavorito, 'valor_ao_favoritar' | 'valor_diario'>): number {
  const antes = Number(i.valor_ao_favoritar);
  const agora = Number(i.valor_diario);
  if (!Number.isFinite(antes) || !Number.isFinite(agora) || i.valor_ao_favoritar == null) return 0;
  const diferenca = Math.round((antes - agora) * 100) / 100;
  return diferenca > 0 ? diferenca : 0;
}

export function filtrarFavoritos(lista: ItemFavorito[], f: FiltrosFavoritos): ItemFavorito[] {
  const termo = normalizarBusca(f.busca.trim());
  return lista.filter((i) => {
    if (f.categoria !== 'todas' && i.idcategoria !== f.categoria) return false;
    if (f.soDisponiveis && situacaoFavorito(i) !== 'disponivel') return false;
    if (termo && !normalizarBusca(`${i.nome} ${i.nome_categoria ?? ''}`).includes(termo)) return false;
    return true;
  });
}

export function ordenarFavoritos(lista: ItemFavorito[], ordem: OrdemFavoritos): ItemFavorito[] {
  const data = (i: ItemFavorito) => new Date(i.favoritado_em).getTime() || 0;
  const copia = [...lista];
  switch (ordem) {
    case 'antigos':
      return copia.sort((a, b) => data(a) - data(b) || a.iditem - b.iditem);
    case 'menor_preco':
      return copia.sort((a, b) => a.valor_diario - b.valor_diario || data(b) - data(a));
    case 'maior_preco':
      return copia.sort((a, b) => b.valor_diario - a.valor_diario || data(b) - data(a));
    case 'nome':
      return copia.sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR', { sensitivity: 'base' }));
    case 'recentes':
    default:
      return copia.sort((a, b) => data(b) - data(a) || b.iditem - a.iditem);
  }
}

/** Categorias presentes nos favoritos, com a quantidade de cada, em ordem alfabética. */
export function contarPorCategoria(lista: ItemFavorito[]): ContagemCategoria[] {
  const mapa = new Map<number, ContagemCategoria>();
  lista.forEach((i) => {
    if (i.idcategoria == null) return;
    const atual = mapa.get(i.idcategoria);
    if (atual) atual.total += 1;
    else mapa.set(i.idcategoria, { idcategoria: i.idcategoria, nome: i.nome_categoria || 'Outros', total: 1 });
  });
  return Array.from(mapa.values()).sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR'));
}

/** A tabela ainda não existe no banco (migration não aplicada): o app esconde os corações. */
export function ehErroTabelaAusente(error: { code?: string; message?: string } | null | undefined): boolean {
  if (!error) return false;
  if (error.code === '42P01' || error.code === 'PGRST205') return true;
  const msg = (error.message || '').toLowerCase();
  return msg.includes('favorito') && (msg.includes('does not exist') || msg.includes('schema cache'));
}

export function formatarDataFavorito(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric' });
}

export function formatarReais(valor: number): string {
  return `R$ ${Number(valor || 0).toFixed(2).replace('.', ',')}`;
}

// ── Banco ──

export interface FavoritoOriginal {
  criado_em: string;
  valor_diario_ao_favoritar: number | null;
}

export class TabelaFavoritosAusente extends Error {
  constructor() {
    super('Favoritos ainda não disponíveis');
    this.name = 'TabelaFavoritosAusente';
  }
}

/** Ids favoritados pela pessoa, com a data e a diária de quando favoritou. */
export async function carregarIdsFavoritos(idusuario: number): Promise<Map<number, FavoritoOriginal>> {
  const { data, error } = await supabase
    .from('favorito')
    .select('iditem, criado_em, valor_diario_ao_favoritar')
    .eq('idusuario', idusuario);
  if (error) {
    if (ehErroTabelaAusente(error)) throw new TabelaFavoritosAusente();
    throw new Error('Não foi possível carregar os favoritos.');
  }
  return new Map((data || []).map((f: any) => [Number(f.iditem), {
    criado_em: String(f.criado_em),
    valor_diario_ao_favoritar: f.valor_diario_ao_favoritar == null ? null : Number(f.valor_diario_ao_favoritar),
  }]));
}

/**
 * Favorita um item. `original` serve para o "Desfazer": devolve a data e o
 * preço de quando foi favoritado da primeira vez. Repetir não dá erro.
 */
export async function favoritar(idusuario: number, iditem: number, original?: FavoritoOriginal): Promise<void> {
  const linha: Record<string, unknown> = { idusuario, iditem };
  if (original) {
    linha.criado_em = original.criado_em;
    linha.valor_diario_ao_favoritar = original.valor_diario_ao_favoritar;
  }
  const { error } = await supabase.from('favorito').insert(linha);
  if (error && error.code !== '23505') {
    if (ehErroTabelaAusente(error)) throw new TabelaFavoritosAusente();
    throw new Error(error.message?.includes('próprio anúncio')
      ? 'Você não pode favoritar o seu próprio anúncio.'
      : error.message?.includes('removido')
        ? 'Este anúncio foi removido e não pode ser favoritado.'
        : 'Não foi possível favoritar. Tente novamente.');
  }
}

export async function desfavoritar(idusuario: number, iditem: number): Promise<void> {
  const { error } = await supabase.from('favorito').delete().eq('idusuario', idusuario).eq('iditem', iditem);
  if (error) {
    if (ehErroTabelaAusente(error)) throw new TabelaFavoritosAusente();
    throw new Error('Não foi possível remover dos favoritos. Tente novamente.');
  }
}

/** Favoritos com os dados do anúncio (inclusive removidos) e a primeira foto. */
export async function carregarFavoritos(idusuario: number): Promise<ItemFavorito[]> {
  const { data, error } = await supabase
    .from('favorito')
    .select('iditem, criado_em, valor_diario_ao_favoritar, item(iditem, nome, idcategoria, valor_aluguel_diario, disponivel, excluido_em, categoria(nome_categoria))')
    .eq('idusuario', idusuario)
    .order('criado_em', { ascending: false });
  if (error) {
    if (ehErroTabelaAusente(error)) throw new TabelaFavoritosAusente();
    throw new Error('Não foi possível carregar os favoritos.');
  }

  const linhas = (data || []).filter((f: any) => f.item);
  const ids = linhas.map((f: any) => Number(f.iditem));
  const fotoPorItem = new Map<number, string>();
  if (ids.length > 0) {
    const { data: fotos } = await supabase
      .from('fotoitem')
      .select('iditem, url_foto, ordem_exibicao')
      .in('iditem', ids)
      .order('ordem_exibicao', { ascending: true });
    (fotos || []).forEach((f: any) => {
      if (!fotoPorItem.has(f.iditem)) fotoPorItem.set(f.iditem, f.url_foto);
    });
  }

  return linhas.map((f: any) => {
    const item = f.item;
    return {
      iditem: Number(f.iditem),
      favoritado_em: String(f.criado_em),
      valor_ao_favoritar: f.valor_diario_ao_favoritar == null ? null : Number(f.valor_diario_ao_favoritar),
      nome: item.nome ?? 'Anúncio',
      idcategoria: item.idcategoria ?? null,
      nome_categoria: item.categoria?.nome_categoria ?? null,
      valor_diario: Number(item.valor_aluguel_diario) || 0,
      foto_url: fotoPorItem.get(Number(f.iditem)) ?? null,
      disponivel: item.disponivel ?? null,
      excluido_em: item.excluido_em ?? null,
    };
  });
}

/** Quantas pessoas salvaram o item (só o número). null se não deu para saber. */
export async function totalFavoritosItem(iditem: number): Promise<number | null> {
  const { data, error } = await supabase.rpc('total_favoritos_item', { p_iditem: iditem });
  if (error || data == null) return null;
  return Number(data) || 0;
}

/** Para o anunciante: quantas pessoas salvaram cada anúncio dele. */
export async function contarFavoritosMeusItens(): Promise<Map<number, number>> {
  const { data, error } = await supabase.rpc('contar_favoritos_meus_itens');
  if (error || !Array.isArray(data)) return new Map();
  return new Map(data.map((r: any) => [Number(r.iditem), Number(r.total) || 0]));
}
