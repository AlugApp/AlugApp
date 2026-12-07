-- Desfaz 20261213_varredura_seguranca.sql (#205).
-- ATENÇÃO: reabre as falhas que a migração fecha (perfil com e-mail de outra
-- pessoa, banido gravando, visitante lendo anúncios e perfis, CPF consultável
-- por visitante, upload em qualquer caminho). Só use se a migração quebrar o
-- app, e rode a migração de novo assim que possível.
-- As coordenadas arredondadas não voltam a ser exatas.
begin;

drop trigger if exists trg_00_users_insert_conta on public.users;
drop function if exists public.fn_users_insert_conta();
drop policy if exists users_insert_proprio on public.users;
create policy users_insert_proprio on public.users
  for insert to authenticated
  with check (auth_id = (select auth.uid()));
drop index if exists public.users_email_lower_uidx;

do $$
declare
  v_tabela text;
begin
  foreach v_tabela in array array[
    'item', 'fotoitem', 'solicitacao_aluguel', 'mensagem', 'mensagem_conversa',
    'avaliacao', 'favorito', 'users'
  ] loop
    if to_regclass('public.' || v_tabela) is not null then
      execute format('drop trigger if exists trg_00_bloqueia_banido on public.%I', v_tabela);
    end if;
  end loop;
end;
$$;
drop function if exists public.fn_bloqueia_usuario_banido();

grant select on public.item, public.fotoitem, public.avaliacao, public.perfil_publico to anon;
drop trigger if exists trg_item_coord_aproximada on public.item;
drop function if exists public.fn_item_coord_aproximada();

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
revoke all on function public.cadastro_existe(text, text, text) from public, anon, authenticated;
grant execute on function public.cadastro_existe(text, text, text) to anon, authenticated;

create or replace function privado.fn_users_cpf_aceite()
returns trigger
language plpgsql security definer
set search_path = ''
as $$
declare
  v_digitos text;
begin
  if new.cpf like 'enc:v1:%' then
    v_digitos := privado.decifrar_cpf(new.cpf);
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
drop function if exists privado.cpf_valido(text);

drop trigger if exists trg_00_solicitacao_colunas_cliente on public.solicitacao_aluguel;
drop function if exists public.fn_solicitacao_colunas_cliente();

create policy item_delete_dono on public.item
  for delete to authenticated using (idlocador = (select auth.uid()));

drop policy if exists items_upload_dono on storage.objects;
create policy items_upload_autenticado on storage.objects
  for insert to authenticated
  with check (bucket_id = 'items');
update storage.buckets set allowed_mime_types = null, file_size_limit = null
 where id in ('items', 'avatars');

drop trigger if exists trg_fotoitem_url_projeto on public.fotoitem;
drop function if exists public.fn_fotoitem_url_projeto();
drop trigger if exists trg_users_avatar_projeto on public.users;
drop function if exists public.fn_users_avatar_projeto();

drop trigger if exists trg_pagamento_apos_cancelamento on public.pagamento;
drop function if exists public.fn_pagamento_apos_cancelamento();

drop function if exists public.usuario_ativo();
drop function if exists public.email_da_sessao();

commit;
