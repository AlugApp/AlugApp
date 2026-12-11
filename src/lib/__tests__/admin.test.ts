jest.mock('../supabaseClient', () => ({
  supabase: {
    from: jest.fn(),
    rpc: jest.fn(),
    functions: {
      invoke: jest.fn(),
    },
  },
}));

import { supabase } from '../supabaseClient';
import {
  agruparDenunciasPorAvaliacao,
  atualizarTarifaPagamento,
  banUser,
  decidirDenunciaAvaliacao,
  definirSugereVideo,
  deleteUserAccount,
  demoteAdmin,
  forceDeleteItem,
  isAdmin,
  isUserBanned,
  lerRascunhoTarifa,
  listarAdminsServidor,
  listarCategoriasVideo,
  listarDenunciasAbertas,
  listarLogsAuditoriaAdmin,
  listarTarifasPagamento,
  mudancasTarifa,
  promoteToAdmin,
  removerRestricao,
  resolverAlertaMp,
  sincronizarTarifasMercadoPago,
  unbanUser,
  updateItemPricing,
} from '../admin';

// RF032 — RBAC / RF034 — banimento com proteção de admins / RF037, RNF009 — trilha de auditoria no servidor
describe('Módulo administrativo Zero Trust (RF032, RF034, RF037)', () => {
  const ORIGINAL_ADMINS = process.env.REACT_APP_ADMIN_EMAILS;

  beforeEach(() => {
    localStorage.clear();
    jest.clearAllMocks();

    const auditChain: any = {
      select: jest.fn(),
      order: jest.fn(),
      limit: jest.fn().mockResolvedValue({
        data: [
          {
            id: 1,
            criado_em: '2026-11-26T03:00:00.000Z',
            admin_email: 'adm@alugapp.com',
            acao: 'promote_admin',
            alvo: 'Novo Admin (novo@alugapp.com)',
            detalhes: 'Promoção validada no servidor',
          },
        ],
        error: null,
      }),
    };
    auditChain.select.mockReturnValue(auditChain);
    auditChain.order.mockReturnValue(auditChain);

    (supabase.from as jest.Mock).mockReturnValue(auditChain);
    (supabase.rpc as jest.Mock).mockResolvedValue({ data: true, error: null });
    (supabase.functions.invoke as jest.Mock).mockResolvedValue({
      data: { success: true, message: 'Operação concluída no servidor.' },
      error: null,
    });

    process.env.REACT_APP_ADMIN_EMAILS = 'admin.teste@alugapp.com';
  });

  afterAll(() => {
    process.env.REACT_APP_ADMIN_EMAILS = ORIGINAL_ADMINS;
  });

  test('[AUT-024] isAdmin reconhece papel admin nos metadados e no perfil e rejeita user_metadata', () => {
    expect(isAdmin({ email: 'x@y.com', app_metadata: { role: 'admin' } } as any, null)).toBe(true);
    expect(isAdmin({ email: 'x@y.com', user_metadata: { role: 'admin' } } as any, null)).toBe(false);
    expect(isAdmin(null, { email: 'x@y.com', role: 'admin' } as any)).toBe(true);
    expect(isAdmin(null, null)).toBe(false);
  });

  test('[AUT-025] isAdmin aceita e-mail autorizado ignorando caixa e espaços, e nega usuário comum', () => {
    expect(isAdmin({ email: '  Admin.Teste@AlugApp.com ' } as any, null)).toBe(true);
    expect(isAdmin({ email: 'usuario.comum@gmail.com' } as any, null)).toBe(false);
  });

  test('[AUT-026] promoteToAdmin e demoteAdmin validam senha via Edge Function no servidor e ignoram localStorage', async () => {
    localStorage.setItem('alugapp_promoted_admins', JSON.stringify(['invasor@gmail.com']));
    expect(isAdmin({ email: 'invasor@gmail.com' } as any, null)).toBe(false);

    const semSenha = await promoteToAdmin({
      email: 'novo.admin@alugapp.com',
      fullName: 'Novo Admin',
      senhaAdmin: '   ',
    });
    expect(semSenha.success).toBe(false);
    expect(supabase.functions.invoke).not.toHaveBeenCalled();

    const res = await promoteToAdmin({
      email: 'Novo.Admin@AlugApp.com',
      fullName: 'Novo Admin',
      senhaAdmin: 'segredo-mestre',
    });
    expect(res.success).toBe(true);
    expect(supabase.functions.invoke).toHaveBeenCalledWith('admin-promover-usuario', {
      body: {
        email: 'novo.admin@alugapp.com',
        acao: 'promover',
        senhaAdmin: 'segredo-mestre',
      },
    });

    const revRes = await demoteAdmin({
      email: 'Novo.Admin@AlugApp.com',
      fullName: 'Novo Admin',
      senhaAdmin: 'segredo-mestre',
    });
    expect(revRes.success).toBe(true);
    expect(supabase.functions.invoke).toHaveBeenCalledWith('admin-promover-usuario', {
      body: {
        email: 'novo.admin@alugapp.com',
        acao: 'revogar',
        senhaAdmin: 'segredo-mestre',
      },
    });
  });

  test('[AUT-027] banUser/unbanUser chamam RPC SECURITY DEFINER no banco e bloqueiam admins', async () => {
    const r = await banUser({ id: 42, email: 'Locatario@Teste.com', fullName: 'Locatário Teste' });
    expect(r.success).toBe(true);
    expect(supabase.rpc).toHaveBeenCalledWith('admin_definir_banimento', {
      p_iduser: 42,
      p_banido: true,
    });
    expect(localStorage.getItem('alugapp_banned_identifiers')).toBeNull();
    expect(isUserBanned('locatario@teste.com')).toBe(false);
    expect(isUserBanned({ is_banned: true })).toBe(true);

    const adm = await banUser({ id: 1, email: 'admin.teste@alugapp.com' });
    expect(adm.success).toBe(false);

    const unbanRes = await unbanUser({ id: 42, email: 'locatario@teste.com' });
    expect(unbanRes.success).toBe(true);
    expect(supabase.rpc).toHaveBeenCalledWith('admin_definir_banimento', {
      p_iduser: 42,
      p_banido: false,
    });
    expect(isUserBanned({ is_banned: false })).toBe(false);
  });

  test('[AUT-028] listarAdminsServidor, updateItemPricing, resolverAlertaMp e auditoria consultam o servidor', async () => {
    (supabase.rpc as jest.Mock).mockResolvedValueOnce({
      data: [{ email: ' Admin1@AlugApp.com ' }, { email: 'admin2@alugapp.com' }],
      error: null,
    });

    const admins = await listarAdminsServidor();
    expect(supabase.rpc).toHaveBeenCalledWith('admin_listar_admins');
    expect(admins).toEqual(['admin1@alugapp.com', 'admin2@alugapp.com']);

    const priceRes = await updateItemPricing(99, {
      diario: 50,
      semana: 300,
      mensal: 1100,
      desconto_percentual: 15,
    });
    expect(priceRes.success).toBe(true);
    expect(supabase.rpc).toHaveBeenCalledWith('admin_atualizar_precos_item', {
      p_iditem: 99,
      p_diario: 50,
      p_semana: 300,
      p_mensal: 1100,
      p_desconto_percentual: 15,
    });

    const alertRes = await resolverAlertaMp(7);
    expect(alertRes.success).toBe(true);
    expect(supabase.rpc).toHaveBeenCalledWith('admin_resolver_alerta_mp', { p_id: 7 });

    const logs = await listarLogsAuditoriaAdmin();
    expect(supabase.from).toHaveBeenCalledWith('admin_audit_logs');
    expect(logs).toHaveLength(1);
    expect(logs?.[0]).toMatchObject({
      id: '1',
      admin_email: 'adm@alugapp.com',
      action: 'promote_admin',
      target: 'Novo Admin (novo@alugapp.com)',
    });
  });

  test('lista, atualiza via RPC auditada e sincroniza tarifas do Mercado Pago', async () => {
    const order = jest.fn().mockResolvedValue({
      data: [
        {
          id: 1,
          gateway: 'mercadopago',
          metodo: 'pix',
          rotulo: 'Pix',
          aliquota_plataforma_bps: 1000,
          aliquota_gateway_bps: 99,
          tarifa_fixa_centavos: 0,
          ativo: true,
          ordem: 1,
          sincronizado_em: null,
          atualizado_em: '2026-12-06T20:00:00Z',
        },
      ],
      error: null,
    });
    const select = jest.fn(() => ({ order }));
    (supabase.from as jest.Mock).mockReturnValue({ select });
    (supabase.rpc as jest.Mock).mockResolvedValue({
      data: { id: 1, aliquota_gateway_bps: 105 },
      error: null,
    });
    (supabase.functions.invoke as jest.Mock).mockResolvedValue({
      data: { ok: true, divergencias_detectadas: [] },
      error: null,
    });

    const tarifas = await listarTarifasPagamento();
    expect(supabase.from).toHaveBeenCalledWith('config_tarifas_pagamento');
    expect(tarifas).toHaveLength(1);
    expect(tarifas?.[0]).toMatchObject({ metodo: 'pix', aliquota_gateway_bps: 99, aliquota_plataforma_bps: 1000 });

    const upd = await atualizarTarifaPagamento({
      id: 1,
      aliquotaGatewayBps: 105,
      aliquotaPlataformaBps: 1000,
      tarifaFixaCentavos: 0,
      ativo: true,
    });
    expect(upd.success).toBe(true);
    expect(supabase.rpc).toHaveBeenCalledWith('admin_atualizar_tarifa_pagamento', {
      p_id: 1,
      p_aliquota_gateway_bps: 105,
      p_tarifa_fixa_centavos: 0,
      p_ativo: true,
      p_aliquota_plataforma_bps: 1000,
    });

    const sync = await sincronizarTarifasMercadoPago();
    expect(sync.success).toBe(true);
    expect(supabase.functions.invoke).toHaveBeenCalledWith('mp-sync-tarifas', {
      method: 'POST',
      body: {},
    });
  });
});

// RF048 — Anúncio protegido: categorias que sugerem vídeo
describe('Categorias que sugerem vídeo (RF048)', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    (supabase.rpc as jest.Mock).mockResolvedValue({ data: null, error: null });
  });

  test('[AUT-156] definirSugereVideo chama a RPC admin_definir_sugere_video', async () => {
    const res = await definirSugereVideo(3, true);
    expect(res).toEqual({ ok: true });
    expect(supabase.rpc).toHaveBeenCalledWith('admin_definir_sugere_video', { p_idcategoria: 3, p_sugere: true });

    (supabase.rpc as jest.Mock).mockResolvedValue({ data: null, error: { message: 'Acesso restrito a administradores' } });
    const falha = await definirSugereVideo(3, false);
    expect(falha.ok).toBe(false);
    expect(falha.erro).toBeTruthy();
  });
});

// RF049 — Contrato: a exclusão pelo Admin guarda os registros do aluguel
describe('Exclusão pelo Admin com contrato guardado (RF049)', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  test('[AUT-164] excluir usuário com contrato informa que a conta foi anonimizada', async () => {
    (supabase.rpc as jest.Mock).mockResolvedValueOnce({ data: 'anonimizado', error: null });
    const anonimizada = await deleteUserAccount({ id: 5, email: 'x@y.com', fullName: 'Ana' });
    expect(anonimizada).toEqual({
      success: true,
      message: 'Conta de Ana anonimizada: há contratos guardados por 5 anos depois do fim do aluguel.',
    });
    expect(supabase.rpc).toHaveBeenCalledWith('admin_delete_user', { p_iduser: 5 });

    (supabase.rpc as jest.Mock).mockResolvedValueOnce({ data: 'excluido', error: null });
    const excluida = await deleteUserAccount({ id: 5, email: 'x@y.com', fullName: 'Ana' });
    expect(excluida).toEqual({ success: true, message: 'Conta de Ana excluída definitivamente.' });

    (supabase.rpc as jest.Mock).mockResolvedValueOnce({ data: 'excluido_logico', error: null });
    const retirado = await forceDeleteItem(9);
    expect(retirado).toEqual({
      success: true,
      message: 'Anúncio retirado do ar; o histórico com contrato foi mantido.',
    });
    expect(supabase.rpc).toHaveBeenCalledWith('admin_delete_item', { p_iditem: 9 });

    (supabase.rpc as jest.Mock).mockResolvedValueOnce({ data: 'excluido', error: null });
    const removido = await forceDeleteItem(9);
    expect(removido).toEqual({ success: true, message: 'Anúncio removido com sucesso pela moderação.' });

    // Servidor ainda sem 20261218 devolve true: mensagens de antes.
    (supabase.rpc as jest.Mock).mockResolvedValueOnce({ data: true, error: null });
    expect(await deleteUserAccount({ id: 5, email: 'x@y.com', fullName: 'Ana' })).toEqual({
      success: true,
      message: 'Conta de Ana excluída definitivamente.',
    });
    (supabase.rpc as jest.Mock).mockResolvedValueOnce({ data: true, error: null });
    expect(await forceDeleteItem(9)).toEqual({
      success: true,
      message: 'Anúncio removido com sucesso pela moderação.',
    });
  });
});

// RF055 — Denúncia de avaliação: decisão do Admin
describe('Denúncias de avaliação no Admin (RF055)', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    (supabase.rpc as jest.Mock).mockResolvedValue({ data: null, error: null });
  });

  test('[AUT-240] decidirDenunciaAvaliacao exige motivo e chama a RPC', async () => {
    expect(await decidirDenunciaAvaliacao(4, 'remover', '   ')).toEqual({
      success: false,
      message: 'Informe o motivo.',
    });
    expect(supabase.rpc).not.toHaveBeenCalled();

    const removida = await decidirDenunciaAvaliacao(4, 'remover', 'ofensiva');
    expect(removida.success).toBe(true);
    expect(supabase.rpc).toHaveBeenCalledWith('admin_decidir_denuncia_avaliacao', {
      p_iddenuncia: 4,
      p_decisao: 'remover',
      p_motivo: 'ofensiva',
    });

    const mantida = await decidirDenunciaAvaliacao(5, 'manter', ' Crítica ao aluguel ');
    expect(mantida.success).toBe(true);
    expect(supabase.rpc).toHaveBeenLastCalledWith('admin_decidir_denuncia_avaliacao', {
      p_iddenuncia: 5,
      p_decisao: 'manter',
      p_motivo: 'Crítica ao aluguel',
    });

    (supabase.rpc as jest.Mock).mockResolvedValueOnce({
      data: null,
      error: { message: 'Esta denúncia já foi analisada.' },
    });
    expect(await decidirDenunciaAvaliacao(4, 'manter', 'repetida')).toEqual({
      success: false,
      message: 'Esta denúncia já foi analisada.',
    });
  });

  test('[AUT-241] agruparDenunciasPorAvaliacao soma por avaliação e ignora as sem avaliação', () => {
    const grupos = agruparDenunciasPorAvaliacao([
      { id: 1, idavaliacao: 8, motivo: 'ofensiva', detalhe: null, criada_em: '2026-12-08T10:00:00Z' },
      { id: 2, idavaliacao: 8, motivo: 'falsa', detalhe: 'Nunca aconteceu', criada_em: '2026-12-08T11:00:00Z' },
      { id: 3, idavaliacao: null, motivo: 'outro', detalhe: 'Avaliação já apagada', criada_em: '2026-12-08T12:00:00Z' },
    ]);
    expect(grupos).toEqual(new Map([[8, { total: 2, motivos: ['ofensiva', 'falsa'], ids: [1, 2] }]]));
  });

  test('[AUT-244] listarDenunciasAbertas devolve null quando a leitura falha (a tela avisa) e a lista quando dá certo', async () => {
    const consulta = (resposta: any) => {
      const c: any = {};
      ['select', 'eq'].forEach((m) => { c[m] = jest.fn(() => c); });
      c.order = jest.fn(() => Promise.resolve(resposta));
      return c;
    };

    (supabase.from as jest.Mock).mockReturnValueOnce(consulta({ data: null, error: { message: 'permission denied' } }));
    expect(await listarDenunciasAbertas()).toBeNull();

    (supabase.from as jest.Mock).mockReturnValueOnce(consulta({
      data: [{ id: '3', idavaliacao: '8', motivo: 'falsa', detalhe: null, criada_em: '2026-12-08T10:00:00Z' }],
      error: null,
    }));
    expect(await listarDenunciasAbertas()).toEqual([
      { id: 3, idavaliacao: 8, motivo: 'falsa', detalhe: null, criada_em: '2026-12-08T10:00:00Z' },
    ]);
    expect(supabase.from).toHaveBeenLastCalledWith('avaliacao_denuncia');
  });

  test('[AUT-294] leituras do painel devolvem null quando falham (a tela avisa) em vez de lista vazia', async () => {
    const falha = { data: null, error: { message: 'Failed to fetch' } };
    const consulta = (resposta: any) => {
      const c: any = {};
      ['select', 'eq', 'order'].forEach((m) => { c[m] = jest.fn(() => c); });
      c.limit = jest.fn(() => Promise.resolve(resposta));
      c.then = (ok: any, ko: any) => Promise.resolve(resposta).then(ok, ko);
      return c;
    };

    // Sem a lista de admins, o painel mostraria admins como usuários comuns.
    (supabase.rpc as jest.Mock).mockResolvedValueOnce(falha);
    expect(await listarAdminsServidor()).toBeNull();
    (supabase.rpc as jest.Mock).mockResolvedValueOnce({
      data: null,
      error: { code: 'PGRST202', message: 'Could not find the function' },
    });
    expect(await listarAdminsServidor()).toBeNull();
    (supabase.rpc as jest.Mock).mockRejectedValueOnce(new Error('rede'));
    expect(await listarAdminsServidor()).toBeNull();

    (supabase.from as jest.Mock).mockReturnValue(consulta(falha));
    expect(await listarLogsAuditoriaAdmin()).toBeNull();
    expect(await listarTarifasPagamento()).toBeNull();
    expect(await listarCategoriasVideo()).toBeNull();

    // Leitura que deu certo e veio vazia continua sendo lista vazia.
    (supabase.from as jest.Mock).mockReturnValue(consulta({ data: [], error: null }));
    expect(await listarLogsAuditoriaAdmin()).toEqual([]);
    expect(await listarTarifasPagamento()).toEqual([]);
    expect(await listarCategoriasVideo()).toEqual([]);
  });
});

// RF052 — Restrição da conta por acordo descumprido
describe('Remoção da restrição pelo Admin (RF052)', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    (supabase.rpc as jest.Mock).mockResolvedValue({ data: null, error: null });
  });

  test('[AUT-213] removerRestricao exige motivo', async () => {
    expect(await removerRestricao(3, '   ')).toEqual({ success: false, message: 'Informe o motivo.' });
    expect(supabase.rpc).not.toHaveBeenCalled();

    const removida = await removerRestricao(3, ' quitado por fora ');
    expect(removida.success).toBe(true);
    expect(supabase.rpc).toHaveBeenCalledWith('admin_remover_restricao', {
      p_idusuario: 3,
      p_motivo: 'quitado por fora',
    });

    (supabase.rpc as jest.Mock).mockResolvedValueOnce({
      data: null,
      error: { message: 'Esta conta não está restrita.' },
    });
    expect(await removerRestricao(3, 'quitado por fora')).toEqual({
      success: false,
      message: 'Esta conta não está restrita.',
    });
  });
});

// Varredura do front-end: campo apagado para redigitar zerava a taxa do AlugApp.
describe('Tarifas editadas pelo Admin', () => {
  const rascunho = (campos: Partial<{ gatewayPct: string; plataformaPct: string; fixaReais: string }>) => ({
    gatewayPct: '4.99',
    plataformaPct: '10.00',
    fixaReais: '0.49',
    ativo: true,
    ...campos,
  });

  test('[AUT-260] campo vazio, negativo, com 3 casas ou acima do limite do servidor não é salvo', () => {
    expect(lerRascunhoTarifa(rascunho({}))).toEqual({
      ok: true,
      tarifa: { gatewayBps: 499, plataformaBps: 1000, fixaCentavos: 49 },
    });
    expect(lerRascunhoTarifa(rascunho({ gatewayPct: '4,99', plataformaPct: ' 0 ' }))).toEqual({
      ok: true,
      tarifa: { gatewayBps: 499, plataformaBps: 0, fixaCentavos: 49 },
    });

    expect(lerRascunhoTarifa(rascunho({ plataformaPct: '' }))).toMatchObject({ ok: false, erro: expect.stringMatching(/^AlugApp/) });
    expect(lerRascunhoTarifa(rascunho({ gatewayPct: '' }))).toMatchObject({ ok: false, erro: expect.stringMatching(/^Mercado Pago/) });
    expect(lerRascunhoTarifa(rascunho({ fixaReais: '' }))).toMatchObject({ ok: false, erro: expect.stringMatching(/^Fixa/) });
    expect(lerRascunhoTarifa(rascunho({ plataformaPct: '-1' })).ok).toBe(false);
    expect(lerRascunhoTarifa(rascunho({ plataformaPct: '9.999' })).ok).toBe(false);
    expect(lerRascunhoTarifa(rascunho({ plataformaPct: '1e2' })).ok).toBe(false);
    expect(lerRascunhoTarifa(rascunho({ plataformaPct: '50.01' })).ok).toBe(false);
    expect(lerRascunhoTarifa(rascunho({ gatewayPct: '30.01' })).ok).toBe(false);
    expect(lerRascunhoTarifa(rascunho({ fixaReais: '500.01' })).ok).toBe(false);
    expect(lerRascunhoTarifa(rascunho({ plataformaPct: '50', gatewayPct: '30', fixaReais: '500' })).ok).toBe(true);
  });

  test('[AUT-260] a confirmação lista só o que muda, com o valor antigo e o novo', () => {
    const atual = { aliquota_gateway_bps: 499, aliquota_plataforma_bps: 1000, tarifa_fixa_centavos: 49, ativo: true };

    expect(mudancasTarifa(atual, { gatewayBps: 499, plataformaBps: 1000, fixaCentavos: 49, ativo: true })).toEqual([]);
    expect(mudancasTarifa(atual, { gatewayBps: 499, plataformaBps: 0, fixaCentavos: 49, ativo: true })).toEqual([
      'AlugApp: 10% → 0%',
    ]);
    expect(mudancasTarifa(atual, { gatewayBps: 399, plataformaBps: 1000, fixaCentavos: 100, ativo: false })).toEqual([
      'Mercado Pago: 4,99% → 3,99%',
      'Fixa: R$ 0,49 → R$ 1,00',
      'Deixa de ser oferecida no pagamento',
    ]);
  });
});
