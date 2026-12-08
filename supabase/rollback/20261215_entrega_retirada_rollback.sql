begin;
drop function if exists public.alterar_local_aluguel(integer, text, double precision, double precision);
drop function if exists public.local_do_aluguel(integer);
drop table if exists public.solicitacao_local;
drop trigger if exists trg_solicitacao_modalidade on public.solicitacao_aluguel;
drop function if exists public.fn_solicitacao_modalidade();
alter table public.solicitacao_aluguel drop column if exists modalidade_entrega;
commit;
