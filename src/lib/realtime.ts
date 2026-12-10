// Assinaturas Realtime de solicitacao_aluguel filtradas no servidor, para que o
// cliente receba só os eventos das solicitações em que participa (issue #13).
// A RLS continua valendo; o filtro evita escutar a tabela inteira.
// Eventos DELETE não aceitam filtro no Supabase e por isso não são assinados.

export type PapelSolicitacao = 'idlocador' | 'idlocatario';
export type EventoSolicitacao = 'INSERT' | 'UPDATE';

/**
 * Nome de canal novo a cada assinatura. `removeChannel` só tira o canal da
 * lista do cliente quando o servidor confirma a saída; até lá,
 * `supabase.channel(<mesmo nome>)` devolve o canal que está saindo, e o
 * `subscribe()` dele não faz nada. Quem fecha e reabre um canal no mesmo
 * instante (efeito que roda de novo, tela remontada) ficaria sem eventos.
 */
export function nomeCanalUnico(base: string): string {
  return `${base}-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
}

interface Opcoes {
  eventos?: EventoSolicitacao[];
  papeis?: PapelSolicitacao[];
}

export function ouvirSolicitacoes<C>(
  canal: C,
  idUsuario: number,
  aoReceber: (payload: any) => void,
  { eventos = ['INSERT', 'UPDATE'], papeis = ['idlocador', 'idlocatario'] }: Opcoes = {},
): C {
  eventos.forEach((event) => {
    papeis.forEach((papel) => {
      (canal as any).on(
        'postgres_changes',
        { event, schema: 'public', table: 'solicitacao_aluguel', filter: `${papel}=eq.${idUsuario}` },
        aoReceber,
      );
    });
  });
  return canal;
}
