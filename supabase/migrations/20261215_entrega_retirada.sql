-- Entrega ou Retirada por aluguel, com o ponto de encontro no chat.
-- O endereço padrão vem do cadastro (retirada: locador; entrega: locatário) e só
-- sai do banco por local_do_aluguel(), depois do pagamento e para as duas partes.
-- Desfazer: supabase/rollback/20261215_entrega_retirada_rollback.sql
begin;

alter table public.solicitacao_aluguel
  add column if not exists modalidade_entrega text not null default 'retirada'
  check (modalidade_entrega in ('retirada', 'entrega'));

create or replace function public.fn_solicitacao_modalidade()
returns trigger
language plpgsql security invoker
set search_path = public
as $$
begin
  if current_user not in ('anon', 'authenticated') then
    return new;
  end if;
  if tg_op = 'UPDATE' then
    if new.modalidade_entrega is distinct from old.modalidade_entrega then
      raise exception 'A modalidade não pode ser alterada depois do pedido' using errcode = '42501';
    end if;
  elsif new.modalidade_entrega = 'entrega' and not exists (
    select 1 from public.item i
    where i.iditem = new.iditem and i.adicionais ? 'Entrega incluída'
  ) then
    raise exception 'Este anúncio não oferece entrega' using errcode = '22023';
  end if;
  return new;
end;
$$;

drop trigger if exists trg_solicitacao_modalidade on public.solicitacao_aluguel;
create trigger trg_solicitacao_modalidade
  before insert or update on public.solicitacao_aluguel
  for each row execute function public.fn_solicitacao_modalidade();

-- Só guarda quando alguém troca o ponto. RLS sem policy: acesso apenas pelas RPCs.
create table if not exists public.solicitacao_local (
  idsolicitacao integer primary key
    references public.solicitacao_aluguel (idsolicitacao) on delete cascade,
  endereco text not null check (char_length(endereco) between 1 and 300),
  latitude double precision check (latitude between -90 and 90),
  longitude double precision check (longitude between -180 and 180),
  atualizado_em timestamptz not null default now(),
  check ((latitude is null) = (longitude is null))
);
alter table public.solicitacao_local enable row level security;
revoke all on public.solicitacao_local from anon, authenticated;

create or replace function public.local_do_aluguel(p_idsolicitacao integer)
returns table (
  modalidade text,
  endereco text,
  latitude double precision,
  longitude double precision,
  pode_alterar boolean
)
language sql stable security definer
set search_path = public
as $$
  select
    s.modalidade_entrega,
    coalesce(l.endereco, nullif(concat_ws(', ',
      nullif(btrim(u.rua), ''), nullif(btrim(u.numero), ''), nullif(btrim(u.complemento), ''),
      nullif(btrim(u.bairro), ''), nullif(btrim(u.cidade), ''), nullif(btrim(u.estado), '')
    ), '')),
    l.latitude,
    l.longitude,
    u.id = public.meu_usuario_id() and s.status in ('aprovado', 'aguardando_entrega')
  from public.solicitacao_aluguel s
  join public.users u
    on u.id = case when s.modalidade_entrega = 'entrega' then s.idlocatario else s.idlocador end
  left join public.solicitacao_local l on l.idsolicitacao = s.idsolicitacao
  where s.idsolicitacao = p_idsolicitacao
    and not s.eh_moderacao
    and public.meu_usuario_id() in (s.idlocador, s.idlocatario)
    and s.status in ('aprovado', 'aguardando_entrega', 'em_andamento', 'aguardando_devolucao');
$$;

create or replace function public.alterar_local_aluguel(
  p_idsolicitacao integer,
  p_endereco text,
  p_latitude double precision default null,
  p_longitude double precision default null
)
returns void
language plpgsql security definer
set search_path = public
as $$
declare
  v_eu bigint := public.meu_usuario_id();
  v_modalidade text;
  v_endereco text := btrim(coalesce(p_endereco, ''));
begin
  if v_eu is null or not public.usuario_ativo() then
    raise exception 'Sua conta não pode alterar o local' using errcode = '42501';
  end if;

  select s.modalidade_entrega into v_modalidade
  from public.solicitacao_aluguel s
  where s.idsolicitacao = p_idsolicitacao
    and not s.eh_moderacao
    and s.status in ('aprovado', 'aguardando_entrega')
    and v_eu = case when s.modalidade_entrega = 'entrega' then s.idlocatario else s.idlocador end
  for update;

  if v_modalidade is null then
    raise exception 'Você não pode alterar o local deste aluguel' using errcode = '42501';
  end if;
  if v_endereco = '' or char_length(v_endereco) > 300 then
    raise exception 'Informe um endereço com até 300 caracteres' using errcode = '22023';
  end if;

  insert into public.solicitacao_local (idsolicitacao, endereco, latitude, longitude)
  values (p_idsolicitacao, v_endereco, p_latitude, p_longitude)
  on conflict (idsolicitacao) do update
    set endereco = excluded.endereco,
        latitude = excluded.latitude,
        longitude = excluded.longitude,
        atualizado_em = now();

  -- O aviso não repete o endereço: o ponto atual fica só no card.
  insert into public.mensagem (idsolicitacao, idremetente, conteudo)
  values (p_idsolicitacao, v_eu,
          '📍 Atualizei o local de ' || v_modalidade || '. Confira o endereço novo antes de sair.');
end;
$$;

revoke all on function public.local_do_aluguel(integer) from public, anon;
grant execute on function public.local_do_aluguel(integer) to authenticated;
revoke all on function public.alterar_local_aluguel(integer, text, double precision, double precision) from public, anon;
grant execute on function public.alterar_local_aluguel(integer, text, double precision, double precision) to authenticated;

commit;
