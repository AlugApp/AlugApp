import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Bell, Check, CheckCheck } from 'lucide-react';
import { supabase } from '../lib/supabaseClient';
import { useAuth } from '../contexts/AuthContext';
import { useNavegacao } from '../contexts/NavegacaoContext';
import { useTratarVoltar } from '../hooks/useTratarVoltar';
import {
  contarNaoLidas,
  ehNotificacaoFinanceira,
  formatarTempoRelativo,
  formatarValorCentavosBRL,
  NotificacaoApp,
  obterVisualNotificacao,
} from '../lib/notificacoes';

interface NotificacoesBellProps {
  onGoToChat: () => void;
  onGoToPerfil: () => void;
  /** "Ver pagamentos" abre a tela Histórico de pagamentos (o Perfil é o destino padrão). */
  onGoToPagamentos?: () => void;
}

export default function NotificacoesBell({ onGoToChat, onGoToPerfil, onGoToPagamentos }: NotificacoesBellProps) {
  const { profile } = useAuth();
  const navegacao = useNavegacao();
  const [notificacoes, setNotificacoes] = useState<NotificacaoApp[]>([]);
  const [aberta, setAberta] = useState(false);
  const [carregando, setCarregando] = useState(false);
  const [marcandoTodas, setMarcandoTodas] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  // Botão voltar (Android e navegador) fecha a lista aberta, antes de sair da tela.
  useTratarVoltar(() => setAberta(false), aberta);

  const carregarNotificacoes = useCallback(async () => {
    if (!profile?.id) {
      setNotificacoes([]);
      return;
    }
    setCarregando(true);
    try {
      const { data, error } = await supabase
        .from('notificacoes_app')
        .select('id, idusuario, idsolicitacao, tipo, titulo, mensagem, mp_payment_id, valor_centavos, lida, criado_em')
        .eq('idusuario', profile.id)
        .order('criado_em', { ascending: false })
        .limit(30);

      if (!error && Array.isArray(data)) {
        setNotificacoes(data as NotificacaoApp[]);
      }
    } catch {
      // Tabela pode ainda não estar migrada no ambiente; mantém lista vazia sem quebrar a Home
    }
    setCarregando(false);
  }, [profile?.id]);

  useEffect(() => {
    carregarNotificacoes();
  }, [carregarNotificacoes]);

  useEffect(() => {
    if (!profile?.id) return;
    const ch = supabase
      .channel(`bell-notificacoes-${profile.id}`)
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'notificacoes_app' },
        (payload) => {
          const rec = (payload.new || payload.old) as Partial<NotificacaoApp> | null;
          if (!rec || rec.idusuario !== profile.id) return;
          carregarNotificacoes();
        }
      )
      .subscribe();

    return () => {
      supabase.removeChannel(ch);
    };
  }, [profile?.id, carregarNotificacoes]);

  useEffect(() => {
    const handler = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setAberta(false);
      }
    };
    if (aberta) document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, [aberta]);

  const naoLidas = contarNaoLidas(notificacoes);

  const marcarComoLida = async (id: number) => {
    setNotificacoes((prev) => prev.map((n) => (n.id === id ? { ...n, lida: true } : n)));
    await supabase.from('notificacoes_app').update({ lida: true }).eq('id', id);
  };

  const marcarTodasComoLidas = async () => {
    if (!profile?.id || naoLidas === 0 || marcandoTodas) return;
    setMarcandoTodas(true);
    setNotificacoes((prev) => prev.map((n) => ({ ...n, lida: true })));
    await supabase
      .from('notificacoes_app')
      .update({ lida: true })
      .eq('idusuario', profile.id)
      .eq('lida', false);
    setMarcandoTodas(false);
  };

  const handleClickNotificacao = async (n: NotificacaoApp, destino: 'chat' | 'perfil' = 'chat') => {
    if (!n.lida) {
      await marcarComoLida(n.id);
    }
    setAberta(false);
    if (n.tipo === 'favorito_preco' && navegacao?.irParaFavoritos) {
      navegacao.irParaFavoritos();
    } else if (destino === 'perfil') {
      (onGoToPagamentos ?? onGoToPerfil)();
    } else {
      onGoToChat();
    }
  };

  return (
    <div className="relative flex" ref={containerRef}>
      <button
        type="button"
        aria-label="Notificações"
        className="relative flex items-center justify-center text-gray-400 hover:text-blue-600 transition p-1 -m-1"
        onClick={() => {
          const prox = !aberta;
          setAberta(prox);
          if (prox) carregarNotificacoes();
        }}
      >
        <Bell className="w-7 h-7" />
        {naoLidas > 0 && (
          <span className="absolute -top-1 -right-1 bg-red-500 text-white text-[10px] font-bold min-w-[16px] h-4 px-1 flex items-center justify-center rounded-full">
            {naoLidas > 9 ? '9+' : naoLidas}
          </span>
        )}
      </button>

      {aberta && (
        // z-[90]: acima da barra inferior (z-50, que vem depois no DOM e cobria o menu).
        // Altura limitada à tela visível, terminando acima da barra inferior (h-16):
        // no celular, 4rem do topo + 4rem da barra + 1rem de folga; no PC, o
        // cabeçalho é mais alto. Só a lista rola; o topo e "Abrir Chat" ficam à vista.
        <div
          className="fixed top-16 right-4 left-4 md:absolute md:top-full md:right-0 md:left-auto md:mt-2 md:w-96 w-auto bg-white rounded-2xl shadow-xl border border-gray-100 z-[90] overflow-hidden flex flex-col max-h-[calc(100vh-9rem)] supports-[height:100dvh]:max-h-[calc(100dvh-9rem)] md:max-h-[calc(100vh-11rem)] md:supports-[height:100dvh]:max-h-[calc(100dvh-11rem)]"
        >
          <div className="flex items-center justify-between px-4 py-3 border-b border-gray-100 flex-shrink-0">
            <div className="flex items-center gap-2">
              <p className="text-xs font-bold text-gray-700 uppercase tracking-wide">Notificações</p>
              {naoLidas > 0 && (
                <span className="text-[10px] font-bold bg-blue-100 text-blue-700 px-2 py-0.5 rounded-full">
                  {naoLidas} nova(s)
                </span>
              )}
            </div>
            {naoLidas > 0 && (
              <button
                type="button"
                onClick={marcarTodasComoLidas}
                disabled={marcandoTodas}
                className="text-[11px] font-semibold text-blue-600 hover:text-blue-700 flex items-center gap-1 disabled:opacity-50"
              >
                <CheckCheck className="w-3.5 h-3.5" />
                Marcar todas como lidas
              </button>
            )}
          </div>

          {carregando && notificacoes.length === 0 ? (
            <div className="px-4 py-4 space-y-2.5">
              {[1, 2, 3].map((i) => (
                <div key={i} className="h-10 bg-gray-100 rounded-xl animate-pulse" />
              ))}
            </div>
          ) : notificacoes.length === 0 ? (
            <p className="text-xs text-gray-400 px-4 py-6 text-center">
              Nenhuma notificação por enquanto.
            </p>
          ) : (
            <ul className="flex-1 min-h-0 md:max-h-96 overflow-y-auto overscroll-contain divide-y divide-gray-50">
              {notificacoes.map((n) => {
                const visual = obterVisualNotificacao(n.tipo);
                const valorFmt = formatarValorCentavosBRL(n.valor_centavos);
                const financeira = ehNotificacaoFinanceira(n.tipo);

                return (
                  <li
                    key={n.id}
                    className={`px-4 py-3 transition ${
                      n.lida ? 'bg-white hover:bg-gray-50' : 'bg-blue-50/50 hover:bg-blue-50/80'
                    }`}
                  >
                    <div className="flex items-start gap-2.5">
                      <span
                        className={`mt-1.5 w-2 h-2 rounded-full flex-shrink-0 ${
                          n.lida ? 'bg-gray-200' : visual.dotColor
                        }`}
                      />
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center justify-between gap-2">
                          <span
                            className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${visual.badgeBg} ${visual.badgeText}`}
                          >
                            {visual.label}
                          </span>
                          <span className="text-[10px] text-gray-400 flex-shrink-0">
                            {formatarTempoRelativo(n.criado_em)}
                          </span>
                        </div>

                        <button
                          type="button"
                          onClick={() => handleClickNotificacao(n, 'chat')}
                          className="text-left w-full mt-1"
                        >
                          <p className="text-xs font-bold text-gray-900 leading-snug">{n.titulo}</p>
                          <p className="text-[11px] text-gray-600 mt-0.5 leading-snug">{n.mensagem}</p>
                        </button>

                        {(valorFmt || n.mp_payment_id || financeira || !n.lida) && (
                          <div className="mt-1.5 flex flex-wrap items-center justify-between gap-2">
                            <div className="flex flex-wrap items-center gap-1.5 text-[10px] text-gray-400">
                              {valorFmt && <span className="font-semibold text-gray-700">{valorFmt}</span>}
                              {n.mp_payment_id && (
                                <span className="truncate max-w-[140px]">MP #{n.mp_payment_id}</span>
                              )}
                            </div>
                            <div className="flex items-center gap-2">
                              {financeira && (
                                <button
                                  type="button"
                                  onClick={() => handleClickNotificacao(n, 'perfil')}
                                  className="text-[10px] font-semibold text-blue-600 hover:underline"
                                >
                                  Ver pagamentos
                                </button>
                              )}
                              {!n.lida && (
                                <button
                                  type="button"
                                  onClick={() => marcarComoLida(n.id)}
                                  title="Marcar como lida"
                                  className="text-[10px] text-gray-400 hover:text-gray-600 flex items-center gap-0.5"
                                >
                                  <Check className="w-3 h-3" />
                                </button>
                              )}
                            </div>
                          </div>
                        )}
                      </div>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}

          <button
            type="button"
            onClick={() => {
              setAberta(false);
              onGoToChat();
            }}
            className="w-full py-2.5 text-xs font-semibold text-blue-600 hover:bg-blue-50 transition border-t border-gray-100 flex-shrink-0"
          >
            Abrir Chat →
          </button>
        </div>
      )}
    </div>
  );
}
