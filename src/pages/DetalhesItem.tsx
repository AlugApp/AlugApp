import { useCallback, useEffect, useRef, useState } from "react";
import { supabase } from "../lib/supabaseClient";
import { Modalidade, ROTULO_MODALIDADE } from "../lib/localAluguel";
import { useAuth } from "../contexts/AuthContext";
import {
  calcularTotalComDesconto,
  descreverDiasRecorrentes,
  formatarDataLocal,
  parseSentinels,
  ReservaAtiva,
  validarPeriodoAluguel,
} from "../lib/aluguel";
import { censurarTexto } from "../lib/censura";
import AvaliacoesUsuario from "../components/AvaliacoesUsuario";
import PerfilPublico from "../components/PerfilPublico";
import { CHAVE_NOVA_CONVERSA, NovaConversa } from "../lib/conversas";
import { ArrowLeft, Star, MessageSquare, Package, ShoppingBag, ChevronLeft, ChevronRight, CheckCircle, XCircle, Calendar, Heart } from "lucide-react";
import Cabecalho from "../components/Cabecalho";
import BotaoFavorito from "../components/BotaoFavorito";
import { useTratarVoltar } from "../hooks/useTratarVoltar";
import { useFavoritos } from "../contexts/FavoritosContext";
import { AreaFoto, areaDaFotoContida, fracoesDaPosicao } from "../lib/fotoContida";
import { totalFavoritosItem } from "../lib/favoritos";
import { LIMITES_TEXTO } from "../lib/limites";
import { anuncioExpirado, ultimoDiaAnuncio } from "../lib/anuncios";
import {
  buscarTarifasPagamento,
  calcularOpcoesPagamento,
  formatarCentavosBRL,
  formatarPercentualBps,
  reaisParaCentavos,
  TARIFAS_FALLBACK_PADRAO,
  TarifaPagamentoConfig,
} from "../lib/pagamentos";
import {
  buscarPreviaContrato,
  contratoFoiAtualizado,
  ehErroContrato,
  MENSAGEM_CONTRATO_ATUALIZADO,
  mensagemErroContrato,
  PreviaContrato,
} from "../lib/contrato";
import { formatarReais } from "../lib/historico";
import ModalContrato from "../components/ModalContrato";
import DescricaoAnuncio from "../components/DescricaoAnuncio";
import { ErroCarregar } from "../components/HistoricoPecas";
import { MENSAGEM_ANUNCIO_SEM_PEDIDOS, anuncioAceitaPedidos } from "../lib/restricao";

interface DetalhesProps {
  id: number;
  onGoBack: () => void;
  onGoToChat?: () => void;
  /** Abre outro anúncio (vindo do perfil do anunciante, #200). */
  onOpenItem?: (id: number) => void;
}

const MESES = ["Janeiro","Fevereiro","Março","Abril","Maio","Junho","Julho","Agosto","Setembro","Outubro","Novembro","Dezembro"];
const DIAS_SEMANA = ["Dom","Seg","Ter","Qua","Qui","Sex","Sáb"];

// Resumo do contrato do aluguel (modelo v2) e dos Termos de Uso.
const REGRAS = [
  { titulo: "Condições de devolução", texto: "O item deve ser devolvido até a data combinada, nas mesmas condições em que foi entregue." },
  { titulo: "Estado do item", texto: "O estado do item fica registrado pela câmera do app, com foto e, quando o anúncio pede, vídeo: na entrega, pelo locador; no recebimento e na devolução, por quem alugou." },
  { titulo: "Perda ou dano", texto: "Se o item se perder, não for devolvido ou quebrar sem conserto, quem alugou paga ao dono o valor de reposição do anúncio; se tiver conserto, paga o conserto até esse valor. O AlugApp não cobra caução." },
  { titulo: "Atraso", texto: "Devolução depois da data combinada: quem alugou paga ao dono a diária de atraso do anúncio, por dia." },
  { titulo: "Disponibilidade", texto: "O responsável pelo item deve estar disponível para a entrega e retirada nos horários combinados." },
  { titulo: "Pagamento", texto: "O pagamento é feito pelo app, via Mercado Pago, e vai para a conta do locador. Quem aluga paga o valor do aluguel mais a tarifa do Pix ou do cartão. A taxa do AlugApp (10%) é descontada do valor que o locador recebe." },
];

function CalendarioLeitura({
  datasIndisponiveis,
  reservasAtivas = [],
}: {
  datasIndisponiveis: string[];
  reservasAtivas?: ReservaAtiva[];
}) {
  const hoje = new Date();
  const [mesAtual, setMesAtual] = useState(hoje.getMonth());
  const [anoAtual, setAnoAtual] = useState(hoje.getFullYear());

  const recorrentes = parseSentinels(datasIndisponiveis);
  const legendaRecorrente = descreverDiasRecorrentes(datasIndisponiveis);
  const primeiroDia = new Date(anoAtual, mesAtual, 1).getDay();
  const totalDias = new Date(anoAtual, mesAtual + 1, 0).getDate();
  const toKey = (d: number) =>
    `${anoAtual}-${String(mesAtual + 1).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
  const hojeStr = formatarDataLocal(hoje);

  const cells: (number | null)[] = [
    ...Array(primeiroDia).fill(null),
    ...Array.from({ length: totalDias }, (_, i) => i + 1),
  ];

  const prevMes = () => {
    if (mesAtual === 0) { setMesAtual(11); setAnoAtual((a) => a - 1); }
    else setMesAtual((m) => m - 1);
  };
  const nextMes = () => {
    if (mesAtual === 11) { setMesAtual(0); setAnoAtual((a) => a + 1); }
    else setMesAtual((m) => m + 1);
  };

  return (
    <div className="max-w-xs">
      <div className="flex items-center justify-between mb-2">
        <button type="button" onClick={prevMes} className="w-6 h-6 rounded-full hover:bg-gray-100 flex items-center justify-center">
          <ChevronLeft className="w-3 h-3 text-gray-500" />
        </button>
        <span className="text-xs font-semibold text-gray-700">{MESES[mesAtual]} {anoAtual}</span>
        <button type="button" onClick={nextMes} className="w-6 h-6 rounded-full hover:bg-gray-100 flex items-center justify-center">
          <ChevronRight className="w-3 h-3 text-gray-500" />
        </button>
      </div>
      <div className="grid grid-cols-7 gap-0.5 mb-0.5">
        {DIAS_SEMANA.map((d) => (
          <div key={d} className="text-center text-[9px] font-semibold text-gray-400">{d}</div>
        ))}
      </div>
      <div className="grid grid-cols-7 gap-0.5">
        {cells.map((dia, i) => {
          if (!dia) return <div key={i} />;
          const key = toKey(dia);
          const passado = key < hojeStr;
          const diaSemana = new Date(anoAtual, mesAtual, dia).getDay();
          const reservado = reservasAtivas.some(
            (r) => key >= r.data_inicio_prevista && key <= r.data_fim_prevista
          );
          const indisponivel = datasIndisponiveis.includes(key) || recorrentes.includes(diaSemana) || reservado;
          return (
            <div
              key={i}
              className={`h-6 rounded text-[10px] font-medium flex items-center justify-center
                ${passado ? "text-gray-300" :
                  indisponivel ? "bg-red-100 text-red-500 border border-red-200" :
                  "bg-green-50 text-green-700 border border-green-100"}`}
            >
              {dia}
            </div>
          );
        })}
      </div>
      <div className="flex gap-4 mt-2 text-[10px] text-gray-400">
        <span className="flex items-center gap-1"><span className="w-2.5 h-2.5 rounded bg-green-50 border border-green-200 inline-block" /> Disponível</span>
        <span className="flex items-center gap-1"><span className="w-2.5 h-2.5 rounded bg-red-100 border border-red-200 inline-block" /> Indisponível</span>
      </div>
      {legendaRecorrente && (
        <p className="text-[10px] text-gray-400 mt-1">{legendaRecorrente}</p>
      )}
    </div>
  );
}

const SEM_REPOSICAO = "Este anúncio ainda não tem valor de reposição.";

/** Valor de reposição do anúncio (RF048/RF049), claro para quem vai pedir. */
function QuadroReposicao({ valor }: { valor: number | string | null | undefined }) {
  return (
    <div className="flex-shrink-0 rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs leading-relaxed text-amber-900">
      {valor == null ? (
        <p>
          <span className="text-sm font-bold">{SEM_REPOSICAO}</span> O locador precisa completar o anúncio para receber pedidos.
        </p>
      ) : (
        <p>
          <span className="text-sm font-bold">Valor de reposição: {formatarReais(valor)}</span> — se o item se perder, não
          voltar ou quebrar sem conserto, quem alugou paga esse valor ao dono; se tiver conserto, paga o conserto até esse
          valor. Nada é cobrado antes: o AlugApp não cobra caução.
        </p>
      )}
    </div>
  );
}

export default function DetalhesItem({ id, onGoBack, onGoToChat, onOpenItem }: DetalhesProps) {
  const { profile: myProfile, user } = useAuth();
  const [item, setItem] = useState<any>(null);
  const [fotos, setFotos] = useState<string[]>([]);
  const [fotoIndex, setFotoIndex] = useState(0);
  // Voltar, favorito e setas ficam nos cantos da foto, não do espaço em volta
  // dela: a faixa vazia muda com a janela e com o zoom do navegador (#208).
  const fotoRef = useRef<HTMLImageElement | null>(null);
  const observadorRef = useRef<ResizeObserver | null>(null);
  const [areaFoto, setAreaFoto] = useState<AreaFoto | null>(null);
  const medirFoto = useCallback(() => {
    const img = fotoRef.current;
    const [posX, posY] = img ? fracoesDaPosicao(getComputedStyle(img).objectPosition) : [0.5, 0.5];
    const area = img
      ? areaDaFotoContida(img.clientWidth, img.clientHeight, img.naturalWidth, img.naturalHeight, posX, posY)
      : null;
    const nova = area && img
      ? {
          top: Math.round(img.offsetTop + area.top),
          left: Math.round(img.offsetLeft + area.left),
          width: Math.round(area.width),
          height: Math.round(area.height),
        }
      : null;
    setAreaFoto((atual) =>
      atual && nova && atual.top === nova.top && atual.left === nova.left
        && atual.width === nova.width && atual.height === nova.height
        ? atual
        : nova,
    );
  }, []);
  const ligarMolduraFoto = useCallback((moldura: HTMLDivElement | null) => {
    observadorRef.current?.disconnect();
    observadorRef.current = null;
    if (moldura && typeof ResizeObserver !== "undefined") {
      const observador = new ResizeObserver(() => medirFoto());
      observador.observe(moldura);
      observadorRef.current = observador;
    }
  }, [medirFoto]);
  useEffect(() => { medirFoto(); }, [medirFoto, fotos, fotoIndex]);
  const [owner, setOwner] = useState<any>(null);
  // Perfil público do anunciante (#200), por cima desta tela.
  const [perfilAberto, setPerfilAberto] = useState(false);
  useEffect(() => setPerfilAberto(false), [id]);
  const [ownerRating, setOwnerRating] = useState<number | null>(null);
  const [ownerRatingCount, setOwnerRatingCount] = useState(0);
  const [reservasAtivas, setReservasAtivas] = useState<ReservaAtiva[]>([]);
  // Dono restrito por acordo descumprido (RF052): o anúncio fica no ar, sem receber pedidos.
  const [aceitaPedidos, setAceitaPedidos] = useState(true);
  const [loading, setLoading] = useState(true);
  // Falha de rede ao ler o anúncio ou as fotos: erro com "Tentar novamente", e
  // "Item não encontrado" só quando a leitura deu certo e o anúncio não existe (A13).
  const [erroCarregar, setErroCarregar] = useState(false);
  const [tentativa, setTentativa] = useState(0);
  const [tab, setTab] = useState<"info" | "indisponibilidade" | "regras">("info");
  const [showAluguel, setShowAluguel] = useState(false);
  const [aluguel, setAluguel] = useState({ inicio: "", fim: "", observacoes: "" });
  const [modalidade, setModalidade] = useState<Modalidade>("retirada");
  const [sending, setSending] = useState(false);
  const [sendMsg, setSendMsg] = useState<{ type: "success" | "error"; text: string } | null>(null);
  // Conteúdo do "Solicitar Aluguel" (rola; os botões ficam fixos no rodapé). O
  // erro aparece no topo: volta para ele, senão quem está no fim não vê nada.
  const conteudoSolicitarRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (sendMsg?.type === "error" && conteudoSolicitarRef.current) {
      conteudoSolicitarRef.current.scrollTop = 0;
    }
  }, [sendMsg]);
  // Contrato (RF049): prévia aberta para o locatário aceitar antes do pedido,
  // com o valor de reposição relido junto (o dono pode ter mudado o anúncio).
  const [previa, setPrevia] = useState<(PreviaContrato & { valorReposicao: number | string | null }) | null>(null);
  const [erroContrato, setErroContrato] = useState<string | null>(null);
  // Botão voltar (Android e navegador) no "Solicitar Aluguel": como o "Cancelar"
  // (ou o "Fechar", depois do pedido enviado); durante o envio, não fecha.
  useTratarVoltar(() => {
    if (sending) return;
    setShowAluguel(false);
    if (sendMsg?.type === "success") setAluguel({ inicio: "", fim: "", observacoes: "" });
    setSendMsg(null);
  }, showAluguel);
  const [tarifas, setTarifas] = useState<TarifaPagamentoConfig[]>([...TARIFAS_FALLBACK_PADRAO]);

  useEffect(() => {
    buscarTarifasPagamento().then(setTarifas);
  }, []);
  // Favoritos (#191): quantas pessoas salvaram o item (só o número).
  const favoritos = useFavoritos();
  const salvoPorMim = !!favoritos?.ehFavorito(id);
  const [totalSalvos, setTotalSalvos] = useState<number | null>(null);
  useEffect(() => {
    if (!favoritos?.ativo) return;
    let vivo = true;
    totalFavoritosItem(id).then((n) => { if (vivo) setTotalSalvos(n); });
    return () => { vivo = false; };
  }, [id, favoritos?.ativo, salvoPorMim]);

  // Conversa antes do aluguel (#184): leva ao Chat já nela. Nada é criado no
  // banco aqui; a conversa nasce quando a primeira mensagem é enviada (#210).
  const handleConversar = () => {
    if (!item || !owner?.id) return;
    const nova: NovaConversa = {
      iditem: item.iditem,
      idlocador: Number(owner.id),
      nomeItem: item.nome,
      fotoItem: fotos[0],
      nomeLocador: owner.fullName,
      avatarLocador: owner.avatar_url ?? undefined,
    };
    sessionStorage.setItem(CHAVE_NOVA_CONVERSA, JSON.stringify(nova));
    onGoToChat?.();
  };

  useEffect(() => {
    const load = async () => {
      setLoading(true);
      setErroCarregar(false);

      // maybeSingle: anúncio inexistente volta sem erro (data null); erro é só falha de verdade.
      const { data: itemResult, error: erroItem } = await supabase
        .from("item")
        .select("*, categoria(nome_categoria)")
        .eq("iditem", id)
        .maybeSingle();

      const { data: fotosResult, error: erroFotos } = await supabase
        .from("fotoitem")
        .select("url_foto")
        .eq("iditem", id)
        .order("ordem_exibicao");

      if (erroItem || erroFotos) {
        setErroCarregar(true);
        setLoading(false);
        return;
      }

      setItem(itemResult);
      setFotos((fotosResult || []).map((f: any) => f.url_foto));
      setFotoIndex(0);

      try {
        const { data: reservas } = await supabase.rpc("datas_reservadas_item", { p_iditem: id });
        if (Array.isArray(reservas)) setReservasAtivas(reservas as ReservaAtiva[]);
      } catch {
        setReservasAtivas([]);
      }
      setAceitaPedidos(await anuncioAceitaPedidos(id));

      if (itemResult?.idlocador) {
        const { data: ownerResult } = await supabase
          .from("perfil_publico")
          .select("id, fullName, avatar_url")
          .eq("auth_id", itemResult.idlocador)
          .maybeSingle();

        setOwner(ownerResult);

        if (ownerResult?.id) {
          const { data: ratings } = await supabase
            .from("avaliacao")
            .select("nota")
            .eq("idavaliado", ownerResult.id);

          if (ratings && ratings.length > 0) {
            const avg = ratings.reduce((s: number, r: any) => s + r.nota, 0) / ratings.length;
            setOwnerRating(Math.round(avg * 10) / 10);
            setOwnerRatingCount(ratings.length);
          }
        }
      }

      setLoading(false);
    };
    load();
  }, [id, tentativa]);

  const hojeLocal = formatarDataLocal();
  const datasIndisponiveis: string[] = Array.isArray(item?.datas_indisponiveis) ? item.datas_indisponiveis : [];
  const adicionais: string[] = Array.isArray(item?.adicionais) ? item.adicionais : [];
  const legendaRecorrente = descreverDiasRecorrentes(datasIndisponiveis);
  // Validade do anúncio (#198): a devolução vai até o último dia do anúncio.
  const ultimoDia = ultimoDiaAnuncio(item?.expira_em);

  const validacaoPeriodo =
    aluguel.inicio && aluguel.fim
      ? validarPeriodoAluguel({
          inicio: aluguel.inicio,
          fim: aluguel.fim,
          datasIndisponiveis,
          reservasAtivas,
          hoje: hojeLocal,
          ultimoDia,
        })
      : null;

  const calcularTotal = () =>
    item && validacaoPeriodo?.valido
      ? calcularTotalComDesconto(
          aluguel.inicio,
          aluguel.fim,
          Number(item.valor_aluguel_diario),
          item.valor_aluguel_semana,
          item.valor_aluguel_mensal
        )
      : null;

  /** Confere o pedido antes da prévia e de novo antes do INSERT; devolve o cálculo ou null (com o erro na tela). */
  const validarPedido = () => {
    const check = validarPeriodoAluguel({
      inicio: aluguel.inicio,
      fim: aluguel.fim,
      datasIndisponiveis,
      reservasAtivas,
      hoje: formatarDataLocal(),
      ultimoDia,
    });
    if (!check.valido) {
      setSendMsg({ type: "error", text: check.erro });
      return null;
    }
    const calc = calcularTotalComDesconto(
      aluguel.inicio,
      aluguel.fim,
      Number(item?.valor_aluguel_diario),
      item?.valor_aluguel_semana,
      item?.valor_aluguel_mensal
    );
    if (!calc || calc.dias <= 0) {
      setSendMsg({ type: "error", text: "Não foi possível calcular o valor do período." });
      return null;
    }
    if (!myProfile?.id || !owner?.id) {
      setSendMsg({ type: "error", text: "Usuário não autenticado." });
      return null;
    }
    return { calc, idlocatario: myProfile.id, idlocador: owner.id };
  };

  /**
   * Prévia do contrato e, junto, o valor de reposição atual do anúncio: o
   * destaque do modal mostra o mesmo valor da cláusula do texto. Se a releitura
   * falhar, o destaque não aparece (o valor continua no texto do contrato).
   */
  const carregarPrevia = async () => {
    const [r, atual] = await Promise.all([
      buscarPreviaContrato(item.iditem, aluguel.inicio, aluguel.fim),
      supabase.from("item").select("valor_reposicao").eq("iditem", item.iditem).maybeSingle(),
    ]);
    const relido = !atual.error && atual.data ? (atual.data as { valor_reposicao: number | string | null }) : null;
    if (relido) setItem((anterior: any) => (anterior ? { ...anterior, valor_reposicao: relido.valor_reposicao } : anterior));
    if (!r.ok) return r;
    return { ok: true as const, previa: { ...r.previa, valorReposicao: relido ? relido.valor_reposicao : null } };
  };

  // Primeiro passo: o servidor monta o contrato destas datas e o app mostra para aceitar.
  const handleSolicitar = async () => {
    if (!validarPedido()) return;
    setSending(true);
    setSendMsg(null);
    const r = await carregarPrevia();
    setSending(false);
    if (!r.ok) {
      setSendMsg({ type: "error", text: r.erro });
      return;
    }
    setErroContrato(null);
    setPrevia(r.previa);
  };

  // Segundo passo: contrato aceito, o pedido vai com o hash que a pessoa viu.
  const enviarPedido = async (hash: string) => {
    const pedido = validarPedido();
    if (!pedido) {
      setPrevia(null);
      return;
    }
    const { calc, idlocatario, idlocador } = pedido;

    setSending(true);
    setErroContrato(null);

    const obsLimpa = aluguel.observacoes.trim() ? censurarTexto(aluguel.observacoes.trim()) : null;

    const basePayload = {
      iditem: item.iditem,
      idlocador,
      idlocatario,
      data_inicio_prevista: aluguel.inicio,
      data_fim_prevista: aluguel.fim,
      valor_total_previsto: calc.total,
      status: "pendente",
      hash_contrato_visto: hash,
      // "retirada" é o padrão do banco.
      ...(modalidade === "entrega" && adicionais.includes("Entrega incluída") ? { modalidade_entrega: modalidade } : {}),
    };

    let { data: insertedSol, error } = await supabase
      .from("solicitacao_aluguel")
      .insert([{ ...basePayload, ...(obsLimpa ? { observacoes: obsLimpa } : {}) }])
      .select("idsolicitacao")
      .single();

    if (error && obsLimpa && error.message?.toLowerCase().includes("observacoes")) {
      const retry = await supabase
        .from("solicitacao_aluguel")
        .insert([basePayload])
        .select("idsolicitacao")
        .single();
      insertedSol = retry.data;
      error = retry.error;
    }

    if (error) {
      console.error("Erro no insert da solicitação:", error);
      if (contratoFoiAtualizado(error.message)) {
        // O contrato mudou entre a prévia e o pedido: mostra o novo para aceitar de novo.
        const nova = await carregarPrevia();
        if (nova.ok) {
          setPrevia(nova.previa);
          setErroContrato(MENSAGEM_CONTRATO_ATUALIZADO);
        } else {
          setPrevia(null);
          setSendMsg({ type: "error", text: nova.erro });
        }
      } else {
        // Erro das regras do contrato com a mensagem traduzida; os outros (datas, conflito) como hoje.
        setPrevia(null);
        setSendMsg({
          type: "error",
          text: ehErroContrato(error.message)
            ? mensagemErroContrato(error.message)
            : `Erro ao enviar solicitação: ${error.message}`,
        });
      }
    } else {
      setPrevia(null);
      if (obsLimpa && insertedSol?.idsolicitacao) {
        await supabase.from("mensagem").insert({
          idsolicitacao: insertedSol.idsolicitacao,
          idremetente: idlocatario,
          conteudo: obsLimpa,
        });
      }
      setSendMsg({ type: "success", text: "Solicitação enviada com sucesso!" });
    }
    setSending(false);
  };

  if (loading) {
    return (
      <div className="min-h-screen bg-gray-50 animate-pulse flex flex-col">
        <div className="h-16 bg-white border-b flex-shrink-0" />
        <div className="flex flex-col md:flex-row flex-1">
          <div className="w-full aspect-square md:aspect-auto md:w-5/12 bg-gray-300" />
          <div className="flex-1 p-8 space-y-4">
            <div className="h-7 bg-gray-200 rounded w-2/3" />
            <div className="h-4 bg-gray-200 rounded w-1/3" />
            <div className="h-5 bg-gray-200 rounded w-1/4" />
          </div>
        </div>
      </div>
    );
  }

  if (erroCarregar) {
    return (
      <div className="min-h-screen bg-gray-50 flex flex-col items-center justify-center px-4">
        <div className="w-full max-w-sm space-y-4">
          <ErroCarregar
            texto="Não foi possível carregar o anúncio. Verifique a conexão e tente de novo."
            onTentar={() => setTentativa((t) => t + 1)}
          />
          <button onClick={onGoBack} className="w-full px-6 py-2 rounded-xl bg-white border border-gray-200 text-gray-700 font-semibold">
            Voltar
          </button>
        </div>
      </div>
    );
  }

  if (!item) {
    return (
      <div className="min-h-screen bg-gray-50 flex flex-col items-center justify-center">
        <Package className="w-20 h-20 text-gray-400 mb-3" />
        <p className="text-xl font-semibold text-gray-700">Item não encontrado</p>
        <button onClick={onGoBack} className="mt-4 px-6 py-2 rounded-xl bg-blue-600 text-white font-semibold">
          Voltar
        </button>
      </div>
    );
  }

  const calc = calcularTotal();
  // Anúncio excluído pelo anunciante: continua acessível pelo Histórico e pelo chat,
  // mas não aceita pedido novo.
  const removido = !!item.excluido_em;
  // Anúncio com mais de 1 ano (#198): fica visível, mas não aceita pedido nem conversa nova.
  const expirado = !removido && anuncioExpirado(item.expira_em);
  const diario = Number(item.valor_aluguel_diario);
  // Anúncio antigo sem valor de reposição não recebe pedidos (o servidor também recusa a prévia).
  const semReposicao = item.valor_reposicao == null;

  const TABS = [
    { key: "info", label: "Visão Geral" },
    { key: "indisponibilidade", label: "Indisponibilidade" },
    { key: "regras", label: "Regras" },
  ] as const;

  return (
    <div className="min-h-screen md:h-screen bg-gray-50 flex flex-col md:overflow-hidden pb-32">

      {/* HEADER */}
      <Cabecalho />

      <div className="flex flex-col md:flex-row flex-1 md:overflow-hidden">

        {/* IMAGEM */}
        <div ref={ligarMolduraFoto} className="relative w-full aspect-square md:aspect-auto md:w-5/12 md:h-full md:flex-shrink-0 bg-white">
          {fotos.length > 0 ? (
            <img
              ref={fotoRef}
              src={fotos[fotoIndex]}
              onLoad={medirFoto}
              onError={medirFoto}
              className="block w-full h-full object-contain md:object-top bg-white"
              alt={item.nome}
            />
          ) : (
            <div className="w-full h-full flex items-center justify-center">
              <Package className="w-24 h-24 text-gray-400" />
            </div>
          )}
          {/* Camada do tamanho da foto: os botões acompanham a foto em qualquer zoom. */}
          <div
            data-testid="controles-foto"
            className={`absolute z-10 pointer-events-none ${areaFoto ? "" : "inset-0"}`}
            style={areaFoto ?? undefined}
          >
            <button
              onClick={onGoBack}
              aria-label="Voltar"
              className="pointer-events-auto absolute top-4 left-4 w-10 h-10 bg-white rounded-full shadow-md flex items-center justify-center"
            >
              <ArrowLeft className="w-5 h-5 text-gray-700" />
            </button>
            <div className="pointer-events-auto absolute top-4 right-4">
              <BotaoFavorito
                iditem={item.iditem}
                nome={item.nome}
                variante="detalhe"
                ehMeu={!!user?.id && user.id === item.idlocador}
                podeFavoritar={!removido}
              />
            </div>
            {fotos.length > 1 && (
              <>
                <button
                  onClick={() => setFotoIndex((i) => (i - 1 + fotos.length) % fotos.length)}
                  aria-label="Foto anterior"
                  className="pointer-events-auto absolute left-3 top-1/2 -translate-y-1/2 w-9 h-9 bg-white rounded-full shadow-md flex items-center justify-center hover:bg-gray-50 transition"
                >
                  <ChevronLeft className="w-5 h-5 text-gray-700" />
                </button>
                <button
                  onClick={() => setFotoIndex((i) => (i + 1) % fotos.length)}
                  aria-label="Próxima foto"
                  className="pointer-events-auto absolute right-3 top-1/2 -translate-y-1/2 w-9 h-9 bg-white rounded-full shadow-md flex items-center justify-center hover:bg-gray-50 transition"
                >
                  <ChevronRight className="w-5 h-5 text-gray-700" />
                </button>
                <div className="pointer-events-auto absolute bottom-3 left-1/2 -translate-x-1/2 flex gap-1.5">
                  {fotos.map((_, i) => (
                    <button
                      key={i}
                      onClick={() => setFotoIndex(i)}
                      aria-label={`Foto ${i + 1}`}
                      className={`w-2 h-2 rounded-full transition ${i === fotoIndex ? "bg-blue-600" : "bg-gray-300"}`}
                    />
                  ))}
                </div>
              </>
            )}
          </div>
        </div>

        {/* PAINEL DIREITO */}
        <div className="flex-1 bg-white flex flex-col md:overflow-hidden">

          {/* ABAS */}
          <div className="flex border-b border-gray-100 flex-shrink-0 sticky top-0 bg-white z-10">
            {TABS.map(({ key, label }) => (
              <button
                key={key}
                onClick={() => setTab(key)}
                className={`flex-1 py-3 text-sm font-semibold transition border-b-2 ${
                  tab === key
                    ? "text-blue-600 border-blue-600"
                    : "text-gray-400 border-transparent hover:text-gray-600"
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          {/* CONTEÚDO DA ABA */}
          {/* md:overflow-y-auto: no PC a tela tem altura fixa; sem rolagem, o fim da
              Visão Geral (dono, descrição, avaliações) ficava cortado. */}
          <div className="flex-1 md:overflow-y-auto px-4 md:px-6 py-4">

            {/* ABA: VISÃO GERAL */}
            {tab === "info" && (
              <div className="md:min-h-full flex flex-col gap-3">
                {/* Badges: categoria + estado */}
                <div className="flex items-center gap-2 flex-wrap flex-shrink-0">
                  {item.categoria?.nome_categoria && (
                    <span className="bg-blue-50 text-blue-600 text-xs font-semibold px-2.5 py-0.5 rounded-full">
                      {item.categoria.nome_categoria}
                    </span>
                  )}
                  {item.estado && (
                    <span className="bg-gray-100 text-gray-600 text-xs font-semibold px-2.5 py-0.5 rounded-full">
                      {item.estado}
                    </span>
                  )}
                  {removido && (
                    <span className="bg-red-50 text-red-600 text-xs font-semibold px-2.5 py-0.5 rounded-full">
                      Anúncio removido
                    </span>
                  )}
                  {expirado && (
                    <span className="bg-amber-50 text-amber-700 text-xs font-semibold px-2.5 py-0.5 rounded-full">
                      Anúncio expirado
                    </span>
                  )}
                </div>

                {/* Título + Avaliação */}
                <div className="flex-shrink-0">
                  <h1 className="text-xl font-bold text-gray-900 leading-tight">{item.nome}</h1>
                  <div className="flex items-center gap-1.5 mt-1 text-sm text-gray-500">
                    <Star className="w-4 h-4 text-yellow-400 fill-yellow-400" />
                    <span className="text-gray-800 font-semibold">
                      {ownerRating !== null ? ownerRating : "Sem avaliações"}
                    </span>
                    {ownerRating !== null && (
                      <span>({ownerRatingCount} {ownerRatingCount === 1 ? "avaliação" : "avaliações"})</span>
                    )}
                    {totalSalvos != null && totalSalvos > 0 && (
                      <span className="flex items-center gap-1 ml-2 text-gray-500">
                        <Heart className="w-3.5 h-3.5 text-red-500 fill-red-500" aria-hidden="true" />
                        {totalSalvos === 1 ? "1 pessoa salvou" : `${totalSalvos} pessoas salvaram`}
                      </span>
                    )}
                  </div>
                </div>

                {/* Preços */}
                {(() => {
                  const semanal = item.valor_aluguel_semana ? Number(item.valor_aluguel_semana) : null;
                  const mensal  = item.valor_aluguel_mensal ? Number(item.valor_aluguel_mensal) : null;
                  const semanalBase = diario * 7;
                  const mensalBase  = diario * 30;
                  const pctSem = semanal && semanalBase > 0 ? Math.round((1 - semanal / semanalBase) * 100) : 0;
                  const pctMen = mensal  && mensalBase  > 0 ? Math.round((1 - mensal  / mensalBase)  * 100) : 0;
                  return (
                    <div className="grid grid-cols-3 gap-2 flex-shrink-0">
                      {/* Diária */}
                      <div className="border border-gray-200 rounded-xl p-2.5 text-center">
                        <p className="text-xs text-gray-400 mb-0.5">Diária</p>
                        <p className="font-bold text-green-600 text-sm">R$ {diario.toFixed(2)}</p>
                        <p className="text-[10px] text-gray-400 mt-0.5">valor base</p>
                      </div>

                      {/* Semanal */}
                      {semanal !== null && (
                        <div className={`rounded-xl p-2.5 text-center relative ${pctSem > 0 ? "bg-blue-50 border border-blue-100" : "border border-gray-200"}`}>
                          {pctSem > 0 && (
                            <span className="absolute -top-2 left-1/2 -translate-x-1/2 bg-blue-600 text-white text-[9px] font-bold px-1.5 py-0.5 rounded-full whitespace-nowrap">
                              -{pctSem}% desc.
                            </span>
                          )}
                          <p className={`text-xs mb-0.5 ${pctSem > 0 ? "text-blue-500" : "text-gray-400"}`}>Semanal</p>
                          {pctSem > 0 && (
                            <p className="text-[10px] text-gray-300 line-through leading-none">R$ {semanalBase.toFixed(2)}</p>
                          )}
                          <p className={`font-bold text-sm ${pctSem > 0 ? "text-blue-700" : "text-green-600"}`}>R$ {semanal.toFixed(2)}</p>
                          <p className="text-[10px] text-gray-400 mt-0.5">7 dias</p>
                        </div>
                      )}

                      {/* Mensal */}
                      {mensal !== null && (
                        <div className={`rounded-xl p-2.5 text-center relative ${pctMen > 0 ? "bg-green-50 border border-green-100" : "border border-gray-200"}`}>
                          {pctMen > 0 && (
                            <span className="absolute -top-2 left-1/2 -translate-x-1/2 bg-green-600 text-white text-[9px] font-bold px-1.5 py-0.5 rounded-full whitespace-nowrap">
                              -{pctMen}% desc.
                            </span>
                          )}
                          <p className={`text-xs mb-0.5 ${pctMen > 0 ? "text-green-600" : "text-gray-400"}`}>Mensal</p>
                          {pctMen > 0 && (
                            <p className="text-[10px] text-gray-300 line-through leading-none">R$ {mensalBase.toFixed(2)}</p>
                          )}
                          <p className={`font-bold text-sm ${pctMen > 0 ? "text-green-700" : "text-green-600"}`}>R$ {mensal.toFixed(2)}</p>
                          <p className="text-[10px] text-gray-400 mt-0.5">30 dias</p>
                        </div>
                      )}
                    </div>
                  );
                })()}

                <QuadroReposicao valor={item.valor_reposicao} />

                {/* Proprietário */}
                <div className="flex items-center justify-between gap-2 border rounded-xl p-3 flex-shrink-0">
                  <button
                    type="button"
                    onClick={() => owner?.id && setPerfilAberto(true)}
                    disabled={!owner?.id}
                    aria-label={owner?.fullName ? `Ver perfil de ${owner.fullName}` : "Ver perfil do proprietário"}
                    className="flex items-center gap-2.5 min-w-0 text-left rounded-lg -m-1 p-1 hover:bg-gray-50 transition disabled:hover:bg-transparent"
                  >
                    <span className="w-9 h-9 rounded-full bg-blue-600 flex items-center justify-center flex-shrink-0 overflow-hidden">
                      {owner?.avatar_url ? (
                        <img src={owner.avatar_url} alt="" className="w-full h-full object-cover" />
                      ) : (
                        <svg className="w-5 h-5 text-white" fill="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                          <path d="M12 12c2.7 0 4.8-2.1 4.8-4.8S14.7 2.4 12 2.4 7.2 4.5 7.2 7.2 9.3 12 12 12zm0 2.4c-3.2 0-9.6 1.6-9.6 4.8v2.4h19.2v-2.4c0-3.2-6.4-4.8-9.6-4.8z" />
                        </svg>
                      )}
                    </span>
                    <span className="block min-w-0">
                      <span className="block font-semibold text-gray-900 text-sm truncate">{owner?.fullName || "—"}</span>
                      <span className="block text-xs text-gray-500">Proprietário{owner?.id ? " · ver perfil" : ""}</span>
                    </span>
                  </button>
                  <div className="flex items-center gap-2 flex-shrink-0">
                    {user?.id && user.id !== item.idlocador && !removido && !expirado && (
                      <button
                        onClick={handleConversar}
                        disabled={!owner?.id}
                        title="Tirar dúvidas com o anunciante antes de alugar"
                        className="px-3 py-2 rounded-xl border border-blue-600 text-blue-600 text-xs font-semibold flex items-center gap-1.5 hover:bg-blue-50 transition disabled:opacity-50"
                      >
                        <MessageSquare className="w-3.5 h-3.5" />
                        <span>Conversar</span>
                      </button>
                    )}
                    {user?.id !== item.idlocador && item.disponivel !== false && !removido && !expirado && aceitaPedidos && (
                      <button
                        onClick={() => { setShowAluguel(true); setSendMsg(null); }}
                        disabled={semReposicao}
                        title={semReposicao ? SEM_REPOSICAO : "Solicitar aluguel"}
                        className="px-3 py-2 rounded-xl bg-blue-600 text-white text-xs font-semibold flex items-center gap-1.5 hover:bg-blue-700 transition disabled:opacity-50 disabled:hover:bg-blue-600"
                      >
                        <ShoppingBag className="w-3.5 h-3.5" />
                        <span>Solicitar</span>
                      </button>
                    )}
                  </div>
                </div>

                {/* Descrição */}
                {item.descricao && (() => {
                  const match = item.descricao.match(/^\[(.+?)\]\s*([\s\S]*)/);
                  const subtipo = match?.[1];
                  const texto = match ? match[2] : item.descricao;
                  return (
                    <div className="flex-shrink-0">
                      <h3 className="font-bold text-gray-900 text-sm mb-1">Descrição</h3>
                      {subtipo && (
                        <span className="inline-block bg-blue-50 text-blue-600 text-xs font-semibold px-2 py-0.5 rounded-full mb-1">{subtipo}</span>
                      )}
                      {texto && <DescricaoAnuncio texto={texto} />}
                    </div>
                  );
                })()}

                {/* Adicionais */}
                {adicionais.length > 0 && (
                  <div className="flex-shrink-0">
                    <h3 className="font-bold text-gray-900 text-sm mb-1.5">Adicionais</h3>
                    <div className="flex flex-wrap gap-1.5">
                      {adicionais.map((a) => (
                        <span key={a} className="flex items-center gap-1 bg-blue-50 text-blue-700 text-xs font-medium px-2.5 py-1 rounded-full">
                          <CheckCircle className="w-3 h-3" />
                          {a}
                        </span>
                      ))}
                    </div>
                  </div>
                )}

                {/* Avaliações do proprietário */}
                {owner?.id && (
                  <div className="flex-shrink-0">
                    <AvaliacoesUsuario idUsuario={owner.id} />
                  </div>
                )}
              </div>
            )}

            {/* ABA: INDISPONIBILIDADE */}
            {tab === "indisponibilidade" && (
              <div className="md:h-full flex flex-col gap-3">
                <p className="text-xs text-gray-400 flex-shrink-0">
                  Dias marcados em vermelho não estão disponíveis para aluguel.
                </p>
                <CalendarioLeitura datasIndisponiveis={datasIndisponiveis} reservasAtivas={reservasAtivas} />
              </div>
            )}

            {/* ABA: REGRAS */}
            {tab === "regras" && (
              <div className="md:h-full md:overflow-y-auto">
                <ul className="space-y-4">
                  {REGRAS.map((r) => (
                    <li key={r.titulo} className="flex gap-3">
                      <span className="w-2 h-2 rounded-full bg-blue-400 flex-shrink-0 mt-1.5" />
                      <div>
                        <p className="text-sm font-semibold text-gray-800">{r.titulo}</p>
                        <p className="text-xs text-gray-500 mt-0.5">{r.texto}</p>
                      </div>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* BARRA INFERIOR */}
      <div className="fixed bottom-16 left-0 right-0 bg-white border-t border-gray-200 px-6 py-3 flex items-center justify-between z-40 shadow-[0_-4px_10px_rgba(0,0,0,0.05)]">
        <div>
          <p className="text-xs text-gray-500">Valor por diária</p>
          <p className="text-xl font-bold text-green-600">R$ {diario.toFixed(2)}</p>
        </div>
        {removido ? (
          <span className="text-sm text-gray-500 font-semibold flex items-center gap-1.5">
            <XCircle className="w-5 h-5" /> Anúncio removido
          </span>
        ) : expirado ? (
          <span className="text-sm text-amber-700 font-semibold flex items-center gap-1.5 text-right">
            <XCircle className="w-5 h-5 flex-shrink-0" />
            {user?.id === item.idlocador ? "Expirado: renove em Meus Anúncios" : "Anúncio expirado"}
          </span>
        ) : user?.id === item.idlocador ? (
          <span className="text-sm text-gray-400 italic">Você é o proprietário</span>
        ) : item.disponivel === false ? (
          <span className="text-sm text-red-500 font-semibold flex items-center gap-1.5">
            <XCircle className="w-5 h-5" /> Item indisponível
          </span>
        ) : !aceitaPedidos ? (
          <span className="text-sm text-gray-600 font-semibold flex items-center gap-1.5 text-right max-w-[60%]">
            <XCircle className="w-5 h-5 flex-shrink-0" /> {MENSAGEM_ANUNCIO_SEM_PEDIDOS}
          </span>
        ) : semReposicao ? (
          <div className="flex flex-col items-end gap-1">
            <button
              disabled
              className="flex items-center gap-2 bg-blue-600 text-white font-semibold px-8 py-2.5 rounded-xl shadow-sm opacity-50"
            >
              <ShoppingBag className="w-5 h-5" />
              Alugar
            </button>
            <span className="text-[11px] text-amber-700 font-medium text-right">{SEM_REPOSICAO}</span>
          </div>
        ) : (
          <button
            onClick={() => { setShowAluguel(true); setSendMsg(null); }}
            className="flex items-center gap-2 bg-blue-600 text-white font-semibold px-8 py-2.5 rounded-xl hover:bg-blue-700 transition shadow-sm"
          >
            <ShoppingBag className="w-5 h-5" />
            Alugar
          </button>
        )}
      </div>

      {perfilAberto && owner?.id && (
        <PerfilPublico
          idUsuario={owner.id}
          onFechar={() => setPerfilAberto(false)}
          onOpenItem={(outro) => (outro === id ? setPerfilAberto(false) : onOpenItem?.(outro))}
        />
      )}

      {/* MODAL ALUGUEL */}
      {showAluguel && (
        // z-[80]: acima da barra inferior (z-50) e abaixo do contrato (z-[90]).
        // Altura limitada à tela: o conteúdo rola e os botões ficam no rodapé.
        <div data-testid="solicitar-fundo" className="fixed inset-0 bg-black/40 flex items-center justify-center p-4 z-[80]">
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Solicitar aluguel"
            className="bg-white rounded-xl max-w-md w-full flex flex-col overflow-hidden max-h-[calc(100vh-2rem)] supports-[height:100dvh]:max-h-[calc(100dvh-2rem)]"
          >
            {sendMsg?.type === "success" ? (
              <div className="px-6 py-10 overflow-y-auto flex flex-col items-center text-center gap-3">
                <div className="w-14 h-14 rounded-full bg-green-100 flex items-center justify-center">
                  <CheckCircle className="w-8 h-8 text-green-600" />
                </div>
                <p className="text-gray-900 font-semibold">{sendMsg.text}</p>
                <p className="text-xs text-gray-500">
                  Acompanhe a aprovação e o pagamento diretamente no Chat.
                </p>
                <div className="flex gap-2 w-full pt-2">
                  <button
                    type="button"
                    onClick={() => { setShowAluguel(false); setSendMsg(null); setAluguel({ inicio: "", fim: "", observacoes: "" }); }}
                    className="flex-1 border rounded-xl py-2.5 text-sm text-gray-700 font-medium hover:bg-gray-50 transition"
                  >
                    Fechar
                  </button>
                  {onGoToChat && (
                    <button
                      type="button"
                      onClick={() => {
                        setShowAluguel(false);
                        setSendMsg(null);
                        setAluguel({ inicio: "", fim: "", observacoes: "" });
                        onGoToChat();
                      }}
                      className="flex-1 bg-blue-600 text-white rounded-xl py-2.5 text-sm font-semibold hover:bg-blue-700 transition"
                    >
                      Ir para o Chat →
                    </button>
                  )}
                </div>
              </div>
            ) : (
              <>
                <h2 className="text-xl font-bold text-gray-900 px-6 pt-6 pb-3">Solicitar Aluguel</h2>

                <div ref={conteudoSolicitarRef} data-testid="solicitar-conteudo" className="flex-1 min-h-0 overflow-y-auto overscroll-contain px-6 pb-4 space-y-4">
                  {(legendaRecorrente || datasIndisponiveis.some((d) => !d.startsWith("REC:")) || reservasAtivas.length > 0) && (
                    <div className="bg-amber-50 border border-amber-200 rounded-xl p-3 text-xs text-amber-800 space-y-1">
                      <p className="font-semibold flex items-center gap-1.5">
                        <Calendar className="w-3.5 h-3.5" /> Atenção às datas indisponíveis
                      </p>
                      {legendaRecorrente && <p>• {legendaRecorrente}</p>}
                      {datasIndisponiveis.some((d) => !d.startsWith("REC:") && d >= hojeLocal) && (
                        <p>• Há datas específicas bloqueadas pelo proprietário (veja a aba Indisponibilidade).</p>
                      )}
                      {reservasAtivas.length > 0 && (
                        <p>• Há {reservasAtivas.length} reserva(s) ativa(s) já agendada(s).</p>
                      )}
                    </div>
                  )}

                  {sendMsg && (
                    <div className="p-3 rounded-xl text-sm text-center font-medium bg-red-50 text-red-600">
                      {sendMsg.text}
                    </div>
                  )}

                  <div>
                    <label htmlFor="aluguel-inicio" className="text-sm text-gray-600 mb-1 block">Data de início</label>
                    <input
                      id="aluguel-inicio"
                      type="date"
                      className="w-full border rounded-lg p-2 focus:outline-none focus:ring-2 focus:ring-blue-500"
                      value={aluguel.inicio}
                      min={hojeLocal}
                      max={ultimoDia ?? undefined}
                      onChange={(e) => { setAluguel({ ...aluguel, inicio: e.target.value }); setSendMsg(null); }}
                    />
                  </div>

                  <div>
                    <label htmlFor="aluguel-fim" className="text-sm text-gray-600 mb-1 block">Data de devolução</label>
                    <input
                      id="aluguel-fim"
                      type="date"
                      className="w-full border rounded-lg p-2 focus:outline-none focus:ring-2 focus:ring-blue-500"
                      value={aluguel.fim}
                      min={aluguel.inicio && aluguel.inicio >= hojeLocal ? aluguel.inicio : hojeLocal}
                      max={ultimoDia ?? undefined}
                      onChange={(e) => { setAluguel({ ...aluguel, fim: e.target.value }); setSendMsg(null); }}
                    />
                  </div>

                  {validacaoPeriodo && !validacaoPeriodo.valido && (
                    <p className="text-xs text-red-500 font-medium">{validacaoPeriodo.erro}</p>
                  )}

                  {calc && validacaoPeriodo?.valido && (() => {
                    const opcoes = calcularOpcoesPagamento(
                      reaisParaCentavos(calc.total),
                      tarifas,
                      {
                        permiteParcelamento: Boolean(item?.permite_parcelamento),
                        maxParcelas: Number(item?.max_parcelas ?? 1),
                      }
                    );
                    return (
                      <div className="bg-gray-50 rounded-xl p-3 text-sm text-gray-700 space-y-2.5 border border-gray-200">
                        <div className="flex items-center justify-between">
                          <span className="font-semibold">
                            {calc.dias} dia{calc.dias > 1 ? "s" : ""} ({calc.resumo})
                          </span>
                          <span className="font-bold text-green-600">R$ {calc.total.toFixed(2)}</span>
                        </div>
                        {calc.economia > 0 && (
                          <p className="text-xs text-blue-600 font-medium">
                            Desconto aplicado! Economia de R$ {calc.economia.toFixed(2)} em relação às diárias avulsas.
                          </p>
                        )}
                        {opcoes.length > 0 && (
                          <div className="pt-2 border-t border-gray-200 space-y-1.5">
                            <p className="text-[11px] font-semibold uppercase tracking-wider text-gray-500">
                              Opções ao pagar (valor do aluguel + tarifa do Pix ou do cartão)
                            </p>
                            {opcoes.map((op) => (
                              <div
                                key={op.metodo}
                                className="flex items-center justify-between gap-2 bg-white border border-gray-200 rounded-lg px-2.5 py-2 text-xs"
                              >
                                <div className="min-w-0">
                                  <p className="font-semibold text-gray-800">{op.rotulo}</p>
                                  <p className="text-[11px] text-gray-500">
                                    Tarifa do {op.rotulo}: {formatarPercentualBps(op.aliquotaGatewayBps)}
                                    {op.detalheParcelamento ? ` · ${op.detalheParcelamento}` : ""}
                                  </p>
                                </div>
                                <span className="font-bold text-gray-900 whitespace-nowrap">
                                  {formatarCentavosBRL(op.valorTotalCentavos)}
                                </span>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    );
                  })()}

                  <fieldset>
                    <legend className="text-sm text-gray-600 mb-1">Como você vai receber o item?</legend>
                    <div className="flex gap-2">
                      {(adicionais.includes("Entrega incluída") ? (["retirada", "entrega"] as const) : (["retirada"] as const)).map((m) => (
                        <label key={m} className={`flex-1 border rounded-lg p-2 text-sm cursor-pointer flex items-center gap-2 ${modalidade === m ? "border-blue-600 bg-blue-50" : "border-gray-200"}`}>
                          <input type="radio" name="modalidade" checked={modalidade === m} onChange={() => setModalidade(m)} />
                          {ROTULO_MODALIDADE[m]}
                        </label>
                      ))}
                    </div>
                    <p className="text-[11px] text-gray-500 mt-1">
                      {modalidade === "entrega"
                        ? "O locador leva até o endereço do seu cadastro. Ele só o vê depois do pagamento."
                        : "Você busca com o locador. O endereço aparece no chat depois do pagamento."}
                    </p>
                  </fieldset>

                  <div>
                    <label className="text-sm text-gray-600 mb-1 block">Observações (enviada ao locador no chat)</label>
                    <textarea maxLength={LIMITES_TEXTO.observacoesPedido}
                      placeholder="Alguma observação sobre horário de retirada, entrega ou uso..."
                      className="w-full border rounded-lg p-2 min-h-24 focus:outline-none focus:ring-2 focus:ring-blue-500"
                      value={aluguel.observacoes}
                      onChange={(e) => setAluguel({ ...aluguel, observacoes: e.target.value })}
                    />
                  </div>
                </div>

                <div className="flex gap-3 px-6 py-4 border-t border-gray-100">
                  <button
                    className="flex-1 border rounded-xl py-2 text-gray-700 font-medium"
                    onClick={() => { setShowAluguel(false); setSendMsg(null); }}
                    disabled={sending}
                  >
                    Cancelar
                  </button>
                  <button
                    className="flex-1 bg-blue-600 text-white rounded-xl py-2 font-semibold hover:bg-blue-700 transition disabled:opacity-60"
                    onClick={handleSolicitar}
                    disabled={sending || semReposicao || (validacaoPeriodo !== null && !validacaoPeriodo.valido)}
                  >
                    {sending ? "Aguarde..." : "Ver contrato e pedir"}
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      )}

      {/* CONTRATO (RF049): aceito pelo locatário junto com o pedido */}
      {previa && (
        <ModalContrato
          key={previa.hash}
          texto={previa.texto}
          hash={previa.hash}
          modo="aceitar"
          rotuloAceite="Aceitar e pedir"
          onAceitar={enviarPedido}
          onFechar={() => { if (!sending) { setPrevia(null); setErroContrato(null); } }}
          valorReposicao={previa.valorReposicao != null ? formatarReais(previa.valorReposicao) : undefined}
          enviando={sending}
          erro={erroContrato}
        />
      )}
    </div>
  );
}
