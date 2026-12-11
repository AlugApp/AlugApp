import { useEffect, useRef, useState } from 'react';
import { ArrowLeft, CalendarDays, Package, Star } from 'lucide-react';
import Cabecalho from './Cabecalho';
import SeloReputacao from './SeloReputacao';
import {
  AnuncioPublico, PerfilPublico as Perfil, carregarAnunciosAtivos, carregarPerfilPublico, membroDesdeTexto, tempoNoAlugApp,
} from '../lib/perfilPublico';
import { supabase } from '../lib/supabaseClient';
import { useTratarVoltar } from '../hooks/useTratarVoltar';

const fmtBRL = (v: number) => new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(v);

type Estado =
  | { situacao: 'carregando' }
  | { situacao: 'erro' }
  | { situacao: 'pronto'; perfil: Perfil; anuncios: AnuncioPublico[]; media: number | null; total: number };

/**
 * Perfil público (#200), por cima da tela de onde foi aberto (Chat ou tela do
 * item). "Voltar" fecha e a pessoa continua onde estava. Não tem ícone na
 * barra inferior.
 * Das avaliações mostra só o resumo (média e total), sem a lista de
 * comentários (#210).
 */
export default function PerfilPublico({
  idUsuario,
  onFechar,
  onOpenItem,
}: {
  idUsuario: number;
  onFechar: () => void;
  /** Abre um anúncio da pessoa. Sem ele, os cards não são clicáveis. */
  onOpenItem?: (iditem: number) => void;
}) {
  const [estado, setEstado] = useState<Estado>({ situacao: 'carregando' });
  const voltarRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    let ativo = true;
    setEstado({ situacao: 'carregando' });
    (async () => {
      const perfil = await carregarPerfilPublico(idUsuario);
      if (!perfil) {
        if (ativo) setEstado({ situacao: 'erro' });
        return;
      }
      const [anuncios, notas] = await Promise.all([
        perfil.auth_id ? carregarAnunciosAtivos(perfil.auth_id) : Promise.resolve([]),
        supabase.from('avaliacao').select('nota').eq('idavaliado', idUsuario),
      ]);
      const lista = ((notas.data as any[]) || []).map((n) => Number(n.nota)).filter((n) => Number.isFinite(n));
      const media = lista.length > 0 ? Math.round((lista.reduce((s, n) => s + n, 0) / lista.length) * 10) / 10 : null;
      if (ativo) setEstado({ situacao: 'pronto', perfil, anuncios, media, total: lista.length });
    })();
    return () => {
      ativo = false;
    };
  }, [idUsuario]);

  // Foco no "Voltar" ao abrir e Esc para fechar (a tela de trás pode recriar onFechar a cada render).
  const fecharRef = useRef(onFechar);
  fecharRef.current = onFechar;
  // Botão voltar (Android e navegador) fecha o perfil e a pessoa continua onde estava.
  useTratarVoltar(() => onFechar());
  useEffect(() => {
    voltarRef.current?.focus();
    const aoTeclar = (e: KeyboardEvent) => {
      if (e.key === 'Escape') fecharRef.current();
    };
    window.addEventListener('keydown', aoTeclar);
    return () => window.removeEventListener('keydown', aoTeclar);
  }, []);


  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={estado.situacao === 'pronto' ? `Perfil de ${estado.perfil.fullName}` : 'Perfil'}
      className="fixed inset-x-0 top-0 bottom-16 z-[45] bg-gray-50 overflow-y-auto"
    >
      <Cabecalho />
      <div className="bg-white border-b border-gray-200 px-4 py-3 flex items-center gap-3 sticky top-0 z-10">
        <button ref={voltarRef} onClick={onFechar} aria-label="Voltar" className="p-2 hover:bg-gray-100 rounded-full">
          <ArrowLeft className="w-5 h-5 text-gray-700" />
        </button>
        <h1 className="text-base font-bold text-gray-900">Perfil</h1>
      </div>

      <div className="max-w-3xl mx-auto px-4 py-5 space-y-4">
        {estado.situacao === 'carregando' && (
          <div className="bg-white rounded-2xl border border-gray-200 p-5 flex items-center gap-4 animate-pulse">
            <div className="w-20 h-20 rounded-full bg-gray-200" />
            <div className="flex-1 space-y-2">
              <div className="h-4 bg-gray-200 rounded w-1/2" />
              <div className="h-3 bg-gray-200 rounded w-1/3" />
            </div>
          </div>
        )}

        {estado.situacao === 'erro' && (
          <div className="bg-white rounded-2xl border border-gray-200 p-6 text-center text-sm text-gray-600">
            Não foi possível abrir este perfil agora.
          </div>
        )}

        {estado.situacao === 'pronto' && (
          <>
            <section className="bg-white rounded-2xl border border-gray-200 p-5 flex items-center gap-4">
              <div className="w-20 h-20 rounded-full bg-blue-100 flex items-center justify-center overflow-hidden flex-shrink-0">
                {estado.perfil.avatar_url ? (
                  <img src={estado.perfil.avatar_url} alt={`Foto de ${estado.perfil.fullName}`} className="w-full h-full object-cover" />
                ) : (
                  <span className="text-blue-600 font-bold text-3xl" aria-hidden="true">
                    {estado.perfil.fullName.charAt(0).toUpperCase()}
                  </span>
                )}
              </div>
              <div className="min-w-0">
                <h2 className="text-lg font-bold text-gray-900 truncate">{estado.perfil.fullName}</h2>
                {membroDesdeTexto(estado.perfil.membro_desde) && (
                  <p className="mt-0.5 flex items-center gap-1.5 text-sm text-gray-600">
                    <CalendarDays className="w-4 h-4 text-gray-400 flex-shrink-0" aria-hidden="true" />
                    <span>
                      {membroDesdeTexto(estado.perfil.membro_desde)}
                      <span className="text-gray-400"> · {tempoNoAlugApp(estado.perfil.membro_desde)}</span>
                    </span>
                  </p>
                )}
                <p className="mt-1 flex items-center gap-1.5 text-sm text-gray-600">
                  <Star className="w-4 h-4 text-yellow-400 fill-yellow-400 flex-shrink-0" aria-hidden="true" />
                  {estado.media !== null ? (
                    <span>
                      <strong className="text-gray-900">{estado.media.toLocaleString('pt-BR', { minimumFractionDigits: 1 })}</strong>
                      {' '}de média · {estado.total} {estado.total === 1 ? 'avaliação' : 'avaliações'}
                    </span>
                  ) : (
                    <span>Ainda sem avaliações</span>
                  )}
                </p>
                <SeloReputacao idUsuario={idUsuario} className="mt-2" />
              </div>
            </section>

            <section className="bg-white rounded-2xl border border-gray-200 p-5" aria-label="Anúncios ativos">
              <h3 className="font-bold text-gray-900 text-sm">
                Anúncios ativos <span className="text-gray-400 font-normal">({estado.anuncios.length})</span>
              </h3>
              {estado.anuncios.length === 0 ? (
                <p className="text-sm text-gray-500 mt-1">Nenhum anúncio ativo no momento.</p>
              ) : (
                <ul className="mt-3 grid grid-cols-2 sm:grid-cols-3 gap-3">
                  {estado.anuncios.map((a) => {
                    const conteudo = (
                      <>
                        <div className="aspect-square bg-gray-100 relative">
                          {a.foto_url ? (
                            <img src={a.foto_url} alt="" className="w-full h-full object-cover" />
                          ) : (
                            <div className="absolute inset-0 flex items-center justify-center">
                              <Package className="w-8 h-8 text-gray-300" aria-hidden="true" />
                            </div>
                          )}
                          {a.disponivel === false && (
                            <span className="absolute bottom-1.5 left-1.5 bg-amber-100 text-amber-800 text-[10px] font-semibold px-1.5 py-0.5 rounded-full">
                              Alugado no momento
                            </span>
                          )}
                        </div>
                        <div className="p-2.5 text-left">
                          <p className="text-xs font-semibold text-gray-900 truncate">{a.nome}</p>
                          <p className="text-xs text-green-600 font-semibold">{fmtBRL(a.valor_aluguel_diario)}/dia</p>
                          {a.nome_categoria && <p className="text-[10px] text-gray-400 truncate">{a.nome_categoria}</p>}
                        </div>
                      </>
                    );
                    return (
                      <li key={a.iditem} className="rounded-xl border border-gray-200 overflow-hidden bg-white">
                        {onOpenItem ? (
                          <button onClick={() => onOpenItem(a.iditem)} className="w-full block hover:bg-gray-50 transition" aria-label={`Abrir ${a.nome}`}>
                            {conteudo}
                          </button>
                        ) : (
                          conteudo
                        )}
                      </li>
                    );
                  })}
                </ul>
              )}
            </section>
          </>
        )}
      </div>
    </div>
  );
}
