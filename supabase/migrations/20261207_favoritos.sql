-- =============================================================================
-- Issue #191 — Favoritos
-- =============================================================================
-- A pessoa salva anúncios para ver depois (coração nos cards do Início e na
-- tela do item) e acompanha tudo na tela Favoritos, aberta pelo Perfil.
--
--   1. public.favorito: um registro por pessoa e item, com a data em que
--      favoritou e a diária daquele momento (para mostrar "baixou o preço");
--   2. RLS: cada pessoa só lê, cria e apaga os próprios favoritos;
--   3. trigger fn_favorito_blindagem (SECURITY INVOKER, ver DOCUMENTACAO 3.4):
--      o dono do favorito é sempre o usuário da sessão; não favorita o próprio
--      anúncio nem anúncio removido;
--   4. RPCs só com números, nunca com nomes: total_favoritos_item(p_iditem)
--      ("N pessoas salvaram") e contar_favoritos_meus_itens() para o anunciante;
--   5. quando a diária de um item baixa, quem favoritou recebe uma notificação
--      (tipo 'favorito_preco').
--
-- Depende de 20261204_item_exclusao_logica.sql (item.excluido_em) e de
-- 20261125_notificacoes_plataforma.sql (notificacoes_app).
-- Pode rodar mais de uma vez. Desfazer: supabase/rollback/20261207_favoritos_rollback.sql
-- =============================================================================

begin;

-- -----------------------------------------------------------------------------
-- 1. Tabela
-- -----------------------------------------------------------------------------
create table if not exists public.favorito (
  idusuario                 bigint  not null references public.users(id) on delete cascade,
  iditem                    integer not null references public.item(iditem) on delete cascade,
  criado_em                 timestamptz not null default now(),
  valor_diario_ao_favoritar numeric,
  primary key (idusuario, iditem)
);

create index if not exists favorito_item_idx on public.favorito (iditem);

comment on table public.favorito is
  'Anúncios salvos por cada pessoa (#191). Só o próprio usuário lê os seus; o anunciante vê apenas o total.';
comment on column public.favorito.valor_diario_ao_favoritar is
  'Diária do item quando foi favoritado; a tela Favoritos compara com a atual para mostrar "baixou o preço".';

-- -----------------------------------------------------------------------------
-- 2. RLS: cada pessoa só mexe nos próprios favoritos
-- -----------------------------------------------------------------------------
alter table public.favorito enable row level security;

revoke all on public.favorito from anon, authenticated;
grant select, insert, delete on public.favorito to authenticated;

drop policy if exists favorito_select_proprio on public.favorito;
drop policy if exists favorito_insert_proprio on public.favorito;
drop policy if exists favorito_delete_proprio on public.favorito;
create policy favorito_select_proprio on public.favorito
  for select to authenticated
  using (idusuario = (select public.meu_usuario_id()));
create policy favorito_insert_proprio on public.favorito
  for insert to authenticated
  with check (idusuario = (select public.meu_usuario_id()));
create policy favorito_delete_proprio on public.favorito
  for delete to authenticated
  using (idusuario = (select public.meu_usuario_id()));

-- -----------------------------------------------------------------------------
-- 3. Blindagem do insert. SECURITY INVOKER: confere current_user, que dentro
--    de uma função SECURITY DEFINER seria o dono da função (#187).
-- -----------------------------------------------------------------------------
create or replace function public.fn_favorito_blindagem()
returns trigger
language plpgsql
security invoker
set search_path = public
as $$
begin
  if current_user in ('anon', 'authenticated') then
    new.idusuario := public.meu_usuario_id();
    -- Data no passado é aceita para o "Desfazer" devolver o favorito ao lugar;
    -- no futuro, não.
    new.criado_em := least(coalesce(new.criado_em, now()), now());

    if not exists (select 1 from public.item i
                   where i.iditem = new.iditem and i.excluido_em is null) then
      raise exception 'Este anúncio foi removido e não pode ser favoritado' using errcode = '22023';
    end if;
    if public.dono_do_item(new.iditem) = new.idusuario then
      raise exception 'Você não pode favoritar o seu próprio anúncio' using errcode = '22023';
    end if;
  end if;

  if new.valor_diario_ao_favoritar is null then
    select i.valor_aluguel_diario into new.valor_diario_ao_favoritar
    from public.item i where i.iditem = new.iditem;
  end if;
  return new;
end;
$$;

drop trigger if exists trg_favorito_blindagem on public.favorito;
create trigger trg_favorito_blindagem
  before insert on public.favorito
  for each row execute function public.fn_favorito_blindagem();

-- -----------------------------------------------------------------------------
-- 4. Totais (só números; quem favoritou nunca é exposto)
-- -----------------------------------------------------------------------------
create or replace function public.total_favoritos_item(p_iditem integer)
returns bigint
language sql stable security definer
set search_path = public
as $$
  select count(*)::bigint from public.favorito where iditem = p_iditem;
$$;

create or replace function public.contar_favoritos_meus_itens()
returns table (iditem integer, total bigint)
language sql stable security definer
set search_path = public
as $$
  select f.iditem, count(*)::bigint
  from public.favorito f
  join public.item i on i.iditem = f.iditem
  where i.idlocador = auth.uid()
  group by f.iditem;
$$;

revoke all on function public.total_favoritos_item(integer) from public, anon, authenticated;
revoke all on function public.contar_favoritos_meus_itens() from public, anon, authenticated;
grant execute on function public.total_favoritos_item(integer) to authenticated;
grant execute on function public.contar_favoritos_meus_itens() to authenticated;

-- -----------------------------------------------------------------------------
-- 5. Aviso de preço menor. SECURITY DEFINER porque grava notificação para
--    outras pessoas; não confere current_user.
-- -----------------------------------------------------------------------------
create or replace function public.fn_favorito_avisa_preco()
returns trigger
language plpgsql security definer
set search_path = public
as $$
begin
  if new.excluido_em is not null then
    return new;
  end if;

  insert into public.notificacoes_app (idusuario, tipo, titulo, mensagem)
  select f.idusuario,
         'favorito_preco',
         'Baixou o preço de "' || new.nome || '"',
         'A diária foi de R$ ' || replace(trim(to_char(old.valor_aluguel_diario, '999999990.00')), '.', ',')
           || ' para R$ ' || replace(trim(to_char(new.valor_aluguel_diario, '999999990.00')), '.', ',')
           || '. Veja nos seus Favoritos.'
  from public.favorito f
  where f.iditem = new.iditem;
  return new;
end;
$$;

drop trigger if exists trg_favorito_avisa_preco on public.item;
create trigger trg_favorito_avisa_preco
  after update of valor_aluguel_diario on public.item
  for each row
  when (new.valor_aluguel_diario < old.valor_aluguel_diario)
  execute function public.fn_favorito_avisa_preco();

commit;
