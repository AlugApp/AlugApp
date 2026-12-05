import { supabase } from '../supabaseClient';
import {
  MENSAGEM_NAO_APAGA_COM_ALUGUEL, apagarConversa, carregarPreferencias, conversaSilenciada, conversaVisivel,
  conversasDepoisDeApagar, mensagensDepoisDeApagar, silenciarConversa, solicitacoesDepoisDeApagar, temAluguelEmAberto,
} from '../conversaPreferencia';

jest.mock('../supabaseClient', () => ({
  supabase: { from: jest.fn() },
}));

const montarConsulta = (resultado: any) => {
  const consulta: any = {};
  ['select', 'upsert', 'eq', 'single', 'maybeSingle'].forEach((m) => {
    consulta[m] = jest.fn(() => consulta);
  });
  consulta.then = (ok: any, erro: any) => Promise.resolve(resultado).then(ok, erro);
  return consulta;
};

const linha = { idoutro: 5, oculta: true, apagada_em: '2026-12-05T12:00:00Z', ultima_solicitacao: 40, ultima_conversa: 7, silenciada: false };

// RF044 — Apagar e silenciar conversa no Chat (issue #199)
describe('Apagar e silenciar conversa (#199)', () => {
  beforeEach(() => jest.clearAllMocks());

  test('[AUT-119] conversa apagada some da lista e não apaga com pedido pendente ou aluguel em andamento', () => {
    expect(conversaVisivel(undefined)).toBe(true);
    expect(conversaVisivel({ oculta: false })).toBe(true);
    expect(conversaVisivel({ oculta: true })).toBe(false);

    expect(temAluguelEmAberto([{ status: 'concluido' }, { status: 'rejeitado' }, { status: 'cancelado' }])).toBe(false);
    expect(temAluguelEmAberto([{ status: 'concluido' }, { status: 'pendente' }])).toBe(true);
    expect(temAluguelEmAberto([{ status: 'em_andamento' }])).toBe(true);
    expect(temAluguelEmAberto([])).toBe(false);
  });

  test('[AUT-120] quando a conversa volta, aparece só o que veio depois de apagar', () => {
    const mensagens = [
      { idmensagem: 1, criado_em: '2026-12-01T10:00:00Z' },
      { idmensagem: 2, criado_em: '2026-12-05T12:00:00Z' },
      { idmensagem: 3, criado_em: '2026-12-06T09:00:00Z' },
    ];
    expect(mensagensDepoisDeApagar(mensagens, linha).map((m) => m.idmensagem)).toEqual([3]);
    expect(mensagensDepoisDeApagar(mensagens, null)).toHaveLength(3);

    expect(solicitacoesDepoisDeApagar([{ idsolicitacao: 40 }, { idsolicitacao: 41 }], linha)).toEqual([{ idsolicitacao: 41 }]);
    expect(solicitacoesDepoisDeApagar([{ idsolicitacao: 40 }], { ultima_solicitacao: null })).toHaveLength(1);

    // A conversa antes do aluguel que ainda está aberta continua, porque pode receber mensagem nova.
    const conversas = [
      { idconversa: 6, encerrada_em: '2026-11-30T00:00:00Z' },
      { idconversa: 7, encerrada_em: null },
      { idconversa: 8, encerrada_em: null },
    ];
    expect(conversasDepoisDeApagar(conversas, linha).map((c) => c.idconversa)).toEqual([7, 8]);
  });

  test('[AUT-121] apagar e silenciar gravam só a preferência de quem pediu, sem apagar mensagens', async () => {
    const consulta = montarConsulta({ data: linha, error: null });
    (supabase.from as jest.Mock).mockReturnValue(consulta);

    await expect(apagarConversa(2, 5)).resolves.toEqual({ ok: true, preferencia: linha });
    expect(supabase.from).toHaveBeenCalledWith('conversa_preferencia');
    expect(consulta.upsert).toHaveBeenCalledWith({ idusuario: 2, idoutro: 5, oculta: true }, { onConflict: 'idusuario,idoutro' });

    await silenciarConversa(2, 5, true);
    expect(consulta.upsert).toHaveBeenLastCalledWith({ idusuario: 2, idoutro: 5, silenciada: true }, { onConflict: 'idusuario,idoutro' });
    expect((supabase.from as jest.Mock).mock.calls.every(([t]) => t === 'conversa_preferencia')).toBe(true);

    // O banco recusa com aluguel em andamento (pedido feito depois de abrir a tela).
    (supabase.from as jest.Mock).mockReturnValue(montarConsulta({
      data: null,
      error: { message: 'Não dá para apagar a conversa enquanto houver um pedido pendente ou um aluguel em andamento com esta pessoa.' },
    }));
    await expect(apagarConversa(2, 5)).resolves.toEqual({ ok: false, mensagem: MENSAGEM_NAO_APAGA_COM_ALUGUEL });

    // Sem a migration, o Chat segue sem o menu.
    (supabase.from as jest.Mock).mockReturnValue(montarConsulta({ data: null, error: { code: '42P01', message: 'relation does not exist' } }));
    const semTabela = await carregarPreferencias(2);
    expect(semTabela.disponivel).toBe(false);

    (supabase.from as jest.Mock).mockReturnValue(montarConsulta({ data: { silenciada: true }, error: null }));
    await expect(conversaSilenciada(2, 5)).resolves.toBe(true);
  });
});
