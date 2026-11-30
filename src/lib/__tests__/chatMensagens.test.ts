import {
  agruparMensagensPorDia,
  formatarDataHoraCompleta,
  formatarDataHoraEnvio,
  formatarRotuloDiaChat,
  MensagemChatItem,
  ordenarMensagensCronologicamente,
} from '../chatMensagens';

describe('Helpers de hierarquia e horários do chat', () => {
  test('[AUT-052] ordenarMensagensCronologicamente ordena por timestamp ascendente, desempata por id e deduplica', () => {
    const entrada: MensagemChatItem[] = [
      {
        idmensagem: 12,
        idsolicitacao: 50,
        idremetente: 2,
        conteudo: 'Segunda no mesmo segundo',
        criado_em: '2026-11-25T15:00:00.000-03:00',
      },
      {
        idmensagem: 9,
        idsolicitacao: 50,
        idremetente: 1,
        conteudo: 'Mais antiga',
        criado_em: '2026-11-25T14:50:00.000-03:00',
      },
      {
        idmensagem: 10,
        idsolicitacao: 50,
        idremetente: 1,
        conteudo: 'Primeira no mesmo segundo',
        criado_em: '2026-11-25T15:00:00.000-03:00',
      },
      {
        idmensagem: 9,
        idsolicitacao: 50,
        idremetente: 1,
        conteudo: 'Mais antiga (duplicada)',
        criado_em: '2026-11-25T14:50:00.000-03:00',
      },
    ];

    const ordenadas = ordenarMensagensCronologicamente(entrada);
    expect(ordenadas.map((m) => m.idmensagem)).toEqual([9, 10, 12]);
  });

  test('[AUT-053] agruparMensagensPorDia organiza mensagens em grupos diários hierárquicos', () => {
    const agora = new Date(2026, 10, 25, 22, 30, 0);
    const msgs: MensagemChatItem[] = [
      {
        idmensagem: 3,
        idsolicitacao: 58,
        idremetente: 1,
        conteudo: 'Hoje noite',
        criado_em: new Date(2026, 10, 25, 22, 16, 0).toISOString(),
      },
      {
        idmensagem: 1,
        idsolicitacao: 57,
        idremetente: 2,
        conteudo: 'Antiga',
        criado_em: new Date(2026, 10, 20, 10, 5, 0).toISOString(),
      },
      {
        idmensagem: 2,
        idsolicitacao: 57,
        idremetente: 1,
        conteudo: 'Ontem tarde',
        criado_em: new Date(2026, 10, 24, 18, 40, 0).toISOString(),
      },
    ];

    const grupos = agruparMensagensPorDia(msgs, agora);
    expect(grupos).toHaveLength(3);
    expect(grupos.map((g) => g.diaLabel)).toEqual([
      '20 de novembro de 2026',
      'Ontem',
      'Hoje',
    ]);
    expect(grupos.flatMap((g) => g.mensagens.map((m) => m.idmensagem))).toEqual([1, 2, 3]);
  });

  test('[AUT-054] formatadores exibem dia e horário exatos do envio', () => {
    const agora = new Date(2026, 10, 25, 23, 0, 0);
    const hojeIso = new Date(2026, 10, 25, 22, 16, 4).toISOString();
    const ontemIso = new Date(2026, 10, 24, 9, 5, 0).toISOString();
    const antigaIso = new Date(2026, 10, 10, 14, 30, 0).toISOString();

    expect(formatarRotuloDiaChat(hojeIso, agora)).toBe('Hoje');
    expect(formatarDataHoraEnvio(hojeIso, agora)).toBe('Hoje às 22:16');
    expect(formatarDataHoraEnvio(ontemIso, agora)).toBe('Ontem às 09:05');
    expect(formatarDataHoraEnvio(antigaIso, agora)).toBe('10/11/2026 às 14:30');
    expect(formatarDataHoraCompleta(hojeIso)).toBe('25/11/2026 às 22:16:04');
  });

  test('[AUT-055] ordena e agrupa mensagens de moderação sem idsolicitacao', () => {
    const agora = new Date(2026, 10, 26, 12, 0, 0);
    const msgsMod: MensagemChatItem[] = [
      {
        idmensagem: 20,
        idremetente: 1,
        conteudo: 'Segunda mensagem',
        criado_em: new Date(2026, 10, 26, 10, 15, 0).toISOString(),
      },
      {
        idmensagem: 19,
        idremetente: 2,
        conteudo: 'Primeira mensagem',
        criado_em: new Date(2026, 10, 26, 10, 0, 0).toISOString(),
      },
    ];

    const grupos = agruparMensagensPorDia(msgsMod, agora);
    expect(grupos).toHaveLength(1);
    expect(grupos[0].diaLabel).toBe('Hoje');
    expect(grupos[0].mensagens.map((m) => m.idmensagem)).toEqual([19, 20]);
  });
});
