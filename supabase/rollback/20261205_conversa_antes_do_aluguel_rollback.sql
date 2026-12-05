-- Desfaz 20261205_conversa_antes_do_aluguel.sql.
-- Antes de rodar, volte o app para a versão anterior: o Chat e a tela do item
-- novos usam as tabelas e a RPC abaixo.
-- ATENÇÃO: apaga as conversas antes do aluguel e as mensagens delas. Se quiser
-- guardar, exporte public.conversa_item e public.mensagem_conversa antes.
begin;

do $$
declare
  t text;
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    foreach t in array array['mensagem_conversa', 'conversa_item'] loop
      if exists (select 1 from pg_publication_tables
                 where pubname = 'supabase_realtime'
                   and schemaname = 'public' and tablename = t) then
        execute format('alter publication supabase_realtime drop table public.%I', t);
      end if;
    end loop;
  end if;
end $$;

drop trigger if exists trg_conversa_fecha_aluguel_concluido on public.solicitacao_aluguel;
drop function if exists public.fn_conversa_fecha_aluguel_concluido();
drop trigger if exists trg_conversa_fecha_anuncio_removido on public.item;
drop function if exists public.fn_conversa_fecha_anuncio_removido();
drop function if exists public.abrir_conversa_item(integer);

delete from public.notificacoes_app where tipo = 'conversa_nova';

drop table if exists public.mensagem_conversa;
drop function if exists public.fn_mensagem_conversa_blindagem();
drop function if exists public.fn_notificar_conversa_nova();
drop table if exists public.conversa_item;

commit;
