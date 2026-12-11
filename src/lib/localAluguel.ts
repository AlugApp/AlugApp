import { supabase } from './supabaseClient';

export type Modalidade = 'retirada' | 'entrega';

export const ROTULO_MODALIDADE: Record<Modalidade, string> = {
  retirada: 'Retirada',
  entrega: 'Entrega',
};

// Os mesmos status em que local_do_aluguel() devolve o local. Em reclamação
// ele continua aparecendo: o item ainda pode voltar ao locador.
export const STATUS_COM_LOCAL = ['aprovado', 'aguardando_entrega', 'em_andamento', 'aguardando_devolucao', 'em_reclamacao'];

export interface LocalDoAluguel {
  modalidade: Modalidade;
  endereco: string | null;
  latitude: number | null;
  longitude: number | null;
  pode_alterar: boolean;
}

export async function buscarLocal(idSolicitacao: number): Promise<LocalDoAluguel | null> {
  const { data, error } = await supabase.rpc('local_do_aluguel', { p_idsolicitacao: idSolicitacao });
  if (error) return null;
  return (data as LocalDoAluguel[] | null)?.[0] ?? null;
}

export async function alterarLocal(
  idSolicitacao: number,
  endereco: string,
  coords: { latitude: number; longitude: number } | null = null
): Promise<string | null> {
  const { error } = await supabase.rpc('alterar_local_aluguel', {
    p_idsolicitacao: idSolicitacao,
    p_endereco: endereco.trim(),
    p_latitude: coords?.latitude ?? null,
    p_longitude: coords?.longitude ?? null,
  });
  return error ? error.message : null;
}

export function linksNavegacao(local: Pick<LocalDoAluguel, 'endereco' | 'latitude' | 'longitude'>) {
  const temCoords = local.latitude != null && local.longitude != null;
  const destino = encodeURIComponent(temCoords ? `${local.latitude},${local.longitude}` : local.endereco ?? '');
  return {
    waze: `https://waze.com/ul?${temCoords ? 'll' : 'q'}=${destino}&navigate=yes`,
    google: `https://www.google.com/maps/dir/?api=1&destination=${destino}`,
    apple: `https://maps.apple.com/?daddr=${destino}`,
  };
}
