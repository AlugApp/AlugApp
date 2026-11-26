-- =============================================================================
-- Blindagem do Fluxo de Aluguel (M1, M2, M3, M4, M5, M6, M7, M10, M11)
-- =============================================================================
-- Regras aplicadas 100% no servidor (PostgreSQL) — Zero Trust no navegador:
--   * M1: Validação estrita de datas (fuso America/Sao_Paulo, bloqueia passado,
--         duração > 365d, indisponibilidades pontuais/recorrentes e conflitos).
--   * M2: Recálculo obrigatório de valor_total_previsto no servidor (blocos
--         mensal 30d + semanal 7d + diárias) a partir dos preços oficiais do item.
--   * M3: Censura server-side com asterisco único ('*') em mensagens,
--         observações e comentários de avaliação.
--   * M4/M5: Colunas observacoes e foto_devolucao_url + estado aguardando_devolucao.
--   * M6/M7: Máquina de estados estrita por papel, controle de concorrência com
--         advisory lock, rejeição automática de pendentes conflitantes e canal
--         de moderação isolado (eh_moderacao = true, sem tocar em itens reais).
--   * M10: Bloqueio de exclusão de item/histórico com aluguel ativo.
--   * M11: Avaliação pós-aluguel blindada por RLS + unicidade por solicitação.
--
-- Idempotente: pode ser executada mais de uma vez com segurança.
-- =============================================================================

begin;

-- -----------------------------------------------------------------------------
-- 1. Ajustes estruturais em solicitacao_aluguel e avaliacao
-- -----------------------------------------------------------------------------
alter table public.solicitacao_aluguel
  add column if not exists observacoes text,
  add column if not exists foto_devolucao_url text,
  add column if not exists eh_moderacao boolean not null default false,
  add column if not exists codigo_referencia uuid not null default gen_random_uuid(),
  add column if not exists pagamento_expira_em timestamptz;

alter table public.solicitacao_aluguel
  alter column iditem drop not null;

create unique index if not exists idx_solicitacao_codigo_referencia
  on public.solicitacao_aluguel (codigo_referencia);

alter table public.avaliacao
  add column if not exists idsolicitacao integer references public.solicitacao_aluguel(idsolicitacao) on delete set null,
  add column if not exists comentario text,
  add column if not exists data_avaliacao timestamptz not null default now();

create unique index if not exists idx_avaliacao_solicitacao_avaliador
  on public.avaliacao (idsolicitacao, idavaliador)
  where idsolicitacao is not null;

do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'chk_solicitacao_item_ou_moderacao'
  ) then
    alter table public.solicitacao_aluguel
      add constraint chk_solicitacao_item_ou_moderacao
      check (eh_moderacao = true or iditem is not null) not valid;
  end if;

  if not exists (
    select 1 from pg_constraint where conname = 'chk_solicitacao_datas_validas'
  ) then
    alter table public.solicitacao_aluguel
      add constraint chk_solicitacao_datas_validas
      check (
        eh_moderacao = true
        or (
          data_fim_prevista > data_inicio_prevista
          and (data_fim_prevista - data_inicio_prevista) between 1 and 365
        )
      ) not valid;
  end if;
end $$;

-- -----------------------------------------------------------------------------
-- 2. Funções utilitárias (data BR, censura '*', indisponibilidade, preço)
-- -----------------------------------------------------------------------------
create or replace function public.hoje_brasilia()
returns date
language sql stable
set search_path = public
as $$
  select (now() at time zone 'America/Sao_Paulo')::date;
$$;

create or replace function public.censurar_texto(p_texto text)
returns text
language plpgsql immutable
set search_path = public
as $$
declare
  v_palavras text[] := array[
    'merda','porra','caralho','foda','foder','fdp','viado',
    'puta','putaria','buceta','piroca','cu','cuzão','arrombado',
    'vagabundo','vagabunda','imbecil','idiota','cretino','babaca','otário'
  ];
  v_res text := p_texto;
  v_p text;
begin
  if v_res is null or btrim(v_res) = '' then
    return v_res;
  end if;

  foreach v_p in array v_palavras loop
    v_res := regexp_replace(
      v_res,
      '\m' || v_p || '\M',
      '*',
      'gi'
    );
  end loop;

  return v_res;
end;
$$;

create or replace function public.periodo_contem_indisponivel(
  p_datas text[],
  p_inicio date,
  p_fim date
)
returns boolean
language plpgsql immutable
set search_path = public
as $$
declare
  v_rec_days int[] := '{}';
  v_elem text;
  v_dia date;
begin
  if p_inicio is null or p_fim is null or p_fim < p_inicio then
    return true;
  end if;

  if p_datas is null or coalesce(array_length(p_datas, 1), 0) = 0 then
    return false;
  end if;

  foreach v_elem in array p_datas loop
    if v_elem ~ '^REC:[0-6]$' then
      v_rec_days := array_append(v_rec_days, split_part(v_elem, ':', 2)::int);
    elsif v_elem ~ '^\d{4}-\d{2}-\d{2}$' then
      v_dia := v_elem::date;
      if v_dia >= p_inicio and v_dia <= p_fim then
        return true;
      end if;
    end if;
  end loop;

  if coalesce(array_length(v_rec_days, 1), 0) > 0 then
    if exists (
      select 1
      from generate_series(p_inicio, p_fim, interval '1 day') as g(d)
      where extract(dow from g.d)::int = any(v_rec_days)
    ) then
      return true;
    end if;
  end if;

  return false;
end;
$$;

create or replace function public.periodo_contem_indisponivel(
  p_datas jsonb,
  p_inicio date,
  p_fim date
)
returns boolean
language plpgsql immutable
set search_path = public
as $$
declare
  v_arr text[];
begin
  if p_inicio is null or p_fim is null or p_fim < p_inicio then
    return true;
  end if;

  if p_datas is null or jsonb_typeof(p_datas) <> 'array' or jsonb_array_length(p_datas) = 0 then
    return false;
  end if;

  select coalesce(array_agg(elem), '{}')
    into v_arr
  from jsonb_array_elements_text(p_datas) as t(elem);

  return public.periodo_contem_indisponivel(v_arr, p_inicio, p_fim);
end;
$$;

create or replace function public.calcular_valor_aluguel(
  p_iditem integer,
  p_inicio date,
  p_fim date
)
returns numeric
language plpgsql stable security definer
set search_path = public
as $$
declare
  v_diario_cents bigint;
  v_semanal_cents bigint;
  v_mensal_cents bigint;
  v_dias integer;
  v_meses integer;
  v_resto integer;
  v_semanas integer;
  v_avulsos integer;
  v_diario numeric;
  v_semanal numeric;
  v_mensal numeric;
begin
  v_dias := p_fim - p_inicio;
  if v_dias is null or v_dias <= 0 then
    raise exception 'Período de aluguel inválido' using errcode = '22023';
  end if;

  select valor_aluguel_diario, valor_aluguel_semana, valor_aluguel_mensal
    into v_diario, v_semanal, v_mensal
  from public.item
  where iditem = p_iditem;

  if v_diario is null or v_diario <= 0 then
    raise exception 'Item inválido ou sem preço diário definido' using errcode = '22023';
  end if;

  v_diario_cents := round(v_diario * 100)::bigint;
  v_semanal_cents := case
    when v_semanal is not null and v_semanal > 0
      then least(round(v_semanal * 100)::bigint, v_diario_cents * 7)
    else v_diario_cents * 7
  end;
  v_mensal_cents := case
    when v_mensal is not null and v_mensal > 0
      then least(round(v_mensal * 100)::bigint, v_diario_cents * 30)
    else v_diario_cents * 30
  end;

  v_meses := v_dias / 30;
  v_resto := v_dias % 30;
  v_semanas := v_resto / 7;
  v_avulsos := v_resto % 7;

  return round(
    (v_meses * v_mensal_cents + v_semanas * v_semanal_cents + v_avulsos * v_diario_cents)::numeric / 100.0,
    2
  );
end;
$$;

-- Retorna apenas as janelas reservadas de um item (sem expor dados pessoais).
create or replace function public.datas_reservadas_item(p_iditem integer)
returns table (data_inicio_prevista date, data_fim_prevista date)
language sql stable security definer
set search_path = public
as $$
  select s.data_inicio_prevista, s.data_fim_prevista
  from public.solicitacao_aluguel s
  where s.iditem = p_iditem
    and s.eh_moderacao = false
    and s.status in ('aguardando_pagamento', 'aprovado', 'aguardando_entrega', 'em_andamento', 'aguardando_devolucao')
    and s.data_fim_prevista >= public.hoje_brasilia()
  order by s.data_inicio_prevista;
$$;

revoke all on function public.hoje_brasilia() from public;
grant execute on function public.hoje_brasilia() to anon, authenticated, service_role;

revoke all on function public.censurar_texto(text) from public;
grant execute on function public.censurar_texto(text) to anon, authenticated, service_role;

revoke all on function public.periodo_contem_indisponivel(text[], date, date) from public;
grant execute on function public.periodo_contem_indisponivel(text[], date, date) to anon, authenticated, service_role;

revoke all on function public.periodo_contem_indisponivel(jsonb, date, date) from public;
grant execute on function public.periodo_contem_indisponivel(jsonb, date, date) to anon, authenticated, service_role;

revoke all on function public.calcular_valor_aluguel(integer, date, date) from public, anon, authenticated;
grant execute on function public.calcular_valor_aluguel(integer, date, date) to service_role;

revoke all on function public.datas_reservadas_item(integer) from public;
grant execute on function public.datas_reservadas_item(integer) to anon, authenticated, service_role;

-- -----------------------------------------------------------------------------
-- 3. Triggers de censura automática server-side ('*')
-- -----------------------------------------------------------------------------
create or replace function public.fn_censurar_mensagem()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if new.conteudo is not null then
    new.conteudo := public.censurar_texto(new.conteudo);
  end if;
  return new;
end;
$$;

drop trigger if exists trg_mensagem_censura on public.mensagem;
create trigger trg_mensagem_censura
  before insert or update of conteudo on public.mensagem
  for each row execute function public.fn_censurar_mensagem();

create or replace function public.fn_censurar_avaliacao()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if new.comentario is not null then
    new.comentario := public.censurar_texto(new.comentario);
  end if;
  return new;
end;
$$;

drop trigger if exists trg_avaliacao_censura on public.avaliacao;
create trigger trg_avaliacao_censura
  before insert or update of comentario on public.avaliacao
  for each row execute function public.fn_censurar_avaliacao();

-- -----------------------------------------------------------------------------
-- 4. Disponibilidade automática do item (ignora moderação)
-- -----------------------------------------------------------------------------
create or replace function public.fn_atualiza_disponivel_item()
returns trigger
language plpgsql security definer
set search_path = public
as $$
declare
  v_iditem integer := coalesce(new.iditem, old.iditem);
  v_tem_ativo boolean;
begin
  if coalesce(new.eh_moderacao, old.eh_moderacao, false) or v_iditem is null then
    return coalesce(new, old);
  end if;

  select exists (
    select 1
    from public.solicitacao_aluguel s
    where s.iditem = v_iditem
      and s.eh_moderacao = false
      and s.status in ('aguardando_pagamento', 'aprovado', 'aguardando_entrega', 'em_andamento', 'aguardando_devolucao')
  ) into v_tem_ativo;

  update public.item
  set disponivel = not v_tem_ativo
  where iditem = v_iditem;

  return coalesce(new, old);
end;
$$;

drop trigger if exists trg_atualiza_disponivel on public.solicitacao_aluguel;
create trigger trg_atualiza_disponivel
  after insert or update of status or delete on public.solicitacao_aluguel
  for each row execute function public.fn_atualiza_disponivel_item();

-- -----------------------------------------------------------------------------
-- 5. Validação server-side de INSERT e máquina de estados no UPDATE
-- -----------------------------------------------------------------------------
create or replace function public.fn_solicitacao_validar_insert()
returns trigger
language plpgsql security definer
set search_path = public
as $$
declare
  v_hoje date := public.hoje_brasilia();
  v_item record;
  v_conflito boolean;
  v_duplicada boolean;
begin
  if new.observacoes is not null then
    new.observacoes := public.censurar_texto(new.observacoes);
  end if;

  if new.eh_moderacao then
    if current_user in ('anon', 'authenticated') and not public.is_admin() then
      raise exception 'Somente administradores podem abrir canal de moderação' using errcode = '42501';
    end if;
    new.iditem := null;
    new.status := 'moderacao';
    new.valor_total_previsto := 0;
    return new;
  end if;

  if new.iditem is null then
    raise exception 'Item é obrigatório para solicitação de aluguel' using errcode = '22023';
  end if;

  if current_user in ('anon', 'authenticated') then
    new.status := 'pendente';
    new.codigo_referencia := coalesce(new.codigo_referencia, gen_random_uuid());
    new.pagamento_expira_em := null;
  end if;

  if new.data_inicio_prevista is null or new.data_fim_prevista is null then
    raise exception 'Datas de início e devolução são obrigatórias' using errcode = '22023';
  end if;

  if new.data_inicio_prevista < v_hoje then
    raise exception 'A data de início não pode estar no passado' using errcode = '22023';
  end if;

  if new.data_inicio_prevista > v_hoje + 365 then
    raise exception 'Antecedência máxima permitida é de 365 dias' using errcode = '22023';
  end if;

  if new.data_fim_prevista <= new.data_inicio_prevista then
    raise exception 'A data de devolução deve ser após a data de início' using errcode = '22023';
  end if;

  if (new.data_fim_prevista - new.data_inicio_prevista) > 365 then
    raise exception 'O período máximo por aluguel é de 365 dias' using errcode = '22023';
  end if;

  select iditem, disponivel, datas_indisponiveis
    into v_item
  from public.item
  where iditem = new.iditem;

  if v_item.iditem is null then
    raise exception 'Item não encontrado' using errcode = '22023';
  end if;

  if coalesce(v_item.disponivel, true) = false then
    raise exception 'Este item está indisponível no momento' using errcode = '22023';
  end if;

  if public.periodo_contem_indisponivel(v_item.datas_indisponiveis, new.data_inicio_prevista, new.data_fim_prevista) then
    raise exception 'O período selecionado contém datas indisponíveis' using errcode = '22023';
  end if;

  select exists (
    select 1
    from public.solicitacao_aluguel s
    where s.iditem = new.iditem
      and s.eh_moderacao = false
      and s.status in ('aguardando_pagamento', 'aprovado', 'aguardando_entrega', 'em_andamento', 'aguardando_devolucao')
      and daterange(s.data_inicio_prevista, s.data_fim_prevista, '[]') &&
          daterange(new.data_inicio_prevista, new.data_fim_prevista, '[]')
  ) into v_conflito;

  if v_conflito then
    raise exception 'O período conflita com um aluguel ativo deste item' using errcode = '22023';
  end if;

  select exists (
    select 1
    from public.solicitacao_aluguel s
    where s.iditem = new.iditem
      and s.idlocatario = new.idlocatario
      and s.eh_moderacao = false
      and s.status = 'pendente'
      and daterange(s.data_inicio_prevista, s.data_fim_prevista, '[]') &&
          daterange(new.data_inicio_prevista, new.data_fim_prevista, '[]')
  ) into v_duplicada;

  if v_duplicada then
    raise exception 'Você já possui uma solicitação pendente para este item neste período' using errcode = '22023';
  end if;

  -- Recalcula no servidor: nunca confia no valor enviado pelo navegador.
  new.valor_total_previsto := public.calcular_valor_aluguel(
    new.iditem,
    new.data_inicio_prevista,
    new.data_fim_prevista
  );

  return new;
end;
$$;

drop trigger if exists trg_solicitacao_validar_insert on public.solicitacao_aluguel;
create trigger trg_solicitacao_validar_insert
  before insert on public.solicitacao_aluguel
  for each row execute function public.fn_solicitacao_validar_insert();

create or replace function public.fn_solicitacao_protege_colunas()
returns trigger
language plpgsql security definer
set search_path = public
as $$
declare
  v_eu bigint;
  v_hoje date := public.hoje_brasilia();
  v_conflito boolean;
  v_pago boolean;
begin
  if new.observacoes is not null then
    new.observacoes := public.censurar_texto(new.observacoes);
  end if;

  -- Operações internas (service_role / postgres) têm permissão controlada pelas RPCs.
  if current_user not in ('anon', 'authenticated') then
    return new;
  end if;

  if new.idsolicitacao        is distinct from old.idsolicitacao
     or new.iditem            is distinct from old.iditem
     or new.idlocador         is distinct from old.idlocador
     or new.idlocatario       is distinct from old.idlocatario
     or new.data_inicio_prevista is distinct from old.data_inicio_prevista
     or new.data_fim_prevista    is distinct from old.data_fim_prevista
     or new.valor_total_previsto is distinct from old.valor_total_previsto
     or new.codigo_referencia    is distinct from old.codigo_referencia
     or new.eh_moderacao         is distinct from old.eh_moderacao then
    raise exception 'Não é permitido alterar dados estruturais, datas ou valores da solicitação'
      using errcode = '42501';
  end if;

  if old.eh_moderacao then
    if not public.is_admin() then
      raise exception 'Canal de moderação restrito a administradores' using errcode = '42501';
    end if;
    return new;
  end if;

  if new.status is not distinct from old.status then
    return new;
  end if;

  if old.status in ('concluido', 'cancelado', 'rejeitado') then
    raise exception 'Solicitação em estado terminal não pode ser alterada' using errcode = '42501';
  end if;

  v_eu := public.meu_usuario_id();
  if v_eu is null or (v_eu <> old.idlocador and v_eu <> old.idlocatario) then
    raise exception 'Apenas participantes podem atualizar esta solicitação' using errcode = '42501';
  end if;

  -- Locador aceita pedido -> entra em aguardando_pagamento (TTL 24h) e rejeita pendentes conflitantes
  if old.status = 'pendente' and new.status = 'aguardando_pagamento' then
    if v_eu <> old.idlocador then
      raise exception 'Apenas o locador pode aceitar a solicitação' using errcode = '42501';
    end if;
    if old.data_inicio_prevista < v_hoje then
      raise exception 'Esta solicitação expirou pois a data de início já passou' using errcode = '22023';
    end if;

    perform pg_advisory_xact_lock(old.iditem);

    select exists (
      select 1
      from public.solicitacao_aluguel s
      where s.iditem = old.iditem
        and s.idsolicitacao <> old.idsolicitacao
        and s.eh_moderacao = false
        and s.status in ('aguardando_pagamento', 'aprovado', 'aguardando_entrega', 'em_andamento', 'aguardando_devolucao')
    ) into v_conflito;

    if v_conflito then
      raise exception 'Este item já possui outro aluguel ativo ou aguardando pagamento' using errcode = '23505';
    end if;

    new.pagamento_expira_em := now() + interval '24 hours';

    update public.solicitacao_aluguel
    set status = 'rejeitado'
    where iditem = old.iditem
      and idsolicitacao <> old.idsolicitacao
      and eh_moderacao = false
      and status = 'pendente';

    return new;
  end if;

  -- Locador rejeita pedido pendente
  if old.status = 'pendente' and new.status = 'rejeitado' then
    if v_eu <> old.idlocador then
      raise exception 'Apenas o locador pode rejeitar a solicitação' using errcode = '42501';
    end if;
    return new;
  end if;

  -- Locatário cancela pedido pendente
  if old.status = 'pendente' and new.status = 'cancelado' then
    if v_eu <> old.idlocatario then
      raise exception 'Apenas o locatário pode cancelar a solicitação pendente' using errcode = '42501';
    end if;
    return new;
  end if;

  -- BLOQUEIO ZERO TRUST: cliente NUNCA pode confirmar pagamento (aguardando_pagamento -> aprovado)
  if old.status = 'aguardando_pagamento' and new.status = 'aprovado' then
    raise exception 'Confirmação de pagamento é exclusiva do servidor (webhook Mercado Pago)'
      using errcode = '42501';
  end if;

  -- Cancelamento em aguardando_pagamento (qualquer participante antes do pagamento)
  if old.status = 'aguardando_pagamento' and new.status = 'cancelado' then
    select exists (
      select 1 from public.transacao_aluguel t
      where t.idsolicitacao = old.idsolicitacao
        and t.status_pagamento in ('pago', 'reembolsado_parcial')
    ) into v_pago;
    if v_pago then
      raise exception 'Pagamento já aprovado; use o fluxo de estorno no servidor' using errcode = '42501';
    end if;
    return new;
  end if;

  -- Cancelamento após pagamento e antes da entrega: exige que não haja pagamento pendente de estorno manual
  if old.status in ('aprovado', 'aguardando_entrega') and new.status = 'cancelado' then
    select exists (
      select 1 from public.transacao_aluguel t
      where t.idsolicitacao = old.idsolicitacao
        and t.status_pagamento in ('pago', 'reembolsado_parcial')
    ) into v_pago;
    if v_pago then
      raise exception 'Aluguel pago deve ser cancelado via estorno oficial no servidor' using errcode = '42501';
    end if;
    return new;
  end if;

  -- Locador registra foto antes da entrega
  if old.status = 'aprovado' and new.status = 'aguardando_entrega' then
    if v_eu <> old.idlocador then
      raise exception 'Apenas o locador pode registrar a foto antes da entrega' using errcode = '42501';
    end if;
    if coalesce(btrim(new.foto_antes_url), '') = '' then
      raise exception 'A foto do estado do item antes da entrega é obrigatória' using errcode = '22023';
    end if;
    return new;
  end if;

  -- Locatário confirma recebimento com foto
  if old.status = 'aguardando_entrega' and new.status = 'em_andamento' then
    if v_eu <> old.idlocatario then
      raise exception 'Apenas o locatário pode confirmar o recebimento' using errcode = '42501';
    end if;
    if coalesce(btrim(new.foto_recebimento_url), '') = '' then
      raise exception 'A foto de confirmação do recebimento é obrigatória' using errcode = '22023';
    end if;
    return new;
  end if;

  -- Locatário informa devolução -> aguardando_devolucao (M5)
  if old.status = 'em_andamento' and new.status = 'aguardando_devolucao' then
    if v_eu <> old.idlocatario then
      raise exception 'Apenas o locatário pode informar a devolução' using errcode = '42501';
    end if;
    return new;
  end if;

  -- Locador confirma devolução/vistoria -> concluido (M5)
  if old.status = 'aguardando_devolucao' and new.status = 'concluido' then
    if v_eu <> old.idlocador then
      raise exception 'Apenas o locador pode confirmar a devolução e concluir o aluguel' using errcode = '42501';
    end if;
    return new;
  end if;

  raise exception 'Transição de status inválida (% -> %)', old.status, new.status using errcode = '42501';
end;
$$;

drop trigger if exists trg_solicitacao_protege_colunas on public.solicitacao_aluguel;
create trigger trg_solicitacao_protege_colunas
  before update on public.solicitacao_aluguel
  for each row execute function public.fn_solicitacao_protege_colunas();

-- -----------------------------------------------------------------------------
-- 6. Proteção server-side contra exclusão de item/histórico com aluguel ativo (M10)
-- -----------------------------------------------------------------------------
create or replace function public.fn_item_bloqueia_delete_ativo()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if current_user in ('anon', 'authenticated') and not public.is_admin() then
    if exists (
      select 1 from public.solicitacao_aluguel s
      where s.iditem = old.iditem
        and s.eh_moderacao = false
        and s.status in ('pendente', 'aguardando_pagamento', 'aprovado', 'aguardando_entrega', 'em_andamento', 'aguardando_devolucao')
    ) then
      raise exception 'Não é possível excluir um anúncio com solicitações ou aluguéis ativos'
        using errcode = '42501';
    end if;
  end if;
  return old;
end;
$$;

drop trigger if exists trg_item_bloqueia_delete_ativo on public.item;
create trigger trg_item_bloqueia_delete_ativo
  before delete on public.item
  for each row execute function public.fn_item_bloqueia_delete_ativo();

create or replace function public.fn_solicitacao_bloqueia_delete_ativo()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if current_user in ('anon', 'authenticated') and not public.is_admin() then
    if not old.eh_moderacao
       and old.status in ('aguardando_pagamento', 'aprovado', 'aguardando_entrega', 'em_andamento', 'aguardando_devolucao') then
      raise exception 'Não é possível excluir uma solicitação de aluguel ativa'
        using errcode = '42501';
    end if;
  end if;
  return old;
end;
$$;

drop trigger if exists trg_solicitacao_bloqueia_delete_ativo on public.solicitacao_aluguel;
create trigger trg_solicitacao_bloqueia_delete_ativo
  before delete on public.solicitacao_aluguel
  for each row execute function public.fn_solicitacao_bloqueia_delete_ativo();

-- -----------------------------------------------------------------------------
-- 7. Políticas RLS atualizadas (moderação e avaliação pós-aluguel M11)
-- -----------------------------------------------------------------------------
drop policy if exists solicitacao_insert_locatario on public.solicitacao_aluguel;
create policy solicitacao_insert_locatario on public.solicitacao_aluguel
  for insert to authenticated
  with check (
    eh_moderacao = false
    and iditem is not null
    and idlocatario = (select public.meu_usuario_id())
    and idlocador = public.dono_do_item(iditem)
    and idlocador <> idlocatario
    and status = 'pendente'
  );

drop policy if exists solicitacao_insert_admin_moderacao on public.solicitacao_aluguel;
create policy solicitacao_insert_admin_moderacao on public.solicitacao_aluguel
  for insert to authenticated
  with check (
    eh_moderacao = true
    and iditem is null
    and status = 'moderacao'
    and (select public.is_admin())
    and idlocador = (select public.meu_usuario_id())
    and idlocatario <> idlocador
  );

drop policy if exists avaliacao_insert_participante on public.avaliacao;
create policy avaliacao_insert_participante on public.avaliacao
  for insert to authenticated
  with check (
    idavaliador = (select public.meu_usuario_id())
    and idavaliado <> idavaliador
    and idsolicitacao is not null
    and nota between 1 and 5
    and exists (
      select 1
      from public.solicitacao_aluguel s
      where s.idsolicitacao = avaliacao.idsolicitacao
        and s.eh_moderacao = false
        and s.status = 'concluido'
        and (
          (s.idlocador = idavaliador and s.idlocatario = idavaliado)
          or (s.idlocatario = idavaliador and s.idlocador = idavaliado)
        )
    )
  );

commit;
