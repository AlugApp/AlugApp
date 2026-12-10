import React from 'react';
import { RotateCcw } from 'lucide-react';
import { formatarValorCentavosBRL } from '../../lib/notificacoes';
import { formatarPrazo, Papel, porForaAguardandoResposta } from '../../lib/reclamacaoRegras';
import { EstornoAutomatico, OrigemEstornoAutomatico, StatusEstornoAutomatico } from '../../lib/reclamacoes';
import AcoesDinheiro, { AVISO_NAO_RECEBI_DESCUMPRIDO, AVISO_NAO_RECEBI_ESTORNO } from './AcoesDinheiro';

/**
 * Estorno que o servidor faz sozinho (desistência antes da entrega, pagamento
 * depois do cancelamento, pagamento em duplicidade). Se falhar, o locador tem
 * 72 h para tentar de novo ou devolver por fora; depois, a conta fica
 * restrita até quitar. Se o locatário negar o recebimento por fora, o locador
 * pode tentar de novo ou informar de novo um pagamento por fora, sem prazo
 * nem restrição; num estorno já descumprido, a negativa só fica registrada e
 * a restrição continua. O Admin não estorna.
 */
interface CartaoEstornoAutomaticoProps {
  estorno: EstornoAutomatico;
  /** Meu papel no aluguel; null = não sou parte (só leitura). */
  papel: Papel | null;
  onAtualizar: () => void;
}

export const ROTULO_ORIGEM_ESTORNO: Record<OrigemEstornoAutomatico, string> = {
  desistencia: 'Desistência antes da entrega',
  pagamento_apos_cancelamento: 'Pagamento depois do cancelamento',
  pagamento_duplicado: 'Pagamento em duplicidade',
};

export const ROTULO_STATUS_ESTORNO: Record<StatusEstornoAutomatico, string> = {
  pendente: 'Estorno em andamento',
  feito: 'Estorno feito',
  falhou: 'O estorno falhou',
  cumprido_por_fora: 'Devolvido por fora',
  recebimento_negado: 'Recebimento negado',
  descumprido: 'Estorno não feito no prazo',
};

function textoDoEstado(e: EstornoAutomatico, papel: Papel | null): string {
  const locador = papel === 'locador';
  switch (e.status) {
    case 'pendente':
      return 'O app está devolvendo o valor total deste pagamento pelo Mercado Pago.';
    case 'feito':
      return 'O valor total foi devolvido pelo Mercado Pago.';
    case 'falhou':
      return locador
        ? 'O estorno falhou na sua conta do Mercado Pago. Tente de novo ou devolva por fora até o prazo; depois dele, sua conta fica restrita até quitar.'
        : 'O estorno falhou na conta do locador. Ele tem até o prazo para refazer o estorno ou devolver por fora.';
    case 'cumprido_por_fora':
      return 'O valor foi devolvido por fora e o recebimento foi confirmado.';
    case 'recebimento_negado': {
      // Na desistência, o valor não voltou: o aluguel continua parado (só pode ser cancelado).
      const fato =
        e.origem === 'desistencia'
          ? 'O locatário informou que não recebeu o pagamento por fora. O fato fica registrado e, enquanto o valor não voltar, o aluguel não segue: só pode ser cancelado.'
          : 'O locatário informou que não recebeu o pagamento por fora. O fato fica registrado.';
      return locador
        ? `${fato} Você pode tentar o estorno de novo pelo Mercado Pago ou informar de novo um pagamento por fora.`
        : fato;
    }
    case 'descumprido': {
      if (e.quitado_em) return `Quitado em ${formatarPrazo(e.quitado_em)}.`;
      const base = locador
        ? 'O prazo acabou sem a devolução. Sua conta está restrita até quitar.'
        : 'O locador não devolveu o valor no prazo.';
      return e.recebimento_negado_em && !porForaAguardandoResposta(e)
        ? `${base} O locatário informou que não recebeu o pagamento por fora; o fato fica registrado.`
        : base;
    }
    default:
      return '';
  }
}

export default function CartaoEstornoAutomatico({ estorno, papel, onAtualizar }: CartaoEstornoAutomaticoProps) {
  const devendo = estorno.status === 'falhou' || (estorno.status === 'descumprido' && !estorno.quitado_em);
  // Recebimento do por fora negado: só o locador age, pelo "Tentar de novo" ou
  // informando de novo o pagamento por fora (sem prazo; o aviso antigo não conta).
  const negadoLocador = estorno.status === 'recebimento_negado' && papel === 'locador';
  const porForaAguardando = porForaAguardandoResposta(estorno);
  const avisoNaoRecebi =
    estorno.status === 'descumprido'
      ? AVISO_NAO_RECEBI_DESCUMPRIDO
      : estorno.origem === 'desistencia'
        ? `${AVISO_NAO_RECEBI_ESTORNO} Enquanto o valor não voltar, o aluguel não segue.`
        : AVISO_NAO_RECEBI_ESTORNO;
  const lado = papel === 'locador' ? 'pagador' : papel === 'locatario' ? 'recebedor' : null;
  const valor = formatarValorCentavosBRL(estorno.valor_centavos ?? null);
  const tituloId = `estorno-automatico-${estorno.id}`;

  return (
    <section aria-labelledby={tituloId} className="mx-4 mb-3 p-3 rounded-xl border border-orange-200 bg-orange-50/60 space-y-2">
      <div className="flex items-start gap-2">
        <RotateCcw className="w-4 h-4 text-orange-700 mt-0.5 flex-shrink-0" aria-hidden="true" />
        <h3 id={tituloId} className="flex-1 text-sm font-bold text-gray-900">
          {`Estorno automático: ${ROTULO_ORIGEM_ESTORNO[estorno.origem] ?? estorno.origem}`}
        </h3>
        <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-orange-100 text-orange-800 flex-shrink-0">
          {ROTULO_STATUS_ESTORNO[estorno.status] ?? estorno.status}
        </span>
      </div>
      <p className="text-xs text-gray-700">{textoDoEstado(estorno, papel)}</p>
      <p className="text-[11px] text-gray-500">
        {valor ? `Valor: ${valor} · ` : ''}
        {`Pagamento no Mercado Pago nº ${estorno.mp_payment_id}`}
      </p>
      {devendo && (
        <AcoesDinheiro
          tipo="estorno_automatico"
          id={estorno.id}
          lado={lado}
          prazoEm={estorno.status === 'falhou' ? estorno.prazo_em : null}
          pagarPeloApp={{ rotulo: estorno.status === 'falhou' ? 'Tentar de novo' : 'Quitar agora', acao: 'tentar_de_novo' }}
          porForaDisponivel={estorno.por_fora_disponivel}
          porForaOferecidoEm={porForaAguardando}
          avisoNaoRecebi={avisoNaoRecebi}
          onAtualizar={onAtualizar}
        />
      )}
      {negadoLocador && (
        <AcoesDinheiro
          tipo="estorno_automatico"
          id={estorno.id}
          lado="pagador"
          prazoEm={null}
          pagarPeloApp={{ rotulo: 'Tentar de novo', acao: 'tentar_de_novo' }}
          porForaDisponivel={estorno.por_fora_disponivel}
          porForaOferecidoEm={null}
          onAtualizar={onAtualizar}
        />
      )}
    </section>
  );
}
