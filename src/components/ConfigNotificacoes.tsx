import { useEffect, useRef, useState } from 'react';
import {
  ArrowLeft, Bell, BellRing, CreditCard, Heart, MessageCircle, Package, Smartphone,
} from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import Cabecalho from './Cabecalho';
import { usePreferenciasNotificacao } from '../contexts/PreferenciasNotificacaoContext';
import {
  CATEGORIAS_NOTIFICACAO, CategoriaNotificacao, PREFERENCIAS_PADRAO, PermissaoNavegador,
  desligarNavegador, ligarNavegador, mostrarNotificacaoNavegador, navegadorLigado, permissaoNavegador,
  suporteNavegador,
} from '../lib/preferenciasNotificacao';

const ICONES: Record<CategoriaNotificacao, LucideIcon> = {
  pedidos: Package,
  pagamentos: CreditCard,
  mensagens: MessageCircle,
  favoritos: Heart,
};

type Status = { tom: 'ok' | 'erro'; texto: string } | null;

function Chave({
  ligado, rotulo, descricaoId, desativado, onAlternar,
}: {
  ligado: boolean;
  rotulo: string;
  descricaoId?: string;
  desativado?: boolean;
  onAlternar: () => void;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={ligado}
      aria-label={rotulo}
      aria-describedby={descricaoId}
      disabled={desativado}
      onClick={onAlternar}
      className={`relative inline-flex h-6 w-11 flex-shrink-0 items-center rounded-full transition focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:ring-offset-2 disabled:opacity-50 ${
        ligado ? 'bg-blue-600' : 'bg-gray-300'
      }`}
    >
      <span
        aria-hidden="true"
        className={`inline-block h-5 w-5 rounded-full bg-white shadow transition-transform ${
          ligado ? 'translate-x-[22px]' : 'translate-x-0.5'
        }`}
      />
    </button>
  );
}

/**
 * Tela Notificações (#202), aberta pelo Perfil por cima dele. Liga e desliga
 * os avisos por tipo (na conta: vale no site e no app) e, no site, o aviso do
 * navegador com o AlugApp em outra aba (só neste aparelho). Não tem ícone na
 * barra inferior.
 */
export default function ConfigNotificacoes({ onFechar }: { onFechar: () => void }) {
  const contexto = usePreferenciasNotificacao();
  const prefs = contexto?.prefs ?? PREFERENCIAS_PADRAO;
  const [status, setStatus] = useState<Status>(null);
  const [salvando, setSalvando] = useState<CategoriaNotificacao | null>(null);

  const suporte = suporteNavegador();
  const [permissao, setPermissao] = useState<PermissaoNavegador>(() => permissaoNavegador());
  const [navLigado, setNavLigado] = useState(() => navegadorLigado());
  const [pedindo, setPedindo] = useState(false);

  // Foco no "Voltar" ao abrir e Esc para fechar (o Perfil pode recriar onFechar a cada render).
  const voltarRef = useRef<HTMLButtonElement>(null);
  const fecharRef = useRef(onFechar);
  fecharRef.current = onFechar;
  useEffect(() => {
    voltarRef.current?.focus();
    const aoTeclar = (e: KeyboardEvent) => {
      if (e.key === 'Escape') fecharRef.current();
    };
    window.addEventListener('keydown', aoTeclar);
    return () => window.removeEventListener('keydown', aoTeclar);
  }, []);

  // "Salvo" some sozinho; erro fica até a próxima ação.
  useEffect(() => {
    if (status?.tom !== 'ok') return;
    const id = window.setTimeout(() => setStatus(null), 4000);
    return () => window.clearTimeout(id);
  }, [status]);

  const alternar = async (categoria: CategoriaNotificacao) => {
    if (!contexto || salvando) return;
    setSalvando(categoria);
    setStatus(null);
    const r = await contexto.alterar(categoria, !prefs[categoria]);
    setSalvando(null);
    if (r.ok) {
      setStatus({ tom: 'ok', texto: r.soNoAparelho ? 'Salvo neste aparelho.' : 'Salvo na sua conta.' });
    } else {
      setStatus({ tom: 'erro', texto: r.mensagem });
    }
  };

  const alternarNavegador = async () => {
    setStatus(null);
    if (navLigado) {
      desligarNavegador();
      setNavLigado(false);
      return;
    }
    setPedindo(true);
    const r = await ligarNavegador();
    setPedindo(false);
    setPermissao(permissaoNavegador());
    setNavLigado(r === 'ligado');
    if (r === 'ligado') setStatus({ tom: 'ok', texto: 'Aviso do navegador ligado neste aparelho.' });
  };

  const testarAviso = async () => {
    const ok = await mostrarNotificacaoNavegador('AlugApp', 'Os avisos do navegador estão funcionando.', { mesmoVisivel: true });
    setStatus(
      ok
        ? { tom: 'ok', texto: 'Aviso de teste enviado. Se não apareceu, confira se o sistema está em "Não perturbe".' }
        : { tom: 'erro', texto: 'O navegador não mostrou o aviso. Confira a permissão de notificações do site.' }
    );
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Notificações"
      className="fixed inset-x-0 top-0 bottom-16 z-[45] bg-gray-50 overflow-y-auto"
    >
      <Cabecalho />
      <div className="bg-white border-b border-gray-200 px-4 py-3 flex items-center gap-3 sticky top-0 z-10">
        <button ref={voltarRef} onClick={onFechar} aria-label="Voltar" className="p-2 hover:bg-gray-100 rounded-full">
          <ArrowLeft className="w-5 h-5 text-gray-700" />
        </button>
        <h1 className="text-base font-bold text-gray-900">Notificações</h1>
      </div>

      <div className="max-w-3xl mx-auto px-4 py-5 space-y-4">
        <section className="bg-white rounded-2xl border border-gray-200 overflow-hidden" aria-labelledby="notif-tipos">
          <div className="px-5 pt-4 pb-2">
            <h2 id="notif-tipos" className="font-bold text-gray-900">O que avisar</h2>
            <p className="text-xs text-gray-500 mt-0.5">
              Escolha os avisos que aparecem na tela. A escolha fica na sua conta e vale no site e no app.
            </p>
          </div>
          <ul className="divide-y divide-gray-100">
            {CATEGORIAS_NOTIFICACAO.map((c) => {
              const Icone = ICONES[c.id];
              const descricaoId = `notif-desc-${c.id}`;
              return (
                <li key={c.id} className="px-5 py-3.5 flex items-center gap-3">
                  <span className="w-9 h-9 rounded-full bg-blue-50 text-blue-600 flex items-center justify-center flex-shrink-0">
                    <Icone className="w-[18px] h-[18px]" aria-hidden="true" />
                  </span>
                  <span className="flex-1 min-w-0">
                    <span className="block text-sm font-semibold text-gray-900">{c.titulo}</span>
                    <span id={descricaoId} className="block text-xs text-gray-500 leading-snug">{c.descricao}</span>
                  </span>
                  <Chave
                    ligado={prefs[c.id]}
                    rotulo={c.titulo}
                    descricaoId={descricaoId}
                    desativado={!contexto || salvando !== null}
                    onAlternar={() => alternar(c.id)}
                  />
                </li>
              );
            })}
          </ul>
        </section>

        {suporte === 'app' ? (
          <section className="bg-white rounded-2xl border border-gray-200 px-5 py-4 flex items-start gap-3" aria-labelledby="notif-app">
            <Smartphone className="w-5 h-5 text-gray-500 flex-shrink-0 mt-0.5" aria-hidden="true" />
            <div>
              <h2 id="notif-app" className="text-sm font-semibold text-gray-900">No aplicativo</h2>
              <p className="text-xs text-gray-500 mt-0.5 leading-snug">
                Com o AlugApp aberto, os avisos aparecem no topo da tela e ficam guardados no sino. Aviso com o app fechado ainda não está disponível.
              </p>
            </div>
          </section>
        ) : (
          <section className="bg-white rounded-2xl border border-gray-200 px-5 py-4" aria-labelledby="notif-navegador">
            <div className="flex items-center gap-3">
              <BellRing className="w-5 h-5 text-gray-500 flex-shrink-0" aria-hidden="true" />
              <div className="flex-1 min-w-0">
                <h2 id="notif-navegador" className="text-sm font-semibold text-gray-900">Avisos do navegador</h2>
                <p id="notif-navegador-desc" className="text-xs text-gray-500 leading-snug">
                  Recebe o aviso do sistema mesmo com o AlugApp em outra aba. Vale só neste navegador.
                </p>
              </div>
              {suporte === 'ok' && (
                <Chave
                  ligado={navLigado}
                  rotulo="Avisos do navegador"
                  descricaoId="notif-navegador-desc"
                  desativado={pedindo || (permissao === 'denied' && !navLigado)}
                  onAlternar={alternarNavegador}
                />
              )}
            </div>
            {suporte === 'sem-suporte' && (
              <p className="text-xs text-gray-500 mt-3 bg-gray-50 rounded-lg px-3 py-2">
                Este navegador não mostra avisos do sistema. Os avisos continuam aparecendo dentro do AlugApp.
              </p>
            )}
            {suporte === 'ok' && permissao === 'denied' && (
              <p className="text-xs text-amber-800 mt-3 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">
                O navegador bloqueou os avisos do AlugApp. Para liberar, toque no cadeado ao lado do endereço do site,
                permita as notificações e volte aqui.
              </p>
            )}
            {suporte === 'ok' && navLigado && (
              <button
                type="button"
                onClick={testarAviso}
                className="mt-3 text-xs font-semibold text-blue-600 hover:underline"
              >
                Testar aviso
              </button>
            )}
          </section>
        )}

        <div className="flex items-start gap-3 text-xs text-gray-500 px-1">
          <Bell className="w-4 h-4 flex-shrink-0 mt-0.5" aria-hidden="true" />
          <p className="leading-snug">
            O sino no topo da tela guarda todas as notificações, mesmo as que você desligar aqui.
            {contexto && !contexto.naConta && ' Por enquanto, sua escolha está salva só neste aparelho.'}
          </p>
        </div>

      </div>

      {/* Resultado do último toque, sempre à vista (no celular a lista passa da tela). */}
      <div className="sticky bottom-3 flex justify-center px-4 pointer-events-none">
        <p
          role="status"
          aria-live="polite"
          className={
            status
              ? `pointer-events-auto max-w-md text-center text-xs font-medium rounded-full border shadow-md px-4 py-2 ${
                  status.tom === 'erro' ? 'bg-red-50 border-red-200 text-red-700' : 'bg-white border-green-200 text-green-700'
                }`
              : 'sr-only'
          }
        >
          {status?.texto}
        </p>
      </div>
    </div>
  );
}
