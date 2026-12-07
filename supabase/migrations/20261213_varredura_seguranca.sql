-- =============================================================================
-- Issue #205 — Varredura de segurança (06/12/2026)
-- =============================================================================
-- Fecha as falhas encontradas na revisão do banco e nos testes feitos em
-- produção sem conta:
--
--   1. users: o perfil criado direto pelo app (login Google) grava sempre o
--      e-mail da própria conta, com a data do servidor e sem banimento
--      escolhido pelo cliente. Antes dava para gravar o e-mail de um
--      administrador e passar por admin no estorno (mp-estornar-pagamento).
--   2. Banimento vale no banco: usuário banido não grava anúncio, foto,
--      pedido, mensagem, avaliação, favorito nem perfil, nem sobe arquivo.
--   3. Visitante sem conta (anon) não lê mais anúncios, fotos, avaliações e
--      perfis: o app exige login para tudo. As coordenadas dos anúncios
--      passam a ser guardadas aproximadas (2 casas, ~1 km), como diz a
--      Política de Privacidade.
--   4. cadastro_existe: CPF só pode ser consultado por quem está logado e
--      ainda completando o próprio perfil (antes qualquer visitante
--      descobria se um CPF tinha conta). O servidor passa a validar os
--      dígitos do CPF (antes aceitava 000.000.000-00).
--   5. solicitacao_aluguel: prazo de pagamento, data do pedido e observações
--      não mudam pelo app; cada foto de prova só entra na própria etapa e
--      só como arquivo daquele aluguel no Storage do projeto.
--   6. item: o dono não apaga mais o anúncio de vez (exclusão é lógica, #20261204).
--   7. Storage: upload no bucket items só no caminho do próprio anúncio
--      (<iditem>-...) ou do próprio aluguel (rental/<idsolicitacao>-...);
--      buckets items e avatars aceitam só foto (JPG, PNG, WebP, GIF, AVIF, HEIC; sem SVG) de até 20 MB.
--      fotoitem.url_foto e users.avatar_url só apontam para o Storage do
--      projeto (ou para a foto do Google, no avatar).
--   8. pagamento: aprovado depois de o pedido ser cancelado ou recusado gera
--      alerta crítico em mp_alertas, para o admin estornar.
--
-- Gatilhos que olham current_user são SECURITY INVOKER (ver 20261206).
-- Pode rodar mais de uma vez. Desfazer: supabase/rollback/20261213_varredura_seguranca_rollback.sql
-- =============================================================================

begin;

-- -----------------------------------------------------------------------------
-- 0. Funções de apoio
-- -----------------------------------------------------------------------------

-- E-mail da conta logada, lido do Auth (não do perfil, que o cliente grava).
create or replace function public.email_da_sessao()
returns text
language sql stable security definer
set search_path = ''
as $$
  select lower(u.email) from auth.users u where u.id = auth.uid();
$$;
revoke all on function public.email_da_sessao() from public, anon, authenticated;
grant execute on function public.email_da_sessao() to authenticated;

-- Conta logada sem banimento. Visitante (sem conta) conta como ativo: ele já
-- não tem permissão de escrita.
create or replace function public.usuario_ativo()
returns boolean
language sql stable security definer
set search_path = public
as $$
  select not exists (
    select 1 from public.users
    where auth_id = auth.uid() and coalesce(is_banned, false)
  );
$$;
revoke all on function public.usuario_ativo() from public, anon, authenticated;
grant execute on function public.usuario_ativo() to authenticated;

-- CPF pelo algoritmo dos dígitos verificadores (igual a validateCPF do app).
create or replace function privado.cpf_valido(p_digitos text)
returns boolean
language plpgsql immutable
set search_path = ''
as $$
declare
  v_soma  int;
  v_resto int;
  i       int;
begin
  if p_digitos !~ '^[0-9]{11}$' or p_digitos ~ '^(\d)\1{10}$' then
    return false;
  end if;

  v_soma := 0;
  for i in 1..9 loop
    v_soma := v_soma + substr(p_digitos, i, 1)::int * (11 - i);
  end loop;
  v_resto := v_soma % 11;
  if (case when v_resto < 2 then 0 else 11 - v_resto end) <> substr(p_digitos, 10, 1)::int then
    return false;
  end if;

  v_soma := 0;
  for i in 1..10 loop
    v_soma := v_soma + substr(p_digitos, i, 1)::int * (12 - i);
  end loop;
  v_resto := v_soma % 11;
  return (case when v_resto < 2 then 0 else 11 - v_resto end) = substr(p_digitos, 11, 1)::int;
end;
$$;
revoke all on function privado.cpf_valido(text) from public, anon, authenticated;

-- -----------------------------------------------------------------------------
-- 1. users: perfil criado pelo app grava o e-mail da própria conta
-- -----------------------------------------------------------------------------
create or replace function public.fn_users_insert_conta()
returns trigger
language plpgsql security invoker
set search_path = public
as $$
declare
  v_email text;
begin
  -- criar_perfil_cadastro e o painel rodam como dono e já validam o e-mail.
  if current_user not in ('anon', 'authenticated') then
    return new;
  end if;

  v_email := public.email_da_sessao();
  if v_email is null then
    raise exception 'Entre na sua conta para criar o perfil.' using errcode = '42501';
  end if;

  new.email      := v_email;
  new.is_banned  := false;
  new.created_at := now();
  return new;
end;
$$;

drop trigger if exists trg_00_users_insert_conta on public.users;
create trigger trg_00_users_insert_conta
  before insert on public.users
  for each row execute function public.fn_users_insert_conta();

drop policy if exists users_insert_proprio on public.users;
create policy users_insert_proprio on public.users
  for insert to authenticated
  with check (
    auth_id = (select auth.uid())
    and lower(email) = (select public.email_da_sessao())
  );

-- Um e-mail por perfil, sem diferença de maiúsculas. Só cria se não houver
-- repetidos (a conferência no fim mostra se ficou faltando).
do $$
begin
  if not exists (
    select 1 from public.users
    where email is not null
    group by lower(email) having count(*) > 1
  ) then
    create unique index if not exists users_email_lower_uidx on public.users (lower(email));
  else
    raise notice 'Há e-mails repetidos em public.users: o índice users_email_lower_uidx não foi criado.';
  end if;
end;
$$;

-- -----------------------------------------------------------------------------
-- 2. Banimento vale no banco
-- -----------------------------------------------------------------------------
create or replace function public.fn_bloqueia_usuario_banido()
returns trigger
language plpgsql security invoker
set search_path = public
as $$
begin
  if current_user in ('anon', 'authenticated') and not public.usuario_ativo() then
    raise exception 'Sua conta está bloqueada. Fale com o suporte do AlugApp.' using errcode = '42501';
  end if;
  return new;
end;
$$;

do $$
declare
  v_tabela text;
  v_eventos text;
begin
  foreach v_tabela in array array[
    'item', 'fotoitem', 'solicitacao_aluguel', 'mensagem', 'mensagem_conversa',
    'avaliacao', 'favorito', 'users'
  ] loop
    if to_regclass('public.' || v_tabela) is not null then
      -- users: o perfil nasce pelo cadastro; banido só não altera mais.
      v_eventos := case when v_tabela = 'users' then 'update' else 'insert or update' end;
      execute format('drop trigger if exists trg_00_bloqueia_banido on public.%I', v_tabela);
      execute format(
        'create trigger trg_00_bloqueia_banido before %s on public.%I
           for each row execute function public.fn_bloqueia_usuario_banido()',
        v_eventos, v_tabela);
    end if;
  end loop;
end;
$$;

-- -----------------------------------------------------------------------------
-- 3. Visitante sem conta não lê o catálogo; coordenadas aproximadas
-- -----------------------------------------------------------------------------
-- O app (site e Android) só mostra anúncios, fotos, avaliações e perfis depois
-- do login. Categoria continua aberta (não tem dado de ninguém).
revoke select on public.item, public.fotoitem, public.avaliacao from anon;
revoke select on public.perfil_publico from anon;

create or replace function public.fn_item_coord_aproximada()
returns trigger
language plpgsql security invoker
set search_path = public
as $$
begin
  -- 2 casas decimais ≈ 1,1 km: dá a distância sem apontar a casa de ninguém.
  if new.latitude is not null then
    new.latitude := round(new.latitude::numeric, 2);
  end if;
  if new.longitude is not null then
    new.longitude := round(new.longitude::numeric, 2);
  end if;
  return new;
end;
$$;

drop trigger if exists trg_item_coord_aproximada on public.item;
create trigger trg_item_coord_aproximada
  before insert or update of latitude, longitude on public.item
  for each row execute function public.fn_item_coord_aproximada();

-- Arredonda o que já foi gravado (o gatilho acima faz o arredondamento).
update public.item
   set latitude = latitude, longitude = longitude
 where (latitude  is not null and latitude::numeric  <> round(latitude::numeric, 2))
    or (longitude is not null and longitude::numeric <> round(longitude::numeric, 2));

-- -----------------------------------------------------------------------------
-- 4. cadastro_existe: CPF só para quem completa o próprio perfil; CPF válido
-- -----------------------------------------------------------------------------
create or replace function public.cadastro_existe(
  p_email text default null,
  p_phone text default null,
  p_cpf   text default null
)
returns boolean
language plpgsql stable security definer
set search_path = public
as $$
begin
  -- O CPF só é conferido na tela "Completar perfil" (login Google): conta
  -- logada e ainda sem perfil. O cadastro por e-mail confere o CPF dentro de
  -- criar_perfil_cadastro.
  if p_cpf is not null and (
       auth.uid() is null
       or exists (select 1 from public.users where auth_id = auth.uid())
     ) then
    raise exception 'Consulta não permitida.' using errcode = '42501';
  end if;

  return exists (
    select 1 from public.users u
    where (p_email is not null and lower(u.email) = lower(trim(p_email)))
       or (p_phone is not null and u.phone = p_phone)
       or (p_cpf   is not null and u.cpf_hash = privado.hash_cpf(p_cpf))
  );
end;
$$;
revoke all on function public.cadastro_existe(text, text, text) from public, anon, authenticated;
grant execute on function public.cadastro_existe(text, text, text) to anon, authenticated;

-- Mesma função de 20261130, agora conferindo os dígitos do CPF novo.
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
    if not privado.cpf_valido(v_digitos) then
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

-- -----------------------------------------------------------------------------
-- 5. solicitacao_aluguel: colunas que o app não muda e fotos de prova
-- -----------------------------------------------------------------------------
-- Roda antes dos outros gatilhos (nome trg_00_...), então vê só o que o
-- cliente mandou; o prazo de pagamento que o servidor define no aceite não é
-- afetado.
create or replace function public.fn_solicitacao_colunas_cliente()
returns trigger
language plpgsql security invoker
set search_path = public
as $$
declare
  v_prefixo text;
begin
  if current_user not in ('anon', 'authenticated') or old.eh_moderacao then
    return new;
  end if;

  if new.pagamento_expira_em is distinct from old.pagamento_expira_em
     or new.data_solicitacao  is distinct from old.data_solicitacao
     or new.observacoes       is distinct from old.observacoes then
    raise exception 'Não é permitido alterar o prazo, a data ou as observações do pedido'
      using errcode = '42501';
  end if;

  -- Foto de prova: só na própria etapa e só um arquivo deste aluguel.
  v_prefixo := '^https://[a-z0-9-]+\.supabase\.co/storage/v1/object/public/items/rental/'
               || old.idsolicitacao || '-';

  if new.foto_antes_url is distinct from old.foto_antes_url then
    if not (old.status = 'aprovado' and new.status = 'aguardando_entrega')
       or coalesce(new.foto_antes_url, '') !~ v_prefixo then
      raise exception 'A foto antes da entrega só pode ser enviada ao entregar o item'
        using errcode = '42501';
    end if;
  end if;

  if new.foto_recebimento_url is distinct from old.foto_recebimento_url then
    if not (old.status = 'aguardando_entrega' and new.status = 'em_andamento')
       or coalesce(new.foto_recebimento_url, '') !~ v_prefixo then
      raise exception 'A foto do recebimento só pode ser enviada ao confirmar o recebimento'
        using errcode = '42501';
    end if;
  end if;

  if new.foto_devolucao_url is distinct from old.foto_devolucao_url then
    if not (old.status = 'em_andamento' and new.status = 'aguardando_devolucao')
       or coalesce(new.foto_devolucao_url, '') !~ v_prefixo then
      raise exception 'A foto da devolução só pode ser enviada ao devolver o item'
        using errcode = '42501';
    end if;
  end if;

  return new;
end;
$$;

drop trigger if exists trg_00_solicitacao_colunas_cliente on public.solicitacao_aluguel;
create trigger trg_00_solicitacao_colunas_cliente
  before update on public.solicitacao_aluguel
  for each row execute function public.fn_solicitacao_colunas_cliente();

-- -----------------------------------------------------------------------------
-- 6. item: exclusão só lógica para o dono (o admin continua podendo apagar)
-- -----------------------------------------------------------------------------
drop policy if exists item_delete_dono on public.item;

-- -----------------------------------------------------------------------------
-- 7. Storage e URLs de imagem
-- -----------------------------------------------------------------------------
drop policy if exists items_upload_autenticado on storage.objects;
drop policy if exists items_upload_dono on storage.objects;
create policy items_upload_dono on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'items'
    and (select public.usuario_ativo())
    and (
      -- foto do anúncio: <iditem>-<hora>-<n>, só do próprio anúncio
      exists (
        select 1 from public.item i
        where i.iditem::text = split_part(name, '-', 1)
          and i.idlocador = (select auth.uid())
      )
      -- foto de prova: rental/<idsolicitacao>-<etapa>-<hora>, só de quem participa
      or (
        name like 'rental/%'
        and exists (
          select 1 from public.solicitacao_aluguel s
          where s.idsolicitacao::text = split_part(substr(name, 8), '-', 1)
            and (s.idlocador = (select public.meu_usuario_id())
                 or s.idlocatario = (select public.meu_usuario_id()))
        )
      )
    )
  );

update storage.buckets
   set allowed_mime_types = array['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/avif', 'image/heic', 'image/heif'],  -- sem SVG: SVG pode levar script
       file_size_limit    = 20971520  -- 20 MB
 where id in ('items', 'avatars');

-- fotoitem.url_foto: arquivo do próprio anúncio no bucket items
create or replace function public.fn_fotoitem_url_projeto()
returns trigger
language plpgsql security invoker
set search_path = public
as $$
begin
  if current_user in ('anon', 'authenticated')
     and coalesce(new.url_foto, '') !~ (
       '^https://[a-z0-9-]+\.supabase\.co/storage/v1/object/public/items/' || new.iditem || '-'
     ) then
    raise exception 'A foto do anúncio precisa ser enviada pelo AlugApp' using errcode = '42501';
  end if;
  return new;
end;
$$;

drop trigger if exists trg_fotoitem_url_projeto on public.fotoitem;
create trigger trg_fotoitem_url_projeto
  before insert or update of url_foto on public.fotoitem
  for each row execute function public.fn_fotoitem_url_projeto();

-- users.avatar_url: foto enviada no Perfil (bucket avatars) ou a do Google
create or replace function public.fn_users_avatar_projeto()
returns trigger
language plpgsql security invoker
set search_path = public
as $$
begin
  if current_user not in ('anon', 'authenticated') or coalesce(new.avatar_url, '') = '' then
    return new;
  end if;
  -- Na edição, só confere quando a foto muda (fotos antigas continuam valendo).
  if tg_op = 'UPDATE' then
    if new.avatar_url is not distinct from old.avatar_url then
      return new;
    end if;
  end if;
  if new.avatar_url !~ '^https://[a-z0-9-]+\.supabase\.co/storage/v1/object/public/avatars/'
     and new.avatar_url !~ '^https://lh[0-9]\.googleusercontent\.com/' then
    raise exception 'A foto de perfil precisa ser enviada pelo AlugApp' using errcode = '42501';
  end if;
  return new;
end;
$$;

drop trigger if exists trg_users_avatar_projeto on public.users;
create trigger trg_users_avatar_projeto
  before insert or update of avatar_url on public.users
  for each row execute function public.fn_users_avatar_projeto();

-- -----------------------------------------------------------------------------
-- 8. Pagamento aprovado depois do cancelamento: alerta crítico
-- -----------------------------------------------------------------------------
-- O webhook grava a tentativa em public.pagamento antes de mudar status. Se o
-- pedido já foi cancelado/recusado (ou a transação cancelada por prazo), o
-- dinheiro ficou retido: o admin precisa estornar pelo Mercado Pago.
create or replace function public.fn_pagamento_apos_cancelamento()
returns trigger
language plpgsql security definer
set search_path = public
as $$
declare
  v_status_sol   text;
  v_status_trans text;
begin
  if new.status_mp is distinct from 'approved'
     or (tg_op = 'UPDATE' and old.status_mp is not distinct from 'approved') then
    return new;
  end if;

  select s.status into v_status_sol
  from public.solicitacao_aluguel s where s.idsolicitacao = new.idsolicitacao;

  select t.status_pagamento into v_status_trans
  from public.transacao_aluguel t where t.idtransacao = new.idtransacao;

  if v_status_sol in ('cancelado', 'rejeitado') or v_status_trans = 'cancelado' then
    insert into public.mp_alertas (tipo, severidade, idsolicitacao, mp_payment_id, detalhes)
    values (
      'pagamento_apos_cancelamento',
      'critical',
      new.idsolicitacao,
      new.mp_payment_id,
      jsonb_build_object(
        'status_pedido', v_status_sol,
        'status_transacao', v_status_trans,
        'valor_centavos', new.valor_centavos,
        'acao', 'Estornar pelo painel do Mercado Pago'
      )
    );
  end if;

  return new;
end;
$$;
revoke all on function public.fn_pagamento_apos_cancelamento() from public, anon, authenticated;

drop trigger if exists trg_pagamento_apos_cancelamento on public.pagamento;
create trigger trg_pagamento_apos_cancelamento
  after insert or update of status_mp on public.pagamento
  for each row execute function public.fn_pagamento_apos_cancelamento();

commit;

-- -----------------------------------------------------------------------------
-- Conferência (rode depois; não grava nada, só conta):
--   select
--     (select count(*) from public.users u join auth.users a on a.id = u.auth_id
--       where lower(u.email) <> lower(a.email))                                     as perfis_com_email_trocado,  -- esperado 0
--     (select count(*) from pg_indexes where indexname = 'users_email_lower_uidx')  as indice_email,              -- esperado 1
--     (select count(*) from pg_trigger where tgname = 'trg_00_bloqueia_banido')     as gatilhos_banido,           -- esperado 8
--     (select has_table_privilege('anon', 'public.item', 'select'))                 as anon_le_item,              -- esperado false
--     (select has_table_privilege('anon', 'public.perfil_publico', 'select'))       as anon_le_perfis,            -- esperado false
--     (select count(*) from public.item where latitude::numeric <> round(latitude::numeric, 2)) as coord_precisas, -- esperado 0
--     (select count(*) from pg_policies where policyname = 'item_delete_dono')      as delete_dono,               -- esperado 0
--     (select count(*) from pg_policies where policyname = 'items_upload_dono')     as upload_dono,               -- esperado 1
--     (select bool_or(p.prosecdef) from pg_trigger t join pg_proc p on p.oid = t.tgfoid
--       where t.tgname in ('trg_00_users_insert_conta', 'trg_00_bloqueia_banido',
--                          'trg_00_solicitacao_colunas_cliente', 'trg_item_coord_aproximada')) as gatilhos_definer; -- esperado false
-- -----------------------------------------------------------------------------
