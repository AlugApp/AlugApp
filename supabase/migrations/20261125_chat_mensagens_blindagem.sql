-- =============================================================================
-- Blindagem e Ordenação Cronológica das Mensagens do Chat (Zero Trust)
-- =============================================================================
-- * Timestamp oficial (`criado_em`) sempre definido pelo relógio do servidor.
-- * Conteúdo validado no servidor (não vazio, <= 2000 caracteres, censura '*').
-- * Mensagens enviadas são imutáveis (REVOKE UPDATE + trigger bloqueando UPDATE).
-- * Índice composto por (idsolicitacao, criado_em, idmensagem) garante hierarquia
--   cronológica determinística no banco.
-- * Idempotente e sem operações destrutivas.
-- =============================================================================

begin;

alter table public.mensagem
  alter column criado_em set default now();

create index if not exists idx_mensagem_solicitacao_ordem
  on public.mensagem (idsolicitacao, criado_em asc, idmensagem asc);

alter table public.mensagem enable row level security;
revoke update on public.mensagem from anon, authenticated;

create or replace function public.fn_mensagem_blindagem_insert()
returns trigger
language plpgsql security definer
set search_path = public
as $$
declare
  v_eu bigint;
  v_conteudo text;
begin
  if current_user in ('anon', 'authenticated') then
    new.criado_em := now();
    v_eu := public.meu_usuario_id();
    if v_eu is null or new.idremetente is distinct from v_eu then
      raise exception 'Remetente inválido para a sessão autenticada' using errcode = '42501';
    end if;
  else
    new.criado_em := coalesce(new.criado_em, now());
  end if;

  v_conteudo := btrim(coalesce(new.conteudo, ''));
  if v_conteudo = '' then
    raise exception 'A mensagem não pode estar vazia' using errcode = '22023';
  end if;

  if char_length(v_conteudo) > 2000 then
    raise exception 'A mensagem excede o limite de 2000 caracteres' using errcode = '22023';
  end if;

  new.conteudo := public.censurar_texto(v_conteudo);
  return new;
end;
$$;

drop trigger if exists trg_mensagem_censura on public.mensagem;
drop trigger if exists trg_mensagem_blindagem_insert on public.mensagem;
create trigger trg_mensagem_blindagem_insert
  before insert on public.mensagem
  for each row execute function public.fn_mensagem_blindagem_insert();

create or replace function public.fn_mensagem_bloqueia_update()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if current_user in ('anon', 'authenticated') then
    raise exception 'Mensagens enviadas não podem ser alteradas' using errcode = '42501';
  end if;
  return new;
end;
$$;

drop trigger if exists trg_mensagem_bloqueia_update on public.mensagem;
create trigger trg_mensagem_bloqueia_update
  before update on public.mensagem
  for each row execute function public.fn_mensagem_bloqueia_update();

do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    if not exists (
      select 1 from pg_publication_tables
      where pubname = 'supabase_realtime'
        and schemaname = 'public'
        and tablename = 'mensagem'
    ) then
      alter publication supabase_realtime add table public.mensagem;
    end if;
  end if;
end $$;

commit;
