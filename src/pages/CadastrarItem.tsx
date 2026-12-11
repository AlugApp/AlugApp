import React, { useState, useEffect, useRef } from "react";
import { supabase } from "../lib/supabaseClient";
import { useAuth } from "../contexts/AuthContext";
import { useGeolocation } from "../hooks/useGeolocation";
import { useTaxaAlugapp } from "../hooks/useTaxaAlugapp";
import { geocodeAddress, buildAddressQuery } from "../lib/geocoding";
import { calcularPrecosPeriodo } from "../lib/aluguel";
import { ArrowLeft, Plus, X, MapPin } from "lucide-react";
import Cabecalho from "../components/Cabecalho";
import {
  CaixaAvisoSemCaucao, CampoDiariaAtraso, CampoExigeVideo, CampoParcelamentoAnuncio, CampoValorDiaria, CampoValorReposicao,
  CartoesPreco, ContadorCaracteres, IndisponibilidadeAnuncio, dataLocalISO, fimPadraoAnuncio, useExigeVideo,
} from "../components/FormAnuncio";
import {
  LIMITES_TEXTO, lerDesconto, lerValor, validarDiariaAtraso, validarTamanho, validarValorDiaria, validarValorReposicao,
  verificarIndisponibilidade,
} from "../lib/limites";
import { validarImagem } from "../lib/validacoes";
import { MENSAGEM_CONTA_RESTRITA, MinhaRestricao, buscarMinhaRestricao } from "../lib/restricao";
import { descreverFotos, enviarFotoAnuncio } from "../lib/anuncios";
import FaixaContaRestrita from "../components/FaixaContaRestrita";
import { confirmar } from "../lib/dialogo";
import { useTratarVoltar } from "../hooks/useTratarVoltar";
import { useSaidaAgendada } from "../hooks/useSaidaAgendada";
import { useAvisoSairPagina } from "../hooks/useAvisoSairPagina";

/**
 * Foto escolhida; `idfoto` quando já subiu, `falhou` quando o envio não deu
 * certo. `url`: o arquivo já está no Storage (a linha em fotoitem pode não
 * ter sido confirmada); a nova tentativa reaproveita, sem duplicar a foto.
 */
type FotoNova = { file: File; preview: string; idfoto?: number; url?: string; falhou?: boolean };

interface Categoria {
  idcategoria: number;
  nome_categoria: string;
  sugere_video?: boolean;
}

interface AnunciarItemProps {
  onGoBack: () => void;
  /** Conta restrita (RF052): abre no Chat o aluguel do acordo a quitar. */
  onAbrirAluguel?: (idsolicitacao: number) => void;
}

const inputClass =
  "w-full border border-gray-200 rounded-xl px-4 py-3 text-sm text-gray-800 placeholder-gray-400 focus:outline-none focus:ring-2 focus:ring-blue-500 bg-gray-50";

const ESTADOS_ITEM = ["Novo", "Seminovo", "Usado"];

const ADICIONAIS_OPCOES = [
  "Entrega incluída",
  "Retirada incluída",
  "Manual disponível",
  "Acessórios incluídos",
  "Instalação incluída",
  "Embalagem original",
];

export default function AnunciarItem({ onGoBack, onAbrirAluguel }: AnunciarItemProps) {
  const { user, profile } = useAuth();
  const { latitude: gpsLat, loading: gpsLoading, error: gpsError, requestLocation, getPosition } = useGeolocation();
  const taxaAlugapp = useTaxaAlugapp();
  const [categorias, setCategorias] = useState<Categoria[]>([]);
  const [uploading, setUploading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [msg, setMsg] = useState<{ type: "success" | "error"; text: string } | null>(null);
  const [outraCategoria, setOutraCategoria] = useState("");
  const [fotos, setFotos] = useState<FotoNova[]>([]);
  // Anúncio já gravado: daqui em diante o botão só reenvia as fotos que falharam,
  // nunca cria outro anúncio (A6, M1). `concluido` trava tudo até voltar.
  const [itemCriado, setItemCriado] = useState<number | null>(null);
  const [concluido, setConcluido] = useState(false);
  // Trava contra dois envios no mesmo instante (toque duplo, Enter repetido).
  const enviandoRef = useRef(false);
  // Mensagem no topo: rola até ela, senão quem está no fim do formulário não vê (M2).
  const avisoRef = useRef<HTMLDivElement>(null);
  const [datasIndisponiveis, setDatasIndisponiveis] = useState<string[]>([]);
  const [adicionaisSelecionados, setAdicionaisSelecionados] = useState<string[]>([]);
  const [dragIndex, setDragIndex] = useState<number | null>(null);
  const [descontoSemanal, setDescontoSemanal] = useState("10");
  const [descontoMensal, setDescontoMensal] = useState("20");
  const [permiteParcelamento, setPermiteParcelamento] = useState(false);
  const [maxParcelas, setMaxParcelas] = useState(1);
  // Proteção do anúncio (RF048). A diária de atraso acompanha a diária até o locador mexer nela.
  const [valorReposicao, setValorReposicao] = useState("");
  const [diariaAtraso, setDiariaAtraso] = useState("");
  const [diariaAtrasoTocada, setDiariaAtrasoTocada] = useState(false);
  const [avisoAceito, setAvisoAceito] = useState(false);
  // Restrição por acordo descumprido (RF052): quem está restrito não anuncia.
  const [restricao, setRestricao] = useState<MinhaRestricao | null>(null);

  const [formData, setFormData] = useState({
    nome: "",
    descricao: "",
    idcategoria: "",
    valor_aluguel_diario: "",
    estado: "",
  });

  useEffect(() => {
    supabase.from("categoria").select("*").then(({ data }) => {
      if (data) setCategorias(data);
    });
    requestLocation();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    let ativo = true;
    buscarMinhaRestricao().then((r) => {
      if (ativo) setRestricao(r);
    });
    return () => {
      ativo = false;
    };
  }, []);

  useEffect(() => {
    if (msg) avisoRef.current?.scrollIntoView?.({ behavior: "smooth", block: "center" });
  }, [msg]);

  // Do toque em "Publicar" em diante, campos e fotos ficam como estão: o anúncio
  // é gravado com os valores daquele momento, e o que mudasse depois (uma foto
  // a mais, um preço corrigido) não iria para ele sem aviso. Ajustes, só pelo Editar.
  const travado = submitting || uploading || itemCriado != null;

  const categoriaSelecionada = categorias.find((c) => String(c.idcategoria) === formData.idcategoria);
  const isOutros = categoriaSelecionada?.nome_categoria?.toLowerCase() === "outros";
  const sugereVideo = Boolean(categoriaSelecionada?.sugere_video);
  const video = useExigeVideo(sugereVideo);

  const diario = lerValor(formData.valor_aluguel_diario);
  const reposicao = lerValor(valorReposicao);
  const diariaAtrasoCampo = diariaAtrasoTocada ? diariaAtraso : formData.valor_aluguel_diario;
  const atraso = lerValor(diariaAtrasoCampo);
  const { semanalFinal, mensalFinal } = calcularPrecosPeriodo(diario, lerDesconto(descontoSemanal), lerDesconto(descontoMensal));
  // Anúncio novo vale por 1 ano a partir de hoje (#198); a indisponibilidade é conferida até lá.
  const [fimAnuncio] = useState(() => fimPadraoAnuncio());

  // Algo já foi preenchido ou mudado no formulário (os valores de partida são os do useState acima).
  const preenchido =
    Object.values(formData).some((v) => v !== "") ||
    outraCategoria !== "" || fotos.length > 0 || datasIndisponiveis.length > 0 || adicionaisSelecionados.length > 0 ||
    descontoSemanal !== "10" || descontoMensal !== "20" || permiteParcelamento || maxParcelas !== 1 ||
    valorReposicao !== "" || diariaAtrasoTocada || avisoAceito || video.tocado;
  // Publicando (localização, anúncio ou fotos): o envio segue mesmo fora da tela.
  const enviando = submitting || uploading;
  const naoPublicado = preenchido && itemCriado == null && !concluido;
  // Botão voltar (Android e navegador) com o formulário preenchido e o anúncio
  // ainda não criado: pergunta antes de sair, para não perder o que foi digitado.
  // Durante o envio, o voltar fica segurado, como numa janela travada: sair
  // no meio deixaria o anúncio ser criado sem a pessoa ver o resultado.
  useTratarVoltar((continuar) => {
    if (enviando) return undefined;
    return confirmar({
      titulo: "Sair sem publicar?",
      mensagem: "O anúncio ainda não foi publicado. Se sair agora, o que você preencheu será perdido.",
      textoConfirmar: "Sair sem publicar",
      textoCancelar: "Continuar editando",
      tom: "perigo",
    }).then((sair) => {
      if (sair) continuar();
    });
  }, naoPublicado || enviando, "tela");
  useAvisoSairPagina(naoPublicado || enviando);
  // "Publicado com sucesso" e, logo depois, de volta (se a tela ainda estiver aberta).
  const agendarSaida = useSaidaAgendada(onGoBack);

  const handleChange = (
    e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>
  ) => {
    const { name, value } = e.target;
    setFormData((prev) => ({ ...prev, [name]: value }));
  };

  const handleImageUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (travado) return;
    const files = Array.from(e.target.files || []);
    const erro = files.map(validarImagem).find(Boolean);
    const validas = files.filter((file) => !validarImagem(file));
    const novas = validas.map((file) => ({ file, preview: URL.createObjectURL(file) }));
    setFotos((prev) => [...prev, ...novas]);
    if (erro) setMsg({ type: "error", text: erro });
    else if (novas.length > 0) setMsg(null);
    e.target.value = "";
  };

  const removerFoto = (index: number) => {
    if (!travado) setFotos((prev) => prev.filter((_, i) => i !== index));
  };

  const handleDragStart = (index: number) => setDragIndex(index);
  const handleDrop = (index: number) => {
    if (travado || dragIndex === null || dragIndex === index) return;
    const updated = [...fotos];
    const [moved] = updated.splice(dragIndex, 1);
    updated.splice(index, 0, moved);
    setFotos(updated);
    setDragIndex(null);
  };

  const toggleAdicional = (op: string) => {
    setAdicionaisSelecionados((prev) =>
      prev.includes(op) ? prev.filter((x) => x !== op) : [...prev, op]
    );
  };

  /**
   * Sobe as fotos que ainda não subiram, cada uma na sua posição. Só diz
   * "publicado com sucesso" com todas no ar; senão avisa quais faltaram e
   * deixa tentar de novo (A6).
   */
  const enviarFotos = async (iditem: number, lista: FotoNova[]) => {
    setUploading(true);
    const resultado = [...lista];
    for (let i = 0; i < lista.length; i++) {
      if (lista[i].idfoto) continue;
      const envio = await enviarFotoAnuncio(iditem, lista[i].file, i + 1, lista[i].url);
      resultado[i] = { ...lista[i], idfoto: envio.idfoto, url: envio.url, falhou: !envio.idfoto };
    }
    // Atualiza só as fotos enviadas, pelo arquivo: a lista na tela fica travada
    // durante o envio, mas trocá-la inteira apagaria o que tivesse mudado nela.
    setFotos((atuais) => atuais.map((f) => resultado.find((r) => r.file === f.file) ?? f));
    setUploading(false);

    const faltam = resultado.flatMap((f, i) => (f.idfoto ? [] : [i + 1]));
    if (faltam.length === 0) {
      setConcluido(true);
      setMsg({ type: "success", text: "Anúncio publicado com sucesso!" });
      agendarSaida(1500);
      return;
    }
    setMsg({
      type: "error",
      text: faltam.length === resultado.length
        ? "O anúncio foi criado, mas nenhuma foto subiu. Sem foto, ele aparece no Início sem imagem. Verifique a conexão e toque em \"Tentar de novo\" (ou adicione as fotos depois, em Meus Anúncios > Editar)."
        : `O anúncio foi publicado, mas ${faltam.length === 1 ? `a ${descreverFotos(faltam)} não subiu` : `as ${descreverFotos(faltam)} não subiram`}. Verifique a conexão e toque em "Tentar de novo".`,
    });
  };

  /** "Tentar de novo": reenvia só as fotos que faltaram, no mesmo anúncio. */
  const reenviarFotos = async () => {
    if (enviandoRef.current || itemCriado == null || concluido) return;
    enviandoRef.current = true;
    await enviarFotos(itemCriado, fotos);
    enviandoRef.current = false;
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (enviandoRef.current || concluido) return;
    // Anúncio já criado: o botão reenvia só as fotos que faltaram, sem criar outro.
    if (itemCriado != null) {
      await reenviarFotos();
      return;
    }
    if (restricao?.restrito) {
      setMsg({ type: "error", text: MENSAGEM_CONTA_RESTRITA });
      return;
    }
    if (!formData.nome || !formData.idcategoria || !formData.valor_aluguel_diario || !formData.estado || !formData.descricao.trim()) {
      setMsg({ type: "error", text: "Preencha todos os campos obrigatórios." });
      return;
    }
    const erroValor = validarValorDiaria(diario) || validarValorReposicao(reposicao) || validarDiariaAtraso(atraso);
    const erroTexto =
      validarTamanho("O título", formData.nome, LIMITES_TEXTO.tituloAnuncio) ||
      validarTamanho("A descrição", formData.descricao, LIMITES_TEXTO.descricaoAnuncio);
    const disponibilidade = verificarIndisponibilidade(datasIndisponiveis, dataLocalISO(), fimAnuncio);
    if (erroValor || erroTexto || !disponibilidade.ok) {
      setMsg({ type: "error", text: erroValor || erroTexto || (!disponibilidade.ok ? disponibilidade.mensagem : "") });
      return;
    }
    if (fotos.length === 0) {
      setMsg({ type: "error", text: "Adicione pelo menos uma foto do item." });
      return;
    }
    if (isOutros && !outraCategoria.trim()) {
      setMsg({ type: "error", text: "Descreva o tipo do item para a categoria Outros." });
      return;
    }
    if (!avisoAceito) {
      setMsg({ type: "error", text: "Confirme que entendeu que o AlugApp não cobra caução nem garante o item." });
      return;
    }

    enviandoRef.current = true;
    setSubmitting(true);
    setMsg(null);

    // Aguarda o GPS do dispositivo resolver (essencial: não salvar sem coordenadas).
    // Fallback: geocodificação pelo endereço do perfil.
    let latitude: number | null = null;
    let longitude: number | null = null;
    const gps = await getPosition();
    if (gps) {
      latitude = gps.latitude;
      longitude = gps.longitude;
    } else if (profile) {
      const query = buildAddressQuery(profile);
      if (query) {
        const coords = await geocodeAddress(query);
        if (coords) { latitude = coords.latitude; longitude = coords.longitude; }
      }
    }

    if (latitude == null || longitude == null) {
      setMsg({ type: "error", text: "Não foi possível obter a localização. Permita o acesso à localização e tente novamente." });
      setSubmitting(false);
      enviandoRef.current = false;
      return;
    }

    const { data: itemCreated, error } = await supabase
      .from("item")
      .insert([{
        nome: formData.nome,
        descricao: isOutros && outraCategoria.trim()
          ? `[${outraCategoria.trim()}] ${formData.descricao}`.trim()
          : formData.descricao,
        idcategoria: Number(formData.idcategoria),
        valor_aluguel_diario: diario,
        valor_aluguel_semana: semanalFinal,
        valor_aluguel_mensal: mensalFinal,
        idlocador: user?.id,
        estado: formData.estado || null,
        adicionais: adicionaisSelecionados.length > 0 ? adicionaisSelecionados : null,
        datas_indisponiveis: datasIndisponiveis.length > 0 ? datasIndisponiveis : null,
        permite_parcelamento: permiteParcelamento,
        max_parcelas: permiteParcelamento ? Math.max(2, Math.min(12, maxParcelas)) : 1,
        valor_reposicao: reposicao,
        diaria_atraso: atraso,
        exige_video: video.marcado,
        // O servidor troca pela própria hora (now()).
        aviso_sem_caucao_aceito_em: new Date().toISOString(),
        latitude,
        longitude,
      }])
      .select()
      .single();

    if (error || !itemCreated) {
      // 22023: regra do anúncio conferida no banco; a mensagem já é para o usuário.
      setMsg({ type: "error", text: error?.code === "22023" ? error.message : "Erro ao criar anúncio. Tente novamente." });
      setSubmitting(false);
      enviandoRef.current = false;
      return;
    }

    // O anúncio vem antes das fotos: o Storage só aceita a foto de um anúncio que já existe.
    setItemCriado(itemCreated.iditem);
    await enviarFotos(itemCreated.iditem, fotos);
    setSubmitting(false);
    enviandoRef.current = false;
  };

  const faltamFotos = itemCriado != null && !concluido && fotos.some((f) => !f.idfoto);

  return (
    <div className="min-h-screen bg-gray-100 flex flex-col">
      <Cabecalho />

      {/* HEADER */}
      <header className="bg-white shadow-sm flex items-center gap-3 px-6 py-4 flex-shrink-0">
        <button onClick={onGoBack} className="w-9 h-9 rounded-full bg-gray-100 flex items-center justify-center hover:bg-gray-200 transition">
          <ArrowLeft className="w-5 h-5 text-gray-700" />
        </button>
        <h1 className="text-lg font-bold text-gray-900">Criar Anúncio</h1>
        <div className="ml-auto flex items-center gap-1.5 text-xs">
          {gpsLoading && <><span className="w-1.5 h-1.5 rounded-full bg-yellow-400 animate-pulse" /><span className="text-gray-400">Capturando localização...</span></>}
          {!gpsLoading && gpsLat != null && <><span className="w-1.5 h-1.5 rounded-full bg-green-500" /><MapPin className="w-3 h-3 text-green-500" /><span className="text-green-600 font-medium">Localização capturada</span></>}
          {!gpsLoading && gpsLat == null && gpsError && <><span className="w-1.5 h-1.5 rounded-full bg-orange-400" /><span className="text-orange-500">Sem localização</span></>}
        </div>
      </header>

      <div className="flex-1 overflow-y-auto py-6 px-4">
        <div className="max-w-2xl mx-auto space-y-4">

          <FaixaContaRestrita restricao={restricao} onAbrirAluguel={onAbrirAluguel} />

          {msg && (
            <div ref={avisoRef} role={msg.type === "error" ? "alert" : "status"} className={`p-4 rounded-xl text-sm font-medium text-center ${msg.type === "success" ? "bg-green-50 text-green-700" : "bg-red-50 text-red-600"}`}>
              {msg.text}
              {faltamFotos && !uploading && (
                <div className="mt-3 flex flex-col sm:flex-row gap-2 justify-center">
                  <button
                    type="button"
                    onClick={reenviarFotos}
                    className="px-4 py-2 rounded-lg bg-red-600 text-white font-semibold hover:bg-red-700 transition"
                  >
                    Tentar de novo
                  </button>
                  <button
                    type="button"
                    onClick={onGoBack}
                    className="px-4 py-2 rounded-lg border border-red-200 bg-white text-red-700 font-semibold hover:bg-red-50 transition"
                  >
                    {fotos.some((f) => f.idfoto) ? "Continuar sem elas" : "Sair e enviar depois"}
                  </button>
                </div>
              )}
            </div>
          )}

          {itemCriado != null && !concluido && (
            <p className="text-xs text-gray-500 text-center">
              O anúncio já foi criado com as informações abaixo, que ficam travadas aqui. Para mudar alguma delas, use Meus Anúncios &gt; Editar.
            </p>
          )}

          <form onSubmit={handleSubmit} className="space-y-4">
            {/* Travado durante a publicação e depois dela (ver `travado`); os botões ficam de fora. */}
            <fieldset disabled={travado} className="space-y-4 min-w-0">

            {/* FOTOS */}
            <div className="bg-white rounded-2xl shadow-sm border border-gray-100 p-5">
              <p className="text-xs font-semibold text-gray-500 uppercase tracking-wider mb-3">Fotos do item <span className="text-red-500">*</span></p>
              <div className="flex gap-3 flex-wrap">
                {fotos.map((f, i) => (
                  <div
                    key={i}
                    draggable={!travado}
                    onDragStart={() => handleDragStart(i)}
                    onDragOver={(e) => e.preventDefault()}
                    onDrop={() => handleDrop(i)}
                    className={`relative w-24 h-24 rounded-xl overflow-hidden flex-shrink-0 transition-opacity ${!travado ? "cursor-grab active:cursor-grabbing" : ""} ${dragIndex === i ? "opacity-40" : "opacity-100"} ${f.falhou ? "ring-2 ring-red-500" : ""}`}
                  >
                    <img src={f.preview} className="w-full h-full object-cover pointer-events-none" alt={`foto ${i + 1}`} />
                    {/* Da publicação em diante, as fotos ficam como estão: só as que falharam são reenviadas. */}
                    {!travado && (
                      <button type="button" onClick={() => removerFoto(i)} aria-label={`Remover foto ${i + 1}`}
                        className="absolute top-1 right-1 w-5 h-5 bg-red-500 rounded-full flex items-center justify-center">
                        <X className="w-3 h-3 text-white" />
                      </button>
                    )}
                    {f.falhou && <span className="absolute top-1 left-1 bg-red-600 text-white text-[10px] font-bold px-1.5 rounded">Não enviada</span>}
                    {i === 0 && <span className="absolute bottom-1 left-1 bg-blue-600 text-white text-[10px] font-bold px-1.5 rounded">Principal</span>}
                  </div>
                ))}
                {!travado && (
                  <label className="cursor-pointer w-24 h-24 rounded-xl border-2 border-dashed border-gray-200 bg-gray-50 flex flex-col items-center justify-center gap-1 hover:border-blue-400 hover:bg-blue-50 transition flex-shrink-0">
                    <input type="file" accept="image/*" multiple className="hidden" onChange={handleImageUpload} />
                    <Plus className="w-6 h-6 text-gray-400" />
                    <span className="text-xs text-gray-400">Adicionar</span>
                  </label>
                )}
              </div>
              <p className="text-xs text-gray-400 mt-2">
                {faltamFotos
                  ? "As fotos marcadas como \"Não enviada\" ainda não subiram."
                  : fotos.length === 0 ? "A primeira foto adicionada será a principal." : "Arraste as fotos para reordenar. A primeira será a principal."}
              </p>
            </div>

            {/* INFORMAÇÕES */}
            <div className="bg-white rounded-2xl shadow-sm border border-gray-100 p-5 space-y-4">
              <h2 className="font-bold text-gray-900">Informações do item</h2>

              <div>
                <label className="text-xs font-semibold text-gray-500 uppercase tracking-wider">Título <span className="text-red-500">*</span></label>
                <input
                  type="text" name="nome" value={formData.nome} onChange={handleChange}
                  placeholder="Ex: Furadeira elétrica 800W"
                  maxLength={LIMITES_TEXTO.tituloAnuncio}
                  className={`${inputClass} mt-1`} required
                />
                <ContadorCaracteres atual={formData.nome.length} limite={LIMITES_TEXTO.tituloAnuncio} />
              </div>

              <div>
                <label className="text-xs font-semibold text-gray-500 uppercase tracking-wider">Categoria <span className="text-red-500">*</span></label>
                <select
                  name="idcategoria" value={formData.idcategoria} onChange={handleChange}
                  className={`${inputClass} mt-1`} required
                >
                  <option value="">Selecione uma categoria</option>
                  {categorias.map((cat) => (
                    <option key={cat.idcategoria} value={cat.idcategoria}>{cat.nome_categoria}</option>
                  ))}
                </select>
                {isOutros && (
                  <div className="mt-3 relative">
                    <input
                      type="text"
                      value={outraCategoria}
                      onChange={(e) => setOutraCategoria(e.target.value)}
                      placeholder="Descreva o tipo do item (ex: Instrumentos musicais)"
                      className={`${inputClass} pr-4`}
                      required
                      maxLength={LIMITES_TEXTO.outraCategoria}
                    />
                    <span className="absolute right-3 bottom-3 text-xs text-gray-300">
                      {outraCategoria.length}/{LIMITES_TEXTO.outraCategoria}
                    </span>
                  </div>
                )}
              </div>

              <div>
                <label className="text-xs font-semibold text-gray-500 uppercase tracking-wider">Estado do item <span className="text-red-500">*</span></label>
                <select
                  name="estado" value={formData.estado} onChange={handleChange}
                  className={`${inputClass} mt-1`} required
                >
                  <option value="">Selecione o estado</option>
                  {ESTADOS_ITEM.map((e) => (
                    <option key={e} value={e}>{e}</option>
                  ))}
                </select>
              </div>

              <div>
                <label className="text-xs font-semibold text-gray-500 uppercase tracking-wider">Descrição <span className="text-red-500">*</span></label>
                <textarea
                  name="descricao" value={formData.descricao} onChange={handleChange}
                  placeholder="Descreva o item, estado de conservação, acessórios inclusos..."
                  maxLength={LIMITES_TEXTO.descricaoAnuncio}
                  className={`${inputClass} mt-1 min-h-28 resize-none`} required
                />
                <ContadorCaracteres atual={formData.descricao.length} limite={LIMITES_TEXTO.descricaoAnuncio} />
              </div>
            </div>

            {/* PREÇOS */}
            <div className="bg-white rounded-2xl shadow-sm border border-gray-100 p-5 space-y-4">
              <h2 className="font-bold text-gray-900">Preços</h2>
              <p className="text-xs text-gray-400">Informe o valor por diária. Os valores semanal e mensal são calculados automaticamente. Ajuste o desconto de cada período de 0% a 99% (padrão: 10% semanal e 20% mensal).</p>

              <CampoValorDiaria
                valor={formData.valor_aluguel_diario}
                numero={diario}
                taxaAlugapp={taxaAlugapp}
                onChange={(v) => setFormData((prev) => ({ ...prev, valor_aluguel_diario: v }))}
              />

              {diario > 0 && (
                <CartoesPreco
                  diario={diario}
                  taxaAlugapp={taxaAlugapp}
                  descontoSemanal={descontoSemanal}
                  descontoMensal={descontoMensal}
                  onSemanal={setDescontoSemanal}
                  onMensal={setDescontoMensal}
                />
              )}

              <CampoParcelamentoAnuncio
                permiteParcelamento={permiteParcelamento}
                maxParcelas={maxParcelas}
                onChangePermite={setPermiteParcelamento}
                onChangeMaxParcelas={setMaxParcelas}
              />
            </div>

            {/* PROTEÇÃO DO ALUGUEL */}
            <div className="bg-white rounded-2xl shadow-sm border border-gray-100 p-5 space-y-4">
              <h2 className="font-bold text-gray-900">Proteção do aluguel</h2>
              <p className="text-xs text-gray-400">Estes valores e a exigência de vídeo entram no contrato de cada aluguel.</p>

              <CampoValorReposicao valor={valorReposicao} numero={reposicao} onChange={setValorReposicao} />
              <CampoDiariaAtraso
                valor={diariaAtrasoCampo}
                numero={atraso}
                onChange={(v) => { setDiariaAtrasoTocada(true); setDiariaAtraso(v); }}
              />
              <CampoExigeVideo
                marcado={video.marcado}
                onChange={video.marcar}
                sugestao={sugereVideo}
                nomeCategoria={categoriaSelecionada?.nome_categoria}
              />
              <CaixaAvisoSemCaucao marcado={avisoAceito} onChange={setAvisoAceito} />
            </div>

            {/* INDISPONIBILIDADE */}
            <div className="bg-white rounded-2xl shadow-sm border border-gray-100 p-5">
              <h2 className="font-bold text-gray-900 mb-1">Indisponibilidade</h2>
              <IndisponibilidadeAnuncio datas={datasIndisponiveis} onChange={setDatasIndisponiveis} fim={fimAnuncio} />
            </div>

            {/* ADICIONAIS */}
            <div className="bg-white rounded-2xl shadow-sm border border-gray-100 p-5">
              <h2 className="font-bold text-gray-900 mb-1">Adicionais</h2>
              <p className="text-xs text-gray-400 mb-4">Selecione o que está incluso no aluguel.</p>
              <div className="grid grid-cols-2 gap-2">
                {ADICIONAIS_OPCOES.map((op) => {
                  const ativo = adicionaisSelecionados.includes(op);
                  return (
                    <button
                      type="button"
                      key={op}
                      onClick={() => toggleAdicional(op)}
                      className={`flex items-center gap-2 px-3 py-2.5 rounded-xl border text-sm font-medium transition
                        ${ativo
                          ? "bg-blue-50 border-blue-400 text-blue-700"
                          : "bg-gray-50 border-gray-200 text-gray-600 hover:border-blue-300"}`}
                    >
                      <span className={`w-4 h-4 rounded border flex-shrink-0 flex items-center justify-center text-white text-[10px]
                        ${ativo ? "bg-blue-600 border-blue-600" : "border-gray-300"}`}>
                        {ativo && "✓"}
                      </span>
                      {op}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* REGRAS DO ALUGUEL */}
            <div className="bg-white rounded-2xl shadow-sm border border-gray-100 p-5">
              <h2 className="font-bold text-gray-900 mb-3">Regras do aluguel</h2>
              <ul className="space-y-3">
                {[
                  { titulo: "Condições de devolução", texto: "O item deve ser devolvido até a data combinada, nas mesmas condições em que foi entregue." },
                  { titulo: "Estado do item", texto: "O estado do item fica registrado pela câmera do app, com foto e, quando o anúncio pede, vídeo: na entrega, pelo locador; no recebimento e na devolução, por quem alugou." },
                  { titulo: "Perda ou dano", texto: "Se o item se perder, não for devolvido ou quebrar sem conserto, quem alugou paga ao dono o valor de reposição do anúncio; se tiver conserto, paga o conserto até esse valor. O AlugApp não cobra caução." },
                  { titulo: "Atraso", texto: "Devolução depois da data combinada: quem alugou paga ao dono a diária de atraso do anúncio, por dia." },
                  { titulo: "Disponibilidade", texto: "O responsável pelo item deve estar disponível para a entrega e retirada nos horários combinados." },
                  { titulo: "Pagamento", texto: "O pagamento é feito pelo app, via Mercado Pago, e vai para a conta do locador. Quem aluga paga o valor do aluguel mais a tarifa do Pix ou do cartão. A taxa do AlugApp (10%) é descontada do valor que o locador recebe." },
                ].map((r) => (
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

            </fieldset>

            {/* BOTÕES */}
            <div className="flex gap-3 pb-16">
              <button
                type="button" onClick={onGoBack}
                className="flex-1 h-12 border border-gray-200 rounded-xl text-gray-700 font-semibold text-sm hover:bg-gray-50 transition"
              >
                {itemCriado != null ? "Sair" : "Cancelar"}
              </button>
              {/* Depois do sucesso o botão fica travado até voltar: um toque a mais criaria outro anúncio (M1).
                  Com o anúncio criado, ele só reenvia as fotos e não é "submit": a validação do
                  navegador sobre os campos não tem por que barrar o reenvio. */}
              <button
                type={itemCriado != null ? "button" : "submit"}
                onClick={itemCriado != null ? reenviarFotos : undefined}
                disabled={submitting || uploading || concluido || Boolean(restricao?.restrito)}
                className="flex-1 h-12 bg-blue-600 text-white rounded-xl font-semibold text-sm hover:bg-blue-700 transition disabled:opacity-60"
              >
                {submitting || uploading
                  ? "Publicando..."
                  : concluido ? "Anúncio publicado"
                  : faltamFotos ? "Tentar enviar as fotos de novo"
                  : "Publicar Anúncio"}
              </button>
            </div>

          </form>
        </div>
      </div>
    </div>
  );
}
