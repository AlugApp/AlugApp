import React, { useEffect, useState } from "react";
import { supabase } from "../lib/supabaseClient";
import { useAuth } from "../contexts/AuthContext";
import { STATUS_ALUGUEL_ATIVOS_E_PENDENTES } from "../lib/aluguel";
import {
  Package,
  PlusCircle,
  Trash2,
} from "lucide-react";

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
}

export default function MeusAnuncios({ onGoBack, onGoToPerfil, onGoToAnnounce, onOpenItem, onEditItem }: MeusAnunciosProps) {
  const { user } = useAuth();
  const [items, setItems] = useState<Item[]>([]);
  const [loading, setLoading] = useState(true);

  const loadMyItems = async () => {
    if (!user?.id) return;
    setLoading(true);

    const { data: itemsData, error } = await supabase
      .from("item")
      .select("*, categoria(nome_categoria)")
      .eq("idlocador", user.id)
      .order("created_at", { ascending: false });

    if (error || !itemsData) {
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
  };

  useEffect(() => {
    if (user?.id) {
      loadMyItems();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.id]);

  const handleDelete = async (id: number) => {
    if (!user) return;

    // Verifica se o item possui solicitação ativa ou pendente antes de excluir.
    const { data: solicitacoes } = await supabase
      .from("solicitacao_aluguel")
      .select("idsolicitacao, status")
      .eq("iditem", id);

    const possuiAtiva = (solicitacoes || []).some((s: any) =>
      (STATUS_ALUGUEL_ATIVOS_E_PENDENTES as readonly string[]).includes(s.status)
    );
    if (possuiAtiva) {
      alert(
        "Este anúncio possui uma solicitação pendente ou um aluguel ativo em andamento e não pode ser excluído até ser concluído ou cancelado."
      );
      return;
    }

    const temHistorico = !!solicitacoes && solicitacoes.length > 0;

    const confirmText = temHistorico
      ? "Este anúncio já tem solicitações de aluguel (e conversas de chat) registradas. " +
        "Excluir agora vai apagar esse histórico permanentemente, sem volta. Deseja continuar?"
      : "Tem certeza que deseja excluir este anúncio?";

    if (!window.confirm(confirmText)) return;

    if (temHistorico) {
      const solicitacaoIds = solicitacoes!.map((s) => s.idsolicitacao);

      // 1️⃣ Apagar as mensagens de chat ligadas às solicitações deste item
      const { error: msgError } = await supabase
        .from("mensagem")
        .delete()
        .in("idsolicitacao", solicitacaoIds);

      if (msgError) {
        console.error("Erro ao apagar mensagens:", msgError);
        alert("Erro ao remover histórico de chat: " + msgError.message);
        return;
      }

      // 2️⃣ Apagar as próprias solicitações de aluguel do item
      const { error: solError } = await supabase
        .from("solicitacao_aluguel")
        .delete()
        .eq("iditem", id);

      if (solError) {
        console.error("Erro ao apagar solicitações:", solError);
        alert("Erro ao remover histórico de aluguel: " + solError.message);
        return;
      }
    }

    // 3️⃣ Apagar as referências de fotos (para evitar erro de chave estrangeira)
    const { error: photoError } = await supabase
      .from("fotoitem")
      .delete()
      .eq("iditem", id);

    if (photoError) {
      console.error("Erro ao apagar fotos:", photoError);
      alert("Erro ao remover fotos do item: " + photoError.message);
      return;
    }

    // 4️⃣ Agora sim apagamos o item
    const { data, error } = await supabase
      .from("item")
      .delete()
      .eq("iditem", id)
      .eq("idlocador", user.id)
      .select();

    if (error) {
      console.error("Erro ao excluir:", error);
      alert("Erro ao excluir item: " + error.message);
    } else if (!data || data.length === 0) {
      // O delete pode ter funcionado mesmo sem retornar a linha (comportamento
      // do PostgREST em certas condições) — confirmamos checando se o item
      // ainda existe antes de acusar erro de permissão.
      const { data: aindaExiste } = await supabase
        .from("item")
        .select("iditem")
        .eq("iditem", id)
        .maybeSingle();

      if (aindaExiste) {
        alert("Erro: Você não tem permissão para excluir este item.");
      } else {
        setItems(items.filter((item) => item.iditem !== id));
        alert("Item excluído com sucesso!");
      }
    } else {
      setItems(items.filter((item) => item.iditem !== id));
      alert("Item excluído com sucesso!");
    }
  };

  return (
    <div className="min-h-screen bg-gray-100 pb-20">
      {/* HEADER */}
      <header className="bg-white px-4 py-3 md:px-0 md:py-0 flex justify-between items-center shadow-sm">
        <div className="flex items-center">
          <img src="/AlugApp-Azul.png" alt="AlugApp" className="w-10 h-10 md:w-20 md:h-20" />
          <span className="text-lg md:text-2xl font-bold text-blue-600 ml-1 md:-ml-0">AlugApp</span>
        </div>
        <button
          onClick={onGoToAnnounce}
          aria-label="Anunciar Item"
          className="md:mr-4 flex items-center gap-2 bg-blue-700 text-white p-2.5 sm:px-5 sm:py-2.5 rounded-full font-semibold text-sm hover:bg-blue-800 active:bg-blue-900 transition"
        >
          <PlusCircle className="w-5 h-5" />
          <span className="hidden sm:inline">Anunciar Item</span>
        </button>
      </header>

      <div className="max-w-6xl mx-auto px-4 py-6">
        <h2 className="text-xl md:text-2xl font-bold text-gray-900 mb-6">Meus Anúncios</h2>

        {loading ? (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-5">
            {[...Array(4)].map((_, i) => (
              <div key={i} className="h-80 bg-gray-200 animate-pulse rounded-2xl" />
            ))}
          </div>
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
            {items.map((item) => (
              <div key={item.iditem} className={`bg-white rounded-2xl border border-gray-200 overflow-hidden hover:shadow-lg transition flex flex-col ${item.disponivel === false ? "opacity-60" : ""}`}>
                <div className="aspect-[16/10] sm:aspect-square w-full overflow-hidden bg-gray-100 relative">
                  {item.foto_url ? (
                    <img
                      src={item.foto_url}
                      className="w-full h-full object-cover transition-transform duration-300 hover:scale-105"
                      alt={item.nome}
                    />
                  ) : (
                    <div className="absolute inset-0 flex items-center justify-center">
                      <Package className="w-12 h-12 text-gray-300" />
                    </div>
                  )}
                  {item.disponivel === false ? (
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
            ))}
          </div>
        )}
      </div>

    </div>
  );
}
