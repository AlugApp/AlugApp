import React, { useCallback, useEffect, useState } from 'react';
import { AlertTriangle, CheckCircle, Download, PauseCircle, Scale } from 'lucide-react';
import RegistroProvas from '../RegistroProvas';
import { avisar, confirmar } from '../../lib/dialogo';
import { isNativeApp } from '../../lib/deepLink';
import { URL_SITE } from '../../lib/termos';
import { formatarValorCentavosBRL } from '../../lib/notificacoes';
import {
  formatarPrazo,
  Papel,
  porForaAguardandoResposta,
  PRAZO_DEPOIS_DA_DEVOLUCAO_MS,
  reaisTextoParaCentavos,
  rodadaPermiteContraproposta,
  ROTULO_MOTIVO,
  tempoRestante,
  validarValorProposta,
} from '../../lib/reclamacaoRegras';
import {
  acrescentarDano,
  buscarProvasSemReclamacao,
  contestarDevolucao,
  PropostaReclamacao,
  ProvaSemReclamacao,
  Reclamacao,
  registrarDevolucaoReclamacao,
  responderProposta,
  RespostaProposta,
  StatusReclamacao,
} from '../../lib/reclamacoes';
import { baixarDossie } from '../../lib/dossie';
import AcoesDinheiro, { AVISO_NAO_RECEBI_DESCUMPRIDO } from './AcoesDinheiro';

/**
 * Uma reclamação no Chat (RF051): status, propostas com prazo, e as ações de
 * cada parte conforme a etapa (responder, pagar, devolver, contestar,
 * acrescentar dano, baixar o dossiê). Quem não é parte só lê.
 */
interface CartaoReclamacaoProps {
  reclamacao: Reclamacao;
  /** Propostas do aluguel; o cartão usa só as desta reclamação. */
  propostas: PropostaReclamacao[];
  /** Meu papel no aluguel; null = não sou parte (só leitura). */
  papel: Papel | null;
  meuId: number;
  /** Teto de agora para contraproposta (o servidor recalcula a cada proposta). */
  tetoCentavos: number;
  /** Teto se o locador acrescentar dano (reposição + atraso até a devolução). */
  tetoComDanoCentavos?: number;
  exigeVideo: boolean;
  agora?: Date;
  onAtualizar: () => void;
}

export const FRASE_RECLAMACAO =
  'O AlugApp não decide quem tem razão. Vocês podem chegar a um acordo aqui; sem acordo, cada um pode baixar o dossiê.';

export const ROTULO_STATUS_RECLAMACAO: Record<StatusReclamacao, string> = {
  aberta: 'Em negociação',
  aguardando_pagamento: 'Acordo: aguardando pagamento',
  aguardando_estorno: 'Acordo: aguardando estorno',
  acordo_cumprido: 'Acordo cumprido',
  sem_acordo: 'Sem acordo',
  acordo_descumprido: 'Acordo não cumprido',
  resolvida_no_mp: 'Resolvida no Mercado Pago',
  pausada_mp: 'Pausada',
};

const COR_STATUS: Record<StatusReclamacao, string> = {
  aberta: 'bg-amber-100 text-amber-800',
  aguardando_pagamento: 'bg-blue-100 text-blue-800',
  aguardando_estorno: 'bg-blue-100 text-blue-800',
  acordo_cumprido: 'bg-green-100 text-green-800',
  sem_acordo: 'bg-gray-200 text-gray-700',
  acordo_descumprido: 'bg-red-100 text-red-700',
  resolvida_no_mp: 'bg-gray-200 text-gray-700',
  pausada_mp: 'bg-slate-200 text-slate-700',
};

const ROTULO_RESPOSTA: Record<RespostaProposta, string> = {
  aceita: 'aceita',
  recusada: 'recusada',
  contraproposta: 'respondida com contraproposta',
  expirada: 'prazo vencido sem resposta',
  substituida: 'substituída depois do dano acrescentado',
};

/** Status em que a reclamação ainda corre (o item pode mudar de mãos). */
const STATUS_EM_CURSO = new Set<StatusReclamacao>(['aberta', 'aguardando_pagamento', 'aguardando_estorno']);

const nomePapel = (p: Papel) => (p === 'locador' ? 'locador' : 'locatário');
const fmt = (centavos: number | null | undefined) => formatarValorCentavosBRL(centavos ?? null) ?? '—';

function BotaoDossie({ idreclamacao }: { idreclamacao: number }) {
  const [baixando, setBaixando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);

  const baixar = async () => {
    if (baixando) return;
    // No app, o WebView do Capacitor não baixa o arquivo (o link de download não
    // faz nada e nada avisa). Até o app salvar o PDF no aparelho, o caminho é o site.
    if (isNativeApp()) {
      await avisar({
        titulo: 'Baixe o dossiê pelo navegador',
        mensagem:
          `No app, o dossiê ainda não pode ser baixado. Abra o AlugApp no navegador (${URL_SITE.replace(/^https?:\/\//, '')}), `
          + 'entre na sua conta e baixe o dossiê por lá, no Chat, na conversa deste aluguel.',
      });
      return;
    }
    setBaixando(true);
    setErro(null);
    const pdf = await baixarDossie(idreclamacao);
    setBaixando(false);
    if (!pdf) {
      setErro('Não foi possível gerar o dossiê. Tente de novo.');
      return;
    }
    const url = URL.createObjectURL(pdf);
    const link = document.createElement('a');
    link.href = url;
    link.download = `dossie-reclamacao-${idreclamacao}.pdf`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
  };

  return (
    <div className="space-y-1.5">
      <button
        type="button"
        onClick={baixar}
        disabled={baixando}
        className="w-full py-2 text-xs font-semibold text-gray-800 bg-white border border-gray-300 hover:bg-gray-50 rounded-xl transition flex items-center justify-center gap-1.5 disabled:opacity-50"
      >
        <Download className="w-3.5 h-3.5" aria-hidden="true" />
        {baixando ? 'Gerando o dossiê...' : 'Baixar dossiê'}
      </button>
      {erro && (
        <p role="alert" className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-2">
          {erro}
        </p>
      )}
    </div>
  );
}

export default function CartaoReclamacao({
  reclamacao: r,
  propostas: todasPropostas,
  papel,
  meuId,
  tetoCentavos,
  tetoComDanoCentavos,
  exigeVideo,
  agora = new Date(),
  onAtualizar,
}: CartaoReclamacaoProps) {
  const id = r.idreclamacao;
  const propostas = todasPropostas
    .filter((p) => p.idreclamacao === id)
    .sort((a, b) => Date.parse(a.criada_em) - Date.parse(b.criada_em));
  const emAberto = [...propostas].reverse().find((p) => p.resposta === null) ?? null;
  const pausada = r.status === 'pausada_mp';
  const pagador: Papel = r.aberta_por === 'locador' ? 'locatario' : 'locador';
  const ladoDinheiro = papel === null ? null : papel === pagador ? 'pagador' : 'recebedor';
  // Por fora informado e sem resposta; depois de "Não recebi" no acordo descumprido, quem paga informa de novo.
  const porForaAguardando = porForaAguardandoResposta(r);

  const [ocupado, setOcupado] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const [contrapropondo, setContrapropondo] = useState(false);
  const [valorTexto, setValorTexto] = useState('');
  const [mensagem, setMensagem] = useState('');
  const [provasAbertas, setProvasAbertas] = useState<'devolucao' | 'dano' | null>(null);
  const [acrescentando, setAcrescentando] = useState(false);
  const [provasDano, setProvasDano] = useState<ProvaSemReclamacao[] | null>(null);

  const tituloId = `reclamacao-${id}`;
  const titulo =
    papel === r.aberta_por ? 'Sua reclamação' : `Reclamação do ${nomePapel(r.aberta_por)}`;

  const executar = async (fn: () => Promise<{ ok: boolean; erro?: string }>, depois?: () => void) => {
    if (ocupado) return;
    setOcupado(true);
    setErro(null);
    const res = await fn();
    setOcupado(false);
    if (!res.ok) {
      setErro(res.erro ?? 'Não foi possível concluir agora. Tente de novo.');
      return;
    }
    depois?.();
    onAtualizar();
  };

  // ── Negociação ────────────────────────────────────────────────────────────
  const aceitar = async (p: PropostaReclamacao) => {
    const valor = fmt(p.valor_centavos);
    const souPagador = papel === pagador;
    let detalhe: string;
    if (r.aberta_por === 'locador') {
      detalhe = souPagador
        ? `Você terá 72 h para pagar ${valor} pelo Mercado Pago, mais a tarifa do meio de pagamento.`
        : `O locatário terá 72 h para pagar ${valor}.`;
    } else {
      detalhe = souPagador
        ? `O estorno de ${valor} sai do pagamento deste aluguel, pela sua conta do Mercado Pago.`
        : `O estorno de ${valor} é feito pelo app, do pagamento deste aluguel.`;
    }
    const ok = await confirmar({
      titulo: `Aceitar a proposta de ${valor}?`,
      mensagem: `O acordo fica formado. ${detalhe}`,
      textoConfirmar: 'Aceitar',
      textoCancelar: 'Voltar',
    });
    if (!ok) return;
    await executar(() => responderProposta(p.id, 'aceita'));
  };

  const recusar = async (p: PropostaReclamacao) => {
    const ok = await confirmar({
      titulo: 'Recusar a proposta?',
      mensagem: 'Sem acordo, a reclamação termina e cada um pode baixar o dossiê.',
      textoConfirmar: 'Recusar',
      textoCancelar: 'Voltar',
      tom: 'perigo',
    });
    if (!ok) return;
    await executar(() => responderProposta(p.id, 'recusada'));
  };

  /** Contraproposta e dano usam os mesmos campos: um formulário aberto por vez, sempre vazio. */
  const abrirFormulario = (qual: 'contraproposta' | 'dano') => {
    setValorTexto('');
    setMensagem('');
    setContrapropondo(qual === 'contraproposta');
    setAcrescentando(qual === 'dano');
  };

  const valorCentavos = reaisTextoParaCentavos(valorTexto);
  const tetoFormulario = acrescentando ? tetoComDanoCentavos ?? tetoCentavos : tetoCentavos;
  const erroValor = valorTexto.trim() ? validarValorProposta(valorCentavos, tetoFormulario) : null;
  const valorValido = valorTexto.trim() !== '' && erroValor === null;

  const enviarContraproposta = (p: PropostaReclamacao) =>
    executar(
      () => responderProposta(p.id, 'contraproposta', valorCentavos, mensagem.trim()),
      () => {
        setContrapropondo(false);
        setValorTexto('');
        setMensagem('');
      }
    );

  // ── Devolução do item durante a reclamação ───────────────────────────────
  const motivoComItem = r.motivos.includes('nao_funciona') || r.motivos.includes('nao_devolvido');
  const devolvidoEm = r.item_devolvido_em ? Date.parse(r.item_devolvido_em) : Number.NaN;
  const dentroDe48h = !Number.isNaN(devolvidoEm) && agora.getTime() <= devolvidoEm + PRAZO_DEPOIS_DA_DEVOLUCAO_MS;
  const emCurso = STATUS_EM_CURSO.has(r.status);
  const podeRegistrarDevolucao = emCurso && papel === 'locatario' && motivoComItem && !r.item_devolvido_em;
  const podeContestar = emCurso && papel === 'locador' && dentroDe48h;
  const podeAcrescentarDano =
    emCurso && papel === 'locador' && dentroDe48h && r.motivos.includes('nao_devolvido') && !r.motivos.includes('dano');

  const idsolicitacao = r.idsolicitacao;
  const carregarProvasDano = useCallback(async () => {
    try {
      setProvasDano(await buscarProvasSemReclamacao(idsolicitacao, meuId, 'reclamacao'));
    } catch (e) {
      setErro((e as Error).message);
    }
  }, [idsolicitacao, meuId]);

  // Ao abrir "Acrescentar dano", lê as provas do dano já registradas (e ainda sem reclamação).
  useEffect(() => {
    if (acrescentando) carregarProvasDano();
  }, [acrescentando, carregarProvasDano]);

  const aoConcluirProvasDevolucao = () =>
    executar(async () => {
      let provas: ProvaSemReclamacao[];
      try {
        provas = await buscarProvasSemReclamacao(r.idsolicitacao, meuId, 'devolucao_reclamacao');
      } catch (e) {
        return { ok: false, erro: (e as Error).message };
      }
      if (provas.length === 0) return { ok: false, erro: 'Registre as provas da devolução antes.' };
      return registrarDevolucaoReclamacao(id, provas.map((p) => p.id));
    });

  const contestar = async () => {
    const ok = await confirmar({
      titulo: 'O item não chegou?',
      mensagem: 'A devolução registrada deixa de valer e o fato fica registrado no dossiê.',
      textoConfirmar: 'Não recebi o item',
      textoCancelar: 'Voltar',
      tom: 'perigo',
    });
    if (!ok) return;
    await executar(() => contestarDevolucao(id));
  };

  const faltaFotoDano = !(provasDano ?? []).some((p) => p.tipo === 'foto');
  const faltaVideoDano = exigeVideo && !(provasDano ?? []).some((p) => p.tipo === 'video');
  const enviarDano = () =>
    executar(
      () => acrescentarDano(id, valorCentavos, mensagem.trim(), (provasDano ?? []).map((p) => p.id)),
      () => {
        setAcrescentando(false);
        setValorTexto('');
        setMensagem('');
        setProvasDano(null);
      }
    );

  const tetoNegociacao = (
    <p className="text-[11px] text-gray-600">{`Teto: ${fmt(tetoFormulario)}`}</p>
  );

  const camposValor = (rotulo: string) => (
    <>
      <label className="block text-xs font-semibold text-gray-700">
        {rotulo}
        <input
          type="text"
          inputMode="decimal"
          value={valorTexto}
          onChange={(e) => setValorTexto(e.target.value)}
          disabled={ocupado}
          className="mt-1 w-full border border-gray-300 rounded-lg px-3 py-2 text-sm font-normal"
        />
      </label>
      {tetoNegociacao}
      {erroValor && (
        <p role="alert" className="text-xs text-red-700">
          {erroValor}
        </p>
      )}
      <label className="block text-xs font-semibold text-gray-700">
        Mensagem (opcional)
        <textarea
          value={mensagem}
          onChange={(e) => setMensagem(e.target.value)}
          maxLength={500}
          rows={2}
          disabled={ocupado}
          className="mt-1 w-full border border-gray-300 rounded-lg px-3 py-2 text-sm font-normal"
        />
      </label>
    </>
  );

  return (
    <section aria-labelledby={tituloId} className="mx-4 mb-3 p-3 rounded-xl border border-rose-200 bg-rose-50/50 space-y-2.5">
      <div className="flex items-start gap-2">
        <Scale className="w-4 h-4 text-rose-700 mt-0.5 flex-shrink-0" aria-hidden="true" />
        <h3 id={tituloId} className="flex-1 text-sm font-bold text-gray-900">
          {titulo}
        </h3>
        <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full flex-shrink-0 ${COR_STATUS[r.status] ?? 'bg-gray-200 text-gray-700'}`}>
          {ROTULO_STATUS_RECLAMACAO[r.status] ?? r.status}
        </span>
      </div>

      <p className="text-[11px] text-gray-600 leading-relaxed">{FRASE_RECLAMACAO}</p>

      <div className="text-xs text-gray-800 space-y-1">
        <p>
          <span className="font-semibold">{r.motivos.length > 1 ? 'Motivos: ' : 'Motivo: '}</span>
          {r.motivos.map((m) => ROTULO_MOTIVO[m] ?? m).join(' e ')}
        </p>
        {r.descricao && <p className="whitespace-pre-wrap break-words text-gray-700">{r.descricao}</p>}
      </div>

      {propostas.length > 0 && (
        <ol aria-label="Propostas" className="space-y-1.5">
          {propostas.map((p) => {
            const autor = papel === p.autor ? 'Você' : p.autor === 'locador' ? 'Locador' : 'Locatário';
            const estado =
              p.resposta !== null
                ? ROTULO_RESPOSTA[p.resposta] ?? p.resposta
                : pausada
                  ? 'aguardando resposta · prazo parado'
                  : `aguardando resposta · ${tempoRestante(p.prazo_em, agora)}`;
            return (
              <li key={p.id} className="bg-white border border-gray-200 rounded-lg px-3 py-2 text-xs">
                <p className="font-semibold text-gray-900">{`Rodada ${p.rodada} · ${autor} propôs ${fmt(p.valor_centavos)}`}</p>
                {p.mensagem && <p className="text-gray-700 whitespace-pre-wrap break-words mt-0.5">{p.mensagem}</p>}
                <p className="text-[11px] text-gray-500 mt-0.5">{estado}</p>
              </li>
            );
          })}
        </ol>
      )}

      {(r.item_devolvido_em || r.devolucao_contestada_em) && (
        <ul className="text-[11px] text-gray-600 space-y-0.5">
          {r.item_devolvido_em && <li>{`Devolução registrada pelo locatário em ${formatarPrazo(r.item_devolvido_em)}.`}</li>}
          {r.devolucao_contestada_em && (
            <li>{`O locador disse que não recebeu a devolução em ${formatarPrazo(r.devolucao_contestada_em)}.`}</li>
          )}
        </ul>
      )}

      {/* ── Por status ── */}
      {pausada && (
        <div className="bg-slate-100 border border-slate-200 rounded-lg px-3 py-2">
          <p className="text-xs font-bold text-slate-800 flex items-center gap-1.5">
            <PauseCircle className="w-4 h-4 flex-shrink-0" aria-hidden="true" />
            Pausada: há uma disputa no Mercado Pago
          </p>
          <p className="text-[11px] text-slate-700 mt-0.5">
            Os prazos ficam parados até o Mercado Pago encerrar a disputa.
          </p>
        </div>
      )}

      {r.status === 'aberta' && emAberto && papel !== null && (
        papel === emAberto.autor ? (
          <p className="text-xs text-gray-700">
            {`Aguardando a resposta do ${nomePapel(emAberto.autor === 'locador' ? 'locatario' : 'locador')} (${tempoRestante(emAberto.prazo_em, agora)}).`}
          </p>
        ) : contrapropondo ? (
          <div className="space-y-2 bg-white border border-gray-200 rounded-lg p-3">
            {camposValor('Valor da contraproposta (R$)')}
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => {
                  setContrapropondo(false);
                  setValorTexto('');
                  setMensagem('');
                }}
                disabled={ocupado}
                className="flex-1 py-2 text-xs font-semibold text-gray-700 bg-gray-100 hover:bg-gray-200 rounded-xl transition disabled:opacity-50"
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={() => enviarContraproposta(emAberto)}
                disabled={ocupado || !valorValido}
                className="flex-1 py-2 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 rounded-xl transition disabled:opacity-50"
              >
                Enviar contraproposta
              </button>
            </div>
          </div>
        ) : (
          <div className="space-y-1.5">
            {!rodadaPermiteContraproposta(emAberto.rodada) && (
              <p className="text-[11px] text-gray-600">Última rodada: só é possível aceitar ou recusar.</p>
            )}
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => recusar(emAberto)}
                disabled={ocupado}
                className="flex-1 py-2 text-xs font-semibold text-red-700 bg-red-50 hover:bg-red-100 rounded-xl transition disabled:opacity-50"
              >
                Recusar
              </button>
              {rodadaPermiteContraproposta(emAberto.rodada) && (
                <button
                  type="button"
                  onClick={() => abrirFormulario('contraproposta')}
                  disabled={ocupado}
                  className="flex-1 py-2 text-xs font-semibold text-gray-800 bg-white border border-gray-300 hover:bg-gray-50 rounded-xl transition disabled:opacity-50"
                >
                  Contrapropor
                </button>
              )}
              <button
                type="button"
                onClick={() => aceitar(emAberto)}
                disabled={ocupado}
                className="flex-1 py-2 text-xs font-semibold text-white bg-green-600 hover:bg-green-700 rounded-xl transition disabled:opacity-50"
              >
                Aceitar
              </button>
            </div>
          </div>
        )
      )}

      {r.status === 'aguardando_pagamento' && (
        <>
          {ladoDinheiro === 'recebedor' && !porForaAguardando && (
            <p className="text-xs text-gray-700">{`Aguardando o pagamento de ${fmt(r.valor_acordado_centavos)} pelo locatário.`}</p>
          )}
          <AcoesDinheiro
            tipo="reclamacao"
            id={id}
            lado={ladoDinheiro}
            valorCentavos={r.valor_acordado_centavos}
            prazoEm={r.prazo_pagamento_em}
            pagarPeloApp={{ acao: 'indenizacao' }}
            porForaDisponivel={r.por_fora_disponivel}
            porForaOferecidoEm={porForaAguardando}
            onAtualizar={onAtualizar}
          />
        </>
      )}

      {r.status === 'aguardando_estorno' && (
        <>
          <p className="text-xs text-gray-700">
            {`O estorno de ${fmt(r.valor_acordado_centavos)} é feito pelo app, do pagamento deste aluguel, pela conta do Mercado Pago do locador.`}
          </p>
          <AcoesDinheiro
            tipo="reclamacao"
            id={id}
            lado={ladoDinheiro}
            valorCentavos={r.valor_acordado_centavos}
            prazoEm={r.prazo_pagamento_em}
            pagarPeloApp={null}
            porForaDisponivel={r.por_fora_disponivel}
            porForaOferecidoEm={porForaAguardando}
            onAtualizar={onAtualizar}
          />
        </>
      )}

      {r.status === 'acordo_cumprido' && (
        <p className="text-xs text-green-800 flex items-center gap-1.5">
          <CheckCircle className="w-4 h-4 flex-shrink-0" aria-hidden="true" />
          {`Acordo de ${fmt(r.valor_acordado_centavos)} cumprido.`}
        </p>
      )}

      {r.status === 'sem_acordo' && (
        <p className="text-xs text-gray-700">Sem acordo. Cada parte pode baixar o dossiê com o que ficou registrado.</p>
      )}

      {r.status === 'acordo_descumprido' && (
        <>
          <p className="text-xs text-red-800 flex items-start gap-1.5">
            <AlertTriangle className="w-4 h-4 flex-shrink-0 mt-0.5" aria-hidden="true" />
            <span>
              {`O acordo de ${fmt(r.valor_acordado_centavos)} não foi cumprido no prazo.`}
              {r.quitado_em
                ? ` Quitado em ${formatarPrazo(r.quitado_em)}.`
                : ladoDinheiro === 'pagador'
                  ? ' Sua conta fica restrita até você quitar.'
                  : ''}
            </span>
          </p>
          {!r.quitado_em && r.recebimento_negado_em && !porForaAguardando && (
            <p className="text-xs text-gray-700">
              {`Em ${formatarPrazo(r.recebimento_negado_em)}, quem recebe respondeu que não recebeu o pagamento por fora. O fato fica registrado e o acordo continua descumprido.`}
            </p>
          )}
          {!r.quitado_em && pagador === 'locador' && r.quitacao_pedida_em && (
            <p className="text-xs text-gray-700">
              {`Estorno pedido em ${formatarPrazo(r.quitacao_pedida_em)}. O app refaz o estorno pela conta do Mercado Pago do locador.`}
            </p>
          )}
          {!r.quitado_em && (
            <AcoesDinheiro
              tipo="reclamacao"
              id={id}
              lado={ladoDinheiro}
              valorCentavos={r.valor_acordado_centavos}
              prazoEm={null}
              pagarPeloApp={
                pagador === 'locatario'
                  ? { acao: 'indenizacao', rotulo: 'Quitar agora' }
                  : r.quitacao_pedida_em
                    ? null
                    : { acao: 'tentar_de_novo', rotulo: 'Quitar agora' }
              }
              porForaDisponivel={r.por_fora_disponivel}
              porForaOferecidoEm={porForaAguardando}
              avisoNaoRecebi={AVISO_NAO_RECEBI_DESCUMPRIDO}
              onAtualizar={onAtualizar}
            />
          )}
        </>
      )}

      {r.status === 'resolvida_no_mp' && (
        <p className="text-xs text-gray-700">O Mercado Pago resolveu a disputa com reembolso. A reclamação terminou.</p>
      )}

      {/* ── Item mudando de mãos ── */}
      {podeRegistrarDevolucao && (
        <div className="space-y-1.5">
          <p className="text-[11px] text-gray-600">
            Ao devolver o item, registre a devolução com a câmera do app. O locador tem 48 h para dizer que não recebeu.
          </p>
          <button
            type="button"
            onClick={() => setProvasAbertas('devolucao')}
            disabled={ocupado}
            className="w-full py-2 text-xs font-semibold text-white bg-green-600 hover:bg-green-700 rounded-xl transition disabled:opacity-50"
          >
            Registrar devolução do item
          </button>
        </div>
      )}

      {podeContestar && (
        <div className="space-y-1.5">
          <p className="text-[11px] text-gray-600">
            {`Se o item não chegou, responda até ${formatarPrazo(new Date(devolvidoEm + PRAZO_DEPOIS_DA_DEVOLUCAO_MS).toISOString())}. Depois disso, a devolução registrada vale.`}
          </p>
          <button
            type="button"
            onClick={contestar}
            disabled={ocupado}
            className="w-full py-2 text-xs font-semibold text-red-700 bg-red-50 hover:bg-red-100 rounded-xl transition disabled:opacity-50"
          >
            Não recebi o item
          </button>
        </div>
      )}

      {podeAcrescentarDano && !acrescentando && (
        <button
          type="button"
          onClick={() => abrirFormulario('dano')}
          disabled={ocupado}
          className="w-full py-2 text-xs font-semibold text-gray-800 bg-white border border-gray-300 hover:bg-gray-50 rounded-xl transition disabled:opacity-50"
        >
          Acrescentar dano
        </button>
      )}

      {podeAcrescentarDano && acrescentando && (
        <div className="space-y-2 bg-white border border-gray-200 rounded-lg p-3">
          <p className="text-[11px] text-gray-600">
            O item voltou com dano? As propostas em aberto são substituídas e a negociação recomeça com a sua proposta.
          </p>
          {camposValor('Valor pedido com o dano (R$)')}
          <div className="space-y-1">
            <p className="text-xs text-gray-700">
              {provasDano === null
                ? 'Carregando as provas...'
                : faltaFotoDano
                  ? `Registre a foto${exigeVideo ? ' e o vídeo' : ''} do dano com a câmera do app.`
                  : faltaVideoDano
                    ? 'Falta o vídeo do dano.'
                    : 'Provas do dano registradas.'}
            </p>
            <button
              type="button"
              onClick={() => setProvasAbertas('dano')}
              disabled={ocupado}
              className="w-full py-2 text-xs font-semibold text-blue-700 bg-blue-50 hover:bg-blue-100 rounded-xl transition disabled:opacity-50"
            >
              Registrar provas do dano
            </button>
          </div>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => {
                setAcrescentando(false);
                setValorTexto('');
                setMensagem('');
              }}
              disabled={ocupado}
              className="flex-1 py-2 text-xs font-semibold text-gray-700 bg-gray-100 hover:bg-gray-200 rounded-xl transition disabled:opacity-50"
            >
              Cancelar
            </button>
            <button
              type="button"
              onClick={enviarDano}
              disabled={ocupado || !valorValido || provasDano === null || faltaFotoDano || faltaVideoDano}
              className="flex-1 py-2 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 rounded-xl transition disabled:opacity-50"
            >
              Enviar com o dano
            </button>
          </div>
        </div>
      )}

      {(r.status === 'sem_acordo' || r.status === 'acordo_descumprido') && papel !== null && (
        <BotaoDossie idreclamacao={id} />
      )}

      {erro && (
        <p role="alert" className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-2">
          {erro}
        </p>
      )}

      {provasAbertas && papel !== null && (
        <RegistroProvas
          idsolicitacao={r.idsolicitacao}
          momento={provasAbertas === 'devolucao' ? 'devolucao_reclamacao' : 'reclamacao'}
          autor={meuId}
          exigeVideo={exigeVideo}
          onConcluido={() => {
            const qual = provasAbertas;
            setProvasAbertas(null);
            if (qual === 'devolucao') aoConcluirProvasDevolucao();
            else carregarProvasDano();
          }}
          onFechar={() => {
            const qual = provasAbertas;
            setProvasAbertas(null);
            if (qual === 'dano') carregarProvasDano();
          }}
        />
      )}
    </section>
  );
}
