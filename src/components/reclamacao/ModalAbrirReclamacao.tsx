import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Camera, CheckCircle, Scale, X } from 'lucide-react';
import RegistroProvas from '../RegistroProvas';
import { useDialogoAcessivel } from '../../hooks/useDialogoAcessivel';
import { formatarValorCentavosBRL } from '../../lib/notificacoes';
import {
  DadosJanela,
  diasAtraso,
  MotivoReclamacao,
  motivosDisponiveis,
  provaObrigatoria,
  reaisTextoParaCentavos,
  ROTULO_MOTIVO,
  tetoCentavos,
  validarValorProposta,
} from '../../lib/reclamacaoRegras';
import { abrirReclamacao, buscarProvasSemReclamacao, ProvaSemReclamacao } from '../../lib/reclamacoes';

/**
 * Abrir reclamação (RF051): motivos da janela de agora, descrição, prova
 * (obrigatória em "não funciona" e "dano": foto e, se o contrato exige,
 * vídeo, gravados pela câmera do app) e a primeira proposta, até o teto.
 * O banco confere tudo de novo e recusa com a mensagem dele.
 */
interface ModalAbrirReclamacaoProps {
  idsolicitacao: number;
  /** Meu id (autor das provas). */
  autor: number;
  janela: DadosJanela;
  /** Valores congelados no contrato, em centavos. */
  valores: { valorAluguel: number; valorReposicao: number; diariaAtraso: number; exigeVideo: boolean };
  /** Motivo do botão que abriu ("Recebi com problema", "Não recebi"...). */
  motivoInicial?: MotivoReclamacao;
  onAberta: (idreclamacao?: number) => void;
  onFechar: () => void;
}

/** "Dano" e "atraso" combinam; os demais motivos vão sozinhos. */
const COMBINAVEIS: MotivoReclamacao[] = ['dano', 'atraso'];

function alternarMotivo(atuais: MotivoReclamacao[], motivo: MotivoReclamacao): MotivoReclamacao[] {
  if (atuais.includes(motivo)) return atuais.filter((m) => m !== motivo);
  if (COMBINAVEIS.includes(motivo)) return [...atuais.filter((m) => COMBINAVEIS.includes(m)), motivo];
  return [motivo];
}

const MENSAGEM_ERRO_PROVAS = 'Não foi possível carregar as provas. Tente novamente.';

export default function ModalAbrirReclamacao({
  idsolicitacao,
  autor,
  janela,
  valores,
  motivoInicial,
  onAberta,
  onFechar,
}: ModalAbrirReclamacaoProps) {
  const disponiveis = motivosDisponiveis(janela);
  const [motivos, setMotivos] = useState<MotivoReclamacao[]>(
    motivoInicial && disponiveis.includes(motivoInicial) ? [motivoInicial] : []
  );
  const [descricao, setDescricao] = useState('');
  const [valorTexto, setValorTexto] = useState('');
  const [mensagem, setMensagem] = useState('');
  const [provas, setProvas] = useState<ProvaSemReclamacao[] | null>(null);
  const [erroProvas, setErroProvas] = useState<string | null>(null);
  const [registrando, setRegistrando] = useState(false);
  const [enviando, setEnviando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);

  const painelRef = useRef<HTMLDivElement>(null);
  const fecharRef = useRef<HTMLButtonElement>(null);
  useDialogoAcessivel(painelRef, {
    aoFechar: onFechar,
    podeFechar: !enviando,
    ativo: !registrando,
    focoInicial: fecharRef,
  });

  const carregarProvas = useCallback(async () => {
    setErroProvas(null);
    try {
      setProvas(await buscarProvasSemReclamacao(idsolicitacao, autor, 'reclamacao'));
    } catch {
      setErroProvas(MENSAGEM_ERRO_PROVAS);
    }
  }, [idsolicitacao, autor]);

  useEffect(() => {
    carregarProvas();
  }, [carregarProvas]);

  const dias =
    janela.papel === 'locador'
      ? diasAtraso(janela.dataFim, janela.devolucaoInformadaEm ?? janela.agora.toISOString())
      : 0;
  const teto = tetoCentavos({ papel: janela.papel, motivos, ...valores, diasAtraso: dias });
  const valorCentavos = reaisTextoParaCentavos(valorTexto);
  const erroValor = valorTexto.trim() ? validarValorProposta(valorCentavos, teto) : null;

  const exigeProva = provaObrigatoria(motivos);
  const temFoto = (provas ?? []).some((p) => p.tipo === 'foto');
  const temVideo = (provas ?? []).some((p) => p.tipo === 'video');
  const faltaProva = exigeProva
    ? !temFoto
      ? 'Registre a foto do item para abrir a reclamação.'
      : valores.exigeVideo && !temVideo
        ? 'Registre o vídeo do item para abrir a reclamação.'
        : null
    : null;

  const pronto =
    motivos.length > 0 &&
    descricao.trim() !== '' &&
    valorTexto.trim() !== '' &&
    erroValor === null &&
    provas !== null &&
    faltaProva === null &&
    !enviando;

  const enviar = async () => {
    if (!pronto) return;
    setEnviando(true);
    setErro(null);
    const r = await abrirReclamacao({
      idsolicitacao,
      motivos,
      descricao: descricao.trim(),
      valorCentavos,
      mensagem: mensagem.trim(),
      evidencias: (provas ?? []).map((p) => p.id),
    });
    setEnviando(false);
    if (!r.ok) {
      setErro(r.erro ?? 'Não foi possível abrir a reclamação. Tente de novo.');
      return;
    }
    onAberta(r.id);
  };

  const fecharProvas = () => {
    setRegistrando(false);
    carregarProvas();
  };

  return (
    <>
      <div className="fixed inset-0 z-[90] bg-black/50 flex items-end sm:items-center justify-center sm:p-4">
        <div
          ref={painelRef}
          role="dialog"
          aria-modal="true"
          aria-labelledby="modal-reclamacao-titulo"
          className="w-full sm:max-w-lg bg-white rounded-t-2xl sm:rounded-2xl shadow-xl flex flex-col max-h-[88vh]"
        >
          <div className="flex items-center gap-2 pl-4 pr-2 py-1.5 border-b border-gray-100 flex-shrink-0">
            <Scale className="w-5 h-5 text-rose-600 flex-shrink-0" aria-hidden="true" />
            <h2 id="modal-reclamacao-titulo" className="flex-1 text-base font-bold text-gray-900">
              Abrir reclamação
            </h2>
            <button
              ref={fecharRef}
              type="button"
              onClick={onFechar}
              disabled={enviando}
              aria-label="Fechar reclamação"
              className="w-11 h-11 rounded-full hover:bg-gray-100 flex items-center justify-center disabled:opacity-50"
            >
              <X className="w-5 h-5 text-gray-500" />
            </button>
          </div>

          <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain px-4 py-3 space-y-4">
            <p className="text-[11px] text-gray-600 leading-relaxed">
              O AlugApp não decide quem tem razão. A outra parte tem 72 h para aceitar, recusar ou fazer outra proposta (até 3
              rodadas). Sem acordo, cada um pode baixar o dossiê.
            </p>

            <fieldset className="space-y-1.5">
              <legend className="text-sm font-semibold text-gray-900 mb-1">Motivo</legend>
              {disponiveis.length === 0 && (
                <p className="text-xs text-gray-600">O prazo para abrir reclamação nesta etapa acabou.</p>
              )}
              {disponiveis.map((m) => (
                <label key={m} className="flex items-center gap-2 text-sm text-gray-800 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={motivos.includes(m)}
                    onChange={() => setMotivos((atuais) => alternarMotivo(atuais, m))}
                    disabled={enviando}
                    className="w-4 h-4"
                  />
                  {ROTULO_MOTIVO[m]}
                </label>
              ))}
            </fieldset>

            <label className="block text-sm font-semibold text-gray-900">
              O que aconteceu
              <textarea
                value={descricao}
                onChange={(e) => setDescricao(e.target.value)}
                maxLength={1000}
                rows={3}
                disabled={enviando}
                className="mt-1 w-full border border-gray-300 rounded-lg px-3 py-2 text-sm font-normal"
              />
            </label>

            <div className="space-y-1">
              <label className="block text-sm font-semibold text-gray-900">
                Valor pedido (R$)
                <input
                  type="text"
                  inputMode="decimal"
                  value={valorTexto}
                  onChange={(e) => setValorTexto(e.target.value)}
                  disabled={enviando}
                  className="mt-1 w-full border border-gray-300 rounded-lg px-3 py-2 text-sm font-normal"
                />
              </label>
              {motivos.length > 0 ? (
                <p className="text-xs text-gray-600">{`Teto: ${formatarValorCentavosBRL(teto)}`}</p>
              ) : (
                <p className="text-xs text-gray-500">Escolha o motivo para ver o teto.</p>
              )}
              {janela.papel === 'locador' && motivos.length > 0 && (
                <p className="text-[11px] text-gray-500">
                  {`${motivos.includes('dano') || motivos.includes('nao_devolvido') ? 'Valor de reposição do contrato' : 'Sem valor de reposição'}${
                    dias > 0 ? ` + ${dias} ${dias === 1 ? 'diária' : 'diárias'} de atraso` : ''
                  }.`}
                </p>
              )}
              {erroValor && (
                <p role="alert" className="text-xs text-red-700">
                  {erroValor}
                </p>
              )}
            </div>

            <label className="block text-sm font-semibold text-gray-900">
              Mensagem para a outra parte (opcional)
              <textarea
                value={mensagem}
                onChange={(e) => setMensagem(e.target.value)}
                maxLength={500}
                rows={2}
                disabled={enviando}
                className="mt-1 w-full border border-gray-300 rounded-lg px-3 py-2 text-sm font-normal"
              />
            </label>

            <section aria-labelledby="modal-reclamacao-provas" className="space-y-1.5">
              <h3 id="modal-reclamacao-provas" className="text-sm font-semibold text-gray-900">
                {exigeProva ? 'Provas (obrigatórias)' : 'Provas (opcionais)'}
              </h3>
              <p className="text-xs text-gray-600">
                {exigeProva
                  ? `Foto${valores.exigeVideo ? ' e vídeo' : ''} do item, gravados com a câmera do app.`
                  : 'Fotos ou vídeos gravados com a câmera do app ajudam a mostrar o que aconteceu.'}
              </p>
              {provas !== null && (temFoto || temVideo) && (
                <ul className="text-xs text-green-700 space-y-0.5">
                  {temFoto && (
                    <li className="flex items-center gap-1.5">
                      <CheckCircle className="w-3.5 h-3.5" aria-hidden="true" />
                      Foto registrada
                    </li>
                  )}
                  {temVideo && (
                    <li className="flex items-center gap-1.5">
                      <CheckCircle className="w-3.5 h-3.5" aria-hidden="true" />
                      Vídeo registrado
                    </li>
                  )}
                </ul>
              )}
              {erroProvas && (
                <p role="alert" className="text-xs text-red-700">
                  {erroProvas}
                </p>
              )}
              <button
                type="button"
                onClick={() => setRegistrando(true)}
                disabled={enviando}
                className="w-full py-2 text-sm font-semibold text-blue-700 bg-blue-50 hover:bg-blue-100 rounded-xl transition flex items-center justify-center gap-1.5 disabled:opacity-50"
              >
                <Camera className="w-4 h-4" aria-hidden="true" />
                Registrar provas
              </button>
            </section>
          </div>

          <div className="px-4 pt-3 pb-4 border-t border-gray-100 space-y-2 flex-shrink-0">
            {faltaProva && <p className="text-xs text-amber-800">{faltaProva}</p>}
            {erro && (
              <p role="alert" className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-2">
                {erro}
              </p>
            )}
            <div className="flex gap-2">
              <button
                type="button"
                onClick={onFechar}
                disabled={enviando}
                className="flex-1 py-2.5 rounded-xl border border-gray-200 text-sm font-semibold text-gray-700 hover:bg-gray-50 transition disabled:opacity-50"
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={enviar}
                disabled={!pronto}
                className="flex-1 py-2.5 rounded-xl bg-rose-600 text-white text-sm font-semibold hover:bg-rose-700 transition disabled:opacity-50"
              >
                {enviando ? 'Enviando...' : 'Abrir reclamação'}
              </button>
            </div>
          </div>
        </div>
      </div>

      {registrando && (
        <RegistroProvas
          idsolicitacao={idsolicitacao}
          momento="reclamacao"
          autor={autor}
          exigeVideo={valores.exigeVideo}
          onConcluido={fecharProvas}
          onFechar={fecharProvas}
        />
      )}
    </>
  );
}
