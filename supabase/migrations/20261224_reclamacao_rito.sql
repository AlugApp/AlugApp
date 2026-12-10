-- =============================================================================
-- Reclamação (Entrega 3), parte 2: rito (abrir, propor, aceitar, devolução)
--
-- RPCs do app (security definer, authenticated; cada uma confere participante,
-- papel, status, versão do contrato >= 3, janela e pausa, com o pedido
-- travado por "for update" antes da reclamação):
--   abrir_reclamacao(pedido, motivos, descrição, valor, mensagem, provas)
--   responder_proposta(proposta, 'aceita' | 'recusada' | 'contraproposta',
--                      valor, mensagem)
--   acrescentar_dano(reclamação, valor, mensagem, provas)
--   registrar_devolucao_reclamacao(reclamação, provas)
--   contestar_devolucao(reclamação)
-- Interna: privado.reclamacao_encerrar(reclamação, status final): encerra e,
-- quando todas as reclamações do aluguel terminaram, conclui o aluguel.
--
-- Quem abre e quando (horário de Brasília):
--   locatário  nao_funciona   em aguardando_entrega, até 48 h depois do mais
--                             tardio entre 00:00 do início e o registro da
--                             entrega; prova obrigatória
--              nao_entregue   idem, a partir de 00:00 do início
--   locador    dano, atraso   em aguardando_devolucao, até 48 h depois da
--                             devolução informada; atraso só se ela foi
--                             informada depois da data de fim; dano com prova
--              nao_devolvido  (a) em em_andamento a partir de 00:00 do 7º dia
--                             depois da data de fim, ou em em_reclamacao sem
--                             devolução informada nem registrada; (b) em
--                             aguardando_devolucao, até 48 h depois da
--                             devolução informada
-- O locatário escolhe um motivo; o locador escolhe dano e/ou atraso, ou
-- nao_devolvido (o dano entra depois, por acrescentar_dano). Prova: foto e,
-- se o contrato exige vídeo, vídeo, no momento 'reclamacao', do próprio autor,
-- registrada e ainda sem reclamação.
-- Valores: centavos inteiros entre 1 e o teto (teto_reclamacao_centavos,
-- recalculado a cada proposta). Propostas: 72 h, até 3 rodadas; na 3ª só
-- aceitar ou recusar. Acordo: aguardando_pagamento (o locador abriu: o
-- locatário paga) ou aguardando_estorno (o locatário abriu: estorno do
-- aluguel), prazo de 72 h. Recusa -> sem_acordo.
-- Aluguel com transação em disputa no Mercado Pago (em_disputa, chargeback):
-- a reclamação nasce pausada (pausada_mp); propor e responder esperam; a
-- devolução do item pode ser registrada e contestada.
--
-- Também: evidencia_iniciar_server (20261221) libera os momentos
-- 'reclamacao' e 'devolucao_reclamacao' nos contratos v3; tabela
-- dossie_gerado (hash de cada dossiê gerado; a Edge Function dossie-gerar
-- grava por RPC própria); privado.notificar (avisos das funções da
-- reclamação).
--
-- Nenhum dado existente é alterado. Pode rodar mais de uma vez.
-- Depende de 20261223_reclamacao_base.sql.
-- Desfazer: supabase/rollback/20261224_reclamacao_rito_rollback.sql
-- =============================================================================
begin;

do $$
begin
  if to_regclass('public.reclamacao') is null
     or to_regprocedure('public.teto_reclamacao_centavos(integer, text, text[], date)') is null then
    raise exception 'Aplique antes 20261223_reclamacao_base.sql';
  end if;
end $$;

-- -----------------------------------------------------------------------------
-- 1. Dossiês gerados
-- -----------------------------------------------------------------------------
create table if not exists public.dossie_gerado (
  id          bigserial primary key,
  idreclamacao bigint not null references public.reclamacao (idreclamacao) on delete restrict,
  idusuario   bigint not null references public.users (id),
  hash_sha256 text not null check (hash_sha256 ~ '^[0-9a-f]{64}$'),
  gerado_em   timestamptz not null default now()
);

create index if not exists dossie_gerado_reclamacao_idx on public.dossie_gerado (idreclamacao);

comment on table public.dossie_gerado is
  'RF053: SHA-256 de cada dossiê em PDF gerado (quem gerou e quando). Só o servidor grava; as partes e o administrador leem.';

alter table public.dossie_gerado enable row level security;
revoke all on public.dossie_gerado from anon, authenticated;
revoke insert, update, delete, truncate on public.dossie_gerado from service_role;
grant select on public.dossie_gerado to authenticated, service_role;

drop policy if exists dossie_gerado_select_participante on public.dossie_gerado;
create policy dossie_gerado_select_participante on public.dossie_gerado
  for select to authenticated
  using (
    exists (
      select 1
      from public.reclamacao r
      join public.solicitacao_aluguel s on s.idsolicitacao = r.idsolicitacao
      where r.idreclamacao = dossie_gerado.idreclamacao
        and (select public.meu_usuario_id()) in (s.idlocador, s.idlocatario)
    )
  );

drop policy if exists dossie_gerado_select_admin on public.dossie_gerado;
create policy dossie_gerado_select_admin on public.dossie_gerado
  for select to authenticated
  using ((select public.is_admin()));

-- -----------------------------------------------------------------------------
-- 2. Auxiliares internas
-- -----------------------------------------------------------------------------
-- Aviso no app (notificacoes_app).
create or replace function privado.notificar(
  p_idusuario      bigint,
  p_idsolicitacao  integer,
  p_tipo           text,
  p_titulo         text,
  p_mensagem       text,
  p_valor_centavos bigint default null,
  p_mp_payment_id  text default null
)
returns void
language sql
set search_path = ''
as $$
  insert into public.notificacoes_app (idusuario, idsolicitacao, tipo, titulo, mensagem, valor_centavos, mp_payment_id)
  select p_idusuario, p_idsolicitacao, p_tipo, p_titulo, p_mensagem, p_valor_centavos, p_mp_payment_id
  where p_idusuario is not null;
$$;
revoke all on function privado.notificar(bigint, integer, text, text, text, bigint, text)
  from public, anon, authenticated, service_role;

-- Nome do item do aluguel para os avisos.
create or replace function privado.nome_item_aluguel(p_idsolicitacao integer)
returns text
language sql stable
set search_path = ''
as $$
  select coalesce((
    select i.nome
    from public.solicitacao_aluguel s
    join public.item i on i.iditem = s.iditem
    where s.idsolicitacao = p_idsolicitacao
  ), 'Item');
$$;
revoke all on function privado.nome_item_aluguel(integer) from public, anon, authenticated, service_role;

-- 00:00 de uma data no horário de Brasília.
create or replace function privado.meia_noite_brasilia(p_data date)
returns timestamptz
language sql immutable
set search_path = ''
as $$
  select (p_data::timestamp) at time zone 'America/Sao_Paulo';
$$;
revoke all on function privado.meia_noite_brasilia(date) from public, anon, authenticated, service_role;

-- Data (Brasília) de um instante.
create or replace function privado.data_brasilia(p_em timestamptz)
returns date
language sql immutable
set search_path = ''
as $$
  select (p_em at time zone 'America/Sao_Paulo')::date;
$$;
revoke all on function privado.data_brasilia(timestamptz) from public, anon, authenticated, service_role;

-- Confirmação automática do recebimento: 48 h depois do mais tardio entre
-- 00:00 do início do aluguel e o registro da entrega.
create or replace function privado.prazo_confirmar_recebimento(p_data_inicio date, p_entrega_registrada_em timestamptz)
returns timestamptz
language sql immutable
set search_path = ''
as $$
  select greatest(privado.meia_noite_brasilia(p_data_inicio), p_entrega_registrada_em) + interval '48 hours';
$$;
revoke all on function privado.prazo_confirmar_recebimento(date, timestamptz) from public, anon, authenticated, service_role;

-- Data de referência dos dias de atraso: em 'nao_devolvido', a devolução
-- registrada na reclamação ou, se o item não voltou, hoje (data da proposta);
-- nos outros motivos, a devolução informada (ou a registrada, ou hoje).
create or replace function privado.reclamacao_data_ref(
  p_motivos                text[],
  p_devolucao_informada_em timestamptz,
  p_item_devolvido_em      timestamptz
)
returns date
language sql stable
set search_path = ''
as $$
  select case
           when 'nao_devolvido' = any (p_motivos)
             then coalesce(privado.data_brasilia(p_item_devolvido_em), public.hoje_brasilia())
           else coalesce(privado.data_brasilia(p_devolucao_informada_em),
                         privado.data_brasilia(p_item_devolvido_em),
                         public.hoje_brasilia())
         end;
$$;
revoke all on function privado.reclamacao_data_ref(text[], timestamptz, timestamptz)
  from public, anon, authenticated, service_role;

-- Valor de proposta: centavos inteiros entre 1 e o teto.
create or replace function privado.validar_valor_proposta(p_valor bigint, p_teto bigint)
returns void
language plpgsql immutable
set search_path = ''
as $$
begin
  if p_valor is null or p_valor < 1 or p_valor > coalesce(p_teto, 0) then
    raise exception 'Informe um valor entre R$ 0,01 e o teto de %.', public.formatar_brl_centavos(coalesce(p_teto, 0))
      using errcode = '22023';
  end if;
end;
$$;
revoke all on function privado.validar_valor_proposta(bigint, bigint) from public, anon, authenticated, service_role;

-- Mensagem opcional da proposta: até 1000 caracteres, com o filtro de
-- palavrões do app. Vazia vira nula.
create or replace function privado.texto_proposta(p_mensagem text)
returns text
language plpgsql immutable
set search_path = ''
as $$
begin
  if p_mensagem is null or btrim(p_mensagem) = '' then
    return null;
  end if;
  if char_length(btrim(p_mensagem)) > 1000 then
    raise exception 'A mensagem passou de 1000 caracteres.' using errcode = '22023';
  end if;
  return public.censurar_texto(btrim(p_mensagem));
end;
$$;
revoke all on function privado.texto_proposta(text) from public, anon, authenticated, service_role;

-- Confere e trava as provas informadas: do aluguel, do momento, do autor,
-- registradas e ainda sem reclamação. Devolve se há foto e se há vídeo.
create or replace function privado.conferir_provas_reclamacao(
  p_ids           uuid[],
  p_idsolicitacao integer,
  p_momento       text,
  p_autor         bigint,
  out o_tem_foto  boolean,
  out o_tem_video boolean
)
language plpgsql
set search_path = ''
as $$
declare
  v_ids   uuid[] := coalesce(p_ids, '{}'::uuid[]);
  v_total integer;
begin
  select coalesce(array_agg(distinct x), '{}'::uuid[]) into v_ids
  from unnest(v_ids) as x
  where x is not null;

  select count(*),
         coalesce(bool_or(e.tipo = 'foto'), false),
         coalesce(bool_or(e.tipo = 'video'), false)
    into v_total, o_tem_foto, o_tem_video
  from (
    select e.tipo
    from public.evidencia e
    where e.id = any (v_ids)
      and e.idsolicitacao = p_idsolicitacao
      and e.momento = p_momento
      and e.autor = p_autor
      and e.registrado_em is not null
      and e.idreclamacao is null
    for update
  ) e;

  if v_total <> cardinality(v_ids) then
    raise exception 'Prova inválida para esta reclamação.' using errcode = '22023';
  end if;
end;
$$;
revoke all on function privado.conferir_provas_reclamacao(uuid[], integer, text, bigint)
  from public, anon, authenticated, service_role;

-- -----------------------------------------------------------------------------
-- 3. Encerramento
-- -----------------------------------------------------------------------------
-- Grava o status final e encerrada_em; propostas ainda abertas ficam
-- 'expirada' (sem acordo) ou 'substituida' (demais finais). Quando todas as
-- reclamações do aluguel terminaram, o aluguel em em_reclamacao vai para
-- concluido (encerrado_em pelo gatilho trg_zz_solicitacao_encerrado_em).
-- Avisa as duas partes. Quem chama já travou o pedido e a reclamação.
create or replace function privado.reclamacao_encerrar(p_idreclamacao bigint, p_status text)
returns void
language plpgsql
set search_path = ''
as $$
declare
  v_idsol integer;
  v_rec  record;
  v_sol  record;
  v_item text;
  v_tit  text;
  v_msg  text;
  v_tipo text;
begin
  if p_status is null
     or p_status not in ('acordo_cumprido', 'sem_acordo', 'acordo_descumprido', 'resolvida_no_mp') then
    raise exception 'Status final de reclamação inválido: %', coalesce(p_status, 'nulo');
  end if;

  -- Ordem das travas: pedido, depois reclamação (como nas RPCs).
  select r.idsolicitacao into v_idsol from public.reclamacao r where r.idreclamacao = p_idreclamacao;
  if not found then
    return;
  end if;

  select s.idsolicitacao, s.idlocador, s.idlocatario, s.status
    into v_sol
  from public.solicitacao_aluguel s
  where s.idsolicitacao = v_idsol
  for update;

  select r.idreclamacao, r.idsolicitacao, r.status, r.aberta_por, r.valor_acordado_centavos
    into v_rec
  from public.reclamacao r
  where r.idreclamacao = p_idreclamacao
  for update;

  if v_rec.status in ('acordo_cumprido', 'sem_acordo', 'acordo_descumprido', 'resolvida_no_mp') then
    return;
  end if;

  update public.reclamacao_proposta
     set resposta = case when p_status = 'sem_acordo' then 'expirada' else 'substituida' end,
         respondida_em = now()
   where idreclamacao = p_idreclamacao
     and resposta is null;

  update public.reclamacao
     set status = p_status,
         status_antes_pausa = null,
         encerrada_em = now()
   where idreclamacao = p_idreclamacao;

  if v_sol.status = 'em_reclamacao'
     and not exists (
       select 1 from public.reclamacao r
       where r.idsolicitacao = v_rec.idsolicitacao
         and r.status not in ('acordo_cumprido', 'sem_acordo', 'acordo_descumprido', 'resolvida_no_mp')
     ) then
    update public.solicitacao_aluguel
       set status = 'concluido'
     where idsolicitacao = v_rec.idsolicitacao;
  end if;

  v_item := privado.nome_item_aluguel(v_rec.idsolicitacao);
  case p_status
    when 'sem_acordo' then
      v_tipo := 'reclamacao_sem_acordo';
      v_tit  := 'Reclamação sem acordo: "' || v_item || '"';
      v_msg  := 'A reclamação terminou sem acordo. No Chat, você pode gerar o dossiê com os registros do aluguel.';
    when 'acordo_cumprido' then
      v_tipo := 'acordo_cumprido';
      v_tit  := 'Acordo cumprido: "' || v_item || '"';
      v_msg  := 'O acordo de ' || public.formatar_brl_centavos(v_rec.valor_acordado_centavos)
                || ' foi cumprido e a reclamação foi encerrada.';
    when 'acordo_descumprido' then
      v_tipo := 'acordo_descumprido';
      v_tit  := 'Acordo descumprido: "' || v_item || '"';
      v_msg  := 'O acordo de ' || public.formatar_brl_centavos(v_rec.valor_acordado_centavos)
                || ' não foi cumprido no prazo. Quem deve ainda pode quitar pelo Chat. No Chat, você pode gerar o dossiê.';
    else
      v_tipo := 'reclamacao_resolvida_mp';
      v_tit  := 'Reclamação encerrada: "' || v_item || '"';
      v_msg  := 'O Mercado Pago devolveu o pagamento do aluguel na disputa aberta lá. A reclamação foi encerrada.';
  end case;

  perform privado.notificar(v_sol.idlocador, v_rec.idsolicitacao, v_tipo, v_tit, v_msg, v_rec.valor_acordado_centavos);
  perform privado.notificar(v_sol.idlocatario, v_rec.idsolicitacao, v_tipo, v_tit, v_msg, v_rec.valor_acordado_centavos);
end;
$$;
revoke all on function privado.reclamacao_encerrar(bigint, text) from public, anon, authenticated, service_role;

-- -----------------------------------------------------------------------------
-- 4. Abrir
-- -----------------------------------------------------------------------------
create or replace function public.abrir_reclamacao(
  p_idsolicitacao  integer,
  p_motivos        text[],
  p_descricao      text,
  p_valor_centavos bigint,
  p_mensagem       text,
  p_evidencias     uuid[] default '{}'
)
returns bigint
language plpgsql security definer
set search_path = ''
as $$
declare
  v_eu        bigint := public.meu_usuario_id();
  v_sol       record;
  v_contrato  record;
  v_lado      text;
  v_motivos   text[];
  v_descricao text;
  v_mensagem  text;
  v_agora     timestamptz := now();
  v_teto      bigint;
  v_data_ref  date;
  v_provas    record;
  v_exige_prova boolean;
  v_status_tr text;
  v_pausar    boolean;
  v_id        bigint;
  v_outro     bigint;
  v_item      text;
begin
  select s.idsolicitacao, s.idlocador, s.idlocatario, s.status, s.eh_moderacao,
         s.data_inicio_prevista, s.data_fim_prevista,
         s.entrega_registrada_em, s.devolucao_informada_em
    into v_sol
  from public.solicitacao_aluguel s
  where s.idsolicitacao = p_idsolicitacao
  for update;

  if not found
     or coalesce(v_sol.eh_moderacao, false)
     or v_eu is null
     or (v_eu is distinct from v_sol.idlocador and v_eu is distinct from v_sol.idlocatario) then
    raise exception 'Apenas participantes do aluguel podem abrir reclamação.' using errcode = '42501';
  end if;

  if exists (select 1 from public.users u where u.id = v_eu and coalesce(u.is_banned, false)) then
    raise exception 'Sua conta está bloqueada. Fale com o suporte do AlugApp.' using errcode = '42501';
  end if;

  select c.versao_numero, c.exige_video into v_contrato
  from public.contrato_aluguel c
  where c.idsolicitacao = p_idsolicitacao;
  if coalesce(v_contrato.versao_numero, 0) < 3 then
    raise exception 'Este aluguel não tem reclamação pelo app.' using errcode = '22023';
  end if;

  v_lado := case when v_eu = v_sol.idlocatario then 'locatario' else 'locador' end;
  v_outro := case when v_lado = 'locatario' then v_sol.idlocador else v_sol.idlocatario end;

  if exists (select 1 from public.reclamacao r where r.idsolicitacao = p_idsolicitacao and r.aberta_por = v_lado) then
    raise exception 'Você já abriu uma reclamação neste aluguel.' using errcode = '22023';
  end if;

  select coalesce(array_agg(distinct m order by m), '{}'::text[]) into v_motivos
  from unnest(coalesce(p_motivos, '{}'::text[])) as m
  where m is not null;

  -- Motivos de cada lado e combinações aceitas.
  if v_lado = 'locatario' then
    if not (v_motivos = array['nao_funciona'] or v_motivos = array['nao_entregue']) then
      raise exception 'Este motivo não pode ser aberto nesta etapa do aluguel.' using errcode = '22023';
    end if;
  else
    if not (v_motivos = array['dano'] or v_motivos = array['atraso'] or v_motivos = array['atraso', 'dano']
            or v_motivos = array['nao_devolvido']) then
      raise exception 'Este motivo não pode ser aberto nesta etapa do aluguel.' using errcode = '22023';
    end if;
  end if;

  -- Etapa e prazo de cada motivo.
  if v_lado = 'locatario' then
    if v_sol.status <> 'aguardando_entrega' then
      raise exception 'Este motivo não pode ser aberto nesta etapa do aluguel.' using errcode = '22023';
    end if;
    if v_motivos = array['nao_entregue']
       and v_agora < privado.meia_noite_brasilia(v_sol.data_inicio_prevista) then
      raise exception 'Este motivo não pode ser aberto nesta etapa do aluguel.' using errcode = '22023';
    end if;
    if v_agora > privado.prazo_confirmar_recebimento(v_sol.data_inicio_prevista, v_sol.entrega_registrada_em) then
      raise exception 'O prazo para abrir esta reclamação acabou.' using errcode = '22023';
    end if;
  elsif v_motivos = array['nao_devolvido'] then
    if v_sol.status = 'aguardando_devolucao' and v_sol.devolucao_informada_em is not null then
      -- (b) "disse que devolveu, mas não recebi".
      if v_agora > v_sol.devolucao_informada_em + interval '48 hours' then
        raise exception 'O prazo para abrir esta reclamação acabou.' using errcode = '22023';
      end if;
    elsif v_sol.status = 'em_andamento'
          or (v_sol.status = 'em_reclamacao'
              and v_sol.devolucao_informada_em is null
              and not exists (select 1 from public.reclamacao r
                              where r.idsolicitacao = p_idsolicitacao and r.item_devolvido_em is not null)) then
      -- (a) sete dias depois da data de fim, sem devolução informada.
      if v_agora < privado.meia_noite_brasilia(v_sol.data_fim_prevista + 7) then
        raise exception 'Este motivo não pode ser aberto nesta etapa do aluguel.' using errcode = '22023';
      end if;
    else
      raise exception 'Este motivo não pode ser aberto nesta etapa do aluguel.' using errcode = '22023';
    end if;
  else
    if v_sol.status <> 'aguardando_devolucao' or v_sol.devolucao_informada_em is null then
      raise exception 'Este motivo não pode ser aberto nesta etapa do aluguel.' using errcode = '22023';
    end if;
    if 'atraso' = any (v_motivos)
       and privado.data_brasilia(v_sol.devolucao_informada_em) <= v_sol.data_fim_prevista then
      raise exception 'Este motivo não pode ser aberto nesta etapa do aluguel.' using errcode = '22023';
    end if;
    if v_agora > v_sol.devolucao_informada_em + interval '48 hours' then
      raise exception 'O prazo para abrir esta reclamação acabou.' using errcode = '22023';
    end if;
  end if;

  -- Provas: trava e confere as informadas; problema e dano exigem foto (e
  -- vídeo, se o contrato exige).
  select * into v_provas
  from privado.conferir_provas_reclamacao(p_evidencias, p_idsolicitacao, 'reclamacao', v_eu);
  v_exige_prova := v_motivos && array['nao_funciona', 'dano']::text[];
  if v_exige_prova
     and not (v_provas.o_tem_foto and (not coalesce(v_contrato.exige_video, false) or v_provas.o_tem_video)) then
    raise exception 'Anexe a prova do problema antes de abrir a reclamação.' using errcode = '22023';
  end if;

  v_descricao := btrim(coalesce(p_descricao, ''));
  if v_descricao = '' then
    raise exception 'Descreva o problema.' using errcode = '22023';
  end if;
  if char_length(v_descricao) > 2000 then
    raise exception 'A descrição passou de 2000 caracteres.' using errcode = '22023';
  end if;
  v_descricao := public.censurar_texto(v_descricao);
  v_mensagem := privado.texto_proposta(p_mensagem);

  v_data_ref := privado.reclamacao_data_ref(v_motivos, v_sol.devolucao_informada_em, null);
  v_teto := public.teto_reclamacao_centavos(p_idsolicitacao, v_lado, v_motivos, v_data_ref);
  perform privado.validar_valor_proposta(p_valor_centavos, v_teto);

  select t.status_pagamento into v_status_tr
  from public.transacao_aluguel t
  where t.idsolicitacao = p_idsolicitacao;
  v_pausar := coalesce(v_status_tr in ('em_disputa', 'chargeback'), false);

  insert into public.reclamacao (idsolicitacao, aberta_por, motivos, descricao, teto_centavos, status,
                                 status_antes_pausa, pausada_em, aberta_em)
  values (p_idsolicitacao, v_lado, v_motivos, v_descricao, v_teto,
          case when v_pausar then 'pausada_mp' else 'aberta' end,
          case when v_pausar then 'aberta' end,
          case when v_pausar then v_agora end,
          v_agora)
  returning idreclamacao into v_id;

  if cardinality(coalesce(p_evidencias, '{}'::uuid[])) > 0 then
    update public.evidencia
       set idreclamacao = v_id
     where id = any (p_evidencias);
  end if;

  insert into public.reclamacao_proposta (idreclamacao, rodada, autor, valor_centavos, mensagem, criada_em, prazo_em)
  values (v_id, 1, v_lado, p_valor_centavos, v_mensagem, v_agora, v_agora + interval '72 hours');

  -- Depois da reclamação gravada: a disponibilidade do anúncio já a enxerga.
  if v_sol.status <> 'em_reclamacao' then
    update public.solicitacao_aluguel
       set status = 'em_reclamacao'
     where idsolicitacao = p_idsolicitacao;
  end if;

  v_item := privado.nome_item_aluguel(p_idsolicitacao);
  perform privado.notificar(
    v_outro, p_idsolicitacao, 'reclamacao_aberta',
    'Reclamação aberta: "' || v_item || '"',
    case when v_lado = 'locador' then 'O locador' else 'O locatário' end
      || ' abriu uma reclamação e propôs ' || public.formatar_brl_centavos(p_valor_centavos)
      || case when v_pausar
              then '. A reclamação está pausada por uma disputa no Mercado Pago.'
              else '. Responda em até 72 horas no Chat: aceitar, recusar ou contrapropor.' end,
    p_valor_centavos);

  return v_id;
end;
$$;

-- -----------------------------------------------------------------------------
-- 5. Responder proposta
-- -----------------------------------------------------------------------------
create or replace function public.responder_proposta(
  p_idproposta     bigint,
  p_resposta       text,
  p_valor_centavos bigint default null,
  p_mensagem       text default null
)
returns void
language plpgsql security definer
set search_path = ''
as $$
declare
  v_eu       bigint := public.meu_usuario_id();
  v_idsol    integer;
  v_sol      record;
  v_rec      record;
  v_prop     record;
  v_lado     text;
  v_outro    bigint;
  v_mensagem text;
  v_teto     bigint;
  v_item     text;
  v_pagador  text;
begin
  select r.idsolicitacao into v_idsol
  from public.reclamacao_proposta p
  join public.reclamacao r on r.idreclamacao = p.idreclamacao
  where p.idproposta = p_idproposta;

  select s.idsolicitacao, s.idlocador, s.idlocatario, s.devolucao_informada_em
    into v_sol
  from public.solicitacao_aluguel s
  where s.idsolicitacao = v_idsol
  for update;

  if not found or v_eu is null or (v_eu is distinct from v_sol.idlocador and v_eu is distinct from v_sol.idlocatario) then
    raise exception 'Proposta não encontrada.' using errcode = 'P0002';
  end if;

  select r.idreclamacao, r.idsolicitacao, r.aberta_por, r.motivos, r.status, r.item_devolvido_em
    into v_rec
  from public.reclamacao r
  join public.reclamacao_proposta p on p.idreclamacao = r.idreclamacao
  where p.idproposta = p_idproposta
  for update of r;

  select p.idproposta, p.idreclamacao, p.rodada, p.autor, p.valor_centavos, p.prazo_em, p.resposta
    into v_prop
  from public.reclamacao_proposta p
  where p.idproposta = p_idproposta
  for update;

  if v_rec.idsolicitacao is distinct from v_sol.idsolicitacao then
    raise exception 'Proposta não encontrada.' using errcode = 'P0002';
  end if;

  if exists (select 1 from public.users u where u.id = v_eu and coalesce(u.is_banned, false)) then
    raise exception 'Sua conta está bloqueada. Fale com o suporte do AlugApp.' using errcode = '42501';
  end if;

  v_lado := case when v_eu = v_sol.idlocatario then 'locatario' else 'locador' end;
  v_outro := case when v_lado = 'locatario' then v_sol.idlocador else v_sol.idlocatario end;

  if v_rec.status = 'pausada_mp' then
    raise exception 'A reclamação está pausada por uma disputa no Mercado Pago.' using errcode = '22023';
  end if;
  if v_prop.resposta is not null or v_rec.status <> 'aberta' or v_prop.prazo_em <= now() then
    raise exception 'Esta proposta não está mais aberta.' using errcode = '22023';
  end if;
  if v_prop.autor = v_lado then
    raise exception 'Aguarde a resposta da outra parte.' using errcode = '42501';
  end if;
  if p_resposta is null or p_resposta not in ('aceita', 'recusada', 'contraproposta') then
    raise exception 'Resposta inválida.' using errcode = '22023';
  end if;

  v_item := privado.nome_item_aluguel(v_rec.idsolicitacao);

  if p_resposta = 'aceita' then
    -- Acordo da reclamação do locatário é pago por estorno do pagamento do
    -- aluguel. Com o pagamento já devolvido por inteiro no Mercado Pago, não
    -- há o que estornar: o acordo ficaria parado. (Com a 20261225, o reembolso
    -- total já encerra como resolvida_no_mp a reclamação do locatário ainda
    -- aberta; esta conferência cobre a reclamação aberta depois do reembolso.)
    if v_rec.aberta_por = 'locatario'
       and exists (select 1 from public.transacao_aluguel t
                   where t.idsolicitacao = v_rec.idsolicitacao
                     and t.status_pagamento = 'reembolsado') then
      raise exception 'O pagamento deste aluguel já foi devolvido por inteiro pelo Mercado Pago.' using errcode = '22023';
    end if;

    update public.reclamacao_proposta
       set resposta = 'aceita', respondida_em = now()
     where idproposta = p_idproposta;

    update public.reclamacao
       set valor_acordado_centavos = v_prop.valor_centavos,
           status = case when v_rec.aberta_por = 'locador' then 'aguardando_pagamento' else 'aguardando_estorno' end,
           prazo_pagamento_em = now() + interval '72 hours'
     where idreclamacao = v_rec.idreclamacao;

    -- Quem paga: o locatário (reclamação do locador, indenização pelo app) ou
    -- o locador (reclamação do locatário, estorno do aluguel pelo servidor).
    v_pagador := case when v_rec.aberta_por = 'locador' then 'locatario' else 'locador' end;
    if v_pagador = 'locatario' then
      perform privado.notificar(v_sol.idlocatario, v_rec.idsolicitacao, 'acordo_pagamento_pendente',
        'Acordo formado: pague ' || public.formatar_brl_centavos(v_prop.valor_centavos),
        'Pague o valor acordado pelo Chat em até 72 horas, no aluguel de "' || v_item || '".',
        v_prop.valor_centavos);
      perform privado.notificar(v_sol.idlocador, v_rec.idsolicitacao, 'reclamacao_acordo',
        'Acordo formado: "' || v_item || '"',
        'O locatário tem 72 horas para pagar ' || public.formatar_brl_centavos(v_prop.valor_centavos) || ' pelo app.',
        v_prop.valor_centavos);
    else
      perform privado.notificar(v_sol.idlocador, v_rec.idsolicitacao, 'acordo_pagamento_pendente',
        'Acordo formado: estorno de ' || public.formatar_brl_centavos(v_prop.valor_centavos),
        'O AlugApp vai estornar o valor acordado do pagamento do aluguel de "' || v_item
          || '", na sua conta Mercado Pago. Se o estorno falhar, você será avisado.',
        v_prop.valor_centavos);
      perform privado.notificar(v_sol.idlocatario, v_rec.idsolicitacao, 'reclamacao_acordo',
        'Acordo formado: "' || v_item || '"',
        'Você vai receber ' || public.formatar_brl_centavos(v_prop.valor_centavos)
          || ' de volta pelo Mercado Pago, como estorno do aluguel.',
        v_prop.valor_centavos);
    end if;
    return;
  end if;

  if p_resposta = 'recusada' then
    update public.reclamacao_proposta
       set resposta = 'recusada', respondida_em = now()
     where idproposta = p_idproposta;
    perform privado.reclamacao_encerrar(v_rec.idreclamacao, 'sem_acordo');
    return;
  end if;

  -- Contraproposta: nova rodada com os papéis invertidos.
  if v_prop.rodada >= 3 then
    raise exception 'Nesta rodada só é possível aceitar ou recusar.' using errcode = '22023';
  end if;

  v_teto := public.teto_reclamacao_centavos(
    v_rec.idsolicitacao, v_rec.aberta_por, v_rec.motivos,
    privado.reclamacao_data_ref(v_rec.motivos, v_sol.devolucao_informada_em, v_rec.item_devolvido_em));
  perform privado.validar_valor_proposta(p_valor_centavos, v_teto);
  v_mensagem := privado.texto_proposta(p_mensagem);

  update public.reclamacao_proposta
     set resposta = 'contraproposta', respondida_em = now()
   where idproposta = p_idproposta;

  insert into public.reclamacao_proposta (idreclamacao, rodada, autor, valor_centavos, mensagem, prazo_em)
  values (v_rec.idreclamacao, v_prop.rodada + 1, v_lado, p_valor_centavos, v_mensagem, now() + interval '72 hours');

  update public.reclamacao
     set teto_centavos = v_teto
   where idreclamacao = v_rec.idreclamacao;

  perform privado.notificar(v_outro, v_rec.idsolicitacao, 'reclamacao_proposta',
    'Nova proposta: "' || v_item || '"',
    'Contraproposta de ' || public.formatar_brl_centavos(p_valor_centavos)
      || case when v_prop.rodada + 1 >= 3
              then '. É a última rodada: aceite ou recuse em até 72 horas no Chat.'
              else '. Responda em até 72 horas no Chat.' end,
    p_valor_centavos);
end;
$$;

-- -----------------------------------------------------------------------------
-- 6. Acrescentar dano (item não devolvido que voltou)
-- -----------------------------------------------------------------------------
create or replace function public.acrescentar_dano(
  p_idreclamacao   bigint,
  p_valor_centavos bigint,
  p_mensagem       text,
  p_evidencias     uuid[]
)
returns void
language plpgsql security definer
set search_path = ''
as $$
declare
  v_eu       bigint := public.meu_usuario_id();
  v_idsol    integer;
  v_sol      record;
  v_rec      record;
  v_contrato record;
  v_provas   record;
  v_motivos  text[];
  v_teto     bigint;
  v_mensagem text;
begin
  select r.idsolicitacao into v_idsol from public.reclamacao r where r.idreclamacao = p_idreclamacao;

  select s.idsolicitacao, s.idlocador, s.idlocatario, s.devolucao_informada_em
    into v_sol
  from public.solicitacao_aluguel s
  where s.idsolicitacao = v_idsol
  for update;

  if not found or v_eu is null or (v_eu is distinct from v_sol.idlocador and v_eu is distinct from v_sol.idlocatario) then
    raise exception 'Reclamação não encontrada.' using errcode = 'P0002';
  end if;

  select r.idreclamacao, r.idsolicitacao, r.aberta_por, r.motivos, r.status, r.item_devolvido_em
    into v_rec
  from public.reclamacao r
  where r.idreclamacao = p_idreclamacao
  for update;

  if v_rec.aberta_por <> 'locador' or v_eu <> v_sol.idlocador or not ('nao_devolvido' = any (v_rec.motivos)) then
    raise exception 'Só o locador, na reclamação de item não devolvido, acrescenta dano.' using errcode = '42501';
  end if;
  if exists (select 1 from public.users u where u.id = v_eu and coalesce(u.is_banned, false)) then
    raise exception 'Sua conta está bloqueada. Fale com o suporte do AlugApp.' using errcode = '42501';
  end if;
  if v_rec.status = 'pausada_mp' then
    raise exception 'A reclamação está pausada por uma disputa no Mercado Pago.' using errcode = '22023';
  end if;
  if v_rec.status <> 'aberta' then
    raise exception 'Esta reclamação não está mais recebendo propostas.' using errcode = '22023';
  end if;
  if 'dano' = any (v_rec.motivos) then
    raise exception 'O dano já está nesta reclamação.' using errcode = '22023';
  end if;
  if v_rec.item_devolvido_em is null then
    raise exception 'O dano só pode ser acrescentado depois da devolução registrada.' using errcode = '22023';
  end if;
  if now() > v_rec.item_devolvido_em + interval '48 hours' then
    raise exception 'O prazo para acrescentar o dano acabou.' using errcode = '22023';
  end if;

  select c.exige_video into v_contrato from public.contrato_aluguel c where c.idsolicitacao = v_rec.idsolicitacao;
  select * into v_provas
  from privado.conferir_provas_reclamacao(p_evidencias, v_rec.idsolicitacao, 'reclamacao', v_eu);
  if not (v_provas.o_tem_foto and (not coalesce(v_contrato.exige_video, false) or v_provas.o_tem_video)) then
    raise exception 'Anexe a prova do problema antes de abrir a reclamação.' using errcode = '22023';
  end if;

  select array_agg(distinct m order by m) into v_motivos
  from unnest(v_rec.motivos || array['dano']) as m;

  v_teto := public.teto_reclamacao_centavos(
    v_rec.idsolicitacao, 'locador', v_motivos,
    privado.reclamacao_data_ref(v_motivos, v_sol.devolucao_informada_em, v_rec.item_devolvido_em));
  perform privado.validar_valor_proposta(p_valor_centavos, v_teto);
  v_mensagem := privado.texto_proposta(p_mensagem);

  update public.reclamacao_proposta
     set resposta = 'substituida', respondida_em = now()
   where idreclamacao = p_idreclamacao
     and resposta is null;

  update public.reclamacao
     set motivos = v_motivos,
         teto_centavos = v_teto
   where idreclamacao = p_idreclamacao;

  update public.evidencia
     set idreclamacao = p_idreclamacao
   where id = any (p_evidencias);

  insert into public.reclamacao_proposta (idreclamacao, rodada, autor, valor_centavos, mensagem, prazo_em)
  values (p_idreclamacao, 1, 'locador', p_valor_centavos, v_mensagem, now() + interval '72 hours');

  perform privado.notificar(v_sol.idlocatario, v_rec.idsolicitacao, 'reclamacao_proposta',
    'Dano acrescentado: "' || privado.nome_item_aluguel(v_rec.idsolicitacao) || '"',
    'O locador acrescentou dano à reclamação e fez uma nova proposta de '
      || public.formatar_brl_centavos(p_valor_centavos) || '. As rodadas recomeçaram. Responda em até 72 horas no Chat.',
    p_valor_centavos);
end;
$$;

-- -----------------------------------------------------------------------------
-- 7. Devolução do item durante a reclamação
-- -----------------------------------------------------------------------------
-- O locatário registra que devolveu (com prova 'devolucao_reclamacao'). A
-- data vale para todas as reclamações do aluguel que retêm o item (o item é
-- um só); a prova fica na reclamação informada.
create or replace function public.registrar_devolucao_reclamacao(
  p_idreclamacao bigint,
  p_evidencias   uuid[]
)
returns void
language plpgsql security definer
set search_path = ''
as $$
declare
  v_eu       bigint := public.meu_usuario_id();
  v_idsol    integer;
  v_sol      record;
  v_rec      record;
  v_contrato record;
  v_provas   record;
begin
  select r.idsolicitacao into v_idsol from public.reclamacao r where r.idreclamacao = p_idreclamacao;

  select s.idsolicitacao, s.idlocador, s.idlocatario, s.status
    into v_sol
  from public.solicitacao_aluguel s
  where s.idsolicitacao = v_idsol
  for update;

  if not found or v_eu is null or (v_eu is distinct from v_sol.idlocador and v_eu is distinct from v_sol.idlocatario) then
    raise exception 'Reclamação não encontrada.' using errcode = 'P0002';
  end if;

  perform 1 from public.reclamacao r where r.idsolicitacao = v_idsol order by r.idreclamacao for update;

  select r.idreclamacao, r.idsolicitacao, r.motivos, r.status, r.item_devolvido_em
    into v_rec
  from public.reclamacao r
  where r.idreclamacao = p_idreclamacao;

  if v_eu <> v_sol.idlocatario then
    raise exception 'Só o locatário registra a devolução do item.' using errcode = '42501';
  end if;
  if not (v_rec.motivos && array['nao_funciona', 'nao_devolvido']::text[]) then
    raise exception 'Nesta reclamação o item não ficou com o locatário.' using errcode = '22023';
  end if;
  if v_rec.status not in ('aberta', 'pausada_mp', 'aguardando_pagamento', 'aguardando_estorno')
     or v_sol.status <> 'em_reclamacao' then
    raise exception 'Esta reclamação já terminou.' using errcode = '22023';
  end if;
  if v_rec.item_devolvido_em is not null then
    raise exception 'A devolução já foi registrada.' using errcode = '22023';
  end if;

  select c.exige_video into v_contrato from public.contrato_aluguel c where c.idsolicitacao = v_rec.idsolicitacao;
  select * into v_provas
  from privado.conferir_provas_reclamacao(p_evidencias, v_rec.idsolicitacao, 'devolucao_reclamacao', v_eu);
  if not (v_provas.o_tem_foto and (not coalesce(v_contrato.exige_video, false) or v_provas.o_tem_video)) then
    raise exception 'Registre as provas da devolução antes de continuar.' using errcode = '22023';
  end if;

  update public.reclamacao
     set item_devolvido_em = now(),
         devolucao_validada_em = null
   where idsolicitacao = v_rec.idsolicitacao
     and status in ('aberta', 'pausada_mp', 'aguardando_pagamento', 'aguardando_estorno')
     and motivos && array['nao_funciona', 'nao_devolvido']::text[]
     and item_devolvido_em is null;

  update public.evidencia
     set idreclamacao = p_idreclamacao
   where id = any (p_evidencias);

  perform privado.notificar(v_sol.idlocador, v_rec.idsolicitacao, 'reclamacao_devolucao_registrada',
    'Devolução registrada: "' || privado.nome_item_aluguel(v_rec.idsolicitacao) || '"',
    'O locatário registrou no app que devolveu o item. Se você não recebeu, responda "Não recebi" no Chat em até 48 horas.');
end;
$$;

-- O locador responde "não recebi" em até 48 h: a devolução registrada deixa
-- de valer (em todas as reclamações do aluguel em que ela foi gravada).
create or replace function public.contestar_devolucao(p_idreclamacao bigint)
returns void
language plpgsql security definer
set search_path = ''
as $$
declare
  v_eu    bigint := public.meu_usuario_id();
  v_idsol integer;
  v_sol   record;
  v_rec   record;
begin
  select r.idsolicitacao into v_idsol from public.reclamacao r where r.idreclamacao = p_idreclamacao;

  select s.idsolicitacao, s.idlocador, s.idlocatario, s.status
    into v_sol
  from public.solicitacao_aluguel s
  where s.idsolicitacao = v_idsol
  for update;

  if not found or v_eu is null or (v_eu is distinct from v_sol.idlocador and v_eu is distinct from v_sol.idlocatario) then
    raise exception 'Reclamação não encontrada.' using errcode = 'P0002';
  end if;

  perform 1 from public.reclamacao r where r.idsolicitacao = v_idsol order by r.idreclamacao for update;

  select r.idreclamacao, r.idsolicitacao, r.status, r.item_devolvido_em
    into v_rec
  from public.reclamacao r
  where r.idreclamacao = p_idreclamacao;

  if v_eu <> v_sol.idlocador then
    raise exception 'Só o locador pode contestar a devolução.' using errcode = '42501';
  end if;
  if v_rec.status not in ('aberta', 'pausada_mp', 'aguardando_pagamento', 'aguardando_estorno')
     or v_sol.status <> 'em_reclamacao' then
    raise exception 'Esta reclamação já terminou.' using errcode = '22023';
  end if;
  if v_rec.item_devolvido_em is null then
    raise exception 'Não há devolução registrada para contestar.' using errcode = '22023';
  end if;
  if now() > v_rec.item_devolvido_em + interval '48 hours' then
    raise exception 'O prazo para contestar a devolução acabou.' using errcode = '22023';
  end if;

  update public.reclamacao
     set item_devolvido_em = null,
         devolucao_validada_em = null,
         devolucao_contestada_em = now()
   where idsolicitacao = v_rec.idsolicitacao
     and status in ('aberta', 'pausada_mp', 'aguardando_pagamento', 'aguardando_estorno')
     and item_devolvido_em is not null;

  perform privado.notificar(v_sol.idlocatario, v_rec.idsolicitacao, 'reclamacao_devolucao_contestada',
    'Devolução contestada: "' || privado.nome_item_aluguel(v_rec.idsolicitacao) || '"',
    'O locador respondeu que não recebeu o item. A devolução registrada não vale; o fato fica no dossiê.');
end;
$$;

revoke all on function public.abrir_reclamacao(integer, text[], text, bigint, text, uuid[]) from public, anon;
revoke all on function public.responder_proposta(bigint, text, bigint, text) from public, anon;
revoke all on function public.acrescentar_dano(bigint, bigint, text, uuid[]) from public, anon;
revoke all on function public.registrar_devolucao_reclamacao(bigint, uuid[]) from public, anon;
revoke all on function public.contestar_devolucao(bigint) from public, anon;
grant execute on function public.abrir_reclamacao(integer, text[], text, bigint, text, uuid[]) to authenticated;
grant execute on function public.responder_proposta(bigint, text, bigint, text) to authenticated;
grant execute on function public.acrescentar_dano(bigint, bigint, text, uuid[]) to authenticated;
grant execute on function public.registrar_devolucao_reclamacao(bigint, uuid[]) to authenticated;
grant execute on function public.contestar_devolucao(bigint) to authenticated;

-- -----------------------------------------------------------------------------
-- 8. Provas da reclamação (evidencia_iniciar_server)
-- -----------------------------------------------------------------------------
-- Mesma função de 20261221_evidencias.sql, liberando nos contratos v3:
--   reclamacao            locatário em aguardando_entrega; locador em
--                         em_andamento e aguardando_devolucao; qualquer parte
--                         em em_reclamacao
--   devolucao_reclamacao  locatário em em_reclamacao
create or replace function public.evidencia_iniciar_server(
  p_idusuario     bigint,
  p_idsolicitacao integer,
  p_momento       text,
  p_tipo          text,
  p_extensao      text default null
)
returns jsonb
language plpgsql security definer
set search_path = ''
as $$
declare
  v_sol      record;
  v_versao   integer;
  v_status   text[];
  v_autor    bigint;
  v_extensao text;
  v_id       uuid := gen_random_uuid();
  v_caminho  text;
  v_codigo   text;
  v_bytes    bytea;
begin
  select s.idsolicitacao, s.idlocador, s.idlocatario, s.status, s.eh_moderacao
    into v_sol
  from public.solicitacao_aluguel s
  where s.idsolicitacao = p_idsolicitacao
  for update;

  if not found
     or coalesce(v_sol.eh_moderacao, false)
     or p_idusuario is null
     or (p_idusuario is distinct from v_sol.idlocador and p_idusuario is distinct from v_sol.idlocatario) then
    raise exception 'Apenas participantes do aluguel podem enviar provas.' using errcode = '42501';
  end if;

  if exists (select 1 from public.users u where u.id = p_idusuario and u.is_banned) then
    raise exception 'Sua conta está bloqueada. Fale com o suporte do AlugApp.' using errcode = '42501';
  end if;

  select c.versao_numero into v_versao
  from public.contrato_aluguel c
  where c.idsolicitacao = p_idsolicitacao;
  if coalesce(v_versao, 0) < 2 then
    raise exception 'Este aluguel usa o registro por fotos antigo.' using errcode = '22023';
  end if;

  if p_tipo is null or p_tipo not in ('foto', 'video') then
    raise exception 'Tipo de prova inválido.' using errcode = '22023';
  end if;

  -- Status em que cada momento cabe e quem registra (nulo: qualquer parte).
  case p_momento
    when 'entrega' then
      v_status := array['aprovado'];
      v_autor  := v_sol.idlocador;
    when 'recebimento' then
      v_status := array['aguardando_entrega'];
      v_autor  := v_sol.idlocatario;
    when 'devolucao' then
      v_status := array['em_andamento'];
      v_autor  := v_sol.idlocatario;
    when 'livre' then
      v_status := array['aprovado', 'aguardando_entrega', 'em_andamento', 'aguardando_devolucao'];
      v_autor  := null;
    when 'reclamacao' then
      -- Prova do problema (contrato v3): o locatário no recebimento; o locador
      -- durante o aluguel e depois da devolução informada; qualquer parte com o
      -- aluguel em reclamação.
      if coalesce(v_versao, 0) < 3 then
        v_status := array[]::text[];
      else
        v_status := array['aguardando_entrega', 'em_andamento', 'aguardando_devolucao', 'em_reclamacao'];
        v_autor  := case v_sol.status
                      when 'aguardando_entrega'   then v_sol.idlocatario
                      when 'em_andamento'         then v_sol.idlocador
                      when 'aguardando_devolucao' then v_sol.idlocador
                    end;
      end if;
    when 'devolucao_reclamacao' then
      -- Devolução do item durante a reclamação (contrato v3): o locatário.
      if coalesce(v_versao, 0) < 3 then
        v_status := array[]::text[];
      else
        v_status := array['em_reclamacao'];
        v_autor  := v_sol.idlocatario;
      end if;
    else
      v_status := array[]::text[];
  end case;

  if not coalesce(v_sol.status = any (v_status), false) then
    raise exception 'Esta prova não cabe nesta etapa do aluguel.' using errcode = '22023';
  end if;

  if v_autor is not null and p_idusuario is distinct from v_autor then
    if v_autor = v_sol.idlocador then
      raise exception 'Esta prova é do locador.' using errcode = '42501';
    end if;
    raise exception 'Esta prova é do locatário.' using errcode = '42501';
  end if;

  v_extensao := lower(coalesce(nullif(btrim(p_extensao), ''),
                               case when p_tipo = 'foto' then 'jpg' else 'webm' end));
  if not ((p_tipo = 'foto' and v_extensao = 'jpg')
          or (p_tipo = 'video' and v_extensao in ('webm', 'mp4'))) then
    raise exception 'Formato de arquivo não aceito.' using errcode = '22023';
  end if;

  -- Cada URL de envio aceita até 10 MB: limite de provas em envio por pessoa
  -- e aluguel (a trava do pedido acima deixa a contagem exata).
  if (select count(*)
      from public.evidencia e
      where e.idsolicitacao = p_idsolicitacao
        and e.autor = p_idusuario
        and e.registrado_em is null
        and e.desafio_emitido_em > now() - interval '15 minutes') >= 10 then
    raise exception 'Há muitas provas sem envio neste aluguel. Envie as que faltam ou espere 15 minutos.'
      using errcode = '22023';
  end if;

  if p_tipo = 'video' then
    v_bytes  := extensions.gen_random_bytes(3);
    v_codigo := lpad(((get_byte(v_bytes, 0) * 65536 + get_byte(v_bytes, 1) * 256
                       + get_byte(v_bytes, 2)) % 10000)::text, 4, '0');
  end if;

  v_caminho := p_idsolicitacao::text || '/' || v_id::text || '.' || v_extensao;

  insert into public.evidencia (id, idsolicitacao, momento, tipo, autor, caminho, codigo_desafio,
                                desafio_emitido_em)
  values (v_id, p_idsolicitacao, p_momento, p_tipo, p_idusuario, v_caminho, v_codigo, now());

  return jsonb_build_object('id', v_id, 'caminho', v_caminho, 'codigo', v_codigo);
end;
$$;

notify pgrst, 'reload schema';

commit;
