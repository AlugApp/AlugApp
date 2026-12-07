import React, { useEffect, useState, useCallback } from 'react';
import { Home as HomeIcon, PlusCircle, BarChart2, MessageSquare, User } from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { supabase } from '../lib/supabaseClient';
import { ouvirSolicitacoes } from '../lib/realtime';
import { precisaAcaoUsuario } from '../lib/aluguel';

type AppMode =
  | 'home' | 'announce' | 'details' | 'perfil'
  | 'editar-perfil' | 'my-announcements' | 'edit-item' | 'dashboard' | 'chat' | 'admin' | 'historico' | 'pagamentos' | 'favoritos';

interface BottomNavProps {
  mode: AppMode;
  navigate: (mode: AppMode) => void;
  /** Favoritos aberto pelo Início (coração do cabeçalho ou aviso): destaca "Início", não "Perfil" (#193). */
  favoritosPeloInicio?: boolean;
}

export default function BottomNav({ mode, navigate, favoritosPeloInicio = false }: BottomNavProps) {
  const { profile } = useAuth();
  const [pendingCount, setPendingCount] = useState(0);

  const loadPendingCount = useCallback(() => {
    if (!profile?.id) return;
    supabase
      .from('solicitacao_aluguel')
      .select('idlocador, idlocatario, status')
      .or(`idlocador.eq.${profile.id},idlocatario.eq.${profile.id}`)
      .in('status', ['pendente', 'aguardando_pagamento', 'aprovado', 'aguardando_entrega', 'aguardando_devolucao'])
      .then(({ data }) => {
        const count = (data || []).filter((s: any) => {
          if (s.idlocador === profile.id && precisaAcaoUsuario(s.status, 'locador')) return true;
          if (s.idlocatario === profile.id && precisaAcaoUsuario(s.status, 'locatario')) return true;
          return false;
        }).length;
        setPendingCount(count);
      });
  }, [profile?.id]);

  useEffect(() => {
    loadPendingCount();
  }, [loadPendingCount, mode]);

  useEffect(() => {
    if (!profile?.id) return;
    const channel = supabase.channel(`bottomnav-sol-${profile.id}`);
    ouvirSolicitacoes(channel, profile.id, () => {
      loadPendingCount();
    });
    channel.subscribe();
    return () => {
      supabase.removeChannel(channel);
    };
  }, [profile?.id, loadPendingCount]);

  const items = [
    { key: 'home',             label: 'Início',        icon: HomeIcon      },
    { key: 'my-announcements', label: 'Meus Anúncios', icon: PlusCircle    },
    { key: 'dashboard',        label: 'Dashboard',     icon: BarChart2     },
    { key: 'chat',             label: 'Chat',          icon: MessageSquare },
    { key: 'perfil',           label: 'Perfil',        icon: User          },
  ] as const;

  const isActive = (key: string): boolean => {
    if (key === 'home')             return mode === 'home' || (mode === 'favoritos' && favoritosPeloInicio);
    if (key === 'my-announcements') return ['my-announcements', 'edit-item', 'announce'].includes(mode);
    if (key === 'dashboard')        return mode === 'dashboard';
    if (key === 'chat')             return mode === 'chat';
    if (key === 'perfil')           return ['perfil', 'editar-perfil', 'historico', 'pagamentos'].includes(mode)
                                      || (mode === 'favoritos' && !favoritosPeloInicio);
    return false;
  };

  // Cinco colunas iguais: no celular os ícones ficam no mesmo lugar que no
  // computador, sem o nome mais comprido ("Meus Anúncios") empurrar os vizinhos (#208).
  return (
    <nav className="fixed bottom-0 left-0 right-0 bg-white border-t border-gray-200 h-16 grid grid-cols-5 items-stretch px-1 sm:px-4 z-50">
      {items.map(({ key, label, icon: Icon }) => {
        const active = isActive(key);
        const showBadge = key === 'chat' && pendingCount > 0;

        return (
          <button
            key={key}
            onClick={() => navigate(key as AppMode)}
            aria-current={active ? 'page' : undefined}
            className={`flex flex-col items-center justify-center gap-0.5 min-w-0 transition ${
              active ? 'text-blue-600' : 'text-gray-400 hover:text-gray-600'
            }`}
          >
            <div className="relative">
              <Icon className="w-6 h-6" />
              {showBadge && (
                <span className="absolute -top-1.5 -right-2 min-w-[16px] h-4 bg-red-500 text-white text-[9px] font-bold rounded-full flex items-center justify-center px-1 leading-none">
                  {pendingCount > 9 ? '9+' : pendingCount}
                </span>
              )}
            </div>
            <span className={`text-[11px] max-[340px]:text-[10px] sm:text-xs leading-tight whitespace-nowrap ${active ? 'font-medium' : ''}`}>{label}</span>
          </button>
        );
      })}
    </nav>
  );
}
