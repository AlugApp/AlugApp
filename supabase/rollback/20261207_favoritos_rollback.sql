-- Desfaz 20261207_favoritos.sql.
-- Antes de rodar, volte o app para a versão anterior: o coração dos cards, a
-- tela do item e a tela Favoritos usam a tabela e as RPCs abaixo. (Sem a
-- tabela, o app novo esconde os corações, mas a tela Favoritos fica vazia.)
-- ATENÇÃO: apaga os favoritos de todos os usuários e os avisos de preço menor.
-- Se quiser guardar, exporte public.favorito antes.
begin;

drop trigger if exists trg_favorito_avisa_preco on public.item;
drop function if exists public.fn_favorito_avisa_preco();
drop function if exists public.contar_favoritos_meus_itens();
drop function if exists public.total_favoritos_item(integer);

delete from public.notificacoes_app where tipo = 'favorito_preco';

drop table if exists public.favorito;
drop function if exists public.fn_favorito_blindagem();

commit;
