import { supabase } from './supabaseClient';

/**
 * Reputação factual (RF054): só fatos registrados pelo AlugApp, sem nota
 * calculada e sem bloqueio. Os números vêm da RPC reputacao_factual; aqui
 * eles viram frases fixas.
 */
export interface ReputacaoFactual {
  alugueisRealizados: number;
  acordosDescumpridos: number;
  acordosQuitadosDepois: number;
  cpfInformado: boolean;
}

export const RODAPE_REPUTACAO =
  'Fatos registrados no AlugApp. O AlugApp confere só os dígitos do CPF e não garante nenhum usuário.';

const inteiro = (v: unknown) => {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : 0;
};

/**
 * Busca os fatos da pessoa. Conta inexistente ou anonimizada (o banco devolve
 * nulo), erro ou falta de permissão: null, e o selo não aparece.
 */
export async function buscarReputacao(idusuario: number): Promise<ReputacaoFactual | null> {
  try {
    const { data, error } = await supabase.rpc('reputacao_factual', { p_idusuario: idusuario });
    if (error || !data || typeof data !== 'object') return null;
    const d = data as Record<string, unknown>;
    return {
      alugueisRealizados: inteiro(d.alugueis_realizados),
      acordosDescumpridos: inteiro(d.acordos_descumpridos),
      acordosQuitadosDepois: inteiro(d.acordos_quitados_depois),
      cpfInformado: d.cpf_informado === true,
    };
  } catch {
    return null;
  }
}

/** Frases do selo, na ordem: aluguéis, acordos, CPF. */
export function linhasReputacao(r: ReputacaoFactual): string[] {
  const linhas: string[] = [];
  const realizados = r.alugueisRealizados;
  const acordos = r.acordosDescumpridos;
  const quitados = Math.min(r.acordosQuitadosDepois, acordos);

  if (realizados === 0) linhas.push('Nenhum aluguel realizado ainda');
  else if (realizados === 1) linhas.push('1 aluguel realizado');
  else linhas.push(`${realizados} aluguéis realizados`);

  if (acordos === 0) {
    if (realizados > 0) linhas.push('Nenhum acordo descumprido');
  } else if (acordos === 1) {
    linhas.push(quitados > 0 ? '1 acordo não cumprido no prazo (quitado depois)' : '1 acordo não cumprido no prazo');
  } else if (quitados === 0) {
    linhas.push(`${acordos} acordos não cumpridos no prazo`);
  } else {
    linhas.push(`${acordos} acordos não cumpridos no prazo (${quitados} ${quitados === 1 ? 'quitado' : 'quitados'} depois)`);
  }

  linhas.push(r.cpfInformado ? 'CPF informado' : 'CPF não informado');
  return linhas;
}

/** Título do selo no cartão do pedido: "Sobre <primeiro nome>". */
export function tituloSobre(nomeCompleto?: string | null): string {
  const primeiro = (nomeCompleto ?? '').trim().split(/\s+/)[0];
  return primeiro ? `Sobre ${primeiro}` : 'Sobre quem pediu';
}
