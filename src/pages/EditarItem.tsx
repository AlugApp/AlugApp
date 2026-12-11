import React, { useState, useEffect, useRef } from "react";
import { supabase } from "../lib/supabaseClient";
import { useAuth } from "../contexts/AuthContext";
import { useGeolocation } from "../hooks/useGeolocation";
import { useTaxaAlugapp } from "../hooks/useTaxaAlugapp";
import { geocodeAddress, buildAddressQuery } from "../lib/geocoding";
import { calcularPrecosPeriodo, limparDatasPassadas } from "../lib/aluguel";
import { ArrowLeft, Plus, X, Loader2, MapPin } from "lucide-react";
import Cabecalho from "../components/Cabecalho";
import {
  CaixaAvisoSemCaucao, CampoDiariaAtraso, CampoExigeVideo, CampoParcelamentoAnuncio, CampoValorDiaria, CampoValorReposicao,
  CartoesPreco, ContadorCaracteres, IndisponibilidadeAnuncio, dataLocalISO, fimPadraoAnuncio, useExigeVideo,
} from "../components/FormAnuncio";
import {
  LIMITES_TEXTO, lerDesconto, lerValor, validarDiariaAtraso, validarTamanho, validarValorDiaria, validarValorReposicao,
  valorParaCampo, verificarIndisponibilidade,
} from "../lib/limites";
import {
  EnvioFoto, anuncioExpirado, buscarFotoRegistrada, descreverFotos, enviarFotoAnuncio, formatarDataBR,
  registrarFotoAnuncio, ultimoDiaAnuncio,
} from "../lib/anuncios";
import { validarImagem } from "../lib/validacoes";
import { ErroCarregar } from "../components/HistoricoPecas";
import { confirmar } from "../lib/dialogo";
import { useTratarVoltar } from "../hooks/useTratarVoltar";
import { useSaidaAgendada } from "../hooks/useSaidaAgendada";
import { useAvisoSairPagina } from "../hooks/useAvisoSairPagina";

/**
 * Foto na tela. O X só marca `remover`: a foto sai do banco quando a pessoa
 * salva, e "Cancelar" não apaga nada (A5). `chave` identifica a foto mesmo
 * quando a lista muda de ordem. `falhou`: foto nova que não subiu no último envio.
 * `url` da foto nova: o arquivo já está no Storage, mas a linha em fotoitem
 * não foi confirmada; a nova tentativa procura a linha antes de gravar outra.
 */
type FotoDisplay =
  | { kind: "existing"; chave: string; id: number; url: string; remover?: boolean }
  | { kind: "new"; chave: string; file: File; preview: string; url?: string; remover?: boolean; falhou?: boolean };

/** "a, b e c". */
const juntarPartes = (partes: string[]) =>
  partes.length <= 1 ? partes.join("") : `${partes.slice(0, -1).join(", ")} e ${partes[partes.length - 1]}`;

interface Categoria {
  idcategoria: number;
  nome_categoria: string;
  sugere_video?: boolean;
}

interface EditarItemProps {
  id: number;
  onGoBack: () => void;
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


export default function EditarItem({ id, onGoBack }: EditarItemProps) {
  const { user, profile } = useAuth();
  const { latitude: gpsLat, loading: gpsLoading, error: gpsError, requestLocation, getPosition } = useGeolocation();
  const taxaAlugapp = useTaxaAlugapp();
  const [categorias, setCategorias] = useState<Categoria[]>([]);
  const [loading, setLoading] = useState(true);
  // Falha de rede ao abrir: erro com "Tentar novamente", em vez de voltar sem explicar (A13).
  const [erroCarregar, setErroCarregar] = useState(false);
  const [naoEncontrado, setNaoEncontrado] = useState(false);
  const [tentativa, setTentativa] = useState(0);
  const [saving, setSaving] = useState(false);
  const [uploading, setUploading] = useState(false);
  // `tentarFotos`: alterações salvas, mas alguma foto não subiu ou não saiu; a
  // mensagem traz "Tentar de novo" (A6). Ele salva tudo de novo, como o botão de
  // baixo: os campos seguem editáveis e uma correção feita depois do aviso não
  // pode ficar de fora com "atualizado com sucesso" na tela. As fotos que já
  // subiram não sobem de novo.
  const [msg, setMsg] = useState<{ type: "success" | "error"; text: string; tentarFotos?: boolean } | null>(null);
  // Salvo com sucesso: o botão fica travado até voltar (M1).
  const [concluido, setConcluido] = useState(false);
  // Formulário como estava ao abrir (ou no último salvar), para o voltar saber se há alteração.
  const [retratoSalvo, setRetratoSalvo] = useState<string | null>(null);
  // Trava contra dois envios no mesmo instante (toque duplo, Enter repetido).
  const enviandoRef = useRef(false);
  // Mensagem no topo: rola até ela, senão quem está no fim do formulário não vê (M2).
  const avisoRef = useRef<HTMLDivElement>(null);
  const proximaChaveRef = useRef(0);
  const [outraCategoria, setOutraCategoria] = useState("");
  const [adicionaisSelecionados, setAdicionaisSelecionados] = useState<string[]>([]);
  const [datasIndisponiveis, setDatasIndisponiveis] = useState<string[]>([]);
  const [fotos, setFotos] = useState<FotoDisplay[]>([]);
  const [dragIndex, setDragIndex] = useState<number | null>(null);
  const [descontoSemanal, setDescontoSemanal] = useState("10");
  const [descontoMensal, setDescontoMensal] = useState("20");
  const [permiteParcelamento, setPermiteParcelamento] = useState(false);
  const [maxParcelas, setMaxParcelas] = useState(1);
  // Até quando o anúncio vale (#198): o calendário e a conferência dos dias livres vão até lá.
  const [expiraEm, setExpiraEm] = useState<string | null>(null);
  // Proteção do anúncio (RF048). Anúncio antigo pode estar sem valor de reposição
  // (não recebe pedidos) e sem diária de atraso (acompanha a diária até o locador mexer).
  const [valorReposicao, setValorReposicao] = useState("");
  const [semReposicao, setSemReposicao] = useState(false);
  const [diariaAtraso, setDiariaAtraso] = useState("");
  const [diariaAtrasoTocada, setDiariaAtrasoTocada] = useState(false);
  const [avisoJaAceito, setAvisoJaAceito] = useState(false);
  const [avisoAceito, setAvisoAceito] = useState(false);

  const [formData, setFormData] = useState({
    nome: "",
    descricao: "",
    idcategoria: "",
    valor_aluguel_diario: "",
    estado: "",
  });

  useEffect(() => {
    requestLocation();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (msg) avisoRef.current?.scrollIntoView?.({ behavior: "smooth", block: "center" });
  }, [msg]);

  useEffect(() => {
    let ativo = true;
    const load = async () => {
      setLoading(true);
      setErroCarregar(false);
      setNaoEncontrado(false);
      setRetratoSalvo(null);
      const { data: cats, error: erroCategorias } = await supabase.from("categoria").select("*");

      // maybeSingle: anúncio inexistente volta sem erro (data null); erro é só falha de verdade.
      const { data: item, error } = await supabase.from("item").select("*").eq("iditem", id).maybeSingle();
      // Sem as fotos lidas, salvar poderia deixar o anúncio sem foto ou com posições trocadas.
      const { data: fotosData, error: erroFotos } = item
        ? await supabase.from("fotoitem").select("*").eq("iditem", id).order("ordem_exibicao")
        : { data: null, error: null };
      if (!ativo) return;
      if (erroCategorias || error || erroFotos) {
        setErroCarregar(true);
        setLoading(false);
        return;
      }
      if (!item) {
        setNaoEncontrado(true);
        setLoading(false);
        return;
      }

      if (cats) setCategorias(cats);
      setFotos((fotosData || []).map((f: any) => ({ kind: "existing" as const, chave: `e${f.idfoto}`, id: f.idfoto, url: f.url_foto })));

      const descricaoRaw = item.descricao || "";
      const match = descricaoRaw.match(/^\[(.+?)\]\s*([\s\S]*)/);
      if (match) setOutraCategoria(match[1]);

      setFormData({
        nome: item.nome,
        descricao: match ? match[2] : descricaoRaw,
        idcategoria: String(item.idcategoria),
        valor_aluguel_diario: valorParaCampo(item.valor_aluguel_diario),
        estado: item.estado || "",
      });
      setAdicionaisSelecionados(Array.isArray(item.adicionais) ? item.adicionais : []);
      setDatasIndisponiveis(Array.isArray(item.datas_indisponiveis) ? item.datas_indisponiveis : []);
      setPermiteParcelamento(Boolean(item.permite_parcelamento));
      setMaxParcelas(Number(item.max_parcelas || 1));
      setExpiraEm(item.expira_em ?? null);
      setValorReposicao(valorParaCampo(item.valor_reposicao));
      setSemReposicao(item.valor_reposicao == null);
      setDiariaAtraso(valorParaCampo(item.diaria_atraso));
      setDiariaAtrasoTocada(item.diaria_atraso != null);
      setAvisoJaAceito(item.aviso_sem_caucao_aceito_em != null);
      video.marcar(Boolean(item.exige_video));

      // Recalcula o % de desconto a partir dos preços armazenados
      const baseDiario = Number(item.valor_aluguel_diario);
      if (baseDiario > 0 && item.valor_aluguel_semana) {
        const pctSem = Math.round((1 - Number(item.valor_aluguel_semana) / (baseDiario * 7)) * 100);
        setDescontoSemanal(String(Math.max(0, Math.min(99, pctSem))));
      }
      if (baseDiario > 0 && item.valor_aluguel_mensal) {
        const pctMen = Math.round((1 - Number(item.valor_aluguel_mensal) / (baseDiario * 30)) * 100);
        setDescontoMensal(String(Math.max(0, Math.min(99, pctMen))));
      }

      setLoading(false);
    };
    load();
    return () => {
      ativo = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, tentativa]);

  const categoriaSelecionada = categorias.find((c) => String(c.idcategoria) === formData.idcategoria);
  const isOutros = categoriaSelecionada?.nome_categoria?.toLowerCase() === "outros";
  const sugereVideo = Boolean(categoriaSelecionada?.sugere_video);
  const video = useExigeVideo(sugereVideo);

  const diario = lerValor(formData.valor_aluguel_diario);
  const reposicao = lerValor(valorReposicao);
  const diariaAtrasoCampo = diariaAtrasoTocada ? diariaAtraso : formData.valor_aluguel_diario;
  const atraso = lerValor(diariaAtrasoCampo);
  // Conferência da indisponibilidade até o fim do anúncio (#197, #198).
  const fimAnuncio = ultimoDiaAnuncio(expiraEm) ?? fimPadraoAnuncio();
  const expirado = anuncioExpirado(expiraEm);
  const { semanalFinal, mensalFinal } = calcularPrecosPeriodo(diario, lerDesconto(descontoSemanal), lerDesconto(descontoMensal));

  // O formulário como está na tela: comparado com o retrato salvo, diz se há alteração.
  const retrato = JSON.stringify([
    formData, outraCategoria, adicionaisSelecionados, datasIndisponiveis, descontoSemanal, descontoMensal,
    permiteParcelamento, maxParcelas, valorReposicao, diariaAtrasoTocada ? diariaAtraso : null, avisoAceito, video.marcado,
    fotos.map((f) => (f.kind === "existing" ? `${f.id}${f.remover ? "-" : ""}` : "nova")),
  ]);
  const aberto = !loading && !erroCarregar && !naoEncontrado;
  if (aberto && retratoSalvo === null) setRetratoSalvo(retrato);
  // Foto nova que não subiu ou marcada que não saiu (mesmo depois de salvar os campos).
  const fotosPendentes = fotos.some((f) => (f.kind === "new" && !f.remover) || (f.kind === "existing" && f.remover));
  const alterado = aberto && retratoSalvo !== null && !concluido && (retrato !== retratoSalvo || fotosPendentes);
  // Salvando (localização, campos ou fotos): o envio segue mesmo fora da tela.
  const enviando = saving || uploading;
  // Botão voltar (Android e navegador) com alteração não salva: pergunta antes de
  // sair. Durante o envio, o voltar fica segurado, como numa janela travada.
  useTratarVoltar((continuar) => {
    if (enviando) return undefined;
    return confirmar({
      titulo: "Sair sem salvar?",
      mensagem: "As alterações deste anúncio ainda não foram salvas. Se sair agora, elas serão perdidas.",
      textoConfirmar: "Sair sem salvar",
      textoCancelar: "Continuar editando",
      tom: "perigo",
    }).then((sair) => {
      if (sair) continuar();
    });
  }, alterado || enviando, "tela");
  useAvisoSairPagina(alterado || enviando);
  // "Atualizado com sucesso" e, logo depois, de volta (se a tela ainda estiver aberta).
  const agendarSaida = useSaidaAgendada(onGoBack);

  const handleChange = (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) => {
    const { name, value } = e.target;
    setFormData((prev) => ({ ...prev, [name]: value }));
  };

  const handleImageUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    const erro = files.map(validarImagem).find(Boolean);
    const validas = files.filter((file) => !validarImagem(file));
    const novas: FotoDisplay[] = validas.map(file => ({
      kind: "new", chave: `n${proximaChaveRef.current++}`, file, preview: URL.createObjectURL(file),
    }));
    setFotos(prev => [...prev, ...novas]);
    setMsg(erro ? { type: "error", text: erro } : null);
    e.target.value = "";
  };

  // O X só marca: a foto sai do banco quando a pessoa salva (A5). Marca pela
  // chave e o quadro não muda de lugar, então um toque duplo não tira duas fotos.
  const marcarRemocao = (chave: string, remover: boolean) =>
    setFotos(prev => prev.map(f => (f.chave === chave ? { ...f, remover } : f)));

  const handleDragStart = (index: number) => setDragIndex(index);
  const handleDrop = (index: number) => {
    if (dragIndex === null || dragIndex === index) return;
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
   * Leva as fotos da tela para o banco: sobe as novas, põe cada uma na sua
   * posição e só então apaga as marcadas, e nunca a ponto de o anúncio ficar
   * sem foto no banco. Conta o que falhou para avisar e deixar tentar de novo (A5, A6).
   */
  const salvarFotos = async (listaNaTela: FotoDisplay[]) => {
    setUploading(true);

    // 0. Foto nova cujo arquivo subiu numa tentativa anterior sem a linha
    //    confirmada: a linha pode ter sido gravada com a resposta perdida.
    //    Achada, vira foto do banco e entra no deslocamento e na ordem como as
    //    outras; se a procura não responde, fica de fora desta vez, para não
    //    gravar outra linha nem colidir com a posição da que talvez exista.
    const incertas = new Set<string>();
    const lista: FotoDisplay[] = [];
    for (const f of listaNaTela) {
      if (f.kind === "new" && f.url) {
        const idfoto = await buscarFotoRegistrada(id, f.url);
        if (idfoto === undefined) incertas.add(f.chave);
        else if (idfoto !== null) {
          lista.push({ kind: "existing", chave: f.chave, id: idfoto, url: f.url, remover: f.remover });
          continue;
        }
      }
      lista.push(f);
    }
    const mantidas = lista.filter((f) => !f.remover && !incertas.has(f.chave));
    let erroOrdem = false;

    // 1. Tira do caminho as que já estão no banco (a posição é única por anúncio).
    //    O deslocamento usa o id da foto, para não colidir mesmo numa nova tentativa.
    for (const f of lista) {
      if (f.kind !== "existing") continue;
      const { error } = await supabase.from("fotoitem").update({ ordem_exibicao: 1000 + f.id }).eq("idfoto", f.id);
      if (error) erroOrdem = true;
    }

    // 2. Posição final das que ficam; as novas sobem agora (a que já tem o
    //    arquivo no Storage, e cuja linha não foi achada, só grava a linha).
    const envios = new Map<string, EnvioFoto>();
    for (let i = 0; i < mantidas.length; i++) {
      const f = mantidas[i];
      if (f.kind === "existing") {
        const { error } = await supabase.from("fotoitem").update({ ordem_exibicao: i + 1 }).eq("idfoto", f.id);
        if (error) erroOrdem = true;
      } else {
        envios.set(f.chave, f.url ? await registrarFotoAnuncio(id, f.url, i + 1) : await enviarFotoAnuncio(id, f.file, i + 1));
      }
    }
    const enviadas = Array.from(envios.values()).filter((e) => e.idfoto).length;

    // 3. Apaga as marcadas, se sobrar pelo menos uma foto no banco.
    const fotosNoBanco = mantidas.filter((f) => f.kind === "existing").length + enviadas;
    const apagadas = new Set<string>();
    if (fotosNoBanco > 0) {
      for (const f of lista) {
        if (f.kind !== "existing" || !f.remover) continue;
        const { error } = await supabase.from("fotoitem").delete().eq("idfoto", f.id);
        if (!error) apagadas.add(f.chave);
      }
    }

    // A nova que subiu vira foto do banco (não sobe de novo numa nova tentativa);
    // a que não subiu guarda a url do arquivo, se ele chegou ao Storage; saem as
    // apagadas e as novas descartadas. A incerta fica como está, para procurar de novo.
    const atualizada: FotoDisplay[] = [];
    for (const f of lista) {
      if (f.kind === "new" && incertas.has(f.chave)) {
        atualizada.push({ ...f, falhou: true });
        continue;
      }
      if (f.remover && (f.kind === "new" || apagadas.has(f.chave))) continue;
      if (f.kind === "new") {
        const envio = envios.get(f.chave);
        atualizada.push(envio?.idfoto && envio.url
          ? { kind: "existing", chave: f.chave, id: envio.idfoto, url: envio.url }
          : { ...f, url: envio?.url ?? f.url, falhou: true });
      } else {
        atualizada.push(f);
      }
    }
    setFotos(atualizada);
    setUploading(false);

    const naoEnviadas = atualizada.flatMap((f, i) => (f.kind === "new" && !f.remover ? [i + 1] : []));
    const naoRemovidas = atualizada.flatMap((f, i) => (f.remover ? [i + 1] : []));
    const partes: string[] = [];
    if (naoEnviadas.length > 0) {
      partes.push(naoEnviadas.length === 1
        ? `a ${descreverFotos(naoEnviadas)} não subiu`
        : `as ${descreverFotos(naoEnviadas)} não subiram`);
    }
    if (naoRemovidas.length > 0) {
      partes.push((naoRemovidas.length === 1
        ? `a ${descreverFotos(naoRemovidas)} não foi removida`
        : `as ${descreverFotos(naoRemovidas)} não foram removidas`)
        + (fotosNoBanco === 0 ? " (o anúncio ficaria sem foto)" : ""));
    }
    if (erroOrdem) partes.push("a nova ordem das fotos pode não ter sido salva");

    if (partes.length === 0) {
      setConcluido(true);
      setMsg({ type: "success", text: "Anúncio atualizado com sucesso!" });
      agendarSaida(1500);
      return;
    }
    setMsg({
      type: "error",
      text: `As alterações do anúncio foram salvas, mas ${juntarPartes(partes)}. Verifique a conexão e toque em "Tentar de novo".`,
      tentarFotos: true,
    });
  };

  const semFotoMantida = () => {
    if (fotos.some((f) => !f.remover)) return false;
    setMsg({ type: "error", text: "O anúncio precisa de pelo menos uma foto." });
    return true;
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (enviandoRef.current || concluido) return;
    if (!formData.estado || !formData.descricao.trim()) {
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
    if (isOutros && !outraCategoria.trim()) {
      setMsg({ type: "error", text: "Descreva o tipo do item para a categoria Outros." });
      return;
    }
    if (!avisoJaAceito && !avisoAceito) {
      setMsg({ type: "error", text: "Confirme que entendeu que o AlugApp não cobra caução nem garante o item." });
      return;
    }
    // Como no Criar Anúncio: pelo menos uma foto que fica.
    if (semFotoMantida()) return;
    enviandoRef.current = true;
    setSaving(true);
    setMsg(null);

    const descricaoFinal = isOutros && outraCategoria.trim()
      ? `[${outraCategoria.trim()}] ${formData.descricao}`.trim()
      : formData.descricao;

    // Aguarda o GPS resolver; fallback para geocodificação do endereço do perfil.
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

    const datasLimpas = limparDatasPassadas(datasIndisponiveis);

    const { data, error: updateError } = await supabase
      .from("item")
      .update({
        nome: formData.nome,
        descricao: descricaoFinal,
        idcategoria: Number(formData.idcategoria),
        valor_aluguel_diario: diario,
        valor_aluguel_semana: semanalFinal,
        valor_aluguel_mensal: mensalFinal,
        estado: formData.estado || null,
        adicionais: adicionaisSelecionados.length > 0 ? adicionaisSelecionados : null,
        datas_indisponiveis: datasLimpas.length > 0 ? datasLimpas : null,
        permite_parcelamento: permiteParcelamento,
        max_parcelas: permiteParcelamento ? Math.max(2, Math.min(12, maxParcelas)) : 1,
        valor_reposicao: reposicao,
        diaria_atraso: atraso,
        exige_video: video.marcado,
        // Aceite novo do aviso: o servidor troca pela própria hora (now()).
        ...(!avisoJaAceito && { aviso_sem_caucao_aceito_em: new Date().toISOString() }),
        ...(latitude !== null && { latitude, longitude }),
      })
      .eq("iditem", id)
      .eq("idlocador", user!.id)
      .select();

    if (updateError || !data || data.length === 0) {
      setMsg({ type: "error", text: updateError?.message || "Sem permissão para editar este item." });
      setSaving(false);
      enviandoRef.current = false;
      return;
    }

    await salvarFotos(fotos);
    // Os campos foram salvos: o que está na tela passa a ser o retrato salvo.
    setRetratoSalvo(null);
    setSaving(false);
    enviandoRef.current = false;
  };

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-gray-100">
        <Loader2 className="w-10 h-10 text-blue-600 animate-spin" />
      </div>
    );
  }

  const ocupado = saving || uploading || concluido;
  const indicePrincipal = fotos.findIndex((f) => !f.remover);
  const totalMarcadas = fotos.filter((f) => f.remover).length;

  const cabecalhoPagina = (
    <header className="bg-white shadow-sm flex items-center gap-3 px-6 py-4 flex-shrink-0">
      <button onClick={onGoBack} aria-label="Voltar" className="w-9 h-9 rounded-full bg-gray-100 flex items-center justify-center hover:bg-gray-200 transition">
        <ArrowLeft className="w-5 h-5 text-gray-700" />
      </button>
      <h1 className="text-lg font-bold text-gray-900">Editar Anúncio</h1>
      <div className="ml-auto flex items-center gap-1.5 text-xs">
        {gpsLoading && <><span className="w-1.5 h-1.5 rounded-full bg-yellow-400 animate-pulse" /><span className="text-gray-400">Capturando localização...</span></>}
        {!gpsLoading && gpsLat != null && <><span className="w-1.5 h-1.5 rounded-full bg-green-500" /><MapPin className="w-3 h-3 text-green-500" /><span className="text-green-600 font-medium">Localização capturada</span></>}
        {!gpsLoading && gpsLat == null && gpsError && <><span className="w-1.5 h-1.5 rounded-full bg-orange-400" /><span className="text-orange-500">Sem localização</span></>}
      </div>
    </header>
  );

  if (erroCarregar || naoEncontrado) {
    return (
      <div className="min-h-screen bg-gray-100 flex flex-col">
        <Cabecalho />
        {cabecalhoPagina}
        <div className="max-w-2xl w-full mx-auto py-6 px-4">
          {erroCarregar ? (
            <ErroCarregar
              texto="Não foi possível carregar o anúncio. Verifique a conexão e tente de novo."
              onTentar={() => setTentativa((t) => t + 1)}
            />
          ) : (
            <div role="alert" className="bg-white rounded-2xl border border-gray-200 p-6 text-center space-y-3">
              <p className="text-sm text-gray-700">Este anúncio não foi encontrado. Ele pode ter sido excluído.</p>
              <button type="button" onClick={onGoBack} className="text-sm font-semibold text-white bg-blue-600 hover:bg-blue-700 px-4 py-2 rounded-lg">
                Voltar
              </button>
            </div>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-gray-100 flex flex-col">
      <Cabecalho />

      {cabecalhoPagina}

      <div className="flex-1 overflow-y-auto py-6 px-4">
        <div className="max-w-2xl mx-auto space-y-4">

          {msg && (
            <div ref={avisoRef} role={msg.type === "error" ? "alert" : "status"} className={`p-4 rounded-xl text-sm font-medium text-center ${msg.type === "success" ? "bg-green-50 text-green-700" : "bg-red-50 text-red-600"}`}>
              {msg.text}
              {msg.tentarFotos && !ocupado && (
                <div className="mt-3 flex flex-col sm:flex-row gap-2 justify-center">
                  <button
                    type="submit"
                    form="form-editar-anuncio"
                    className="px-4 py-2 rounded-lg bg-red-600 text-white font-semibold hover:bg-red-700 transition"
                  >
                    Tentar de novo
                  </button>
                  <button
                    type="button"
                    onClick={onGoBack}
                    className="px-4 py-2 rounded-lg border border-red-200 bg-white text-red-700 font-semibold hover:bg-red-50 transition"
                  >
                    Sair assim mesmo
                  </button>
                </div>
              )}
            </div>
          )}

          {expirado && (
            <div role="status" className="p-4 rounded-xl text-sm font-medium bg-amber-50 text-amber-800 border border-amber-200">
              Este anúncio expirou em {formatarDataBR(fimAnuncio)} e não aparece no Início. Para voltar, use "Renovar por mais 1 ano" em Meus Anúncios.
            </div>
          )}

          {semReposicao && (
            <div role="status" className="p-4 rounded-xl text-sm font-medium bg-amber-50 text-amber-800 border border-amber-200">
              Complete o valor de reposição para voltar a receber pedidos.
            </div>
          )}

          <form id="form-editar-anuncio" onSubmit={handleSubmit} className="space-y-4">
            {/* Campos e fotos travados enquanto salva: o que mudasse no meio não iria
                para o anúncio, e a tela ainda diria "atualizado com sucesso". */}
            <fieldset disabled={ocupado} className="space-y-4 min-w-0">

            {/* FOTOS */}
            <div className="bg-white rounded-2xl shadow-sm border border-gray-100 p-5">
              <p className="text-xs font-semibold text-gray-500 uppercase tracking-wider mb-3">Fotos do item <span className="text-red-500">*</span></p>
              <div className="flex gap-3 flex-wrap">
                {fotos.map((f, i) => {
                  const src = f.kind === "existing" ? f.url : f.preview;
                  const falhou = f.kind === "new" && f.falhou && !f.remover;
                  return (
                    <div
                      key={f.chave}
                      draggable={!ocupado}
                      onDragStart={() => handleDragStart(i)}
                      onDragOver={(e) => e.preventDefault()}
                      onDrop={() => handleDrop(i)}
                      className={`relative w-24 h-24 rounded-xl overflow-hidden flex-shrink-0 cursor-grab active:cursor-grabbing transition-opacity ${dragIndex === i ? "opacity-40" : "opacity-100"} ${falhou ? "ring-2 ring-red-500" : ""}`}
                    >
                      <img src={src} className={`w-full h-full object-cover pointer-events-none ${f.remover ? "opacity-30 grayscale" : ""}`} alt={`foto ${i + 1}`} />
                      {f.remover ? (
                        // "Desfazer" fica embaixo, longe do X: o segundo toque de um toque duplo não desfaz.
                        <div className="absolute inset-x-0 bottom-0 bg-white/90 py-1 flex flex-col items-center">
                          <span className="text-[10px] font-semibold text-red-700">Será removida</span>
                          <button type="button" onClick={() => marcarRemocao(f.chave, false)} disabled={ocupado}
                            aria-label={`Desfazer a remoção da foto ${i + 1}`}
                            className="text-[11px] font-semibold text-blue-700 underline disabled:opacity-50">
                            Desfazer
                          </button>
                        </div>
                      ) : (
                        <button type="button" onClick={() => marcarRemocao(f.chave, true)} disabled={ocupado}
                          aria-label={`Remover foto ${i + 1}`}
                          className="absolute top-1 right-1 w-5 h-5 bg-red-500 rounded-full flex items-center justify-center disabled:opacity-50">
                          <X className="w-3 h-3 text-white" />
                        </button>
                      )}
                      {falhou && <span className="absolute top-1 left-1 bg-red-600 text-white text-[10px] font-bold px-1.5 rounded">Não enviada</span>}
                      {i === indicePrincipal && <span className="absolute bottom-1 left-1 bg-blue-600 text-white text-[10px] font-bold px-1.5 rounded">Principal</span>}
                    </div>
                  );
                })}
                {!ocupado && (
                  <label className="cursor-pointer w-24 h-24 rounded-xl border-2 border-dashed border-gray-200 bg-gray-50 flex flex-col items-center justify-center gap-1 hover:border-blue-400 hover:bg-blue-50 transition flex-shrink-0">
                    <input type="file" accept="image/*" multiple className="hidden" onChange={handleImageUpload} />
                    <Plus className="w-6 h-6 text-gray-400" />
                    <span className="text-xs text-gray-400">Adicionar</span>
                  </label>
                )}
              </div>
              <p className="text-xs text-gray-400 mt-2">
                {fotos.length === 0 ? "A primeira foto adicionada será a principal." : "Arraste as fotos para reordenar. A primeira será a principal."}
              </p>
              {totalMarcadas > 0 && (
                <p className="text-xs text-red-600 mt-1" aria-live="polite">
                  {totalMarcadas === 1
                    ? "1 foto marcada para remover: ela sai do anúncio quando você salvar."
                    : `${totalMarcadas} fotos marcadas para remover: elas saem do anúncio quando você salvar.`}
                </p>
              )}
            </div>

            {/* INFORMAÇÕES */}
            <div className="bg-white rounded-2xl shadow-sm border border-gray-100 p-5 space-y-4">
              <h2 className="font-bold text-gray-900">Informações do item</h2>

              <div>
                <label className="text-xs font-semibold text-gray-500 uppercase tracking-wider">Título <span className="text-red-500">*</span></label>
                <input type="text" name="nome" value={formData.nome} onChange={handleChange}
                  placeholder="Ex: Furadeira elétrica 800W" maxLength={LIMITES_TEXTO.tituloAnuncio}
                  className={`${inputClass} mt-1`} required />
                <ContadorCaracteres atual={formData.nome.length} limite={LIMITES_TEXTO.tituloAnuncio} />
              </div>

              <div>
                <label className="text-xs font-semibold text-gray-500 uppercase tracking-wider">Categoria <span className="text-red-500">*</span></label>
                <select name="idcategoria" value={formData.idcategoria} onChange={handleChange}
                  className={`${inputClass} mt-1`} required>
                  <option value="">Selecione uma categoria</option>
                  {categorias.map((cat) => (
                    <option key={cat.idcategoria} value={cat.idcategoria}>{cat.nome_categoria}</option>
                  ))}
                </select>
                {isOutros && (
                  <div className="mt-3 relative">
                    <input type="text" value={outraCategoria} onChange={(e) => setOutraCategoria(e.target.value)}
                      placeholder="Descreva o tipo do item (ex: Instrumentos musicais)"
                      className={`${inputClass} pr-4`} required maxLength={LIMITES_TEXTO.outraCategoria} />
                    <span className="absolute right-3 bottom-3 text-xs text-gray-300">{outraCategoria.length}/{LIMITES_TEXTO.outraCategoria}</span>
                  </div>
                )}
              </div>

              <div>
                <label className="text-xs font-semibold text-gray-500 uppercase tracking-wider">Estado do item <span className="text-red-500">*</span></label>
                <select name="estado" value={formData.estado} onChange={handleChange} className={`${inputClass} mt-1`} required>
                  <option value="">Selecione o estado</option>
                  {ESTADOS_ITEM.map((e) => (
                    <option key={e} value={e}>{e}</option>
                  ))}
                </select>
              </div>

              <div>
                <label className="text-xs font-semibold text-gray-500 uppercase tracking-wider">Descrição <span className="text-red-500">*</span></label>
                <textarea name="descricao" value={formData.descricao} onChange={handleChange}
                  placeholder="Descreva o item, estado de conservação, acessórios inclusos..."
                  maxLength={Math.max(LIMITES_TEXTO.descricaoAnuncio, formData.descricao.length)}
                  className={`${inputClass} mt-1 min-h-28 resize-none`} required />
                <ContadorCaracteres atual={formData.descricao.length} limite={LIMITES_TEXTO.descricaoAnuncio} />
              </div>
            </div>

            {/* PREÇOS */}
            <div className="bg-white rounded-2xl shadow-sm border border-gray-100 p-5 space-y-4">
              <h2 className="font-bold text-gray-900">Preços</h2>
              <p className="text-xs text-gray-400">Informe o valor por diária. Os valores semanal e mensal são calculados automaticamente. Ajuste o desconto de cada período de 0% a 99%.</p>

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
              <p className="text-xs text-gray-400">Estes valores e a exigência de vídeo entram no contrato dos próximos aluguéis.</p>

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
              {!avisoJaAceito && <CaixaAvisoSemCaucao marcado={avisoAceito} onChange={setAvisoAceito} />}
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

            </fieldset>

            {/* BOTÕES */}
            <div className="flex gap-3 pb-16">
              <button type="button" onClick={onGoBack}
                className="flex-1 h-12 border border-gray-200 rounded-xl text-gray-700 font-semibold text-sm hover:bg-gray-50 transition">
                Cancelar
              </button>
              {/* Depois do sucesso o botão fica travado até voltar: um toque a mais reenviaria as fotos (M1). */}
              <button type="submit" disabled={ocupado}
                className="flex-1 h-12 bg-blue-600 text-white rounded-xl font-semibold text-sm hover:bg-blue-700 transition disabled:opacity-60 flex items-center justify-center gap-2">
                {saving || uploading ? <Loader2 className="w-4 h-4 animate-spin" /> : null}
                {saving || uploading ? "Salvando..." : concluido ? "Alterações salvas" : "Salvar Alterações"}
              </button>
            </div>

          </form>
        </div>
      </div>
    </div>
  );
}
