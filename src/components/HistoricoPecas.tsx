import React from 'react';
import { ArrowLeft, CircleAlert, CircleCheck, CircleX, Clock, RefreshCw, RotateCcw } from 'lucide-react';
import { STATUS_ALUGUEL_CONFIG } from '../lib/aluguel';
import { formatarFormaPagamentoMP, formatarStatusPagamentoMP } from '../lib/pagamentos';
import {
  GrupoPagamento, PagamentoHistorico, PapelHistorico, dataPagamento, formatarCentavos, formatarDataHora,
  grupoStatusPagamento, traduzirMotivoPagamento,
} from '../lib/historico';

/**
 * Peças comuns às telas Histórico de aluguéis e Histórico de pagamentos (#190),
 * também usadas na tela Favoritos (#191).
 */

export function lerSessao<T extends string>(chave: string, validos: readonly T[], padrao: T): T {
  const v = sessionStorage.getItem(chave) as T | null;
  return v && validos.includes(v) ? v : padrao;
}

export const VISUAL_GRUPO: Record<GrupoPagamento, { icone: React.ElementType; cls: string; rotulo: string }> = {
  aprovado: { icone: CircleCheck, cls: 'bg-green-100 text-green-700', rotulo: 'Pago' },
  pendente: { icone: Clock, cls: 'bg-amber-100 text-amber-700', rotulo: 'Pagamento pendente' },
  recusado: { icone: CircleX, cls: 'bg-red-100 text-red-700', rotulo: 'Pagamento recusado' },
  estornado: { icone: RotateCcw, cls: 'bg-emerald-100 text-emerald-700', rotulo: 'Estornado' },
};

export function Kpi({ rotulo, valor, detalhe, icone: Icone, cor }: {
  rotulo: string; valor: string | number; detalhe?: string; icone: React.ElementType; cor: string;
}) {
  return (
    <div className="bg-white rounded-2xl border border-gray-200 p-3 sm:p-4 shadow-sm min-w-0">
      <div className="flex items-center gap-2 text-xs text-gray-500">
        <span className={`w-7 h-7 rounded-lg flex items-center justify-center flex-shrink-0 ${cor}`}>
          <Icone className="w-4 h-4" aria-hidden="true" />
        </span>
        <span className="truncate">{rotulo}</span>
      </div>
      <p className="mt-2 text-lg sm:text-xl font-bold text-gray-900 truncate">{valor}</p>
      {detalhe && <p className="text-[11px] text-gray-500 truncate">{detalhe}</p>}
    </div>
  );
}

export function StatusAluguel({ status }: { status: string }) {
  const st = STATUS_ALUGUEL_CONFIG[status] ?? { label: status, badgeCls: 'bg-gray-100 text-gray-600' };
  return (
    <span className={`text-[11px] font-semibold px-2.5 py-1 rounded-full whitespace-nowrap ${st.badgeCls}`}>
      {st.label}
    </span>
  );
}

/** Um pagamento dentro do detalhe de um aluguel. */
export function LinhaPagamento({ p }: { p: PagamentoHistorico }) {
  const st = formatarStatusPagamentoMP(p.status_mp);
  const motivo = traduzirMotivoPagamento(p.status_detail);
  const reembolsado = Number(p.valor_reembolsado_centavos) || 0;
  return (
    <li className="flex items-start justify-between gap-3 py-2 text-xs">
      <div className="min-w-0">
        <p className="font-medium text-gray-800">
          {formatarFormaPagamentoMP(p.metodo_pagamento, p.tipo_pagamento, p.cartao_ultimos4)}
        </p>
        <p className="text-gray-500">{formatarDataHora(dataPagamento(p))}</p>
        {motivo && grupoStatusPagamento(p.status_mp) !== 'aprovado' && <p className="text-gray-600">{motivo}</p>}
        {reembolsado > 0 && <p className="text-emerald-700">Estornado: {formatarCentavos(reembolsado)}</p>}
      </div>
      <div className="text-right flex-shrink-0">
        <p className="font-semibold text-gray-900">{formatarCentavos(p.valor_centavos)}</p>
        <span className={`inline-block mt-0.5 px-2 py-0.5 rounded-full font-semibold ${st.className}`}>{st.label}</span>
      </div>
    </li>
  );
}

/** Barra com voltar, ícone, título, subtítulo e botão Atualizar. */
export function BarraTitulo({
  titulo, subtitulo, icone: Icone, onVoltar, rotuloVoltar = 'Voltar ao perfil', onAtualizar, atualizando, desabilitado, children,
}: {
  titulo: string;
  subtitulo?: React.ReactNode;
  icone: React.ElementType;
  onVoltar: () => void;
  rotuloVoltar?: string;
  onAtualizar: () => void;
  atualizando: boolean;
  desabilitado: boolean;
  children?: React.ReactNode;
}) {
  return (
    <div className="bg-white border-b border-gray-100 shadow-sm md:sticky md:top-0 z-30">
      <div className="max-w-6xl mx-auto px-4 py-3 flex items-center justify-between gap-3">
        <div className="flex items-center gap-2 min-w-0">
          <button
            type="button"
            onClick={onVoltar}
            aria-label={rotuloVoltar}
            className="p-2 -ml-2 rounded-lg text-gray-600 hover:bg-gray-100 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
          >
            <ArrowLeft className="w-5 h-5" />
          </button>
          <Icone className="w-6 h-6 text-blue-600 flex-shrink-0" aria-hidden="true" />
          <div className="min-w-0">
            <h1 className="text-xl font-bold text-gray-900 truncate">{titulo}</h1>
            {subtitulo && <p className="text-xs text-gray-500 truncate">{subtitulo}</p>}
          </div>
        </div>
        <button
          type="button"
          onClick={onAtualizar}
          disabled={desabilitado}
          className="flex items-center gap-1.5 text-sm font-medium text-blue-700 px-3 py-2 rounded-lg hover:bg-blue-50 disabled:opacity-60 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
        >
          <RefreshCw className={`w-4 h-4 ${atualizando ? 'animate-spin' : ''}`} aria-hidden="true" />
          <span className="hidden sm:inline">Atualizar</span>
          <span className="sr-only sm:hidden">Atualizar</span>
        </button>
      </div>
      {children && <div className="max-w-6xl mx-auto px-4 pb-3">{children}</div>}
    </div>
  );
}

/** Escolha entre o lado de quem aluga e o de quem anuncia, com textos do dia a dia. */
export function SeletorPapel({ papel, onEscolher, rotulos, totais, rotuloGrupo }: {
  papel: PapelHistorico;
  onEscolher: (p: PapelHistorico) => void;
  rotulos: Record<PapelHistorico, string>;
  totais: Record<PapelHistorico, number>;
  rotuloGrupo: string;
}) {
  return (
    <div role="group" aria-label={rotuloGrupo} className="grid grid-cols-2 bg-gray-100 rounded-xl p-1 w-full md:w-auto md:inline-grid">
      {(['locatario', 'locador'] as const).map((p) => (
        <button
          key={p}
          type="button"
          aria-pressed={papel === p}
          onClick={() => onEscolher(p)}
          className={`px-4 py-2 rounded-lg text-sm font-semibold transition-all focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 ${
            papel === p
              ? `bg-white shadow-sm ${p === 'locador' ? 'text-blue-700' : 'text-purple-700'}`
              : 'text-gray-500 hover:text-gray-700'
          }`}
        >
          {rotulos[p]}
          <span className="ml-1.5 text-xs font-normal text-gray-500">({totais[p]})</span>
        </button>
      ))}
    </div>
  );
}

export function CarregandoLista({ rotulo }: { rotulo: string }) {
  return (
    <div aria-busy="true" aria-label={rotulo} className="space-y-4">
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        {[0, 1, 2, 3].map((i) => <div key={i} className="h-24 bg-gray-200 animate-pulse rounded-2xl" />)}
      </div>
      {[0, 1, 2].map((i) => <div key={i} className="h-20 bg-gray-200 animate-pulse rounded-2xl" />)}
    </div>
  );
}

export function ErroCarregar({ texto, onTentar }: { texto: string; onTentar: () => void }) {
  return (
    <div role="alert" className="bg-red-50 border border-red-200 rounded-2xl p-5 text-center space-y-3">
      <CircleAlert className="w-8 h-8 text-red-500 mx-auto" aria-hidden="true" />
      <p className="text-sm text-red-700">{texto}</p>
      <button type="button" onClick={onTentar} className="text-sm font-semibold text-white bg-red-600 hover:bg-red-700 px-4 py-2 rounded-lg">
        Tentar novamente
      </button>
    </div>
  );
}

/** Chip de filtro com contagem. */
export function ChipFiltro({ ativo, rotulo, total, onClick }: { ativo: boolean; rotulo: string; total: number; onClick: () => void }) {
  return (
    <button
      type="button"
      aria-pressed={ativo}
      onClick={onClick}
      className={`flex-shrink-0 px-3 py-1.5 rounded-full text-xs font-semibold border transition focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 ${
        ativo ? 'bg-blue-600 text-white border-blue-600' : 'bg-white text-gray-600 border-gray-200 hover:bg-gray-50'
      }`}
    >
      {rotulo} <span className="opacity-75">({total})</span>
    </button>
  );
}

/** Rótulos do seletor de papel em cada tela. */
export const ROTULOS_PAPEL_ALUGUEIS: Record<PapelHistorico, string> = {
  locatario: 'Itens que aluguei',
  locador: 'Meus itens alugados',
};

export const ROTULOS_PAPEL_PAGAMENTOS: Record<PapelHistorico, string> = {
  locatario: 'Pagamentos que fiz',
  locador: 'Pagamentos recebidos',
};
