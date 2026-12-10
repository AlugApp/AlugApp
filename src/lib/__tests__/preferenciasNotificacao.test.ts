import { supabase } from '../supabaseClient';
import { isNativeApp } from '../deepLink';
import { NOTIFICACAO_VISUAL_CONFIG } from '../notificacoes';
import {
  PREFERENCIAS_PADRAO, carregarPreferenciasNotificacao, categoriaDoStatus, categoriaDoTipo, contarDesligadas,
  deveAvisarMensagemConversa, desligarNavegador, ligarNavegador, lerPreferenciasLocais, mostrarNotificacaoNavegador,
  navegadorLigado, notificacaoPermitida, salvarPreferenciasNotificacao, suporteNavegador, TIPOS_AVISO_PRAZO,
  TIPOS_SEMPRE_AVISAM,
} from '../preferenciasNotificacao';

jest.mock('../supabaseClient', () => ({
  supabase: { from: jest.fn() },
}));

jest.mock('../deepLink', () => ({
  isNativeApp: jest.fn(),
}));

const montarConsulta = (resultado: any) => {
  const consulta: any = {};
  ['select', 'upsert', 'eq', 'single', 'maybeSingle'].forEach((m) => {
    consulta[m] = jest.fn(() => consulta);
  });
  consulta.then = (ok: any, erro: any) => Promise.resolve(resultado).then(ok, erro);
  return consulta;
};

const semTabela = { code: '42P01', message: 'relation "public.notificacao_preferencia" does not exist' };

// RF046 — Configurar as notificações no Perfil (issue #202)
describe('Configuração das notificações (#202)', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    window.localStorage.clear();
    (isNativeApp as jest.Mock).mockReturnValue(false);
  });

  test('[AUT-127] cada aviso pertence a um tipo da configuração, e tipo desligado não mostra aviso', () => {
    // Todo tipo de notificação conhecido no sino tem um liga/desliga, menos os avisos de prazo e de restrição (AUT-228).

    Object.keys(NOTIFICACAO_VISUAL_CONFIG)
      .filter((tipo) => !TIPOS_SEMPRE_AVISAM.has(tipo))
      .forEach((tipo) => {
        expect(categoriaDoTipo(tipo)).not.toBeNull();
      });
    expect(categoriaDoTipo('solicitacao_nova')).toBe('pedidos');
    expect(categoriaDoTipo('aluguel_cancelado')).toBe('pedidos');
    expect(categoriaDoTipo('pagamento_aprovado')).toBe('pagamentos');
    expect(categoriaDoTipo('estorno_parcial')).toBe('pagamentos');
    expect(categoriaDoTipo('conversa_nova')).toBe('mensagens');
    expect(categoriaDoTipo('favorito_preco')).toBe('favoritos');
    expect(categoriaDoTipo('tipo_que_ainda_nao_existe')).toBeNull();

    expect(categoriaDoStatus('aguardando_pagamento')).toBe('pedidos');
    expect(categoriaDoStatus('aprovado')).toBe('pagamentos');
    expect(categoriaDoStatus('cancelado', true)).toBe('pagamentos');
    expect(categoriaDoStatus('cancelado', false)).toBe('pedidos');
    expect(categoriaDoStatus('concluido')).toBe('pedidos');

    const prefs = { ...PREFERENCIAS_PADRAO, pagamentos: false, favoritos: false };
    expect(notificacaoPermitida(prefs, 'pedidos')).toBe(true);
    expect(notificacaoPermitida(prefs, 'pagamentos')).toBe(false);
    expect(notificacaoPermitida(prefs, null)).toBe(true); // tipo desconhecido sempre avisa
    expect(notificacaoPermitida(null, 'favoritos')).toBe(true); // sem escolha, tudo ligado
    expect(contarDesligadas(prefs)).toBe(2);
    expect(contarDesligadas(PREFERENCIAS_PADRAO)).toBe(0);
  });

  // RF051 — avisos de prazo da reclamação não podem ser desligados.
  test('[AUT-228] avisos de prazo não têm categoria e sempre aparecem', () => {
    ['prazo_reclamacao_24h', 'prazo_reclamacao_vencido', 'confirmacao_automatica_24h', 'provas_serao_apagadas'].forEach((tipo) => {
      expect(TIPOS_AVISO_PRAZO.has(tipo)).toBe(true);
      expect(categoriaDoTipo(tipo)).toBeNull();
    });
    const tudoDesligado = { pedidos: false, pagamentos: false, mensagens: false, favoritos: false };
    expect(notificacaoPermitida(tudoDesligado, categoriaDoTipo('prazo_reclamacao_24h'))).toBe(true);
    expect(notificacaoPermitida(tudoDesligado, categoriaDoTipo('provas_serao_apagadas'))).toBe(true);

    // Restrição da conta também aparece sempre, mesmo com "Pagamentos" desligado.
    ['restricao_aplicada', 'restricao_removida'].forEach((tipo) => {
      expect(TIPOS_SEMPRE_AVISAM.has(tipo)).toBe(true);
      expect(categoriaDoTipo(tipo)).toBeNull();
      expect(notificacaoPermitida(tudoDesligado, categoriaDoTipo(tipo))).toBe(true);
    });

    // Rito em "Pedidos e aluguéis"; dinheiro do acordo em "Pagamentos".
    ['reclamacao_aberta', 'reclamacao_proposta', 'reclamacao_acordo', 'reclamacao_sem_acordo',
      'reclamacao_devolucao_registrada', 'reclamacao_devolucao_contestada', 'reclamacao_pausada', 'reclamacao_retomada',
      'recebimento_confirmado_automatico', 'aluguel_concluido_automatico'].forEach((tipo) => {
      expect(categoriaDoTipo(tipo)).toBe('pedidos');
    });
    ['acordo_pagamento_pendente', 'acordo_cumprido', 'acordo_descumprido', 'por_fora_oferecido', 'por_fora_negado',
      'estorno_automatico_falhou', 'reclamacao_resolvida_mp', 'acordo_possivel_pagamento_em_dobro'].forEach((tipo) => {

      expect(categoriaDoTipo(tipo)).toBe('pagamentos');
    });
    expect(notificacaoPermitida(tudoDesligado, categoriaDoTipo('reclamacao_aberta'))).toBe(false);
  });

  test('[AUT-128]a escolha é lida e salva na conta e, sem a tabela no banco, fica no aparelho', async () => {
    // Na conta
    (supabase.from as jest.Mock).mockReturnValue(
      montarConsulta({ data: { pedidos: true, pagamentos: false, mensagens: true, favoritos: true }, error: null })
    );
    await expect(carregarPreferenciasNotificacao(7)).resolves.toEqual({
      disponivel: true,
      prefs: { pedidos: true, pagamentos: false, mensagens: true, favoritos: true },
    });

    // Sem linha ainda: tudo ligado
    (supabase.from as jest.Mock).mockReturnValue(montarConsulta({ data: null, error: null }));
    await expect(carregarPreferenciasNotificacao(7)).resolves.toEqual({ disponivel: true, prefs: PREFERENCIAS_PADRAO });

    // Salvar grava a linha da pessoa (upsert pela chave idusuario)
    const salvar = montarConsulta({ data: { pedidos: true, pagamentos: true, mensagens: false, favoritos: true }, error: null });
    (supabase.from as jest.Mock).mockReturnValue(salvar);
    const novas = { ...PREFERENCIAS_PADRAO, mensagens: false };
    await expect(salvarPreferenciasNotificacao(7, novas)).resolves.toEqual({ ok: true, prefs: novas, soNoAparelho: false });
    expect(supabase.from).toHaveBeenCalledWith('notificacao_preferencia');
    expect(salvar.upsert).toHaveBeenCalledWith({ idusuario: 7, ...novas }, { onConflict: 'idusuario' });

    // Migration não aplicada: guarda no aparelho e continua valendo
    (supabase.from as jest.Mock).mockReturnValue(montarConsulta({ data: null, error: semTabela }));
    const soFavoritosDesligado = { ...PREFERENCIAS_PADRAO, favoritos: false };
    await expect(salvarPreferenciasNotificacao(8, soFavoritosDesligado)).resolves.toEqual({
      ok: true, prefs: soFavoritosDesligado, soNoAparelho: true,
    });
    expect(lerPreferenciasLocais(8)).toEqual(soFavoritosDesligado);
    await expect(carregarPreferenciasNotificacao(8)).resolves.toEqual({ disponivel: false, prefs: soFavoritosDesligado });

    // Outro erro: não finge que salvou
    (supabase.from as jest.Mock).mockReturnValue(montarConsulta({ data: null, error: { code: '42501', message: 'permissão negada' } }));
    await expect(salvarPreferenciasNotificacao(7, novas)).resolves.toEqual({ ok: false, mensagem: 'Não foi possível salvar: permissão negada' });
  });

  test('[AUT-129] mensagem na conversa antes do aluguel avisa a outra pessoa, sem repetir a primeira pergunta', () => {
    const conversa = { idlocador: 1, idinteressado: 2 };
    // A primeira pergunta do interessado já chega ao anunciante pelo sino
    expect(deveAvisarMensagemConversa({ eu: 1, remetente: 2, conversa, primeiraDoRemetente: true })).toBe(false);
    // As seguintes avisam o anunciante
    expect(deveAvisarMensagemConversa({ eu: 1, remetente: 2, conversa, primeiraDoRemetente: false })).toBe(true);
    // A resposta do anunciante avisa o interessado, inclusive a primeira
    expect(deveAvisarMensagemConversa({ eu: 2, remetente: 1, conversa, primeiraDoRemetente: true })).toBe(true);
    // Quem mandou não é avisado, e quem não participa também não
    expect(deveAvisarMensagemConversa({ eu: 2, remetente: 2, conversa, primeiraDoRemetente: false })).toBe(false);
    expect(deveAvisarMensagemConversa({ eu: 3, remetente: 2, conversa, primeiraDoRemetente: false })).toBe(false);
  });

  describe('aviso do navegador', () => {
    const NotificationOriginal = (window as any).Notification;
    let criados: Array<{ titulo: string; opcoes: any }>;
    let visibilidade: DocumentVisibilityState;

    const instalarNotification = (permissao: NotificationPermission, resposta: NotificationPermission = permissao) => {
      criados = [];
      const Falso: any = function (this: any, titulo: string, opcoes: any) {
        criados.push({ titulo, opcoes });
        this.close = jest.fn();
      };
      Falso.permission = permissao;
      Falso.requestPermission = jest.fn(async () => {
        Falso.permission = resposta;
        return resposta;
      });
      (window as any).Notification = Falso;
      return Falso;
    };

    beforeEach(() => {
      visibilidade = 'hidden';
      jest.spyOn(document, 'visibilityState', 'get').mockImplementation(() => visibilidade);
    });

    afterEach(() => {
      if (NotificationOriginal === undefined) delete (window as any).Notification;
      else (window as any).Notification = NotificationOriginal;
      jest.restoreAllMocks();
    });

    test('[AUT-130] no app Android e em navegador sem suporte não há aviso do sistema', async () => {
      delete (window as any).Notification;
      expect(suporteNavegador()).toBe('sem-suporte');
      await expect(ligarNavegador()).resolves.toBe('sem-suporte');

      instalarNotification('granted');
      (isNativeApp as jest.Mock).mockReturnValue(true);
      expect(suporteNavegador()).toBe('app');
      expect(navegadorLigado()).toBe(false);
    });

    test('[AUT-131] pede a permissão, liga neste aparelho e só avisa com o site fora de vista', async () => {
      const Falso = instalarNotification('default', 'granted');
      expect(suporteNavegador()).toBe('ok');
      expect(navegadorLigado()).toBe(false);

      await expect(ligarNavegador()).resolves.toBe('ligado');
      expect(Falso.requestPermission).toHaveBeenCalledTimes(1);
      expect(navegadorLigado()).toBe(true);

      // Em outra aba: aviso do sistema
      await expect(mostrarNotificacaoNavegador('Mensagem de Ana', 'Oi!')).resolves.toBe(true);
      expect(criados).toEqual([{ titulo: 'Mensagem de Ana', opcoes: expect.objectContaining({ body: 'Oi!' }) }]);

      // Com o AlugApp à vista, o pop-up do app basta
      visibilidade = 'visible';
      await expect(mostrarNotificacaoNavegador('Outra')).resolves.toBe(false);
      expect(criados).toHaveLength(1);

      desligarNavegador();
      expect(navegadorLigado()).toBe(false);
      visibilidade = 'hidden';
      await expect(mostrarNotificacaoNavegador('Depois de desligar')).resolves.toBe(false);
    });

    test('[AUT-132] permissão negada pelo navegador não liga o aviso', async () => {
      instalarNotification('default', 'denied');
      await expect(ligarNavegador()).resolves.toBe('negado');
      expect(navegadorLigado()).toBe(false);
      await expect(mostrarNotificacaoNavegador('Nada')).resolves.toBe(false);
      expect(criados).toHaveLength(0);
    });
  });
});
