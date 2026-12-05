-- Desfaz 20261208_limites_campos.sql (#197).
-- Só tira as conferências do banco; nenhum dado é apagado ou alterado.
-- O app continua limitando os campos na tela.
begin;

drop trigger if exists trg_item_limites on public.item;
drop function if exists public.fn_item_limites();

drop trigger if exists trg_avaliacao_limites on public.avaliacao;
drop function if exists public.fn_avaliacao_limites();

drop trigger if exists trg_solicitacao_limites on public.solicitacao_aluguel;
drop function if exists public.fn_solicitacao_limites();

drop trigger if exists trg_users_limites on public.users;
drop function if exists public.fn_users_limites();

commit;
