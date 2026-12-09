import React, { useCallback, useEffect, useState } from 'react';
import { AlertTriangle, RefreshCw, RotateCcw, Scale } from 'lucide-react';
import {
  EstornoAutomaticoAdmin,
  listarEstornosAutomaticosAdmin,
  listarReclamacoesAdmin,
  prazoAtualReclamacao,
  ReclamacaoAdmin,
  ResultadoAdmin,
} from '../lib/adminReclamacoes';
import { formatarValorCentavosBRL } from '../lib/notificacoes';
import { formatarPrazo, ROTULO_MOTIVO } from '../lib/reclamacaoRegras';
import { ROTULO_STATUS_RECLAMACAO } from './reclamacao/CartaoReclamacao';
import { ROTULO_ORIGEM_ESTORNO, ROTULO_STATUS_ESTORNO } from './reclamacao/CartaoEstornoAutomatico';

/** O que o painel já sabe de cada aluguel (aba Aluguéis do Admin). */
export interface AluguelResumoAdmin {
  idsolicitacao: number;
  item_nome: string;
  locador_nome: string;
  locatario_nome: string;
}

interface AdminReclamacoesProps {
  alugueis: AluguelResumoAdmin[];
}

const cartao = 'bg-white border border-gray-200 rounded-2xl p-4 shadow-sm space-y-3';

function Aviso({ resultado, vazio }: { resultado: ResultadoAdmin<unknown>; vazio: string }) {
  if (resultado === null) {
    return (
      <p className="text-xs text-red-700 bg-red-50 border border-red-100 rounded-xl px-3 py-2 flex items-center gap-1.5">
        <AlertTriangle size={13} /> Não foi possível carregar. Tente atualizar.
      </p>
    );
  }
  if (resultado === 'ausente') {
    return <p className="text-xs text-gray-500">O banco ainda não tem as tabelas da reclamação (Entrega 3).</p>;
  }
  return <p className="text-xs text-gray-500">{vazio}</p>;
}

/**
 * Reclamações e estornos automáticos, só para leitura. O Admin não estorna,
 * não decide quem tem razão e não aplica restrição: tudo isso é feito pelas
 * partes no Chat e pelo servidor.
 */
export default function AdminReclamacoes({ alugueis }: AdminReclamacoesProps) {
  const [reclamacoes, setReclamacoes] = useState<ResultadoAdmin<ReclamacaoAdmin>>([]);
  const [estornos, setEstornos] = useState<ResultadoAdmin<EstornoAutomaticoAdmin>>([]);
  const [carregando, setCarregando] = useState(true);

  const carregar = useCallback(async () => {
    setCarregando(true);
    const [r, e] = await Promise.all([listarReclamacoesAdmin(), listarEstornosAutomaticosAdmin()]);
    setReclamacoes(r);
    setEstornos(e);
    setCarregando(false);
  }, []);

  useEffect(() => {
    carregar();
  }, [carregar]);

  const porId = new Map(alugueis.map((a) => [a.idsolicitacao, a]));
  const nomeDoAluguel = (id: number) => porId.get(id)?.item_nome ?? `Aluguel #${id}`;
  const quemAbriu = (r: ReclamacaoAdmin) => {
    const a = porId.get(r.idsolicitacao);
    if (r.aberta_por === 'locador') return `Locador${a ? ` (${a.locador_nome})` : ''}`;
    return `Locatário${a ? ` (${a.locatario_nome})` : ''}`;
  };
  const dataCurta = (iso: string | null) => (iso ? formatarPrazo(iso) : '—');

  return (
    <div className="space-y-4">
      <section className={cartao} aria-labelledby="admin-reclamacoes-titulo">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 id="admin-reclamacoes-titulo" className="text-sm font-bold text-gray-900 flex items-center gap-1.5">
              <Scale size={15} className="text-orange-600" />
              Reclamações
            </h3>
            <p className="text-xs text-gray-500 mt-0.5">
              Só para leitura. As partes negociam no Chat; o AlugApp não decide quem tem razão e não move dinheiro.
            </p>
          </div>
          <button
            type="button"
            onClick={carregar}
            disabled={carregando}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-gray-50 hover:bg-gray-100 text-gray-700 text-xs font-semibold border border-gray-200 disabled:opacity-50"
          >
            <RefreshCw size={13} className={carregando ? 'animate-spin' : ''} />
            Atualizar
          </button>
        </div>

        {Array.isArray(reclamacoes) && reclamacoes.length > 0 ? (
          <ul className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {reclamacoes.map((r) => {
              const prazo = prazoAtualReclamacao(r);
              return (
                <li key={r.idreclamacao} className="rounded-xl border border-gray-200 bg-gray-50/70 p-3 text-xs space-y-1.5">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="font-bold text-gray-900 truncate">{nomeDoAluguel(r.idsolicitacao)}</p>
                      <p className="text-[11px] text-gray-500">
                        Reclamação #{r.idreclamacao} · Solicitação #{r.idsolicitacao}
                      </p>
                    </div>
                    <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-orange-100 text-orange-800 flex-shrink-0">
                      {ROTULO_STATUS_RECLAMACAO[r.status] ?? r.status}
                    </span>
                  </div>
                  <p className="text-gray-700">
                    <span className="font-semibold">Aberta por:</span> {quemAbriu(r)} em {dataCurta(r.aberta_em)}
                  </p>
                  <p className="text-gray-700">
                    <span className="font-semibold">Motivos:</span>{' '}
                    {r.motivos.map((m) => ROTULO_MOTIVO[m] ?? m).join(', ') || '—'}
                  </p>
                  <p className="text-gray-700">
                    <span className="font-semibold">Teto:</span> {formatarValorCentavosBRL(r.teto_centavos)}
                    {r.valor_acordado_centavos !== null && (
                      <>
                        {' · '}
                        <span className="font-semibold">Acordo:</span> {formatarValorCentavosBRL(r.valor_acordado_centavos)}
                      </>
                    )}
                  </p>
                  {prazo && (
                    <p className="text-gray-700">
                      <span className="font-semibold">Prazo atual:</span> {dataCurta(prazo)}
                    </p>
                  )}
                  {r.encerrada_em && (
                    <p className="text-gray-500">
                      Encerrada em {dataCurta(r.encerrada_em)}
                      {r.status === 'acordo_descumprido' ? (r.quitado_em ? ` · quitada em ${dataCurta(r.quitado_em)}` : ' · sem quitação') : ''}
                    </p>
                  )}
                </li>
              );
            })}
          </ul>
        ) : (
          !carregando && <Aviso resultado={reclamacoes} vazio="Nenhuma reclamação até agora." />
        )}
      </section>

      <section className={cartao} aria-labelledby="admin-estornos-titulo">
        <div>
          <h3 id="admin-estornos-titulo" className="text-sm font-bold text-gray-900 flex items-center gap-1.5">
            <RotateCcw size={15} className="text-blue-600" />
            Estornos automáticos
          </h3>
          <p className="text-xs text-gray-500 mt-0.5">
            Feitos pelo app com a conta do Mercado Pago do locador. Se falham, o locador tenta de novo ou devolve por fora no Chat.
          </p>
        </div>

        {Array.isArray(estornos) && estornos.length > 0 ? (
          <ul className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {estornos.map((e) => (
              <li key={e.id} className="rounded-xl border border-gray-200 bg-gray-50/70 p-3 text-xs space-y-1.5">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="font-bold text-gray-900 truncate">{nomeDoAluguel(e.idsolicitacao)}</p>
                    <p className="text-[11px] text-gray-500">
                      Estorno #{e.id} · Solicitação #{e.idsolicitacao}
                    </p>
                  </div>
                  <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-slate-100 text-slate-700 flex-shrink-0">
                    {ROTULO_STATUS_ESTORNO[e.status] ?? e.status}
                  </span>
                </div>
                <p className="text-gray-700">
                  <span className="font-semibold">Origem:</span> {ROTULO_ORIGEM_ESTORNO[e.origem] ?? e.origem}
                  {' · '}
                  <span className="font-semibold">Valor:</span> {formatarValorCentavosBRL(e.valor_centavos)}
                </p>
                <p className="text-gray-700">
                  <span className="font-semibold">Tentativas que falharam:</span> {e.tentativas}
                  {e.prazo_em && (e.status === 'falhou' || e.status === 'pendente') && <> · <span className="font-semibold">Prazo:</span> {dataCurta(e.prazo_em)}</>}
                </p>
                {e.ultimo_erro && (
                  <p className="text-gray-500 break-words">
                    <span className="font-semibold">Último erro:</span> {e.ultimo_erro}
                  </p>
                )}
                {e.descumprido_em && (
                  <p className="text-red-700">
                    Descumprido em {dataCurta(e.descumprido_em)}
                    {e.quitado_em ? ` · quitado em ${dataCurta(e.quitado_em)}` : ' · sem quitação'}
                  </p>
                )}
              </li>
            ))}
          </ul>
        ) : (
          !carregando && <Aviso resultado={estornos} vazio="Nenhum estorno automático até agora." />
        )}
      </section>
    </div>
  );
}
