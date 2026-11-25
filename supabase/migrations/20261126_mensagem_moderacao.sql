-- =============================================================================
-- Issue #96 — Canal Direto de Moderação com tabela própria
-- =============================================================================
-- Antes, para o administrador conversar com um usuário, o app criava uma
-- solicitação de aluguel falsa (item qualquer, valor 0, status em_andamento).
-- Desde a #12 a RLS bloqueia isso, e a solicitação falsa ainda distorceria as
-- métricas do dashboard e a disponibilidade do item.
--
-- Agora cada usuário tem um canal de moderação: as mensagens ficam nesta
-- tabela, ligadas ao usuário dono do canal (idusuario).
--   * o usuário lê e escreve só no próprio canal;
--   * administradores (is_admin(), da #12) leem e escrevem em qualquer canal
--     e podem apagar mensagens;
--   * visitante (anon) não tem acesso.
-- Idempotente.
-- =============================================================================

begin;

create table if not exists public.mensagem_moderacao (
  idmensagem  bigint generated always as identity primary key,
  idusuario   bigint not null references public.users(id) on delete cascade,
  idremetente bigint not null references public.users(id) on delete cascade,
  conteudo    text   not null check (length(btrim(conteudo)) between 1 and 2000),
  criado_em   timestamptz not null default now()
);

create index if not exists mensagem_moderacao_canal_idx
  on public.mensagem_moderacao (idusuario, criado_em);

alter table public.mensagem_moderacao enable row level security;

revoke all on public.mensagem_moderacao from anon, authenticated;
grant select, insert, delete on public.mensagem_moderacao to authenticated;

drop policy if exists moderacao_select_dono  on public.mensagem_moderacao;
drop policy if exists moderacao_select_admin on public.mensagem_moderacao;
drop policy if exists moderacao_insert_dono  on public.mensagem_moderacao;
drop policy if exists moderacao_insert_admin on public.mensagem_moderacao;
drop policy if exists moderacao_delete_admin on public.mensagem_moderacao;

create policy moderacao_select_dono on public.mensagem_moderacao
  for select to authenticated
  using (idusuario = (select public.meu_usuario_id()));

create policy moderacao_select_admin on public.mensagem_moderacao
  for select to authenticated
  using ((select public.is_admin()));

-- usuário escreve no próprio canal, em nome próprio
create policy moderacao_insert_dono on public.mensagem_moderacao
  for insert to authenticated
  with check (idusuario   = (select public.meu_usuario_id())
          and idremetente = (select public.meu_usuario_id()));

-- administrador escreve em qualquer canal, em nome próprio
create policy moderacao_insert_admin on public.mensagem_moderacao
  for insert to authenticated
  with check ((select public.is_admin())
          and idremetente = (select public.meu_usuario_id()));

create policy moderacao_delete_admin on public.mensagem_moderacao
  for delete to authenticated
  using ((select public.is_admin()));

-- Realtime: novas mensagens chegam sem recarregar (a RLS vale também aqui)
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
     and not exists (select 1 from pg_publication_tables
                     where pubname = 'supabase_realtime'
                       and schemaname = 'public' and tablename = 'mensagem_moderacao') then
    execute 'alter publication supabase_realtime add table public.mensagem_moderacao';
  end if;
end $$;

commit;
