-- Desfaz 20261214_storage_listagem.sql (#205).
-- ATENÇÃO: volta a deixar qualquer pessoa, mesmo sem login, listar todos os
-- arquivos dos buckets items (inclusive fotos de vistoria) e avatars.
-- Só use se a migração quebrar o envio de fotos.
begin;

drop policy if exists items_select_dono on storage.objects;
drop policy if exists avatars_select_proprio on storage.objects;

drop policy if exists "Public read" on storage.objects;
create policy "Public read" on storage.objects
  for select using (bucket_id = 'items');

drop policy if exists avatars_public_read on storage.objects;
create policy avatars_public_read on storage.objects
  for select using (bucket_id = 'avatars');

commit;
