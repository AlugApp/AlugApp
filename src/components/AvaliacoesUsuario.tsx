import { useEffect, useState } from 'react';
import { Star } from 'lucide-react';
import { supabase } from '../lib/supabaseClient';

interface Avaliacao {
  idavaliacao: number;
  nota: number;
  comentario: string | null;
  idavaliador: number;
  data_avaliacao: string | null;
}

const LIMITE = 5;

type Estado = { situacao: 'carregando' | 'erro' } | { situacao: 'pronto'; lista: Avaliacao[]; nomes: Map<number, string> };

/** Média, quantidade e últimas avaliações recebidas por um usuário. */
export default function AvaliacoesUsuario({ idUsuario }: { idUsuario: number }) {
  const [estado, setEstado] = useState<Estado>({ situacao: 'carregando' });

  useEffect(() => {
    let ativo = true;
    setEstado({ situacao: 'carregando' });

    (async () => {
      const { data, error } = await supabase
        .from('avaliacao')
        .select('idavaliacao, nota, comentario, idavaliador, data_avaliacao')
        .eq('idavaliado', idUsuario)
        .order('data_avaliacao', { ascending: false });

      if (error) {
        if (ativo) setEstado({ situacao: 'erro' });
        return;
      }

      const lista = (data || []) as Avaliacao[];
      const nomes = new Map<number, string>();
      const autores = Array.from(new Set(lista.slice(0, LIMITE).map((a) => a.idavaliador)));
      if (autores.length > 0) {
        const { data: perfis } = await supabase.from('perfil_publico').select('id, fullName').in('id', autores);
        ((perfis || []) as any[]).forEach((p) => nomes.set(p.id, p.fullName));
      }
      if (ativo) setEstado({ situacao: 'pronto', lista, nomes });
    })();

    return () => {
      ativo = false;
    };
  }, [idUsuario]);

  const resumo = () => {
    if (estado.situacao !== 'pronto' || estado.lista.length === 0) return null;
    const total = estado.lista.length;
    const media = estado.lista.reduce((s, a) => s + a.nota, 0) / total;
    return `Média ${media.toLocaleString('pt-BR', { maximumFractionDigits: 1 })} em ${total} ${total === 1 ? 'avaliação' : 'avaliações'}`;
  };

  return (
    <section aria-label="Avaliações" className="text-sm">
      <h3 className="font-bold text-gray-900">Avaliações</h3>
      {estado.situacao === 'carregando' && <p className="text-gray-500 mt-1">Carregando avaliações...</p>}
      {estado.situacao === 'erro' && <p className="text-red-600 mt-1">Não foi possível carregar as avaliações.</p>}
      {estado.situacao === 'pronto' && estado.lista.length === 0 && (
        <p className="text-gray-500 mt-1">Ainda não há avaliações. Elas aparecem depois que um aluguel é concluído.</p>
      )}
      {estado.situacao === 'pronto' && estado.lista.length > 0 && (
        <>
          <p className="text-gray-600 mt-1">{resumo()}</p>
          <ul className="mt-2 divide-y divide-gray-100">
            {estado.lista.slice(0, LIMITE).map((a) => (
              <li key={a.idavaliacao} className="py-2.5">
                <div className="flex items-center gap-2">
                  <span className="flex" role="img" aria-label={`Nota ${a.nota} de 5`}>
                    {[1, 2, 3, 4, 5].map((i) => (
                      <Star key={i} className={`w-3.5 h-3.5 ${i <= a.nota ? 'text-yellow-400 fill-yellow-400' : 'text-gray-300'}`} />
                    ))}
                  </span>
                  <span className="font-semibold text-gray-800">{estado.nomes.get(a.idavaliador) || 'Usuário'}</span>
                  {a.data_avaliacao && (
                    <span className="text-xs text-gray-400 ml-auto">{new Date(a.data_avaliacao).toLocaleDateString('pt-BR')}</span>
                  )}
                </div>
                {a.comentario && <p className="text-gray-600 mt-1 break-words">{a.comentario}</p>}
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}
