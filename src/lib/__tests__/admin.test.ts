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
  banUser,
  demoteAdmin,
  isAdmin,
  isUserBanned,
  listarAdminsServidor,
  listarLogsAuditoriaAdmin,
  promoteToAdmin,
  resolverAlertaMp,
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
    expect(logs[0]).toMatchObject({
      id: '1',
      admin_email: 'adm@alugapp.com',
      action: 'promote_admin',
      target: 'Novo Admin (novo@alugapp.com)',
    });
  });
});
