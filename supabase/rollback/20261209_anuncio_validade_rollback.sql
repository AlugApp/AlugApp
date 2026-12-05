-- Desfaz 20261209_anuncio_validade.sql (#198).
-- Antes de rodar, volte o app para a versão anterior: o Início filtra por
-- item.expira_em e Meus Anúncios mostra a validade. (Sem a coluna, o app novo
-- mostra todos os anúncios, como antes, mas a renovação para de funcionar.)
-- ATENÇÃO: apaga a data de validade de todos os anúncios.
begin;

drop trigger if exists trg_solicitacao_00_item_expirado on public.solicitacao_aluguel;
drop function if exists public.fn_solicitacao_item_expirado();

drop trigger if exists trg_item_validade on public.item;
drop function if exists public.fn_item_validade();

drop index if exists public.item_expira_em_idx;
alter table public.item drop column if exists expira_em;

commit;
