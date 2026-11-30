-- =============================================================================
-- CPF criptografado no banco (RF002, RNF010) e aceite da Política de Privacidade
-- (RNF006).
--
--   * users.cpf passa a guardar o CPF cifrado com AES-256 (pgp_sym_encrypt).
--   * users.cpf_hash guarda HMAC-SHA-256 do CPF, para barrar duplicados.
--   * A chave é gerada aqui e fica no Supabase Vault. Nunca vai para o cliente.
--   * O próprio usuário lê o seu CPF pela função meu_cpf().
--   * users.aceite_privacidade_em registra quando o usuário aceitou a política.
--
-- Os CPFs já gravados são convertidos no final. Para desfazer:
-- supabase/rollback/20261130_cpf_criptografado_aceite_rollback.sql
-- Rodar uma única vez, inteiro (é uma transação).
-- =============================================================================
begin;

create schema if not exists privado;
revoke all on schema privado from public, anon, authenticated;

do $$
begin
  if not exists (select 1 from vault.decrypted_secrets where name = 'cpf_chave') then
    perform vault.create_secret(
      encode(extensions.gen_random_bytes(32), 'hex'),
      'cpf_chave',
      'Chave de criptografia do CPF (AlugApp). Não apagar: sem ela os CPFs são perdidos.'
    );
  end if;
end $$;

create or replace function privado.chave_cpf()
returns text
language sql stable security definer
set search_path = ''
as $$
  select decrypted_secret from vault.decrypted_secrets where name = 'cpf_chave';
$$;

create or replace function privado.decifrar_cpf(p_cifrado text)
returns text
language sql stable security definer
set search_path = ''
as $$
  select extensions.pgp_sym_decrypt(
    decode(substr(p_cifrado, length('enc:v1:') + 1), 'base64'),
    privado.chave_cpf()
  );
$$;

create or replace function privado.hash_cpf(p_cpf text)
returns text
language sql stable security definer
set search_path = ''
as $$
  select encode(
    extensions.hmac(regexp_replace(p_cpf, '\D', '', 'g'), privado.chave_cpf(), 'sha256'),
    'hex'
  );
$$;

revoke all on function privado.chave_cpf() from public, anon, authenticated;
revoke all on function privado.decifrar_cpf(text) from public, anon, authenticated;
revoke all on function privado.hash_cpf(text) from public, anon, authenticated;

alter table public.users
  add column if not exists cpf_hash text,
  add column if not exists aceite_privacidade_em timestamptz;

-- Cifra o CPF em qualquer gravação (inclusive de versões antigas do app, que
-- ainda enviam o número aberto) e fixa a data do aceite no relógio do servidor.
create or replace function privado.fn_users_cpf_aceite()
returns trigger
language plpgsql security definer
set search_path = ''
as $$
declare
  v_digitos text;
begin
  if new.cpf like 'enc:v1:%' then
    v_digitos := privado.decifrar_cpf(new.cpf);  -- falha se não foi cifrado aqui
  else
    v_digitos := regexp_replace(new.cpf, '\D', '', 'g');
    if length(v_digitos) <> 11 then
      raise exception 'CPF inválido' using errcode = '22023';
    end if;
    new.cpf := 'enc:v1:' || replace(
      encode(
        extensions.pgp_sym_encrypt(v_digitos, privado.chave_cpf(), 'cipher-algo=aes256'),
        'base64'),
      E'\n', '');
  end if;
  new.cpf_hash := privado.hash_cpf(v_digitos);

  if tg_op = 'UPDATE' and old.aceite_privacidade_em is not null then
    new.aceite_privacidade_em := old.aceite_privacidade_em;
  elsif new.aceite_privacidade_em is not null then
    new.aceite_privacidade_em := now();
  end if;

  return new;
end;
$$;
revoke all on function privado.fn_users_cpf_aceite() from public, anon, authenticated;

drop trigger if exists trg_users_cpf_aceite on public.users;
create trigger trg_users_cpf_aceite
  before insert or update on public.users
  for each row execute function privado.fn_users_cpf_aceite();

-- Converte os CPFs já cadastrados (o gatilho acima faz a cifragem).
update public.users set cpf = cpf where cpf not like 'enc:v1:%';

alter table public.users drop constraint if exists users_cpf_key;
create unique index if not exists users_cpf_hash_key on public.users (cpf_hash);

create or replace function public.meu_cpf()
returns text
language sql stable security definer
set search_path = ''
as $$
  select privado.decifrar_cpf(u.cpf)
  from public.users u
  where u.auth_id = auth.uid() and u.cpf like 'enc:v1:%';
$$;
revoke all on function public.meu_cpf() from public, anon, authenticated;
grant execute on function public.meu_cpf() to authenticated;

create or replace function public.cadastro_existe(
  p_email text default null,
  p_phone text default null,
  p_cpf   text default null
)
returns boolean
language sql stable security definer
set search_path = public
as $$
  select exists (
    select 1 from public.users u
    where (p_email is not null and lower(u.email) = lower(trim(p_email)))
       or (p_phone is not null and u.phone = p_phone)
       or (p_cpf   is not null and u.cpf_hash = privado.hash_cpf(p_cpf))
  );
$$;

-- Mesma função de antes, com p_aceite. O valor padrão mantém o app antigo
-- funcionando (cadastra sem registrar aceite).
drop function if exists public.criar_perfil_cadastro(uuid, text, text, text, date, text, text, text, text, text, text, text, text, text);

create or replace function public.criar_perfil_cadastro(
  p_auth_id     uuid,
  p_full_name   text,
  p_email       text,
  p_cpf         text,
  p_birth_date  date,
  p_phone       text,
  p_gender      text,
  p_cep         text,
  p_rua         text,
  p_numero      text,
  p_complemento text,
  p_bairro      text,
  p_cidade      text,
  p_estado      text,
  p_aceite      boolean default false
)
returns void
language plpgsql security definer
set search_path = public
as $$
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
    cep, rua, numero, complemento, bairro, cidade, estado, aceite_privacidade_em
  ) values (
    p_auth_id, p_full_name, lower(trim(p_email)), p_cpf, p_birth_date, p_phone, p_gender,
    p_cep, p_rua, p_numero, p_complemento, p_bairro, p_cidade, p_estado,
    case when p_aceite then now() end
  );
end;
$$;
revoke all on function public.criar_perfil_cadastro(uuid, text, text, text, date, text, text, text, text, text, text, text, text, text, boolean)
  from public, anon, authenticated;
grant execute on function public.criar_perfil_cadastro(uuid, text, text, text, date, text, text, text, text, text, text, text, text, text, boolean)
  to anon, authenticated;

notify pgrst, 'reload schema';

commit;
