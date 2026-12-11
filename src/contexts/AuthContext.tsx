import React, { createContext, useContext, useEffect, useRef, useState } from 'react';
import { Session, User } from '@supabase/supabase-js';
import { supabase } from '../lib/supabaseClient';
import { maskCPF } from '../lib/validacoes';
import { avisar } from '../lib/dialogo';

export interface UserProfile {
  id?: number;
  auth_id: string;
  fullName: string;
  email: string;
  cpf?: string;
  phone?: string;
  gender?: string;
  cep?: string;
  rua?: string;
  numero?: string;
  complemento?: string;
  bairro?: string;
  cidade?: string;
  estado?: string;
  birthDate?: string;
  avatar_url?: string;
  role?: string;
  is_admin?: boolean;
  is_banned?: boolean;
  aceite_termos_em?: string | null;
  aceite_termos_versao?: string | null;
}

interface AuthContextType {
  session: Session | null;
  user: User | null;
  profile: UserProfile | null;
  loading: boolean;
  /**
   * A leitura do perfil falhou (rede ou servidor) e não há perfil carregado.
   * O App mostra "Tentar de novo" e "Sair", nunca o "Complete seu perfil".
   */
  erroPerfil: boolean;
  isAdmin: boolean;
  refreshProfile: () => Promise<void>;
  signOut: () => Promise<void>;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

/**
 * Apaga a sessão guardada no aparelho sem depender da rede. Sem internet, o
 * supabase.auth.signOut() devolve erro e deixa a sessão guardada, até com
 * scope 'local' (ele também chama o servidor antes de apagar; conferido no
 * auth-js 2.103.3). Usa a chave e o armazenamento do próprio cliente, os mesmos
 * que ele lê a cada getSession; as chaves são as que o signOut apagaria.
 */
async function apagarSessaoGuardada() {
  const auth = supabase.auth as unknown as {
    storageKey?: string;
    storage?: { removeItem?: (chave: string) => unknown };
  };
  const chave = auth.storageKey;
  const armazenamento = auth.storage;
  if (!chave || typeof armazenamento?.removeItem !== 'function') return;
  for (const sufixo of ['', '-code-verifier', '-user']) {
    try {
      await armazenamento.removeItem(chave + sufixo);
    } catch {
      /* armazenamento indisponível: segue limpando o resto */
    }
  }
}

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [user, setUser] = useState<User | null>(null);
  const [profile, setProfile] = useState<UserProfile | null>(null);
  // loading só é true enquanto a conta carrega (abertura do app ou login)
  const [loading, setLoading] = useState(true);
  const [erroPerfil, setErroPerfil] = useState(false);
  const initializedRef = useRef(false);
  const hasSessionRef = useRef(false);
  // Conta (id do auth) da sessão aberta: a resposta atrasada de outra conta é descartada.
  const authIdRef = useRef<string | null>(null);
  // Conta cujo perfil já foi lido com sucesso (com ou sem cadastro em users).
  const perfilLidoDeRef = useRef<string | null>(null);
  // Conta cujo perfil está sendo lido agora.
  const lendoPerfilDeRef = useRef<string | null>(null);
  // Perfil da última renderização, lido depois dos awaits.
  const perfilRef = useRef<UserProfile | null>(null);
  perfilRef.current = profile;
  // A pessoa saiu e o servidor ainda não confirmou (sem internet): a sessão de
  // quem saiu não pode reabrir sozinha numa renovação do token ou na volta à aba.
  const saidaPendenteRef = useRef(false);
  // Token da sessão encerrada, para reconhecê-la se ela reaparecer.
  const tokenSaindoRef = useRef<string | null>(null);

  // Admin promovido pelo painel fica registrado no banco (tabela admins);
  // a RLS usa a mesma função is_admin(), então carregamos junto do perfil para evitar race condition no reload.
  const [isAdminDb, setIsAdminDb] = useState(false);

  const cleanOAuthUrl = () => {
    if (
      typeof window !== 'undefined' &&
      (window.location.hash.includes('access_token=') || window.location.search.includes('code='))
    ) {
      window.history.replaceState({}, document.title, window.location.pathname);
    }
  };

  /** Sessão e usuário juntos, para user nunca ficar null com a sessão aberta. */
  const definirSessao = (s: Session | null) => {
    setSession(s);
    setUser(s?.user ?? null);
    authIdRef.current = s?.user?.id ?? null;
  };

  /**
   * Encerra a sessão no servidor. Sem resposta (sem internet), apaga ao menos a
   * cópia do aparelho e deixa a saída marcada como pendente: senão a sessão de
   * quem saiu reabriria na renovação do token, na volta à aba ou ao abrir o app
   * de novo (num aparelho compartilhado, a conta de outra pessoa).
   * @param token token da sessão encerrada (null = manter o já marcado).
   */
  const encerrarSessao = async (token: string | null) => {
    saidaPendenteRef.current = true;
    if (token) tokenSaindoRef.current = token;
    let encerrou = false;
    try {
      const { error } = await supabase.auth.signOut();
      encerrou = !error;
    } catch {
      encerrou = false;
    }
    if (encerrou) {
      saidaPendenteRef.current = false;
      tokenSaindoRef.current = null;
      return;
    }
    await apagarSessaoGuardada();
  };

  /** Sessão de quem saiu reapareceu (a rede voltou): encerra de novo, sem reabrir a conta. */
  const tentarEncerrarDeNovo = (token: string | null) => {
    if (token) tokenSaindoRef.current = token;
    // Fora do ouvinte do onAuthStateChange: chamar o Supabase lá dentro pode
    // travar (aviso da própria biblioteca).
    setTimeout(() => {
      if (saidaPendenteRef.current && !authIdRef.current) void encerrarSessao(null);
    }, 0);
  };

  const fetchProfile = async (authId: string) => {
    lendoPerfilDeRef.current = authId;
    let data: any = null;
    let falhou = false;
    let adminRes: { data: unknown } = { data: false };
    try {
      const [perfilRes, admin] = await Promise.all([
        supabase.from('users').select('*').eq('auth_id', authId).maybeSingle(),
        Promise.resolve(supabase.rpc('is_admin')).catch(() => ({ data: false })),
      ]);
      data = perfilRes.data;
      falhou = Boolean(perfilRes.error);
      adminRes = admin;
    } catch {
      falhou = true;
    } finally {
      if (lendoPerfilDeRef.current === authId) lendoPerfilDeRef.current = null;
    }

    // A pessoa saiu (ou entrou outra conta) enquanto a leitura corria.
    if (authIdRef.current !== authId) return;

    if (falhou) {
      // Com a rede ou o servidor fora, "sem perfil" seria falso: o "Complete seu
      // perfil" apareceria para quem já tem cadastro e o upsert regravaria os
      // dados. Sem perfil desta conta na memória, o App mostra o erro com
      // "Tentar de novo"; numa releitura (depois de salvar), fica o que já está na tela.
      if (perfilRef.current?.auth_id !== authId) setErroPerfil(true);
      return;
    }

    if (data) {
      // O CPF é cifrado no banco; só o próprio dono o recebe aberto, por meu_cpf().
      const { data: cpf } = await supabase.rpc('meu_cpf');
      // De novo depois do await: se outra conta entrou enquanto o meu_cpf
      // corria, este perfil não pode ir para a sessão dela.
      if (authIdRef.current !== authId) return;
      if (cpf) data.cpf = maskCPF(cpf);
      else if (data.cpf?.startsWith('enc:')) data.cpf = '***.***.***-**';
      // Verificação de banimento exclusivamente no banco (users.is_banned)
      const banned = Boolean(data.is_banned);
      if (banned) {
        void avisar({
          titulo: 'Conta suspensa',
          mensagem: 'Sua conta foi suspensa por decisão da moderação do AlugApp.',
          tom: 'erro',
        });
        await encerrarSessao(null);
        hasSessionRef.current = false;
        definirSessao(null);
        perfilLidoDeRef.current = null;
        setErroPerfil(false);
        setProfile(null);
        setIsAdminDb(false);
        return;
      }
    }
    perfilLidoDeRef.current = authId;
    setErroPerfil(false);
    setProfile(data ?? null);
    setIsAdminDb(adminRes?.data === true);
  };

  /** Relê o perfil da conta aberta (depois de salvar, ou no "Tentar de novo"). */
  const refreshProfile = async () => {
    const authId = authIdRef.current;
    if (authId) await fetchProfile(authId);
  };

  /**
   * Carrega a conta como num login: spinner de tela cheia até o perfil chegar.
   */
  const carregarConta = (s: Session) => {
    // Login de verdade: uma saída que ficou pendente não vale mais.
    saidaPendenteRef.current = false;
    tokenSaindoRef.current = null;
    definirSessao(s);
    cleanOAuthUrl();
    hasSessionRef.current = true;
    setLoading(true);
    fetchProfile(s.user.id).finally(() => {
      initializedRef.current = true;
      setLoading(false);
    });
  };

  const signOut = async () => {
    await encerrarSessao(session?.access_token ?? null);
    // Sem internet o SIGNED_OUT não chega: sem isto, o próximo login seria
    // tomado por um SIGNED_IN repetido e ignorado ("Redirecionando..." parado).
    hasSessionRef.current = false;
    // Tela e ids abertos da sessão (#205): quem entrar depois no mesmo aparelho
    // não reabre a conversa ou o aluguel da pessoa anterior.
    try { sessionStorage.clear(); } catch { /* navegador sem sessionStorage */ }
    definirSessao(null);
    perfilLidoDeRef.current = null;
    setErroPerfil(false);
    setProfile(null);
    setIsAdminDb(false);
  };

  useEffect(() => {
    // ── Inicialização: carrega sessão existente via getSession ─────────────────
    supabase.auth.getSession().then(({ data: { session: s } }) => {
      definirSessao(s);
      if (s?.user) {
        cleanOAuthUrl();
        hasSessionRef.current = true;
        fetchProfile(s.user.id).finally(() => {
          initializedRef.current = true;
          setLoading(false);
        });
      } else {
        hasSessionRef.current = false;
        initializedRef.current = true;
        setLoading(false);
      }
    }).catch(() => {
      // Sessão guardada ilegível: segue sem sessão (tela de login) em vez de
      // girar para sempre; se a sessão renovar depois, o TOKEN_REFRESHED carrega a conta.
      hasSessionRef.current = false;
      initializedRef.current = true;
      setLoading(false);
    });

    // ── Escuta mudanças de estado ──────────────────────────────────────────────
    const { data: { subscription } } = supabase.auth.onAuthStateChange((event, s) => {
      // Eventos de inicialização — já tratados pelo getSession acima, ignorar
      if (event === 'INITIAL_SESSION') return;

      // A pessoa saiu sem internet e a sessão dela reapareceu: renovação do token
      // quando a rede voltou, ou o mesmo SIGNED_IN repetido na volta à aba. Não
      // reabre a conta de quem saiu; encerra de novo, agora com rede. Um login
      // novo tem outro token e segue para o ramo de login abaixo.
      if (saidaPendenteRef.current && !authIdRef.current) {
        const token = s?.access_token ?? null;
        if (event === 'TOKEN_REFRESHED' || (event === 'SIGNED_IN' && token && token === tokenSaindoRef.current)) {
          tentarEncerrarDeNovo(token);
          return;
        }
      }

      if (event === 'TOKEN_REFRESHED') {
        // Conta sem perfil lido depois da abertura: app aberto sem rede (o
        // getSession não devolveu sessão) e a rede voltou, ou a leitura do perfil
        // falhou. Carrega como um login, em vez de deixar user = null com o
        // "Complete seu perfil". Durante a abertura, o getSession acima cuida disso.
        const idConta = s?.user?.id;
        if (
          s && idConta && initializedRef.current
          && perfilLidoDeRef.current !== idConta && lendoPerfilDeRef.current !== idConta
        ) {
          carregarConta(s);
          return;
        }
        // Renovação comum (~1 h): só troca o token, sem tocar na tela.
        setSession(s);
        return;
      }

      // Usuário deslogou — limpa tudo
      if (event === 'SIGNED_OUT') {
        initializedRef.current = false;
        // O servidor confirmou a saída (ou a sessão acabou): nada mais pendente.
        saidaPendenteRef.current = false;
        tokenSaindoRef.current = null;
        definirSessao(null);
        perfilLidoDeRef.current = null;
        setErroPerfil(false);
        setProfile(null);
        setIsAdminDb(false);
        setLoading(false);
        return;
      }

      // Alterar senha ou e-mail (USER_UPDATED) e confirmar o código de duas
      // etapas (MFA_CHALLENGE_VERIFIED, no login ou ao ativar no Perfil): é a
      // mesma conta, já carregada. Só atualiza a sessão e o usuário; o spinner de
      // tela cheia remontaria a tela atual, e o modal e a mensagem de sucesso sumiriam.
      if (
        (event === 'USER_UPDATED' || event === 'MFA_CHALLENGE_VERIFIED')
        && s?.user && s.user.id === authIdRef.current
      ) {
        definirSessao(s);
        return;
      }

      // SIGNED_IN redundante (já havia sessão ativa) — ignorar para não resetar telas
      // Se hasSessionRef = false, é login real e deve ser processado
      if (event === 'SIGNED_IN' && initializedRef.current && hasSessionRef.current) return;

      // Login real (ou link de recuperação de senha)
      if (s?.user) {
        carregarConta(s);
      } else {
        definirSessao(s);
      }
    });

    return () => subscription.unsubscribe();
    // Inscrição única: as funções usadas aqui só leem refs e chamam setters.
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const isUserAdmin = isAdminDb;

  return (
    <AuthContext.Provider value={{ session, user, profile, loading, erroPerfil, isAdmin: isUserAdmin, refreshProfile, signOut }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth deve ser usado dentro de <AuthProvider>');
  return ctx;
}
