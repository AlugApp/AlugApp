-- Varredura de segurança (#205), parte 2: listagem do Storage.
--
-- Problema: as regras "Public read" (bucket items) e "avatars_public_read"
-- (bucket avatars) liberavam SELECT em storage.objects para todos os papéis,
-- inclusive quem não fez login. Com a chave pública do site, qualquer pessoa
-- listava todos os arquivos dos buckets, inclusive as fotos de vistoria dos
-- aluguéis (items/rental/...), e os nomes dos avatares (o id de cada conta).
--
-- Correção: cada pessoa logada só "enxerga" (lista) os próprios arquivos, com a
-- mesma regra do upload. Os buckets continuam públicos: a foto abre normalmente
-- pelo endereço público (/storage/v1/object/public/...), que não passa por
-- estas regras. O app não usa list(), download() nem remove() do Storage.
--
-- Desfazer: supabase/rollback/20261214_storage_listagem_rollback.sql
begin;

drop policy if exists "Public read" on storage.objects;
drop policy if exists avatars_public_read on storage.objects;

-- items: foto do próprio anúncio (<iditem>-...) ou de um aluguel de que participa
-- (rental/<idsolicitacao>-...). Mesma regra de items_upload_dono.
drop policy if exists items_select_dono on storage.objects;
create policy items_select_dono on storage.objects
  for select to authenticated
  using (
    bucket_id = 'items'
    and (
      exists (
        select 1 from public.item i
        where i.iditem::text = split_part(name, '-', 1)
          and i.idlocador = (select auth.uid())
      )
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

-- avatars: só o próprio arquivo (<auth id>.<ext>), igual a avatars_insert_proprio
-- e avatars_update_proprio. O upsert da foto de perfil precisa desta leitura.
drop policy if exists avatars_select_proprio on storage.objects;
create policy avatars_select_proprio on storage.objects
  for select to authenticated
  using (bucket_id = 'avatars' and split_part(name, '.', 1) = (select auth.uid())::text);

commit;

-- -----------------------------------------------------------------------------
-- Conferência (rode depois; só lista nomes de regras):
--   select policyname, cmd, roles from pg_policies
--    where schemaname = 'storage' and tablename = 'objects' order by policyname;
-- Esperado: avatars_insert_proprio, avatars_select_proprio, avatars_update_proprio,
--           items_select_dono, items_upload_dono (e nenhuma regra para "public").
-- -----------------------------------------------------------------------------
