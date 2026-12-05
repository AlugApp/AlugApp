-- =============================================================================
-- Issue #198 — Anúncio vale por 1 ano, com renovação
-- =============================================================================
-- Todo anúncio passa a ter data de validade (item.expira_em):
--
--   1. coluna expira_em: anúncio novo vale 1 ano. Os que já existem ganham
--      1 ano a partir da criação, com pelo menos 30 dias a partir de hoje
--      (ninguém perde o anúncio no dia da atualização);
--   2. gatilho trg_item_validade (SECURITY INVOKER): no app, a validade é
--      sempre definida pelo servidor. No cadastro vale 1 ano; qualquer mudança
--      de expira_em pelo app é uma renovação e vira "agora + 1 ano". Anúncio
--      removido não renova;
--   3. gatilho trg_solicitacao_00_item_expirado: anúncio expirado não aceita
--      pedido novo, e a devolução não pode passar do último dia do anúncio.
--
-- O Início esconde os expirados (expira_em > agora). Meus Anúncios mostra
-- "Expirado" e o botão "Renovar por mais 1 ano".
--
-- Depende de 20261204_item_exclusao_logica.sql (item.excluido_em).
-- Pode rodar mais de uma vez. Desfazer: supabase/rollback/20261209_anuncio_validade_rollback.sql
-- =============================================================================

begin;

-- -----------------------------------------------------------------------------
-- 1. Coluna e anúncios que já existem
-- -----------------------------------------------------------------------------
alter table public.item add column if not exists expira_em timestamptz;

update public.item
set expira_em = greatest(coalesce(created_at, now()) + interval '1 year', now() + interval '30 days')
where expira_em is null;

alter table public.item alter column expira_em set default (now() + interval '1 year');
alter table public.item alter column expira_em set not null;

create index if not exists item_expira_em_idx on public.item (expira_em);

comment on column public.item.expira_em is
  'Até quando o anúncio vale (#198). Novo: 1 ano. Renovar pelo app põe agora + 1 ano (gatilho trg_item_validade).';

-- -----------------------------------------------------------------------------
-- 2. Validade definida pelo servidor
-- -----------------------------------------------------------------------------
create or replace function public.fn_item_validade()
returns trigger
language plpgsql security invoker
set search_path = public
as $$
begin
  -- Funções do sistema, SQL Editor e service role: só garante que não fica vazio.
  if current_user not in ('anon', 'authenticated') then
    if new.expira_em is null then
      new.expira_em := now() + interval '1 year';
    end if;
    return new;
  end if;

  if tg_op = 'INSERT' then
    new.expira_em := now() + interval '1 year';
  elsif new.expira_em is distinct from old.expira_em then
    -- Renovação: o app só pede; o prazo é sempre 1 ano a partir de agora.
    if old.excluido_em is not null then
      raise exception 'Anúncio removido não pode ser renovado.' using errcode = '42501';
    end if;
    new.expira_em := now() + interval '1 year';
  end if;

  return new;
end;
$$;

drop trigger if exists trg_item_validade on public.item;
create trigger trg_item_validade
  before insert or update on public.item
  for each row execute function public.fn_item_validade();

-- -----------------------------------------------------------------------------
-- 3. Pedido para anúncio expirado
-- -----------------------------------------------------------------------------
-- Roda antes da validação geral (os gatilhos BEFORE rodam em ordem alfabética).
create or replace function public.fn_solicitacao_item_expirado()
returns trigger
language plpgsql security invoker
set search_path = public
as $$
declare
  v_expira timestamptz;
  v_ultimo date;
begin
  if new.iditem is null or coalesce(new.eh_moderacao, false) then
    return new;
  end if;

  select i.expira_em into v_expira from public.item i where i.iditem = new.iditem;
  if v_expira is null then
    return new;
  end if;

  if v_expira <= now() then
    raise exception 'Este anúncio expirou e não aceita novos pedidos.' using errcode = '22023';
  end if;

  v_ultimo := (v_expira at time zone 'America/Sao_Paulo')::date;
  if new.data_fim_prevista is not null and new.data_fim_prevista > v_ultimo then
    raise exception 'O anúncio vale até %: escolha uma devolução até essa data.', to_char(v_ultimo, 'DD/MM/YYYY')
      using errcode = '22023';
  end if;

  return new;
end;
$$;

drop trigger if exists trg_solicitacao_00_item_expirado on public.solicitacao_aluguel;
create trigger trg_solicitacao_00_item_expirado
  before insert on public.solicitacao_aluguel
  for each row execute function public.fn_solicitacao_item_expirado();

commit;

-- -----------------------------------------------------------------------------
-- Conferência (rode depois; não grava nada, só conta):
--   select
--     count(*) filter (where expira_em is null)  as sem_validade,       -- esperado 0
--     count(*) filter (where expira_em <= now()) as expirados,
--     count(*) filter (where expira_em > now())  as valendo,
--     (select bool_or(p.prosecdef) from pg_trigger t join pg_proc p on p.oid = t.tgfoid
--       where t.tgname in ('trg_item_validade', 'trg_solicitacao_00_item_expirado')) as algum_definer  -- esperado false
--   from public.item;
-- -----------------------------------------------------------------------------
