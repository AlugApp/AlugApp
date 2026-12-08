-- =============================================================================
-- Termos de Uso versionados com aceite obrigatório (RF047)
--
--   * users.aceite_termos_em / users.aceite_termos_versao registram quando e
--     qual versão dos Termos o usuário aceitou.
--   * termos_versao_vigente() diz a versão em vigor. Tem de ser igual a
--     VERSAO_TERMOS em src/lib/termos.ts; ao mudar os Termos, mudar os dois e
--     todos terão de aceitar a versão nova ao entrar no app.
--   * aceitar_termos(p_versao) é o único jeito de o app gravar o aceite; a
--     data vem do relógio do servidor.
--   * criar_perfil_cadastro ganha p_versao_termos (cadastro por e-mail já
--     registra o aceite dos Termos junto com o da Política de Privacidade).
--   * O gatilho trg_users_termos_protege impede o app de gravar ou trocar
--     esses dois campos direto na tabela.
--
-- Nenhum dado existente é alterado. Pode rodar mais de uma vez.
-- Desfazer: supabase/rollback/20261215_termos_uso_rollback.sql
-- =============================================================================
begin;

alter table public.users
  add column if not exists aceite_termos_em timestamptz,
  add column if not exists aceite_termos_versao text;

-- -----------------------------------------------------------------------------
-- Versão vigente
-- -----------------------------------------------------------------------------
create or replace function public.termos_versao_vigente()
returns text
language sql immutable
set search_path = ''
as $$
  select '2026-12-v1'::text;
$$;
revoke all on function public.termos_versao_vigente() from public, anon, authenticated;
grant execute on function public.termos_versao_vigente() to anon, authenticated;

-- -----------------------------------------------------------------------------
-- O app não grava o aceite direto na tabela
-- -----------------------------------------------------------------------------
-- security invoker: current_user é o papel de quem fez a operação. RPCs
-- security definer (aceitar_termos, criar_perfil_cadastro), o painel e as
-- Edge Functions passam direto. Gatilho não exige permissão de uso do schema
-- privado na hora de disparar.
create or replace function privado.fn_users_termos_protege()
returns trigger
language plpgsql security invoker
set search_path = ''
as $$
begin
  if current_user not in ('anon', 'authenticated') then
    return new;
  end if;

  if tg_op = 'UPDATE' then
    -- Mesmo padrão de aceite_privacidade_em: valores antigos ficam.
    new.aceite_termos_em := old.aceite_termos_em;
    new.aceite_termos_versao := old.aceite_termos_versao;
  elsif new.aceite_termos_versao is distinct from public.termos_versao_vigente() then
    -- Perfil novo criado pelo app (completar perfil): só vale a versão
    -- vigente, com a hora do servidor.
    new.aceite_termos_em := null;
    new.aceite_termos_versao := null;
  else
    new.aceite_termos_em := now();
  end if;

  return new;
end;
$$;
revoke all on function privado.fn_users_termos_protege() from public, anon, authenticated;

drop trigger if exists trg_users_termos_protege on public.users;
create trigger trg_users_termos_protege
  before insert or update on public.users
  for each row execute function privado.fn_users_termos_protege();

-- -----------------------------------------------------------------------------
-- Aceite pela tela do app
-- -----------------------------------------------------------------------------
create or replace function public.aceitar_termos(p_versao text)
returns timestamptz
language plpgsql security definer
set search_path = public
as $$
declare
  v_id bigint := public.meu_usuario_id();
  v_agora timestamptz := now();
begin
  if v_id is null then
    raise exception 'Entre na sua conta para aceitar os Termos de Uso.' using errcode = '42501';
  end if;

  if p_versao is distinct from public.termos_versao_vigente() then
    raise exception 'Versão dos Termos desatualizada. Recarregue a página.' using errcode = '22023';
  end if;

  update public.users
     set aceite_termos_em = v_agora,
         aceite_termos_versao = p_versao
   where id = v_id;

  return v_agora;
end;
$$;
revoke all on function public.aceitar_termos(text) from public, anon, authenticated;
grant execute on function public.aceitar_termos(text) to authenticated;

-- -----------------------------------------------------------------------------
-- Cadastro por e-mail: mesma função de 20261130, com p_versao_termos no fim.
-- O valor padrão mantém o app antigo funcionando (cadastra sem o aceite dos
-- Termos, que será pedido na primeira entrada).
-- -----------------------------------------------------------------------------
drop function if exists public.criar_perfil_cadastro(uuid, text, text, text, date, text, text, text, text, text, text, text, text, text, boolean);

create or replace function public.criar_perfil_cadastro(
  p_auth_id        uuid,
  p_full_name      text,
  p_email          text,
  p_cpf            text,
  p_birth_date     date,
  p_phone          text,
  p_gender         text,
  p_cep            text,
  p_rua            text,
  p_numero         text,
  p_complemento    text,
  p_bairro         text,
  p_cidade         text,
  p_estado         text,
  p_aceite         boolean default false,
  p_versao_termos  text default null
)
returns void
language plpgsql security definer
set search_path = public
as $$
declare
  v_aceita_termos boolean := p_versao_termos is not distinct from public.termos_versao_vigente();
begin
  if not exists (
    select 1 from auth.users a
    where a.id = p_auth_id
      and lower(a.email) = lower(trim(p_email))
      and (a.id = auth.uid() or a.created_at > now() - interval '1 hour')
  ) then
    raise exception 'Conta de autenticação inválida para criar o perfil'
      using errcode = '42501';
  end if;

  if exists (select 1 from public.users where auth_id = p_auth_id) then
    raise exception 'Já existe um perfil para esta conta' using errcode = '42501';
  end if;

  insert into public.users (
    auth_id, "fullName", email, cpf, "birthDate", phone, gender,
    cep, rua, numero, complemento, bairro, cidade, estado, aceite_privacidade_em,
    aceite_termos_em, aceite_termos_versao
  ) values (
    p_auth_id, p_full_name, lower(trim(p_email)), p_cpf, p_birth_date, p_phone, p_gender,
    p_cep, p_rua, p_numero, p_complemento, p_bairro, p_cidade, p_estado,
    case when p_aceite then now() end,
    case when v_aceita_termos then now() end,
    case when v_aceita_termos then p_versao_termos end
  );
end;
$$;
revoke all on function public.criar_perfil_cadastro(uuid, text, text, text, date, text, text, text, text, text, text, text, text, text, boolean, text)
  from public, anon, authenticated;
grant execute on function public.criar_perfil_cadastro(uuid, text, text, text, date, text, text, text, text, text, text, text, text, text, boolean, text)
  to anon, authenticated;

notify pgrst, 'reload schema';

commit;
