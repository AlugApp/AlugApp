import React, { useEffect, useMemo, useRef, useState } from 'react';
import { CheckCircle, Clock, CreditCard, ExternalLink, RotateCcw, XCircle } from 'lucide-react';
import { confirmar } from '../../lib/dialogo';
import {
  abrirNoToque,
  guardarLinkPagamento,
  lerLinkPagamento,
  LinkPagamento,
  linkServe,
  reservarJanela,
} from '../../lib/janelaExterna';
import {
  buscarTarifasPagamento,
  calcularOpcoesPagamento,
  formatarCentavosBRL,
  TARIFAS_FALLBACK_PADRAO,
  TarifaPagamentoConfig,
} from '../../lib/pagamentos';
import { formatarPrazo } from '../../lib/reclamacaoRegras';
import {
  confirmarRecebimentoPorFora,
  MetodoIndenizacao,
  negarRecebimentoPorFora,
  oferecerPorFora,
  pagarIndenizacao,
  tentarEstornoDeNovo,
  TipoDivida,
} from '../../lib/reclamacoes';

/**
 * Dinheiro de um acordo ou de um estorno automático que falhou: o botão de
 * quem paga pelo app (checkout da indenização, com Pix ou cartão, ou "Tentar
 * de novo" o estorno), o pagamento por fora quando o app não consegue mover
 * o dinheiro, e o "Recebi"/"Não recebi" de quem recebe. Quem não é parte só
 * vê o prazo.
 */
interface AcoesDinheiroProps {
  tipo: TipoDivida;
  id: number;
  lado: 'pagador' | 'recebedor' | null;
  /** Valor do acordo, sem a tarifa do meio de pagamento. */
  valorCentavos?: number | null;
  prazoEm: string | null;
  /**
   * Ação de quem paga pelo app; sem ela (estorno que o servidor faz sozinho),
   * só o por fora. Na indenização sem rótulo, o botão mostra o total do meio escolhido.
   */
  pagarPeloApp?: { acao: 'indenizacao' | 'tentar_de_novo'; rotulo?: string } | null;
  porForaDisponivel: boolean;
  porForaOferecidoEm: string | null;
  /** O que acontece se quem recebe responder "Não recebi" (muda com o caso). */
  avisoNaoRecebi?: string;
  onAtualizar: () => void;
}

/** Acordo ainda no prazo: a negativa encerra a reclamação. */
export const AVISO_NAO_RECEBI_ACORDO = 'O caso termina sem acordo e o fato fica registrado no dossiê.';
/** Acordo ou estorno já descumprido: a negativa só fica registrada. */
export const AVISO_NAO_RECEBI_DESCUMPRIDO =
  'O fato fica registrado e a dívida continua descumprida. Quem paga pode informar de novo um pagamento por fora ou quitar pelo app.';
/** Estorno automático no prazo: sem restrição, o locador tenta de novo ou informa de novo. */
export const AVISO_NAO_RECEBI_ESTORNO =
  'O fato fica registrado, sem restrição automática. O locador pode tentar o estorno de novo pelo app ou informar de novo um pagamento por fora.';

type Aviso = { tom: 'erro' | 'info'; texto: string };

/** Meios aceitos pela Edge Function da indenização. */
const METODOS_INDENIZACAO: MetodoIndenizacao[] = ['pix', 'cartao_credito'];

export default function AcoesDinheiro({
  tipo,
  id,
  lado,
  valorCentavos = null,
  prazoEm,
  pagarPeloApp = null,
  porForaDisponivel,
  porForaOferecidoEm,
  avisoNaoRecebi = AVISO_NAO_RECEBI_ACORDO,
  onAtualizar,
}: AcoesDinheiroProps) {
  const [ocupado, setOcupado] = useState(false);
  // Trava síncrona: dois toques seguidos não geram dois pagamentos.
  const ocupadoRef = useRef(false);
  const [aviso, setAviso] = useState<Aviso | null>(null);
  // Último link de pagamento da indenização (também na sessionStorage): o mesmo
  // meio, com o mesmo valor e o mesmo prazo, reabre o link em vez de criar
  // outro pagamento (o checkout do Mercado Pago vence junto com o prazo).
  const chaveLink = `indenizacao:${id}:${valorCentavos ?? ''}`;
  const [linksGerados, setLinksGerados] = useState<Record<string, LinkPagamento>>({});
  const link = linksGerados[chaveLink] ?? lerLinkPagamento(chaveLink);
  // O navegador bloqueou a aba do pagamento: o link vira o botão principal.
  const [abaBloqueada, setAbaBloqueada] = useState(false);
  const [tarifas, setTarifas] = useState<TarifaPagamentoConfig[]>([...TARIFAS_FALLBACK_PADRAO]);
  const [metodo, setMetodo] = useState<MetodoIndenizacao>('pix');

  const pagaIndenizacao = lado === 'pagador' && pagarPeloApp?.acao === 'indenizacao' && !porForaOferecidoEm;

  useEffect(() => {
    if (!pagaIndenizacao) return undefined;
    let ativo = true;
    buscarTarifasPagamento().then((t) => {
      if (ativo) setTarifas(t);
    });
    return () => {
      ativo = false;
    };
  }, [pagaIndenizacao]);

  // Indenização sem taxa do AlugApp: só a tarifa do meio entra no total (a mesma conta do servidor).
  const opcoes = useMemo(() => {
    if (!pagaIndenizacao || !valorCentavos) return [];
    const semTaxaAlugapp = tarifas
      .filter((t) => METODOS_INDENIZACAO.includes(t.metodo as MetodoIndenizacao))
      .map((t) => ({ ...t, aliquota_plataforma_bps: 0 }));
    return calcularOpcoesPagamento(valorCentavos, semTaxaAlugapp);
  }, [pagaIndenizacao, valorCentavos, tarifas]);
  const opcaoAtiva = opcoes.find((o) => o.metodo === metodo) ?? opcoes[0];
  const metodoEscolhido = (opcaoAtiva?.metodo as MetodoIndenizacao | undefined) ?? 'pix';
  // Link já gerado para o meio escolhido e o prazo de agora.
  const linkDoMeio = pagaIndenizacao && linkServe(link, metodoEscolhido, prazoEm) ? link : null;

  const executar = async (fn: () => Promise<Aviso | null>) => {
    if (ocupadoRef.current) return;
    ocupadoRef.current = true;
    setOcupado(true);
    setAviso(null);
    try {
      setAviso(await fn());
    } finally {
      ocupadoRef.current = false;
      setOcupado(false);
    }
  };

  // Pagamento da indenização (A14). Na web, a aba do pagamento abre no próprio
  // toque e só depois vai para o link (o Safari do iPhone bloqueia em silêncio
  // a aba aberta depois do await; lib/janelaExterna). O mesmo meio reaproveita
  // o último link; outro só sai se a pessoa trocar de meio ou pedir.
  const pagar = (gerarNovo = false) => {
    if (ocupadoRef.current) return;
    if (pagarPeloApp?.acao === 'indenizacao' && !gerarNovo && linkDoMeio) {
      setAviso(null);
      setAbaBloqueada(!abrirNoToque(linkDoMeio.url));
      return;
    }
    // Antes de qualquer await (no app não reserva nada).
    const janela = pagarPeloApp?.acao === 'indenizacao' ? reservarJanela('Abrindo o pagamento no Mercado Pago...') : null;
    return executar(async () => {
      if (pagarPeloApp?.acao === 'tentar_de_novo') {
        const r = await tentarEstornoDeNovo(tipo, id);
        if (!r.ok) return { tom: 'erro', texto: r.erro ?? 'Não foi possível pedir o estorno.' };
        onAtualizar();
        return { tom: 'info', texto: 'Pedido enviado. O estorno é refeito na sua conta do Mercado Pago em alguns minutos.' };
      }
      const r = await pagarIndenizacao(id, metodoEscolhido);
      if (r.ok) {
        const novo: LinkPagamento = { url: r.checkoutUrl, metodo: metodoEscolhido, validade: prazoEm ?? null };
        guardarLinkPagamento(chaveLink, novo);
        setLinksGerados((atual) => ({ ...atual, [chaveLink]: novo }));
        setAbaBloqueada(!(janela?.navegar(r.checkoutUrl) ?? false));
        return null;
      }
      janela?.fechar();
      // Por fora liberado (conta do locador sem Mercado Pago) ou já informado: recarrega para mostrar.
      const porFora = r.porFora || r.codigo === 'por_fora_aguardando';
      if (porFora) onAtualizar();
      return { tom: porFora ? 'info' : 'erro', texto: r.erro };
    });
  };

  const pagueiPorFora = () =>
    executar(async () => {
      const ok = await confirmar({
        titulo: 'Pagou por fora?',
        mensagem:
          'Confirme só depois de pagar por Pix ou em dinheiro direto à outra parte. Ela vai confirmar se recebeu; enquanto isso, o app não cobra de novo.',
        textoConfirmar: 'Paguei por fora',
        textoCancelar: 'Voltar',
      });
      if (!ok) return null;
      const r = await oferecerPorFora(tipo, id);
      if (!r.ok) return { tom: 'erro', texto: r.erro ?? 'Não foi possível registrar.' };
      onAtualizar();
      return null;
    });

  const responderRecebimento = (recebeu: boolean) =>
    executar(async () => {
      const ok = await confirmar(
        recebeu
          ? {
              titulo: 'Recebeu o pagamento?',
              mensagem: 'Confirme só depois de conferir que o dinheiro chegou. O acordo fica cumprido.',
              textoConfirmar: 'Recebi',
              textoCancelar: 'Voltar',
            }
          : {
              titulo: 'Não recebeu o pagamento?',
              mensagem: avisoNaoRecebi,
              textoConfirmar: 'Não recebi',
              textoCancelar: 'Voltar',
              tom: 'perigo',
            }
      );
      if (!ok) return null;
      const r = recebeu ? await confirmarRecebimentoPorFora(tipo, id) : await negarRecebimentoPorFora(tipo, id);
      if (!r.ok) return { tom: 'erro', texto: r.erro ?? 'Não foi possível registrar.' };
      onAtualizar();
      return null;
    });

  const prazo = prazoEm ? formatarPrazo(prazoEm) : '';
  const quandoInformou = porForaOferecidoEm ? formatarPrazo(porForaOferecidoEm) : '';
  const rotuloPagar =
    pagarPeloApp?.rotulo ??
    (opcaoAtiva ? `Pagar ${formatarCentavosBRL(opcaoAtiva.valorTotalCentavos)} (${opcaoAtiva.rotulo})` : 'Pagar pelo Mercado Pago');

  return (
    <div className="space-y-2">
      {prazo && (
        <p className="text-xs font-semibold text-amber-800 flex items-center gap-1.5">
          <Clock className="w-3.5 h-3.5 flex-shrink-0" aria-hidden="true" />
          {`Prazo: até ${prazo}`}
        </p>
      )}

      {lado === 'pagador' && porForaOferecidoEm && (
        <p className="text-xs text-gray-700 bg-white border border-gray-200 rounded-lg px-3 py-2">
          {`Você informou que pagou por fora em ${quandoInformou}. Aguardando a outra parte confirmar o recebimento.`}
        </p>
      )}

      {lado === 'pagador' && !porForaOferecidoEm && (
        <>
          {pagaIndenizacao && opcoes.length > 1 && (
            <fieldset className="space-y-1.5">
              <legend className="text-[11px] font-semibold text-gray-700 mb-1">Como você quer pagar?</legend>
              {opcoes.map((op) => {
                const ativo = op.metodo === opcaoAtiva?.metodo;
                return (
                  <label
                    key={op.metodo}
                    className={`flex items-center justify-between gap-2 border rounded-xl p-2.5 cursor-pointer ${
                      ativo ? 'border-blue-600 bg-blue-50/70' : 'border-gray-200 bg-white'
                    }`}
                  >
                    <span className="flex items-center gap-2 text-xs font-semibold text-gray-900">
                      <input
                        type="radio"
                        name={`metodo-indenizacao-${id}`}
                        value={op.metodo}
                        checked={ativo}
                        onChange={() => setMetodo(op.metodo as MetodoIndenizacao)}
                        disabled={ocupado}
                        className="w-4 h-4"
                      />
                      {op.rotulo}
                    </span>
                    <span className="text-xs font-bold text-blue-700 whitespace-nowrap">
                      {formatarCentavosBRL(op.valorTotalCentavos)}
                    </span>
                  </label>
                );
              })}
            </fieldset>
          )}
          {pagarPeloApp && linkDoMeio && abaBloqueada ? (
            // O navegador bloqueou a aba aberta pelo app: o link gerado vira o
            // botão principal (o toque no link abre direto, sem bloqueio).
            <>
              <p role="status" className="text-xs text-blue-800 bg-blue-50 border border-blue-200 rounded-lg px-3 py-2">
                O navegador não abriu o pagamento sozinho. Toque no botão abaixo para abrir.
              </p>
              <a
                href={linkDoMeio.url}
                target="_blank"
                rel="noopener noreferrer"
                className="w-full py-2.5 text-sm font-semibold text-white bg-blue-600 hover:bg-blue-700 rounded-xl transition flex items-center justify-center gap-2"
              >
                <ExternalLink className="w-4 h-4" aria-hidden="true" />
                Abrir o pagamento
              </a>
            </>
          ) : pagarPeloApp ? (
            <button
              type="button"
              onClick={() => pagar()}
              disabled={ocupado}
              className="w-full py-2.5 text-sm font-semibold text-white bg-blue-600 hover:bg-blue-700 rounded-xl transition flex items-center justify-center gap-2 disabled:opacity-50"
            >
              {pagarPeloApp.acao === 'indenizacao' ? (
                <CreditCard className="w-4 h-4" aria-hidden="true" />
              ) : (
                <RotateCcw className="w-4 h-4" aria-hidden="true" />
              )}
              {ocupado && pagarPeloApp.acao === 'indenizacao' ? 'Gerando o pagamento...' : rotuloPagar}
            </button>
          ) : null}
          {pagaIndenizacao && valorCentavos ? (
            <p className="text-[11px] text-gray-500">
              {`Valor do acordo: ${formatarCentavosBRL(valorCentavos)}. A tarifa do meio de pagamento é somada; o AlugApp não cobra taxa sobre o acordo.`}
            </p>
          ) : null}
          {linkDoMeio && !abaBloqueada && (
            <a
              href={linkDoMeio.url}
              target="_blank"
              rel="noopener noreferrer"
              className="w-full py-2 text-xs font-semibold text-blue-700 bg-blue-50 hover:bg-blue-100 rounded-xl transition flex items-center justify-center gap-1.5"
            >
              <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" />
              Abrir o pagamento de novo
            </a>
          )}
          {linkDoMeio && (
            <button
              type="button"
              onClick={() => pagar(true)}
              disabled={ocupado}
              className="w-full py-1.5 text-[11px] font-semibold text-gray-500 underline hover:text-gray-700 disabled:opacity-50"
            >
              Gerar outro link de pagamento
            </button>
          )}
          {porForaDisponivel && (
            <>
              <p className="text-[11px] text-gray-600">
                O app não conseguiu mover este dinheiro. Você pode pagar por fora (Pix ou dinheiro, direto à outra parte) e
                avisar aqui; a outra parte confirma se recebeu.
              </p>
              <button
                type="button"
                onClick={pagueiPorFora}
                disabled={ocupado}
                className="w-full py-2 text-sm font-semibold text-gray-800 bg-white border border-gray-300 hover:bg-gray-50 rounded-xl transition disabled:opacity-50"
              >
                Paguei por fora
              </button>
            </>
          )}
        </>
      )}

      {lado === 'recebedor' && porForaOferecidoEm && (
        <>
          <p className="text-xs text-gray-700 bg-white border border-gray-200 rounded-lg px-3 py-2">
            {`A outra parte informou que pagou por fora em ${quandoInformou}. Confira antes de responder.`}
          </p>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => responderRecebimento(false)}
              disabled={ocupado}
              className="flex-1 py-2 text-sm font-semibold text-red-700 bg-red-50 hover:bg-red-100 rounded-xl transition flex items-center justify-center gap-1.5 disabled:opacity-50"
            >
              <XCircle className="w-4 h-4" aria-hidden="true" />
              Não recebi
            </button>
            <button
              type="button"
              onClick={() => responderRecebimento(true)}
              disabled={ocupado}
              className="flex-1 py-2 text-sm font-semibold text-white bg-green-600 hover:bg-green-700 rounded-xl transition flex items-center justify-center gap-1.5 disabled:opacity-50"
            >
              <CheckCircle className="w-4 h-4" aria-hidden="true" />
              Recebi
            </button>
          </div>
        </>
      )}

      {aviso && (
        <p
          role={aviso.tom === 'erro' ? 'alert' : 'status'}
          className={`text-xs rounded-lg px-3 py-2 border ${
            aviso.tom === 'erro' ? 'text-red-700 bg-red-50 border-red-200' : 'text-blue-800 bg-blue-50 border-blue-200'
          }`}
        >
          {aviso.texto}
        </p>
      )}
    </div>
  );
}
