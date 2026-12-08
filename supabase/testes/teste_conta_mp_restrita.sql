-- =============================================================================
-- Teste de 20261219_conta_mp_consulta_restrita.sql
-- =============================================================================
-- Rodar no Supabase: SQL Editor > New query > colar tudo > Run.
-- Só lê: não cria nem altera nenhuma linha (só a tabela temporária do resultado).
-- Mostra apenas OK / FALHOU (nenhum id, nome ou dado pessoal).
-- Simula um usuário logado qualquer (role + JWT, como a API faz), sem perfil e
-- sem pedido com ninguém, perguntando se um locador tem conta Mercado Pago ativa.
-- Antes da migration os dois casos do "usuário qualquer" dão FALHOU.
-- Pré-requisito: pelo menos um locador com conta Mercado Pago ativa e um pedido.
-- =============================================================================

create temp table if not exists resultado_conta_mp (
  ordem int, teste text, esperado text, obtido text, situacao text
);
truncate resultado_conta_mp;

do $$
declare
  v_locador bigint;
  v_pedido integer;
  v_servidor boolean;
  v_por_usuario boolean;
  v_por_pedido boolean;
begin
  -- ---------------------------------------------------------------- preparação
  select c.idusuario into v_locador
  from privado.contas_recebedor c
  where c.gateway = 'mercadopago' and c.status = 'ativa'
  order by c.idusuario limit 1;

  select s.idsolicitacao into v_pedido
  from public.solicitacao_aluguel s
  join privado.contas_recebedor c
    on c.idusuario = s.idlocador and c.gateway = 'mercadopago' and c.status = 'ativa'
  where s.eh_moderacao = false
  order by s.idsolicitacao limit 1;

  insert into resultado_conta_mp values (1, 'preparação: há locador com conta ativa e pedido dele',
    'true', ((v_locador is not null) and (v_pedido is not null))::text, null);

  -- ---------------------------------------------------- servidor (SQL Editor)
  v_servidor := coalesce(public.locador_tem_conta_recebedor_ativa(v_locador), false);
  insert into resultado_conta_mp values (2, 'servidor vê a conta do locador',
    'true', v_servidor::text, null);

  -- ------------------------------------------------- usuário logado qualquer
  perform set_config('request.jwt.claims',
    json_build_object('role', 'authenticated', 'sub', gen_random_uuid())::text, true);
  perform set_config('request.jwt.claim.sub', '', true);
  set local role authenticated;

  v_por_usuario := coalesce(public.locador_tem_conta_recebedor_ativa(v_locador), false);
  v_por_pedido := coalesce(public.locador_solicitacao_tem_conta_mp(v_pedido), false);

  reset role;
  perform set_config('request.jwt.claims', '', true);

  insert into resultado_conta_mp values (3, 'usuário qualquer NÃO descobre a conta pelo id do locador',
    'false', v_por_usuario::text, null);
  insert into resultado_conta_mp values (4, 'usuário qualquer NÃO descobre a conta pelo número do pedido',
    'false', v_por_pedido::text, null);

  update resultado_conta_mp
  set situacao = case when esperado = obtido then 'OK' else 'FALHOU' end;
exception when others then
  reset role;
  raise;
end $$;

select teste, esperado, obtido, situacao
from resultado_conta_mp
order by ordem;
