-- =============================================================================
-- Dossiê da reclamação em PDF (RF053, Entrega 3)
--
-- A Edge Function dossie-gerar monta o PDF com o que estas funções devolvem e
-- registra o SHA-256 de cada PDF entregue. Só a service_role executa.
--
--   * dados_dossie_server(reclamação, usuário) -> jsonb
--       Só para as duas partes do aluguel, e só com a reclamação encerrada
--       sem acordo (sem_acordo) ou com o acordo não cumprido
--       (acordo_descumprido). Devolve:
--         partes          anexo de identificação MASCARADO
--                         (contrato_aluguel.anexo_identificacao, CPF
--                         ***.456.789-**), o hash dele e a data. Nunca o
--                         anexo completo cifrado nem o hash dele.
--         contrato        texto, hash, modelo e a data de cada aceite; do IP
--                         só se foi registrado (o IP não sai no dossiê).
--         linha_do_tempo  pedido, aceite do locador, pagamento aprovado,
--                         entrega, recebimento (confirmado ou automático),
--                         devolução informada, fim do aluguel (concluído ou
--                         automático) e, em cada reclamação do aluguel:
--                         abertura, pausa no Mercado Pago, devolução
--                         registrada, devolução que passou a valer,
--                         devolução contestada, acordo, pagamento por fora
--                         informado, confirmado ou negado, quitação e
--                         encerramento. Cada evento: quando, código do
--                         evento, papel de quem agiu e reclamação.
--         provas          só as registradas no servidor (as duas partes já
--                         as veem no app), com SHA-256, horários, carimbo e
--                         a data em que o arquivo foi apagado.
--         mensagens       Chat do aluguel (public.mensagem) até o
--                         encerramento desta reclamação.
--         propostas,      de todas as reclamações do aluguel (no máximo uma
--         reclamacoes     de cada lado).
--       Se o anexo de identificação ainda não existe (falha antiga na
--       geração), tenta gerá-lo antes com privado.gerar_anexo_contrato (a
--       mesma do pagamento aprovado). Se falhar, o dossiê sai sem ele e o log
--       do Postgres recebe o aviso de sempre ("Anexo de identificação do
--       aluguel N não gerado: ...").
--       Até 10 dossiês por pessoa e reclamação por hora (o PDF é montado na
--       Edge Function; o limite evita gerar sem parar).
--   * registrar_dossie_server(reclamação, usuário, hash) -> void
--       grava em dossie_gerado o SHA-256 (hex) do PDF entregue, com as
--       mesmas checagens.
--   * Índice de dossie_gerado por reclamação, pessoa e hora (para o limite).
--
-- Erros (a Edge Function traduz o código em HTTP):
--   P0002 'Reclamação não encontrada.'                                   404
--   42501 'Apenas as partes do aluguel podem gerar o dossiê.'            403
--   55000 'O dossiê só pode ser gerado quando a reclamação termina sem
--          acordo ou com o acordo não cumprido.'                         409
--   54000 'Você gerou muitos dossiês desta reclamação na última hora.
--          Tente de novo mais tarde.'                                    429
--   22023 'Impressão digital do dossiê inválida.'                        409
--
-- Depende de 20261217_contrato_aluguel.sql, 20261221_evidencias.sql e das
-- migrations da Entrega 3 (20261223 a 20261227: reclamacao,
-- reclamacao_proposta, dossie_gerado e os marcos do aluguel). Para com erro se
-- alguma faltar. Pode rodar mais de uma vez.
-- Desfazer: supabase/rollback/20261228_dossie_rollback.sql
-- =============================================================================
begin;

do $$
begin
  if to_regclass('public.contrato_aluguel') is null
     or to_regprocedure('privado.gerar_anexo_contrato(integer)') is null then
    raise exception 'Aplique antes 20261217_contrato_aluguel.sql';
  end if;
  if to_regclass('public.evidencia') is null then
    raise exception 'Aplique antes 20261221_evidencias.sql';
  end if;
  if to_regclass('public.reclamacao') is null
     or to_regclass('public.reclamacao_proposta') is null
     or to_regclass('public.dossie_gerado') is null
     or (
       select count(*) from information_schema.columns
       where table_schema = 'public'
         and (table_name, column_name) in (('solicitacao_aluguel', 'devolucao_informada_em'),
                                           ('reclamacao', 'devolucao_validada_em'))
     ) < 2 then
    raise exception 'Aplique antes as migrations da Entrega 3 (20261223 a 20261227)';
  end if;
end $$;

-- -----------------------------------------------------------------------------
-- 1. Índice para o limite de dossiês por hora
-- -----------------------------------------------------------------------------
create index if not exists dossie_gerado_reclamacao_usuario_idx
  on public.dossie_gerado (idreclamacao, idusuario, gerado_em);

-- -----------------------------------------------------------------------------
-- 2. Dados do dossiê
-- -----------------------------------------------------------------------------
create or replace function public.dados_dossie_server(p_idreclamacao bigint, p_idusuario bigint)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_rec           public.reclamacao;
  v_sol           record;
  v_papel         text;
  v_item          text;
  v_tem_contrato  boolean;
  v_versao        text;
  v_versao_numero integer;
  v_texto         text;
  v_hash          text;
  v_aceite_lt_em  timestamptz;
  v_aceite_lt_ip  boolean;
  v_aceite_ld_em  timestamptz;
  v_aceite_ld_ip  boolean;
  v_anexo         text;
  v_anexo_hash    text;
  v_anexo_em      timestamptz;
  v_pago_em       timestamptz;
  v_auto_receb    boolean;
  v_auto_concl    boolean;
  v_linha         jsonb;
  v_provas        jsonb;
  v_mensagens     jsonb;
  v_propostas     jsonb;
  v_reclamacoes   jsonb;
begin
  select r.* into v_rec
  from public.reclamacao r
  where r.idreclamacao = p_idreclamacao;
  if not found then
    raise exception 'Reclamação não encontrada.' using errcode = 'P0002';
  end if;

  select s.idsolicitacao, s.iditem, s.idlocador, s.idlocatario, s.status, s.encerrado_em,
         s.entrega_registrada_em, s.recebido_em, s.devolucao_informada_em
    into v_sol
  from public.solicitacao_aluguel s
  where s.idsolicitacao = v_rec.idsolicitacao;

  if p_idusuario is null
     or (p_idusuario is distinct from v_sol.idlocador and p_idusuario is distinct from v_sol.idlocatario) then
    raise exception 'Apenas as partes do aluguel podem gerar o dossiê.' using errcode = '42501';
  end if;
  v_papel := case when p_idusuario = v_sol.idlocador then 'locador' else 'locatario' end;

  if v_rec.status not in ('sem_acordo', 'acordo_descumprido') then
    raise exception 'O dossiê só pode ser gerado quando a reclamação termina sem acordo ou com o acordo não cumprido.'
      using errcode = '55000';
  end if;

  if (select count(*)
      from public.dossie_gerado d
      where d.idreclamacao = p_idreclamacao
        and d.idusuario = p_idusuario
        and d.gerado_em > now() - interval '1 hour') >= 10 then
    raise exception 'Você gerou muitos dossiês desta reclamação na última hora. Tente de novo mais tarde.'
      using errcode = '54000';
  end if;

  -- Anexo que faltou no pagamento: tenta de novo agora (nunca impede o dossiê).
  if exists (select 1 from public.contrato_aluguel c
             where c.idsolicitacao = v_sol.idsolicitacao
               and c.anexo_identificacao is null) then
    begin
      perform privado.gerar_anexo_contrato(v_sol.idsolicitacao);
    exception when others then
      raise warning 'Anexo de identificação do aluguel % não gerado: %', v_sol.idsolicitacao, sqlerrm;
    end;
  end if;

  -- Contrato: só as colunas que as partes já leem no app, mais "o IP foi
  -- registrado?". Nunca anexo_completo_cifrado, anexo_completo_hash_sha256 nem
  -- os IPs.
  select true, c.versao_modelo, c.versao_numero, c.texto, c.hash_sha256,
         c.aceite_locatario_em, c.aceite_locatario_ip is not null,
         c.aceite_locador_em, c.aceite_locador_ip is not null,
         c.anexo_identificacao, c.anexo_hash_sha256, c.anexo_gerado_em
    into v_tem_contrato, v_versao, v_versao_numero, v_texto, v_hash,
         v_aceite_lt_em, v_aceite_lt_ip, v_aceite_ld_em, v_aceite_ld_ip,
         v_anexo, v_anexo_hash, v_anexo_em
  from public.contrato_aluguel c
  where c.idsolicitacao = v_sol.idsolicitacao;
  v_tem_contrato := coalesce(v_tem_contrato, false);

  select i.nome into v_item
  from public.item i
  where i.iditem = v_sol.iditem;

  -- Hora do pagamento aprovado do aluguel (Pix, cartão ou saldo do Mercado
  -- Pago). Os avisos de mp_alertas (ex.: pix_pago_com_saldo) não entram no
  -- dossiê: são do AlugApp, não das partes.
  select p.pago_em into v_pago_em
  from public.transacao_aluguel t
  join public.pagamento p on p.mp_payment_id = t.mp_payment_id_aprovado
  where t.idsolicitacao = v_sol.idsolicitacao
    and p.pago_em is not null
  order by p.pago_em
  limit 1;

  -- Confirmações automáticas: os jobs da Entrega 3 avisam as partes com estes
  -- tipos de notificação (o app não apaga notificações).
  v_auto_receb := exists (select 1 from public.notificacoes_app n
                          where n.idsolicitacao = v_sol.idsolicitacao
                            and n.tipo = 'recebimento_confirmado_automatico');
  v_auto_concl := exists (select 1 from public.notificacoes_app n
                          where n.idsolicitacao = v_sol.idsolicitacao
                            and n.tipo = 'aluguel_concluido_automatico');

  -- Linha do tempo. "ordem" desempata eventos no mesmo instante.
  select coalesce(jsonb_agg(jsonb_build_object(
           'quando', e.quando,
           'evento', e.evento,
           'papel', e.papel,
           'idreclamacao', e.idreclamacao)
         order by e.quando, e.ordem, e.idreclamacao), '[]'::jsonb)
    into v_linha
  from (
    select v_aceite_lt_em as quando, 'pedido'::text as evento, 'locatario'::text as papel,
           null::bigint as idreclamacao, 1 as ordem
    union all
    select v_aceite_ld_em, 'aceite_locador', 'locador', null, 2
    union all
    select v_pago_em, 'pagamento_aprovado', null, null, 3
    union all
    select v_sol.entrega_registrada_em, 'entrega_registrada', 'locador', null, 4
    union all
    select v_sol.recebido_em,
           case when v_auto_receb then 'recebimento_confirmado_automatico' else 'recebimento_confirmado' end,
           case when v_auto_receb then null else 'locatario' end, null, 5
    union all
    select v_sol.devolucao_informada_em, 'devolucao_informada', 'locatario', null, 6
    union all
    select v_sol.encerrado_em,
           case
             when v_sol.status <> 'concluido' then 'aluguel_encerrado'
             when v_auto_concl then 'aluguel_concluido_automatico'
             else 'aluguel_concluido'
           end,
           null, null, 90
    union all
    select x.quando, x.evento, x.papel, r.idreclamacao, x.ordem
    from public.reclamacao r
    cross join lateral (
      select case r.aberta_por when 'locador' then 'locatario' else 'locador' end as pagador
    ) d
    cross join lateral (
      values
        (r.aberta_em,               'reclamacao_aberta',    r.aberta_por, 10),
        (r.pausada_em,              'reclamacao_pausada',   null,         11),
        (r.item_devolvido_em,       'devolucao_registrada', 'locatario',  12),
        -- gravada pelo job quando passam 48 h sem contestação
        (r.devolucao_validada_em,   'devolucao_valida',     null,         13),
        (r.devolucao_contestada_em, 'devolucao_contestada', 'locador',    14),
        (r.por_fora_oferecido_em,   'por_fora_oferecido',   d.pagador,    16),
        (r.recebido_confirmado_em,  'por_fora_confirmado',  r.aberta_por, 17),
        (r.recebimento_negado_em,   'por_fora_negado',      r.aberta_por, 18),
        (r.encerrada_em,            'reclamacao_encerrada', null,         19),
        (r.quitado_em,              'quitado',              d.pagador,    20)
    ) as x(quando, evento, papel, ordem)
    where r.idsolicitacao = v_sol.idsolicitacao
    union all
    -- Acordo: a proposta aceita, pela parte que não a fez.
    select p.respondida_em, 'acordo_formado',
           case p.autor when 'locador' then 'locatario' when 'locatario' then 'locador' end,
           p.idreclamacao, 15
    from public.reclamacao_proposta p
    join public.reclamacao r on r.idreclamacao = p.idreclamacao
    where r.idsolicitacao = v_sol.idsolicitacao
      and p.resposta = 'aceita'
  ) e
  where e.quando is not null;

  select coalesce(jsonb_agg(jsonb_build_object(
           'momento', e.momento,
           'tipo', e.tipo,
           'autor', case e.autor when v_sol.idlocador then 'locador'
                                 when v_sol.idlocatario then 'locatario'
                                 else 'outro' end,
           'autor_id', e.autor,
           'sha256', e.sha256,
           'desafio_emitido_em', e.desafio_emitido_em,
           'registrado_em', e.registrado_em,
           'tsa_em', e.tsa_em,
           'arquivo_apagado_em', e.arquivo_apagado_em,
           'idreclamacao', e.idreclamacao)
         order by e.registrado_em, e.id), '[]'::jsonb)
    into v_provas
  from public.evidencia e
  where e.idsolicitacao = v_sol.idsolicitacao
    and e.registrado_em is not null;

  select coalesce(jsonb_agg(jsonb_build_object(
           'quando', m.criado_em,
           'autor', case m.idremetente when v_sol.idlocador then 'locador'
                                       when v_sol.idlocatario then 'locatario'
                                       else 'outro' end,
           'autor_id', m.idremetente,
           'texto', m.conteudo)
         order by m.criado_em, m.idmensagem), '[]'::jsonb)
    into v_mensagens
  from public.mensagem m
  where m.idsolicitacao = v_sol.idsolicitacao
    and (v_rec.encerrada_em is null or m.criado_em <= v_rec.encerrada_em);

  select coalesce(jsonb_agg(jsonb_build_object(
           'idreclamacao', p.idreclamacao,
           'rodada', p.rodada,
           'autor', p.autor,
           'valor_centavos', p.valor_centavos,
           'mensagem', p.mensagem,
           'criada_em', p.criada_em,
           'prazo_em', p.prazo_em,
           'resposta', p.resposta,
           'respondida_em', p.respondida_em)
         order by p.criada_em, p.rodada), '[]'::jsonb)
    into v_propostas
  from public.reclamacao_proposta p
  join public.reclamacao r on r.idreclamacao = p.idreclamacao
  where r.idsolicitacao = v_sol.idsolicitacao;

  select coalesce(jsonb_agg(jsonb_build_object(
           'idreclamacao', r.idreclamacao,
           'aberta_por', r.aberta_por,
           'motivos', to_jsonb(r.motivos),
           'descricao', r.descricao,
           'teto_centavos', r.teto_centavos,
           'status', r.status,
           'valor_acordado_centavos', r.valor_acordado_centavos,
           'aberta_em', r.aberta_em,
           'encerrada_em', r.encerrada_em)
         order by r.aberta_em, r.idreclamacao), '[]'::jsonb)
    into v_reclamacoes
  from public.reclamacao r
  where r.idsolicitacao = v_sol.idsolicitacao;

  return jsonb_build_object(
    'idreclamacao', v_rec.idreclamacao,
    'idsolicitacao', v_sol.idsolicitacao,
    'item', v_item,
    'gerado_para', jsonb_build_object('papel', v_papel, 'id', p_idusuario),
    'partes', jsonb_build_object(
      'anexo_identificacao', v_anexo,
      'anexo_hash_sha256', v_anexo_hash,
      'anexo_gerado_em', v_anexo_em),
    'contrato', case when v_tem_contrato then jsonb_build_object(
      'texto', v_texto,
      'hash', v_hash,
      'versao', v_versao,
      'versao_numero', v_versao_numero,
      'aceites', jsonb_build_object(
        'locatario_em', v_aceite_lt_em,
        'locatario_ip_registrado', coalesce(v_aceite_lt_ip, false),
        'locador_em', v_aceite_ld_em,
        'locador_ip_registrado', coalesce(v_aceite_ld_ip, false))) end,
    'linha_do_tempo', v_linha,
    'provas', v_provas,
    'mensagens', v_mensagens,
    'mensagens_ate', v_rec.encerrada_em,
    'propostas', v_propostas,
    'reclamacoes', v_reclamacoes);
end;
$$;

comment on function public.dados_dossie_server(bigint, bigint) is
  'RF053: dados do dossiê em PDF de uma reclamação sem acordo ou com acordo descumprido, para a Edge Function dossie-gerar. Só as partes do aluguel; anexo de identificação mascarado (nunca o completo); IP dos aceites só como "registrado". Só service_role.';

-- -----------------------------------------------------------------------------
-- 3. Registro do PDF entregue
-- -----------------------------------------------------------------------------
create or replace function public.registrar_dossie_server(p_idreclamacao bigint, p_idusuario bigint, p_hash text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_status      text;
  v_idlocador   bigint;
  v_idlocatario bigint;
begin
  select r.status, s.idlocador, s.idlocatario
    into v_status, v_idlocador, v_idlocatario
  from public.reclamacao r
  join public.solicitacao_aluguel s on s.idsolicitacao = r.idsolicitacao
  where r.idreclamacao = p_idreclamacao;
  if not found then
    raise exception 'Reclamação não encontrada.' using errcode = 'P0002';
  end if;

  if p_idusuario is null
     or (p_idusuario is distinct from v_idlocador and p_idusuario is distinct from v_idlocatario) then
    raise exception 'Apenas as partes do aluguel podem gerar o dossiê.' using errcode = '42501';
  end if;

  if v_status not in ('sem_acordo', 'acordo_descumprido') then
    raise exception 'O dossiê só pode ser gerado quando a reclamação termina sem acordo ou com o acordo não cumprido.'
      using errcode = '55000';
  end if;

  if p_hash is null or p_hash !~ '^[0-9a-f]{64}$' then
    raise exception 'Impressão digital do dossiê inválida.' using errcode = '22023';
  end if;

  insert into public.dossie_gerado (idreclamacao, idusuario, hash_sha256)
  values (p_idreclamacao, p_idusuario, p_hash);
end;
$$;

comment on function public.registrar_dossie_server(bigint, bigint, text) is
  'RF053: grava em dossie_gerado o SHA-256 (hex minúsculo) do PDF do dossiê entregue a uma das partes. Só service_role.';

revoke all on function public.dados_dossie_server(bigint, bigint) from public, anon, authenticated;
revoke all on function public.registrar_dossie_server(bigint, bigint, text) from public, anon, authenticated;
grant execute on function public.dados_dossie_server(bigint, bigint) to service_role;
grant execute on function public.registrar_dossie_server(bigint, bigint, text) to service_role;

commit;
