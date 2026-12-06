-- =============================================================================
-- Issue #202 — Configurar as notificações no Perfil
-- =============================================================================
-- O botão "Notificações" do Perfil abre a tela onde cada pessoa escolhe quais
-- avisos quer receber. A escolha fica na conta e vale no site e no app:
--
--   1. public.notificacao_preferencia: uma linha por pessoa, com um liga/desliga
--      por tipo (pedidos e aluguéis, pagamentos, mensagens, favoritos). Sem
--      linha, vale o padrão: tudo ligado;
--   2. RLS: cada pessoa lê e grava só a própria linha;
--   3. gatilho fn_notificacao_preferencia_blindagem (SECURITY INVOKER, ver
--      DOCUMENTACAO 3.4): a linha é sempre do usuário da sessão e a hora da
--      alteração vem do servidor.
--
-- Desligar um tipo tira só o aviso que aparece na tela (e o do navegador). O
-- sino continua guardando tudo em public.notificacoes_app, que não muda.
-- O aviso do navegador é escolha do aparelho (a permissão é do navegador) e
-- fica no próprio navegador, não aqui.
--
-- Depende de public.meu_usuario_id().
-- Pode rodar mais de uma vez. Desfazer: supabase/rollback/20261212_notificacao_preferencia_rollback.sql
-- =============================================================================

begin;

-- -----------------------------------------------------------------------------
-- 1. Tabela
-- -----------------------------------------------------------------------------
create table if not exists public.notificacao_preferencia (
  idusuario     bigint      primary key references public.users(id) on delete cascade,
  pedidos       boolean     not null default true,
  pagamentos    boolean     not null default true,
  mensagens     boolean     not null default true,
  favoritos     boolean     not null default true,
  atualizado_em timestamptz not null default now()
);

comment on table public.notificacao_preferencia is
  'Avisos que a pessoa quer receber (#202). Desligado = sem aviso na tela; o sino (notificacoes_app) guarda tudo.';
comment on column public.notificacao_preferencia.pedidos is
  'Pedido novo, aceito ou recusado, entrega, devolução, conclusão e cancelamento.';
comment on column public.notificacao_preferencia.pagamentos is
  'Pagamento confirmado, estorno, prazo de pagamento vencido e disputa.';
comment on column public.notificacao_preferencia.mensagens is
  'Mensagens do Chat e perguntas sobre os anúncios. Conversa silenciada (#199) continua sem aviso.';
comment on column public.notificacao_preferencia.favoritos is
  'Diária menor num item favoritado (#191).';

-- -----------------------------------------------------------------------------
-- 2. RLS
-- -----------------------------------------------------------------------------
alter table public.notificacao_preferencia enable row level security;

revoke all on public.notificacao_preferencia from anon, authenticated;
grant select, insert, update on public.notificacao_preferencia to authenticated;

drop policy if exists notificacao_preferencia_select_propria on public.notificacao_preferencia;
drop policy if exists notificacao_preferencia_insert_propria on public.notificacao_preferencia;
drop policy if exists notificacao_preferencia_update_propria on public.notificacao_preferencia;
create policy notificacao_preferencia_select_propria on public.notificacao_preferencia
  for select to authenticated
  using (idusuario = (select public.meu_usuario_id()));
create policy notificacao_preferencia_insert_propria on public.notificacao_preferencia
  for insert to authenticated
  with check (idusuario = (select public.meu_usuario_id()));
create policy notificacao_preferencia_update_propria on public.notificacao_preferencia
  for update to authenticated
  using (idusuario = (select public.meu_usuario_id()))
  with check (idusuario = (select public.meu_usuario_id()));

-- -----------------------------------------------------------------------------
-- 3. Blindagem (SECURITY INVOKER: confere current_user, #187)
-- -----------------------------------------------------------------------------
create or replace function public.fn_notificacao_preferencia_blindagem()
returns trigger
language plpgsql
security invoker
set search_path = public
as $$
begin
  new.atualizado_em := now();

  if current_user not in ('anon', 'authenticated') then
    return new;
  end if;

  -- O app nunca escolhe de quem é a linha: é sempre de quem está logado.
  new.idusuario := public.meu_usuario_id();
  if new.idusuario is null then
    raise exception 'Entre na sua conta para salvar as notificações.' using errcode = '42501';
  end if;

  return new;
end;
$$;

drop trigger if exists trg_notificacao_preferencia_blindagem on public.notificacao_preferencia;
create trigger trg_notificacao_preferencia_blindagem
  before insert or update on public.notificacao_preferencia
  for each row execute function public.fn_notificacao_preferencia_blindagem();

commit;

-- -----------------------------------------------------------------------------
-- Conferência (rode depois; não grava nada, só conta):
--   select
--     (select count(*) from public.notificacao_preferencia) as preferencias,
--     (select relrowsecurity from pg_class where oid = 'public.notificacao_preferencia'::regclass) as rls_ligada,  -- esperado true
--     (select count(*) from pg_policies where tablename = 'notificacao_preferencia') as politicas,               -- esperado 3
--     (select bool_or(p.prosecdef) from pg_trigger t join pg_proc p on p.oid = t.tgfoid
--       where t.tgname = 'trg_notificacao_preferencia_blindagem') as blindagem_definer;                         -- esperado false
-- -----------------------------------------------------------------------------
