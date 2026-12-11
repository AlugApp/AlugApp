import React, { useEffect, useState, useCallback, useRef } from 'react';
import { AuthProvider, useAuth } from './contexts/AuthContext';
import { supabase } from './lib/supabaseClient';
import { conversaSilenciada } from './lib/conversaPreferencia';
import { initDeepLinks } from './lib/deepLink';
import { NotificacaoApp, obterVisualNotificacao, TIPOS_QUE_CONCLUEM } from './lib/notificacoes';
import {
  CategoriaNotificacao, categoriaDoStatus, categoriaDoTipo, deveAvisarMensagemConversa, mostrarNotificacaoNavegador,
  notificacaoPermitida,
} from './lib/preferenciasNotificacao';
import { PreferenciasNotificacaoContext, usePreferenciasNotificacaoEstado } from './contexts/PreferenciasNotificacaoContext';
import { limparUrlRetornoMP } from './lib/pagamentos';
import { nomeCanalUnico, ouvirSolicitacoes } from './lib/realtime';
import Home from './pages/Home';
import Login from './pages/Login';
import Cadastro from './pages/Cadastro';
import AnunciarItem from './pages/CadastrarItem';
import ItemDetalhes from './pages/DetalhesItem';
import Perfil from './pages/Perfil';
import EditarPerfil from './pages/EditarPerfil';
import RecuperarSenha from './pages/RecuperarSenha';
import RedefinirSenha from './pages/RedefinirSenha';
import MeusAnuncios from './pages/MeusAnuncios';
import EditarItem from './pages/EditarItem';
import CompletarPerfil from './pages/CompletarPerfil';
import AceiteTermos from './components/AceiteTermos';
import { precisaAceitarTermos } from './lib/termos';
import Dashboard from './pages/Dashboard';
import Chat from './pages/Chat';
import Admin from './pages/Admin';
import Historico from './pages/Historico';
import HistoricoPagamentos from './pages/HistoricoPagamentos';
import Favoritos from './pages/Favoritos';
import { CHAVE_ABRIR_ALUGUEL } from './lib/historico';
import BottomNav from './components/BottomNav';
import { NavegacaoProvider } from './contexts/NavegacaoContext';
import { FavoritosProvider } from './contexts/FavoritosContext';
import { avisar } from './lib/dialogo';
import { ErroCarregar } from './components/HistoricoPecas';
import { LogOut } from 'lucide-react';
import {
  empilharTela, iniciarVoltar, lerPilha, OpcoesPilha, sincronizarHistorico, TelaPilha, voltarParaTela, voltarPilha,
} from './lib/voltar';
import { useTratarVoltar } from './hooks/useTratarVoltar';

// ─── Tipos ────────────────────────────────────────────────────────────────────

type AppMode = 'home' | 'announce' | 'details' | 'perfil' | 'editar-perfil' | 'my-announcements' | 'edit-item' | 'dashboard' | 'chat' | 'admin' | 'historico' | 'pagamentos' | 'favoritos';

interface Toast {
  id: string;
  message: string;
  subtitle?: string;
  type: 'info' | 'success' | 'warning';
}
type AuthMode = 'login' | 'register' | 'forgot-password' | 'update-password';

// ─── Tela de verificação MFA (AAL2) ──────────────────────────────────────────

/** Situação da verificação em duas etapas da conta aberta. */
type EstadoMfa = 'verificando' | 'liberado' | 'pedirCodigo' | 'erro';

type ErroAuth = { code?: string; name?: string; status?: number; message?: string } | null | undefined;

const MSG_CODIGO_ERRADO = 'Código incorreto. Confira o código no aplicativo autenticador e tente de novo.';
const MSG_CODIGO_EXPIRADO = 'O tempo para usar este código acabou. Digite o código que aparece agora no aplicativo.';
const MSG_SEM_CONEXAO = 'Sem conexão para conferir o código. Verifique a internet e tente de novo.';

/** Texto para cada falha ao conferir o código (antes, tudo virava "Código inválido"). */
function mensagemErroCodigo(erro: ErroAuth): string {
  const texto = (erro?.message ?? '').toLowerCase();
  if (
    erro?.name === 'AuthRetryableFetchError' || erro?.status === 0
    || /failed to fetch|network|load failed|fetch failed/.test(texto)
  ) {
    return MSG_SEM_CONEXAO;
  }
  if (erro?.code === 'mfa_challenge_expired' || /challenge.*expired/.test(texto)) return MSG_CODIGO_EXPIRADO;
  if (erro?.code === 'mfa_verification_failed' || texto.includes('invalid totp')) return MSG_CODIGO_ERRADO;
  if (erro?.code === 'over_request_rate_limit' || erro?.status === 429) {
    return 'Muitas tentativas seguidas. Aguarde um minuto e tente de novo.';
  }
  return 'Não foi possível conferir o código agora. Tente de novo em instantes.';
}

const MfaChallenge: React.FC<{
  onSuccess: () => void;
  onSair: () => void;
}> = ({ onSuccess, onSair }) => {
  const [code, setCode] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const fatorRef = useRef<string | null>(null);

  const handleVerify = async (e: React.FormEvent) => {
    e.preventDefault();
    if (loading) return;
    setLoading(true);
    setError(null);
    let verificado = false;

    try {
      // Autenticador da conta: lido na primeira tentativa (e de novo se a leitura falhar).
      let factorId = fatorRef.current;
      if (!factorId) {
        const { data: fatores, error: fatoresError } = await supabase.auth.mfa.listFactors();
        if (fatoresError) {
          setError(mensagemErroCodigo(fatoresError));
          return;
        }
        factorId = fatores?.totp?.[0]?.id ?? null;
        if (!factorId) {
          setError('Não encontramos o autenticador desta conta. Saia e entre de novo.');
          return;
        }
        fatorRef.current = factorId;
      }

      // Desafio novo a cada tentativa: o desafio expira em poucos minutos, e
      // quem demorou a abrir o autenticador ficava preso num desafio vencido.
      const { data: desafio, error: desafioError } = await supabase.auth.mfa.challenge({ factorId });
      if (desafioError || !desafio) {
        setError(mensagemErroCodigo(desafioError));
        return;
      }

      const { error: verifyError } = await supabase.auth.mfa.verify({
        factorId,
        challengeId: desafio.id,
        code,
      });
      if (verifyError) {
        setError(mensagemErroCodigo(verifyError));
        return;
      }
      verificado = true;
    } catch {
      setError(MSG_SEM_CONEXAO);
    } finally {
      setLoading(false);
    }
    if (verificado) onSuccess();
  };

  return (
    <div className="flex items-center justify-center min-h-screen bg-gray-100 p-4">
      <div className="bg-white rounded-3xl shadow-xl p-10 w-full max-w-sm">
        <h2 className="text-2xl font-bold text-gray-900 mb-2">Verificação em Duas Etapas</h2>
        <p className="text-gray-500 text-sm mb-6">
          Insira o código de 6 dígitos gerado pelo seu aplicativo autenticador.
        </p>
        {error && (
          <div role="alert" className="mb-4 p-3 rounded-xl bg-red-50 text-red-600 text-sm text-center font-medium">
            {error}
          </div>
        )}
        <form onSubmit={handleVerify} className="space-y-4">
          <input
            type="text"
            inputMode="numeric"
            autoComplete="one-time-code"
            aria-label="Código de 6 dígitos"
            maxLength={6}
            value={code}
            onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))}
            placeholder="000000"
            className="w-full bg-gray-100 rounded-xl px-4 py-3 text-center text-2xl tracking-widest text-gray-800 focus:outline-none focus:ring-2 focus:ring-blue-500"
            required
            disabled={loading}
            autoFocus
          />
          <button
            type="submit"
            disabled={loading || code.length !== 6}
            className="w-full py-3 rounded-full bg-blue-700 text-white font-bold text-base tracking-widest hover:bg-blue-800 transition disabled:opacity-60"
          >
            {loading ? 'VERIFICANDO...' : 'VERIFICAR'}
          </button>
        </form>
        {/* Quem perdeu o autenticador ou entrou na conta errada não fica preso aqui. */}
        <button
          type="button"
          onClick={onSair}
          disabled={loading}
          className="mt-4 w-full flex items-center justify-center gap-1.5 py-2.5 rounded-xl text-sm font-medium text-gray-600 hover:bg-gray-100 transition disabled:opacity-60"
        >
          <LogOut className="w-4 h-4" aria-hidden="true" />
          Sair
        </button>
      </div>
    </div>
  );
};

// ─── Tela de erro ao abrir a conta ────────────────────────────────────────────

/**
 * Falha de rede ao abrir a conta (perfil ou checagem das duas etapas): nunca
 * libera a conta nem cai no "Complete seu perfil". A pessoa tenta de novo ou sai.
 */
const ErroAbrirConta: React.FC<{
  titulo: string;
  texto: string;
  onTentar: () => Promise<void> | void;
  onSair: () => void;
}> = ({ titulo, texto, onTentar, onSair }) => {
  const [tentando, setTentando] = useState(false);

  const tentar = async () => {
    setTentando(true);
    try {
      await onTentar();
    } finally {
      setTentando(false);
    }
  };

  return (
    <div className="flex items-center justify-center min-h-screen bg-gray-100 p-4">
      <div className="bg-white rounded-3xl shadow-xl p-8 w-full max-w-sm space-y-4">
        <h2 className="text-xl font-bold text-gray-900 text-center">{titulo}</h2>
        {tentando ? (
          <div className="flex justify-center py-6" role="status" aria-label="Carregando">
            <div className="w-8 h-8 border-4 border-blue-700 border-t-transparent rounded-full animate-spin" />
          </div>
        ) : (
          <ErroCarregar texto={texto} onTentar={tentar} />
        )}
        <button
          type="button"
          onClick={onSair}
          disabled={tentando}
          className="w-full flex items-center justify-center gap-1.5 border border-gray-200 rounded-xl py-2.5 text-sm font-medium text-gray-700 hover:bg-gray-50 transition disabled:opacity-60"
        >
          <LogOut className="w-4 h-4" aria-hidden="true" />
          Sair
        </button>
      </div>
    </div>
  );
};

// ─── Conteúdo principal ───────────────────────────────────────────────────────

const VALID_MODES: AppMode[] = ['home', 'announce', 'details', 'perfil', 'editar-perfil', 'my-announcements', 'edit-item', 'dashboard', 'chat', 'admin', 'historico', 'pagamentos', 'favoritos'];

// ─── Pilha de telas (botão voltar, A11) ───────────────────────────────────────

/** Tela aberta; `item` é o anúncio do detalhe ou da edição. */
type Tela = TelaPilha<AppMode>;

const INICIO: Tela = { modo: 'home' };
// O detalhe do anúncio é aberto de várias telas e o voltar leva de volta à de origem.
// Detalhe e edição só existem com o anúncio.
const OPCOES_PILHA: OpcoesPilha<AppMode> = { raiz: 'home', folhas: ['details'], comItem: ['details', 'edit-item'] };

/** Pilha guardada na aba: recarregar a página não perde a tela nem o caminho do voltar. */
function pilhaInicial(): Tela[] {
  try {
    const salva = sessionStorage.getItem('app_pilha');
    if (salva) return lerPilha(JSON.parse(salva), VALID_MODES, OPCOES_PILHA);
  } catch {
    /* guardada ilegível: segue com a tela salva */
  }
  // Aba aberta antes da pilha existir: só a tela e o anúncio guardados.
  const modo = sessionStorage.getItem('app_mode');
  const item = Number(sessionStorage.getItem('app_item_id'));
  return lerPilha([{ modo, ...(item > 0 ? { item } : {}) }], VALID_MODES, OPCOES_PILHA);
}

const AppContent: React.FC = () => {
  const { session, loading, erroPerfil, signOut, profile, isAdmin, refreshProfile } = useAuth();
  // A landing page (/conheca) usa /?cadastro para abrir direto a criação de conta.
  const [authMode, setAuthMode] = useState<AuthMode>(() =>
    new URLSearchParams(window.location.search).has('cadastro') ? 'register' : 'login'
  );

  // ── Toast notifications ───────────────────────────────────────────────────
  const [toasts, setToasts] = useState<Toast[]>([]);
  const recentNotifRef = useRef<Map<string, number>>(new Map());

  const showToast = useCallback((message: string, type: Toast['type'] = 'info', subtitle?: string) => {
    const id = Date.now().toString() + Math.random();
    setToasts(prev => [...prev, { id, message, subtitle, type }]);
    setTimeout(() => setToasts(prev => prev.filter(t => t.id !== id)), 6000);
  }, []);

  // ── Preferências de notificação (#202) ──────────────────────────────────────
  // Escolhidas no Perfil → Notificações. O ref deixa os canais Realtime abertos
  // lerem a escolha atual sem precisar reconectar a cada troca.
  const prefsNotificacao = usePreferenciasNotificacaoEstado(profile?.id ? Number(profile.id) : null);
  const prefsNotifRef = useRef(prefsNotificacao.prefs);
  prefsNotifRef.current = prefsNotificacao.prefs;

  /** Aviso de evento: respeita a configuração e, com o site em outra aba, também avisa pelo navegador. */
  const notificar = useCallback(
    (categoria: CategoriaNotificacao | null, message: string, type: Toast['type'] = 'info', subtitle?: string) => {
      if (!notificacaoPermitida(prefsNotifRef.current, categoria)) return;
      showToast(message, type, subtitle);
      void mostrarNotificacaoNavegador(message, subtitle);
    },
    [showToast]
  );

  // Só importa se há sessão: o objeto muda a cada renovação do token (~1 h) e
  // não pode refazer os canais abaixo por isso.
  const temSessao = Boolean(session);

  useEffect(() => {
    if (!profile?.id || !temSessao) return;

    const markToastSent = (key: string) => {
      recentNotifRef.current.set(key, Date.now());
    };

    const wasToastRecentlySent = (key: string) => {
      const ts = recentNotifRef.current.get(key);
      return Boolean(ts && Date.now() - ts < 5000);
    };

    const notifChannel = supabase.channel(nomeCanalUnico(`app-notificacoes-app-${profile.id}`))
      .on(
        'postgres_changes',
        { event: 'INSERT', schema: 'public', table: 'notificacoes_app' },
        (payload) => {
          const n = payload.new as NotificacaoApp;
          if (!n || n.idusuario !== profile.id) return;
          const visual = obterVisualNotificacao(n.tipo);
          if (n.idsolicitacao) {
            const mappedStatus =
              n.tipo === 'estorno_confirmado' || n.tipo === 'pagamento_expirado' || n.tipo === 'aluguel_cancelado'
                ? 'cancelado'
                : n.tipo === 'pagamento_aprovado'
                  ? 'aprovado'
                  : n.tipo === 'solicitacao_aceita'
                    ? 'aguardando_pagamento'
                    // Confirmações automáticas e fim da reclamação já têm aviso próprio:
                    // o aviso genérico da mudança de status não se repete.
                    : n.tipo === 'recebimento_confirmado_automatico'
                      ? 'em_andamento'
                      : TIPOS_QUE_CONCLUEM.has(n.tipo)
                        ? 'concluido'
                        : n.tipo;
            markToastSent(`sol:${n.idsolicitacao}:${mappedStatus}`);
          }
          notificar(categoriaDoTipo(n.tipo), n.titulo, visual.toastType, n.mensagem);
        }
      )
      .subscribe();

    // Subscription para mudanças em solicitacao_aluguel (fallback em tempo real)
    const solChannel = supabase.channel(nomeCanalUnico(`app-sol-notifs-${profile.id}`));

    // Pedido novo: só interessa a quem anunciou
    ouvirSolicitacoes(solChannel, profile.id,
        async (payload) => {
          const sol = payload.new as any;
          if (sol.idlocador !== profile.id) return;
          if (wasToastRecentlySent(`sol:${sol.idsolicitacao}:solicitacao_nova`)) return;
          const [itemRes, userRes] = await Promise.all([
            supabase.from('item').select('nome').eq('iditem', sol.iditem).single(),
            supabase.from('perfil_publico').select('fullName').eq('id', sol.idlocatario).single(),
          ]);
          const nome = userRes.data?.fullName || 'Alguém';
          const item = itemRes.data?.nome || 'item';
          notificar('pedidos', `${nome} solicitou "${item}"`, 'info', 'Acesse o Chat para aceitar ou recusar o pedido.');
        },
      { eventos: ['INSERT'], papeis: ['idlocador'] },
    );

    // Mudança de status: para quem anunciou e para quem pediu
    ouvirSolicitacoes(solChannel, profile.id,
        async (payload) => {
          const newSol = payload.new as any;
          const oldSol = payload.old as any;
          // old.status pode ser undefined se REPLICA IDENTITY não for FULL — usa fallback
          if (oldSol?.status && newSol.status === oldSol.status) return;
          if (wasToastRecentlySent(`sol:${newSol.idsolicitacao}:${newSol.status}`)) return;

          const isLocador   = newSol.idlocador   === profile.id;
          const isLocatario = newSol.idlocatario === profile.id;
          if (!isLocador && !isLocatario) return;

          const itemRes = await supabase.from('item').select('nome').eq('iditem', newSol.iditem).single();
          const item = itemRes.data?.nome || 'Item';

          let foiEstornado = false;
          if (newSol.status === 'cancelado') {
            const { data: trans } = await supabase
              .from('transacao_aluguel')
              .select('status_pagamento')
              .eq('idsolicitacao', newSol.idsolicitacao)
              .maybeSingle();
            foiEstornado = trans?.status_pagamento === 'reembolsado';
          }

          if (wasToastRecentlySent(`sol:${newSol.idsolicitacao}:${newSol.status}`)) return;
          const categoria = categoriaDoStatus(newSol.status, foiEstornado);

          // Notificações para o LOCATÁRIO (locador mudou o status)
          if (isLocatario) {
            if (newSol.status === 'aguardando_pagamento')
              notificar(categoria, `Pedido de "${item}" aceito!`, 'success', 'Acesse o Chat para realizar o pagamento via Mercado Pago.');
            else if (newSol.status === 'aprovado')
              notificar(categoria, `Pagamento de "${item}" confirmado!`, 'success', 'Aguarde o locador registrar o estado do item.');
            else if (newSol.status === 'aguardando_entrega')
              notificar(categoria, `"${item}" está pronto para entrega!`, 'success', 'Acesse o Chat e confirme o recebimento registrando o estado do item.');
            else if (newSol.status === 'rejeitado')
              notificar(categoria, `Pedido de "${item}" recusado`, 'info', 'O locador não pôde aceitar desta vez.');
            else if (newSol.status === 'cancelado')
              notificar(
                categoria,
                foiEstornado ? `Estorno de "${item}" confirmado!` : `Aluguel de "${item}" cancelado`,
                foiEstornado ? 'success' : 'info',
                foiEstornado
                  ? 'Reembolso confirmado no Mercado Pago. Confira em Perfil → Histórico de Aluguéis.'
                  : 'A solicitação foi encerrada.'
              );
            else if (newSol.status === 'concluido')
              notificar(categoria, `Aluguel de "${item}" concluído!`, 'success', 'Obrigado por usar o AlugApp! Você já pode avaliar no Chat.');
          }

          // Notificações para o LOCADOR (locatário mudou o status ou pagamento confirmou)
          if (isLocador) {
            const userRes = await supabase.from('perfil_publico').select('fullName').eq('id', newSol.idlocatario).single();
            const nome = userRes.data?.fullName || 'Locatário';
            if (newSol.status === 'aprovado')
              notificar(categoria, `${nome} pagou o aluguel de "${item}"!`, 'success', 'Acesse o Chat e registre o estado do item antes da entrega.');
            else if (newSol.status === 'em_andamento')
              notificar(categoria, `${nome} confirmou o recebimento de "${item}"`, 'success', 'O item está em uso. Aguarde a devolução.');
            else if (newSol.status === 'aguardando_devolucao')
              notificar(categoria, `${nome} informou a devolução de "${item}"`, 'info', 'Confira o item e confirme a devolução no Chat.');
            else if (newSol.status === 'concluido')
              notificar(categoria, `Aluguel de "${item}" concluído!`, 'success', 'Você já pode avaliar o locatário no Chat.');
            else if (newSol.status === 'cancelado')
              notificar(
                categoria,
                foiEstornado ? `Aluguel de "${item}" cancelado com estorno` : `${nome} cancelou o pedido de "${item}"`,
                foiEstornado ? 'warning' : 'info',
                foiEstornado ? 'O pagamento foi reembolsado e o item liberado.' : 'A solicitação foi encerrada.'
              );
          }
        },
      { eventos: ['UPDATE'] },
    );

    solChannel.subscribe((status, err) => {
        console.log('[Notif] solChannel status:', status, err ?? '');
      });

    // Subscription separada para mensagens (evita conflito de múltiplas tabelas no mesmo canal)
    const msgChannel = supabase.channel(nomeCanalUnico(`app-msg-notifs-${profile.id}`))
      .on('postgres_changes',
        { event: 'INSERT', schema: 'public', table: 'mensagem' },
        async (payload) => {
          const msg = payload.new as any;
          if (msg.idremetente === profile.id) return;
          const solRes = await supabase
            .from('solicitacao_aluguel')
            .select('idlocador, idlocatario')
            .eq('idsolicitacao', msg.idsolicitacao)
            .single();
          const sol = solRes.data as any;
          if (!sol || (sol.idlocador !== profile.id && sol.idlocatario !== profile.id)) return;
          // Conversa silenciada (#199): a mensagem chega, mas sem aviso.
          if (await conversaSilenciada(Number(profile.id), Number(msg.idremetente))) return;
          const userRes = await supabase.from('perfil_publico').select('fullName').eq('id', msg.idremetente).single();
          const nome = userRes.data?.fullName || 'Alguém';
          const preview = msg.conteudo?.length > 60 ? msg.conteudo.slice(0, 60) + '…' : msg.conteudo;
          notificar('mensagens', `Mensagem de ${nome}`, 'info', preview);
        }
      )
      .subscribe((status, err) => {
        console.log('[Notif] msgChannel status:', status, err ?? '');
      });

    // Conversa antes do aluguel (#184/#202): mensagem nova avisa a outra pessoa.
    // A primeira pergunta do interessado já chega pelo sino (conversa_nova).
    const convChannel = supabase.channel(nomeCanalUnico(`app-conversa-notifs-${profile.id}`))
      .on('postgres_changes',
        { event: 'INSERT', schema: 'public', table: 'mensagem_conversa' },
        async (payload) => {
          const msg = payload.new as any;
          const eu = Number(profile.id);
          const remetente = Number(msg?.idremetente);
          if (!msg || remetente === eu) return;
          const { data: conversa } = await supabase
            .from('conversa_item')
            .select('iditem, idlocador, idinteressado')
            .eq('idconversa', msg.idconversa)
            .maybeSingle();
          if (!conversa) return;
          const { data: anteriores } = await supabase
            .from('mensagem_conversa')
            .select('idmensagem')
            .eq('idconversa', msg.idconversa)
            .eq('idremetente', remetente)
            .neq('idmensagem', msg.idmensagem)
            .limit(1);
          const avisa = deveAvisarMensagemConversa({
            eu,
            remetente,
            conversa: { idlocador: Number(conversa.idlocador), idinteressado: Number(conversa.idinteressado) },
            primeiraDoRemetente: (anteriores?.length ?? 0) === 0,
          });
          if (!avisa) return;
          // Conversa silenciada (#199): a mensagem chega, mas sem aviso.
          if (await conversaSilenciada(eu, remetente)) return;
          const [userRes, itemRes] = await Promise.all([
            supabase.from('perfil_publico').select('fullName').eq('id', remetente).maybeSingle(),
            supabase.from('item').select('nome').eq('iditem', conversa.iditem).maybeSingle(),
          ]);
          const nome = userRes.data?.fullName || 'Alguém';
          const item = itemRes.data?.nome;
          const texto = msg.conteudo?.length > 60 ? msg.conteudo.slice(0, 60) + '…' : msg.conteudo;
          notificar('mensagens', `Mensagem de ${nome}`, 'info', item ? `Sobre "${item}": ${texto}` : texto);
        }
      )
      .subscribe();

    return () => {
      supabase.removeChannel(notifChannel);
      supabase.removeChannel(solChannel);
      supabase.removeChannel(msgChannel);
      supabase.removeChannel(convChannel);
    };
  }, [profile?.id, temSessao, notificar]);
  // Telas abertas, do Início até a atual (topo): o botão voltar anda por ela.
  const [pilha, setPilha] = useState<Tela[]>(pilhaInicial);
  // Cópia imediata: dois toques seguidos no voltar, antes de a tela renderizar, veem a pilha certa.
  const pilhaRef = useRef(pilha);
  const mudarPilha = useCallback((proxima: (atual: Tela[]) => Tela[]) => {
    const nova = proxima(pilhaRef.current);
    if (nova === pilhaRef.current) return;
    pilhaRef.current = nova;
    setPilha(nova);
  }, []);
  const navegar = useCallback(
    (destino: Tela) => mudarPilha((atual) => empilharTela(atual, destino, OPCOES_PILHA)),
    [mudarPilha]
  );
  const navigate = useCallback((newMode: AppMode) => navegar({ modo: newMode }), [navegar]);
  // "Voltar" das próprias telas (seta do topo, "Voltar ao perfil"...): volta para
  // a tela indicada sem empilhar (ver voltarParaTela).
  const voltarPara = useCallback(
    (modo: AppMode) => mudarPilha((atual) => voltarParaTela(atual, modo, OPCOES_PILHA)),
    [mudarPilha]
  );
  const telaAtual = pilha[pilha.length - 1];
  const mode = telaAtual.modo;
  const selectedItemId = telaAtual.item ?? null;

  useEffect(() => {
    sessionStorage.setItem('app_pilha', JSON.stringify(pilha));
    sessionStorage.setItem('app_mode', pilha[pilha.length - 1].modo);
  }, [pilha]);

  // Sem conta aberta (saiu, a sessão acabou ou outra pessoa vai entrar), a pilha
  // volta ao Início: quem entrar começa do Início, e o voltar não leva a uma
  // tela da conta anterior.
  useEffect(() => {
    if (!loading && !temSessao) mudarPilha((atual) => empilharTela(atual, INICIO, OPCOES_PILHA));
  }, [loading, temSessao, mudarPilha]);

  // Favoritos abre pelo Perfil ou pelo Início; o voltar devolve para onde a pessoa estava.
  const [origemFavoritos, setOrigemFavoritos] = useState<'home' | 'perfil'>(
    () => (sessionStorage.getItem('fav_origem') === 'home' ? 'home' : 'perfil')
  );

  const goToDetails = (id: number) => navegar({ modo: 'details', item: id });

  // Incrementado no retorno do Mercado Pago para recarregar o Chat (eventos Realtime
  // perdidos com o app em segundo plano não são reenviados).
  const [chatReloadKey, setChatReloadKey] = useState(0);

  // Verificação em duas etapas, sempre ligada à conta (id do auth) que foi checada:
  // enquanto não houver resultado para a conta aberta, nada da conta aparece.
  const [mfa, setMfa] = useState<{ authId: string; estado: EstadoMfa } | null>(null);
  const idSessao = session?.user?.id ?? null;

  // Limpa parâmetros residuais do retorno Mercado Pago na barra de endereços e escuta eventos de Auth
  useEffect(() => {
    limparUrlRetornoMP();
    const { data: { subscription } } = supabase.auth.onAuthStateChange((event) => {
      if (event === 'PASSWORD_RECOVERY') {
        setAuthMode('update-password');
      }
    });
    // App Android: links de e-mail e retorno do Google chegam por deep link
    const stopDeepLinks = initDeepLinks({
      onRecovery: () => setAuthMode('update-password'),
      onError: (message) => {
        setAuthMode('login');
        void avisar({ mensagem: message, tom: 'erro' });
      },
      // Volta do checkout do Mercado Pago (navegador do sistema → app).
      // O status real chega pelo webhook/Realtime; aqui só levamos o usuário ao Chat.
      onPagamentoRetorno: () => {
        navigate('chat');
        setChatReloadKey((k) => k + 1); // remonta o Chat e recarrega do banco
        showToast(
          'Pagamento em processamento',
          'info',
          'O status do aluguel é atualizado no Chat assim que o Mercado Pago confirmar.'
        );
      },
    });
    return () => {
      subscription.unsubscribe();
      stopDeepLinks();
    };
  }, [navigate, showToast]);

  // A conta aparece na tela (não o login, o código das duas etapas ou os Termos):
  // só então o voltar anda pelas telas. Atualizado a cada render (ver o fim do componente).
  const contaAbertaRef = useRef(false);
  // Sem sessão (Login, Cadastro, "Esqueci a senha"): no app, o voltar pode levar
  // à página anterior do WebView, a landing page. Atualizado a cada render.
  const semSessaoRef = useRef(false);

  // Botão voltar do Android e do navegador (A11): janelas e estados de tela
  // registram o que fazem (useTratarVoltar); aqui fica a tela anterior.
  useEffect(
    () =>
      iniciarVoltar({
        voltarTela: () => {
          if (!contaAbertaRef.current || pilhaRef.current.length <= 1) return false;
          mudarPilha(voltarPilha);
          return true;
        },
        profundidade: () => (contaAbertaRef.current ? pilhaRef.current.length - 1 : 0),
        podeVoltarPagina: () => semSessaoRef.current,
      }),
    [mudarPilha]
  );
  // Tela nova (ou a conta que acabou de abrir) ganha a sua entrada no histórico do navegador.
  useEffect(() => {
    sincronizarHistorico();
  });

  // Cadastro aberto pelo Login e "Esqueci a senha": o voltar leva ao Login, como o
  // botão da própria tela. O Cadastro aberto direto pela landing page (/?cadastro)
  // volta para ela: no navegador, pelo histórico; no app, pela página anterior
  // do WebView (podeVoltarPagina).
  const [cadastroPeloLogin, setCadastroPeloLogin] = useState(false);
  useTratarVoltar(
    () => setAuthMode('login'),
    !loading && !temSessao && ((authMode === 'register' && cadastroPeloLogin) || authMode === 'forgot-password'),
    'tela'
  );

  // Verifica se a conta exige o código (AAL2). O nível vem da sessão guardada,
  // sem rede; o autenticador e o desafio ficam na tela do código, onde uma
  // falha vira mensagem e nunca libera a conta.
  const checarMfa = useCallback(async (authId: string) => {
    setMfa({ authId, estado: 'verificando' });
    let estado: EstadoMfa;
    try {
      const { data, error } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
      if (error || !data) estado = 'erro';
      else if (data.nextLevel === 'aal2' && data.currentLevel !== 'aal2') estado = 'pedirCodigo';
      else estado = 'liberado';
    } catch {
      estado = 'erro';
    }
    // Outra conta entrou enquanto a checagem corria: o resultado não vale para ela.
    setMfa((atual) => (atual?.authId === authId ? { authId, estado } : atual));
  }, []);

  // Roda só quando a conta muda (login/logout), não a cada renovação do token.
  useEffect(() => {
    if (!idSessao) {
      setMfa(null);
      return;
    }
    void checarMfa(idSessao);
  }, [idSessao, checarMfa]);

  // Código confirmado: relê o perfil já no nível aal2 (ele foi lido antes do
  // código) e só então libera a conta.
  const liberarDepoisDoCodigo = async (authId: string) => {
    setMfa({ authId, estado: 'verificando' });
    await refreshProfile();
    setMfa((atual) => (atual?.authId === authId ? { authId, estado: 'liberado' } : atual));
  };

  const carregando = (
    <div className="flex items-center justify-center min-h-screen bg-gray-100">
      <div className="w-10 h-10 border-4 border-blue-700 border-t-transparent rounded-full animate-spin" />
    </div>
  );

  // Carregando, login, duas etapas, Termos...: o voltar não anda pelas telas da
  // conta. Só o return do fim, com a conta na tela, liga de novo.
  contaAbertaRef.current = false;
  semSessaoRef.current = !loading && !session;

  // ── Loading ──
  if (loading) {
    return carregando;
  }

  // ── Duas etapas: nada da conta aparece antes de a checagem terminar ──
  // O link de redefinir senha segue direto para a troca de senha, como antes.
  if (idSessao && authMode !== 'update-password') {
    const estadoMfa: EstadoMfa = mfa?.authId === idSessao ? mfa.estado : 'verificando';
    if (estadoMfa === 'verificando') return carregando;
    if (estadoMfa === 'pedirCodigo') {
      return <MfaChallenge onSuccess={() => liberarDepoisDoCodigo(idSessao)} onSair={signOut} />;
    }
    if (estadoMfa === 'erro') {
      return (
        <ErroAbrirConta
          titulo="Verificação em duas etapas"
          texto="Não foi possível confirmar a segurança da sua conta. Verifique a internet e tente de novo."
          onTentar={() => checarMfa(idSessao)}
          onSair={signOut}
        />
      );
    }
  }

  // ── Perfil não carregou (rede ou servidor): nunca o "Complete seu perfil" ──
  if (session && erroPerfil) {
    return (
      <ErroAbrirConta
        titulo="Não foi possível abrir sua conta"
        texto="Seu perfil não carregou. Verifique a internet e tente de novo."
        onTentar={refreshProfile}
        onSair={signOut}
      />
    );
  }

  // ── Perfil incompleto (OAuth sem cadastro) ──
  if (session && !loading && (!profile || !profile.cpf)) {
    return <CompletarPerfil />;
  }

  // ── Termos de Uso com versão nova ou nunca aceitos (RF047) ──
  if (session && profile && precisaAceitarTermos(profile)) {
    return <AceiteTermos onAceito={refreshProfile} onSair={signOut} />;
  }

  // ── Não autenticado ──
  if (!session || authMode === 'update-password') {
    if (authMode === 'register') {
      return <Cadastro onGoToLogin={() => setAuthMode('login')} />;
    }
    if (authMode === 'forgot-password') {
      return <RecuperarSenha onGoBack={() => setAuthMode('login')} />;
    }
    if (authMode === 'update-password') {
      return <RedefinirSenha
        onSuccess={async () => {
          await signOut();
          setAuthMode('login');
        }}
        onGoBack={async () => {
          await signOut();
          setAuthMode('login');
        }}
      />;
    }
    return (
      <Login
        onGoToRegister={() => {
          setCadastroPeloLogin(true);
          setAuthMode('register');
        }}
        onForgotPassword={() => setAuthMode('forgot-password')}
        onLoginSuccess={() => {}}
      />
    );
  }

  const renderContent = () => {
    if (mode === 'details' && selectedItemId !== null) {
      return (
        <ItemDetalhes
          id={selectedItemId}
          // A tela de onde o anúncio foi aberto (a de baixo na pilha), como o botão voltar.
          onGoBack={() => mudarPilha(voltarPilha)}
          onGoToChat={() => navigate('chat')}
          onOpenItem={(outro) => {
            // Outro anúncio do mesmo anunciante (#200): o voltar continua indo para a tela de origem.
            navegar({ modo: 'details', item: outro });
            window.scrollTo({ top: 0 });
          }}
        />
      );
    }
    if (mode === 'announce') {
      return (
        <AnunciarItem
          onGoBack={() => voltarPara('home')}
          onAbrirAluguel={(idsolicitacao) => {
            sessionStorage.setItem('open_chat_sol_id', String(idsolicitacao));
            navigate('chat');
          }}
        />
      );
    }
    if (mode === 'perfil') {
      return (
        <Perfil
          onGoBack={() => voltarPara('home')}
          onLogout={() => navigate('home')}
          onGoToEditar={() => navigate('editar-perfil')}
          onGoToMyAnnouncements={() => navigate('my-announcements')}
          onGoToAdmin={() => navigate('admin')}
          onGoToHistorico={() => navigate('historico')}
          onGoToPagamentos={() => navigate('pagamentos')}
          onGoToFavoritos={irParaFavoritos}
        />
      );
    }
    if (mode === 'favoritos') {
      return (
        <Favoritos
          onGoBack={() => voltarPara(origemFavoritos)}
          rotuloVoltar={origemFavoritos === 'home' ? 'Voltar ao Início' : 'Voltar ao perfil'}
          onOpenItem={(id) => goToDetails(id)}
          onGoHome={() => navigate('home')}
        />
      );
    }
    if (mode === 'historico') {
      return (
        <Historico
          onGoBack={() => voltarPara('perfil')}
          onAbrirConversa={(idsolicitacao) => {
            sessionStorage.setItem('open_chat_sol_id', String(idsolicitacao));
            navigate('chat');
          }}
          onOpenItem={(id) => goToDetails(id)}
          onGoHome={() => navigate('home')}
          onGoToAnnounce={() => navigate('announce')}
          onVerPagamentos={() => navigate('pagamentos')}
        />
      );
    }
    if (mode === 'pagamentos') {
      return (
        <HistoricoPagamentos
          onGoBack={() => voltarPara('perfil')}
          onAbrirConversa={(idsolicitacao) => {
            sessionStorage.setItem('open_chat_sol_id', String(idsolicitacao));
            navigate('chat');
          }}
          onVerAluguel={(idsolicitacao) => {
            sessionStorage.setItem(CHAVE_ABRIR_ALUGUEL, String(idsolicitacao));
            navigate('historico');
          }}
          onVerAlugueis={() => navigate('historico')}
        />
      );
    }
    if (mode === 'editar-perfil') {
      return (
        <EditarPerfil
          onGoBack={() => voltarPara('perfil')}
          onGoHome={() => navigate('home')}
          onGoToMyAnnouncements={() => navigate('my-announcements')}
        />
      );
    }
    if (mode === 'my-announcements') {
      return (
        <MeusAnuncios
          onGoBack={() => voltarPara('home')}
          onGoToPerfil={() => navigate('perfil')}
          onGoToAnnounce={() => navigate('announce')}
          onOpenItem={(id) => goToDetails(id)}
          onEditItem={(id) => navegar({ modo: 'edit-item', item: id })}
        />
      );
    }
    if (mode === 'edit-item' && selectedItemId !== null) {
      return <EditarItem id={selectedItemId} onGoBack={() => voltarPara('my-announcements')} />;
    }
    if (mode === 'dashboard') {
      return (
        <Dashboard
          onGoHome={() => navigate('home')}
          onGoToPerfil={() => navigate('perfil')}
          onGoToMyAnnouncements={() => navigate('my-announcements')}
          onGoToChat={() => navigate('chat')}
          onAbrirConversa={(idsolicitacao) => {
            sessionStorage.setItem('open_chat_sol_id', String(idsolicitacao));
            navigate('chat');
          }}
        />
      );
    }
    if (mode === 'chat') {
      return (
        <Chat
          key={chatReloadKey}
          onGoBack={() => voltarPara('home')}
          onGoToPerfil={() => navigate('perfil')}
          onGoToMyAnnouncements={() => navigate('my-announcements')}
          onOpenItem={(id) => goToDetails(id)}
        />
      );
    }
    if (mode === 'admin') {
      if (!isAdmin) {
        navigate('home');
        return null;
      }
      return (
        <Admin
          onGoBack={() => voltarPara('home')}
          onGoToPerfil={() => navigate('perfil')}
          onGoToChatWithUser={(targetUserId, targetUserName) => {
            sessionStorage.setItem('open_chat_user_id', String(targetUserId));
            sessionStorage.setItem('open_chat_user_name', targetUserName);
            navigate('chat');
          }}
          onOpenItem={(id) => goToDetails(id)}
        />
      );
    }

    return (
      <Home
        onGoToAnnounce={() => navigate('announce')}
        onGoToPerfil={() => navigate('perfil')}
        onGoToMyAnnouncements={() => navigate('my-announcements')}
        onOpenItem={(id) => goToDetails(id)}
        onGoToDashboard={() => navigate('dashboard')}
        onGoToChat={() => navigate('chat')}
        onGoToPagamentos={() => navigate('pagamentos')}
        onGoToFavoritos={irParaFavoritos}
      />
    );
  };

  // Favoritos (#191): pelo Perfil, pelo coração do Início ou pelo aviso "Ver lista".
  function irParaFavoritos() {
    if (mode !== 'favoritos') {
      const origem = mode === 'perfil' ? 'perfil' : 'home';
      sessionStorage.setItem('fav_origem', origem);
      setOrigemFavoritos(origem);
    }
    navigate('favoritos');
    window.scrollTo({ top: 0 });
  }

  // Logo do cabeçalho (#189): leva ao Início; já no Início, volta ao topo.
  const irParaInicio = () => {
    navigate('home');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  contaAbertaRef.current = true;
  return (
    <NavegacaoProvider value={{ irParaInicio, irParaFavoritos }}>
      <FavoritosProvider idusuario={profile?.id ?? null}>
      <PreferenciasNotificacaoContext.Provider value={prefsNotificacao}>
        {renderContent()}
        <BottomNav mode={mode} navigate={navigate} favoritosPeloInicio={origemFavoritos === 'home'} />

        {/* Toast notifications */}
        <div role="status" aria-live="polite" className="fixed top-4 right-4 z-[200] flex flex-col gap-2 pointer-events-none">
          {toasts.map(t => (
            <div
              key={t.id}
              className={`bg-white border shadow-lg rounded-2xl px-4 py-3 max-w-sm flex items-start gap-3 pointer-events-auto ${
                t.type === 'success'
                  ? 'border-green-200'
                  : t.type === 'warning'
                    ? 'border-amber-200'
                    : 'border-blue-200'
              }`}
            >
              <span
                className={`mt-1 w-2 h-2 rounded-full flex-shrink-0 ${
                  t.type === 'success'
                    ? 'bg-green-500'
                    : t.type === 'warning'
                      ? 'bg-amber-500'
                      : 'bg-blue-500'
                }`}
              />
              <div className="flex-1 min-w-0">
                <p className="text-sm font-semibold text-gray-800 leading-snug">{t.message}</p>
                {t.subtitle && (
                  <p className="text-xs text-gray-500 mt-0.5 leading-snug">{t.subtitle}</p>
                )}
              </div>
              <button
                type="button"
                aria-label="Fechar aviso"
                onClick={() => setToasts(prev => prev.filter(x => x.id !== t.id))}
                className="text-gray-300 hover:text-gray-500 flex-shrink-0 text-base leading-none"
              >
                ✕
              </button>
            </div>
          ))}
        </div>
      </PreferenciasNotificacaoContext.Provider>
      </FavoritosProvider>
    </NavegacaoProvider>
  );
};

// ─── App raiz com Provider ────────────────────────────────────────────────────

const App: React.FC = () => (
  <AuthProvider>
    <AppContent />
  </AuthProvider>
);

export default App;