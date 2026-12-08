-- =============================================================================
-- Desfaz 20261216_anuncio_protecao.sql.
--   * remove o gatilho trg_item_protecao, privado.fn_item_protecao e
--     admin_definir_sugere_video;
--   * remove as colunas item.valor_reposicao, item.diaria_atraso,
--     item.exige_video, item.aviso_sem_caucao_aceito_em e
--     categoria.sugere_video (os valores gravados se perdem).
-- O app novo manda essas colunas ao criar e editar anúncio: publicar a versão
-- anterior do app antes de rodar este rollback. Pode rodar mais de uma vez.
-- =============================================================================
begin;

drop trigger if exists trg_item_protecao on public.item;
drop function if exists privado.fn_item_protecao();
drop function if exists public.admin_definir_sugere_video(integer, boolean);

alter table public.item
  drop constraint if exists chk_item_valor_reposicao,
  drop constraint if exists chk_item_diaria_atraso;

alter table public.item
  drop column if exists valor_reposicao,
  drop column if exists diaria_atraso,
  drop column if exists exige_video,
  drop column if exists aviso_sem_caucao_aceito_em;

alter table public.categoria
  drop column if exists sugere_video;

notify pgrst, 'reload schema';

commit;
