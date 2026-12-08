-- =============================================================================
-- Desfaz 20261230_reputacao_factual.sql: remove a função reputacao_factual.
-- Não apaga dados (a função só lê).
-- O app novo chama reputacao_factual: sem a função, o selo some do perfil
-- público e do cartão do pedido, sem erro na tela.
-- Pode rodar mais de uma vez.
-- =============================================================================
begin;

drop function if exists public.reputacao_factual(bigint);

notify pgrst, 'reload schema';

commit;
