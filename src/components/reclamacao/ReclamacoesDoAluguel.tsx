import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AlertTriangle, Clock } from 'lucide-react';
import {
  DadosJanela,
  diasAtraso,
  fimConfirmacaoRecebimento,
  formatarPrazo,
  MotivoReclamacao,
  motivosDisponiveis,
  Papel,
  PRAZO_RECLAMAR_DEVOLUCAO_MS,
  tetoCentavos,
} from '../../lib/reclamacaoRegras';
import {
  buscarValoresContrato,
  desistenciaEmAberto,
  EstornoAutomatico,
  listarReclamacoes,
  MENSAGEM_ERRO_CARREGAR,
  PropostaReclamacao,
  Reclamacao,
  ValoresContrato,
} from '../../lib/reclamacoes';
import CartaoReclamacao from './CartaoReclamacao';
import CartaoEstornoAutomatico from './CartaoEstornoAutomatico';
import ModalAbrirReclamacao from './ModalAbrirReclamacao';

/**
 * Tudo da reclamação dentro do cartão do aluguel no Chat: os botões para
 * abrir (só em contrato v3 ou maior, na janela de cada motivo), os cartões
 * das reclamações e os estornos automáticos. Recarrega quando o status do
 * aluguel muda, quando a pessoa volta para o app, depois de cada ação e
 * quando o Chat pede (refreshKey: estorno da desistência que falhou, aviso
 * novo do aluguel).
 */
export interface AluguelDaReclamacao {
  idsolicitacao: number;
  status: string;
  idlocador: number;
  idlocatario: number;
  data_inicio_prevista: string;
  data_fim_prevista: string;
  entrega_registrada_em?: string | null;
  devolucao_informada_em?: string | null;
  hash_contrato_visto?: string | null;
}

interface ReclamacoesDoAluguelProps {
  aluguel: AluguelDaReclamacao;
  meuId: number;
  /** Recarrega o aluguel (o status muda ao abrir ou encerrar reclamação). */
  onAtualizarAluguel: () => void;
  /**
   * Informa, a cada leitura, se o estorno da desistência está em aberto (o Chat
   * não deixa começar a entrega nem o recebimento), com os estornos já lidos aqui.
   */
  onDesistenciaEmAberto?: (emAberto: boolean) => void;
  /** Muda quando o Chat precisa que as reclamações e os estornos sejam lidos de novo. */
  refreshKey?: number;
  /**
   * Versão do contrato lida pelo Chat (resumo do contrato). Decide o aviso de
   * erro de leitura quando os valores do contrato não são lidos aqui (status
   * aprovado, por exemplo).
   */
  versaoContrato?: number | null;
  /** Avisa a cada nova leitura (o Chat relê a restrição da conta junto). */
  onRecarregar?: () => void;
}

/** Antes do pagamento não há reclamação nem estorno automático. */
const STATUS_SEM_RECLAMACAO = new Set(['pendente', 'aguardando_pagamento', 'rejeitado', 'moderacao']);
/** Etapas em que alguém pode abrir reclamação (e a negociação precisa do teto). */
const STATUS_COM_JANELA = new Set(['aguardando_entrega', 'em_andamento', 'aguardando_devolucao', 'em_reclamacao']);

type Dados = { reclamacoes: Reclamacao[]; propostas: PropostaReclamacao[]; estornos: EstornoAutomatico[] };

export default function ReclamacoesDoAluguel({
  aluguel,
  meuId,
  onAtualizarAluguel,
  onDesistenciaEmAberto,
  refreshKey = 0,
  versaoContrato = null,
  onRecarregar,
}: ReclamacoesDoAluguelProps) {
  const { idsolicitacao, status } = aluguel;
  const papel: Papel | null =
    meuId === aluguel.idlocador ? 'locador' : meuId === aluguel.idlocatario ? 'locatario' : null;
  const carregaDados = !STATUS_SEM_RECLAMACAO.has(status);
  const carregaValores = Boolean(aluguel.hash_contrato_visto) && STATUS_COM_JANELA.has(status);

  const [valores, setValores] = useState<ValoresContrato | null>(null);
  const [dados, setDados] = useState<Dados | null>(null);
  const [erro, setErro] = useState(false);
  const [modal, setModal] = useState<{ motivoInicial?: MotivoReclamacao } | null>(null);
  const [agora, setAgora] = useState(() => new Date());

  // O Chat passa uma função nova a cada renderização: a última fica na ref.
  const avisarRecarga = useRef(onRecarregar);
  avisarRecarga.current = onRecarregar;

  // Aluguel cujos valores do contrato já foram lidos: eles não mudam (ficam
  // congelados no contrato), então uma releitura que falha depois não precisa de aviso.
  const valoresLidosDe = useRef<number | null>(null);

  const carregar = useCallback(async () => {
    setAgora(new Date());
    if (carregaDados) avisarRecarga.current?.();
    const [v, d] = await Promise.allSettled([
      carregaValores ? buscarValoresContrato(idsolicitacao) : Promise.resolve(null),
      carregaDados ? listarReclamacoes(idsolicitacao) : Promise.resolve(null),
    ]);
    if (v.status === 'fulfilled') {
      setValores(v.value);
      if (carregaValores) valoresLidosDe.current = idsolicitacao;
    }
    if (d.status === 'fulfilled') setDados(d.value);
    // Sem os valores do contrato, os botões "Recebi com problema", "Não
    // recebi" e "Não foi devolvido" não aparecem: a falha só nessa leitura
    // também é erro, com "Tentar de novo" (a janela para reclamar tem prazo).
    setErro(d.status === 'rejected' || (v.status === 'rejected' && valoresLidosDe.current !== idsolicitacao));
  }, [idsolicitacao, carregaValores, carregaDados]);

  useEffect(() => {
    carregar();
    // O status entra nas dependências para recarregar quando o aluguel muda de
    // etapa; o refreshKey, quando o Chat pede uma leitura nova sem mudança de status.
  }, [carregar, status, refreshKey]);

  // Ao voltar para o app (depois do checkout ou de outra aba), relê; e o relógio anda a cada minuto.
  useEffect(() => {
    if (!carregaDados) return undefined;
    const aoVoltar = () => {
      if (document.visibilityState === 'visible') carregar();
    };
    document.addEventListener('visibilitychange', aoVoltar);
    const relogio = window.setInterval(() => setAgora(new Date()), 60_000);
    return () => {
      document.removeEventListener('visibilitychange', aoVoltar);
      window.clearInterval(relogio);
    };
  }, [carregar, carregaDados]);

  // O Chat passa uma função nova a cada renderização: a última fica na ref, e o
  // aviso só sai quando os estornos mudam.
  const avisarDesistencia = useRef(onDesistenciaEmAberto);
  avisarDesistencia.current = onDesistenciaEmAberto;
  useEffect(() => {
    if (dados) avisarDesistencia.current?.(desistenciaEmAberto(dados.estornos));
  }, [dados]);

  const atualizar = () => {
    carregar();
    onAtualizarAluguel();
  };

  if (!carregaDados) return null;

  const v3 = (valores?.versaoNumero ?? 0) >= 3;
  // Aviso de erro de leitura: pela versão do contrato do aluguel. Fora das
  // etapas com janela (aprovado, por exemplo) os valores não são lidos aqui e
  // vale a versão lida pelo Chat; sem nenhuma das duas, o pedido com contrato
  // mostra o aviso (melhor avisar à toa do que esconder um estorno em aberto).
  const versaoConhecida = valores?.versaoNumero ?? versaoContrato ?? null;
  const mostraErro =
    erro && (versaoConhecida !== null ? versaoConhecida >= 3 : Boolean(aluguel.hash_contrato_visto));
  const reclamacoes = dados?.reclamacoes ?? [];
  const estornos = dados?.estornos ?? [];

  const janela: DadosJanela | null = papel
    ? {
        status,
        papel,
        agora,
        dataInicio: aluguel.data_inicio_prevista,
        dataFim: aluguel.data_fim_prevista,
        entregaRegistradaEm: aluguel.entrega_registrada_em ?? null,
        devolucaoInformadaEm: aluguel.devolucao_informada_em ?? null,
      }
    : null;
  const jaAbri = papel !== null && reclamacoes.some((r) => r.aberta_por === papel);
  // Com o estorno da desistência em aberto, o aluguel não segue (nem para a reclamação).
  const travado = desistenciaEmAberto(estornos);
  const motivos = v3 && janela && dados && !jaAbri && !travado ? motivosDisponiveis(janela) : [];

  /** Teto de agora para cada reclamação, a partir dos valores congelados no contrato. */
  const tetoDe = (r: Reclamacao, comDano = false): number => {
    if (!valores) return r.teto_centavos;
    if (r.aberta_por === 'locatario') return valores.valorAluguel;
    const devolucao = comDano
      ? r.item_devolvido_em
      : aluguel.devolucao_informada_em ?? r.item_devolvido_em;
    return tetoCentavos({
      papel: 'locador',
      motivos: comDano ? [...r.motivos, 'dano'] : r.motivos,
      ...valores,
      diasAtraso: diasAtraso(aluguel.data_fim_prevista, devolucao ?? agora.toISOString()),
    });
  };

  const botaoAbrir = (rotulo: string, motivoInicial?: MotivoReclamacao) => (
    <button
      key={rotulo}
      type="button"
      onClick={() => setModal({ motivoInicial })}
      className="flex-1 py-2 text-xs font-semibold text-rose-700 bg-rose-50 hover:bg-rose-100 border border-rose-200 rounded-xl transition flex items-center justify-center gap-1.5"
    >
      <AlertTriangle className="w-3.5 h-3.5" aria-hidden="true" />
      {rotulo}
    </button>
  );

  const botoes: React.ReactNode[] = [];
  let aviso: string | null = null;
  if (motivos.length > 0 && papel === 'locatario') {
    if (motivos.includes('nao_funciona')) botoes.push(botaoAbrir('Recebi com problema', 'nao_funciona'));
    if (motivos.includes('nao_entregue')) botoes.push(botaoAbrir('Não recebi', 'nao_entregue'));
    aviso = `Se você não confirmar nem reclamar até ${formatarPrazo(
      new Date(fimConfirmacaoRecebimento(aluguel.data_inicio_prevista, aluguel.entrega_registrada_em ?? null)).toISOString()
    )}, o recebimento é confirmado sozinho.`;
  } else if (motivos.length > 0 && papel === 'locador') {
    if (aluguel.devolucao_informada_em) {
      botoes.push(botaoAbrir('Reclamar'));
      if (status === 'aguardando_devolucao') {
        const fim = Date.parse(aluguel.devolucao_informada_em) + PRAZO_RECLAMAR_DEVOLUCAO_MS;
        aviso = `Se você não confirmar nem reclamar até ${formatarPrazo(new Date(fim).toISOString())}, o aluguel é concluído sozinho.`;
      }
    } else {
      botoes.push(botaoAbrir('Não foi devolvido', 'nao_devolvido'));
    }
  }

  return (
    <>
      {botoes.length > 0 && (
        <div className="mx-4 mb-3 space-y-1.5">
          <div className="flex gap-2">{botoes}</div>
          {aviso && (
            <p className="text-[11px] text-gray-500 flex items-start gap-1">
              <Clock className="w-3 h-3 flex-shrink-0 mt-0.5" aria-hidden="true" />
              {aviso}
            </p>
          )}
        </div>
      )}

      {mostraErro && (
        <div className="mx-4 mb-3 space-y-1.5">
          <p role="alert" className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-2">
            {MENSAGEM_ERRO_CARREGAR}
          </p>
          <button
            type="button"
            onClick={carregar}
            className="w-full py-2 text-xs font-semibold text-gray-700 bg-white border border-gray-200 hover:bg-gray-50 rounded-xl"
          >
            Tentar de novo
          </button>
        </div>
      )}

      {reclamacoes.map((r) => (
        <CartaoReclamacao
          key={r.idreclamacao}
          reclamacao={r}
          propostas={dados?.propostas ?? []}
          papel={papel}
          meuId={meuId}
          tetoCentavos={tetoDe(r)}
          tetoComDanoCentavos={tetoDe(r, true)}
          exigeVideo={valores?.exigeVideo ?? false}
          agora={agora}
          onAtualizar={atualizar}
        />
      ))}

      {estornos.map((e) => (
        <CartaoEstornoAutomatico key={e.id} estorno={e} papel={papel} onAtualizar={atualizar} />
      ))}

      {modal && janela && valores && (
        <ModalAbrirReclamacao
          idsolicitacao={idsolicitacao}
          autor={meuId}
          janela={{ ...janela, agora: new Date() }}
          valores={valores}
          motivoInicial={modal.motivoInicial}
          onAberta={() => {
            setModal(null);
            atualizar();
          }}
          onFechar={() => setModal(null)}
        />
      )}
    </>
  );
}
