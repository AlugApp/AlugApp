import React, { useEffect, useState } from "react";
import { supabase } from "../lib/supabaseClient";
import { useAuth } from "../contexts/AuthContext";
import {
  anuncioExpirado,
  anuncioTemAluguelEmAberto,
  CONFIRMACAO_EXCLUIR_ANUNCIO,
  diasParaExpirar,
  excluirAnuncio,
  formatarDataBR,
  MENSAGEM_ANUNCIO_EM_USO,
  podeRenovar,
  renovarAnuncio,
  SUCESSO_EXCLUIR_ANUNCIO,
  ultimoDiaAnuncio,
} from "../lib/anuncios";
import { avisar, confirmar } from "../lib/dialogo";
import {
  CalendarClock,
  Heart,
  Package,
  PlusCircle,
  RefreshCw,
  Trash2,
} from "lucide-react";
import Cabecalho from "../components/Cabecalho";
import { ErroCarregar } from "../components/HistoricoPecas";
import { contarFavoritosMeusItens } from "../lib/favoritos";

interface MeusAnunciosProps {
  onGoBack: () => void;
  onGoToPerfil: () => void;
  onGoToAnnounce: () => void;
  onOpenItem: (id: number) => void;
  onEditItem: (id: number) => void;
}

interface Item {
  iditem: number;
  nome: string;
  descricao: string;
  valor_aluguel_diario: number;
  foto_url?: string | null;
  nome_categoria?: string;
  created_at?: string;
  disponivel?: boolean;
  /** Até quando o anúncio vale (#198). */
  expira_em?: string | null;
}

/** Linha de validade do card (#198). */
function Validade({ expiraEm }: { expiraEm?: string | null }) {
  const ultimo = ultimoDiaAnuncio(expiraEm);
  if (!ultimo) return null;
  const data = formatarDataBR(ultimo);
  if (anuncioExpirado(expiraEm)) {
    return <p className="mt-1 flex items-center gap-1 text-xs font-semibold text-amber-700"><CalendarClock className="w-3.5 h-3.5" aria-hidden="true" />Expirou em {data}</p>;
  }
  const dias = diasParaExpirar(expiraEm) ?? 0;
  if (podeRenovar(expiraEm)) {
    return (
      <p className="mt-1 flex items-center gap-1 text-xs font-semibold text-amber-700">
        <CalendarClock className="w-3.5 h-3.5" aria-hidden="true" />
        {dias <= 1 ? `Expira amanhã (${data})` : `Expira em ${dias} dias (${data})`}
      </p>
    );
  }
  return <p className="mt-1 flex items-center gap-1 text-xs text-gray-500"><CalendarClock className="w-3.5 h-3.5" aria-hidden="true" />Vale até {data}</p>;
}

export default function MeusAnuncios({ onGoBack, onGoToPerfil, onGoToAnnounce, onOpenItem, onEditItem }: MeusAnunciosProps) {
  const { user } = useAuth();
  const [items, setItems] = useState<Item[]>([]);
  const [loading, setLoading] = useState(true);
  // Falha de rede: mostra o erro com "Tentar novamente", nunca "Você ainda não anunciou nada" (A13).
  const [erroCarregar, setErroCarregar] = useState(false);
  // Favoritos (#191): quantas pessoas salvaram cada anúncio (só o número).
  const [salvos, setSalvos] = useState<Map<number, number>>(new Map());
  const [renovando, setRenovando] = useState<number | null>(null);

  const loadMyItems = async () => {
    if (!user?.id) return;
    setLoading(true);
    setErroCarregar(false);

    const { data: itemsData, error } = await supabase
      .from("item")
      .select("*, categoria(nome_categoria)")
      .eq("idlocador", user.id)
      .is("excluido_em", null)
      .order("created_at", { ascending: false });

    if (error || !itemsData) {
      setErroCarregar(true);
      setLoading(false);
      return;
    }

    const { data: fotos } = await supabase
      .from("fotoitem")
      .select("*")
      .order("ordem_exibicao", { ascending: true });

    const itemsWithPhotos = itemsData.map((item: any) => {
      const foto = fotos?.find((f) => f.iditem === item.iditem);
      return {
        ...item,
        foto_url: foto?.url_foto ?? null,
        nome_categoria: item.categoria?.nome_categoria,
      };
    });

    setItems(itemsWithPhotos);
    setLoading(false);
    contarFavoritosMeusItens().then(setSalvos);
  };

  useEffect(() => {
    if (user?.id) {
      loadMyItems();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.id]);

  const handleDelete = async (id: number) => {
    if (!user) return;

    if (await anuncioTemAluguelEmAberto(id)) {
      await avisar({ titulo: "Não dá para excluir agora", mensagem: MENSAGEM_ANUNCIO_EM_USO, tom: "erro" });
      return;
    }

    const confirmou = await confirmar({
      titulo: "Excluir este anúncio?",
      mensagem: CONFIRMACAO_EXCLUIR_ANUNCIO,
      textoConfirmar: "Excluir",
      tom: "perigo",
    });
    if (!confirmou) return;

    // Exclusão lógica: o histórico de aluguéis, o chat e as fotos continuam no banco.
    const resultado = await excluirAnuncio(id, user.id);
    if (!resultado.ok) {
      await avisar({ titulo: "Não foi possível excluir", mensagem: resultado.mensagem, tom: "erro" });
      return;
    }

    setItems((atuais) => atuais.filter((item) => item.iditem !== id));
    await avisar({ titulo: "Anúncio excluído", mensagem: SUCESSO_EXCLUIR_ANUNCIO, tom: "sucesso" });
  };

  // Renovar por mais 1 ano (#198): o servidor define a nova data.
  const handleRenovar = async (id: number) => {
    if (!user) return;
    setRenovando(id);
    const resultado = await renovarAnuncio(id, user.id);
    setRenovando(null);
    if (!resultado.ok) {
      await avisar({ titulo: "Não foi possível renovar", mensagem: resultado.mensagem, tom: "erro" });
      return;
    }
    const expiraEm = resultado.expiraEm;
    setItems((atuais) => atuais.map((item) => (item.iditem === id ? { ...item, expira_em: expiraEm } : item)));
    const ultimo = ultimoDiaAnuncio(expiraEm);
    await avisar({
      titulo: "Anúncio renovado",
      mensagem: ultimo ? `Ele vale até ${formatarDataBR(ultimo)} e já aparece no Início.` : "Ele já aparece no Início.",
      tom: "sucesso",
    });
  };

  return (
    <div className="min-h-screen bg-gray-100 pb-20">
      {/* HEADER */}
      <Cabecalho>
        <button
          onClick={onGoToAnnounce}
          aria-label="Anunciar Item"
          className="flex items-center gap-2 bg-blue-700 text-white p-2.5 sm:px-5 sm:py-2.5 rounded-full font-semibold text-sm hover:bg-blue-800 active:bg-blue-900 transition"
        >
          <PlusCircle className="w-5 h-5" />
          <span className="hidden sm:inline">Anunciar Item</span>
        </button>
      </Cabecalho>

      <div className="max-w-6xl mx-auto px-4 py-6">
        <h2 className="text-xl md:text-2xl font-bold text-gray-900 mb-6">Meus Anúncios</h2>

        {loading ? (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-5">
            {[...Array(4)].map((_, i) => (
              <div key={i} className="h-80 bg-gray-200 animate-pulse rounded-2xl" />
            ))}
          </div>
        ) : erroCarregar ? (
          <ErroCarregar
            texto="Não foi possível carregar os seus anúncios. Verifique a conexão e tente de novo."
            onTentar={() => loadMyItems()}
          />
        ) : items.length === 0 ? (
          <div className="text-center py-20 bg-white rounded-2xl border border-gray-200">
            <Package className="w-14 h-14 text-gray-300 mx-auto mb-3" />
            <h3 className="text-lg font-semibold text-gray-800 mb-1">Você ainda não anunciou nada</h3>
            <p className="text-gray-400 text-sm mb-6">Que tal começar agora?</p>
            <button
               onClick={onGoToAnnounce}
               className="bg-blue-700 text-white px-6 py-2.5 rounded-xl font-semibold hover:bg-blue-800 transition"
            >
              Anunciar Primeiro Item
            </button>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-5">
            {items.map((item) => {
              const expirado = anuncioExpirado(item.expira_em);
              return (
              <div key={item.iditem} className={`bg-white rounded-2xl border overflow-hidden hover:shadow-lg transition flex flex-col ${expirado ? "border-amber-300" : "border-gray-200"} ${item.disponivel === false && !expirado ? "opacity-60" : ""}`}>
                <div className="aspect-[16/10] sm:aspect-square w-full overflow-hidden bg-gray-100 relative">
                  {item.foto_url ? (
                    <img
                      src={item.foto_url}
                      className={`w-full h-full object-cover transition-transform duration-300 hover:scale-105 ${expirado ? "grayscale opacity-70" : ""}`}
                      alt={item.nome}
                    />
                  ) : (
                    <div className="absolute inset-0 flex items-center justify-center">
                      <Package className="w-12 h-12 text-gray-300" />
                    </div>
                  )}
                  {expirado ? (
                    <span className="absolute top-2 left-2 bg-amber-500 text-white text-xs font-semibold px-2 py-0.5 rounded-full shadow-sm">
                      Expirado
                    </span>
                  ) : item.disponivel === false ? (
                    <span className="absolute top-2 left-2 bg-gray-800/90 text-white text-xs font-semibold px-2 py-0.5 rounded-full shadow-sm">
                      Desativado
                    </span>
                  ) : item.nome_categoria && (
                    <span className="absolute top-2 left-2 bg-white/90 text-blue-600 text-xs font-semibold px-2 py-0.5 rounded-full shadow-sm">
                      {item.nome_categoria}
                    </span>
                  )}
                  <button
                    onClick={() => handleDelete(item.iditem)}
                    aria-label={`Excluir ${item.nome}`}
                    className="absolute top-2 right-2 p-2 bg-red-100 text-red-600 rounded-full hover:bg-red-200 transition"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
                <div className="p-4 flex-1 flex flex-col">
                  <h3 className="font-bold text-gray-900 text-sm truncate">{item.nome}</h3>
                  <p className="text-green-600 font-semibold text-sm mt-0.5">
                    R$ {Number(item.valor_aluguel_diario).toFixed(2)}/dia
                  </p>
                  {(salvos.get(item.iditem) ?? 0) > 0 && (
                    <p className="mt-1 flex items-center gap-1 text-xs text-gray-500">
                      <Heart className="w-3.5 h-3.5 text-red-500 fill-red-500" aria-hidden="true" />
                      {salvos.get(item.iditem) === 1
                        ? "1 pessoa salvou nos favoritos"
                        : `${salvos.get(item.iditem)} pessoas salvaram nos favoritos`}
                    </p>
                  )}
                  <Validade expiraEm={item.expira_em} />

                  {podeRenovar(item.expira_em) && (
                    <button
                      onClick={() => handleRenovar(item.iditem)}
                      disabled={renovando === item.iditem}
                      className="mt-3 w-full flex items-center justify-center gap-1.5 bg-amber-500 text-white py-2 rounded-xl text-xs font-semibold hover:bg-amber-600 transition disabled:opacity-60"
                    >
                      <RefreshCw className={`w-3.5 h-3.5 ${renovando === item.iditem ? "animate-spin" : ""}`} aria-hidden="true" />
                      {renovando === item.iditem ? "Renovando..." : "Renovar por mais 1 ano"}
                    </button>
                  )}

                  <div className="mt-auto pt-4 flex gap-2">
                    <button
                      onClick={() => onOpenItem(item.iditem)}
                      className="flex-1 bg-gray-100 text-gray-700 py-2 rounded-xl text-xs font-semibold hover:bg-gray-200 transition"
                    >
                      Ver Detalhes
                    </button>
                    <button
                      onClick={() => onEditItem(item.iditem)}
                      className="flex-1 bg-blue-50 text-blue-600 py-2 rounded-xl text-xs font-semibold hover:bg-blue-100 transition"
                    >
                      Editar
                    </button>
                  </div>
                </div>
              </div>
              );
            })}
          </div>
        )}
      </div>

    </div>
  );
}
