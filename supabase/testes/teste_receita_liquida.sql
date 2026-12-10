-- =============================================================================
-- Teste da receita líquida e de 'em_reclamacao' nos relatórios (Entrega 3,
-- 20261229_receita_liquida)
-- =============================================================================
-- Rodar no Supabase: SQL Editor > New query > colar tudo > Run, depois de
-- aplicar as migrations da Entrega 3 (20261223 a 20261228) e a 20261229.
-- O script só cria e altera linhas próprias: usuários de teste (auth.users e
-- users, e-mail @exemplo.invalid, CPF válido gerado aqui), conta Mercado Pago
-- fictícia, anúncios, pedidos com contrato, transações (ids de pagamento de
-- 20 dígitos começando por 7000000; os do Mercado Pago têm bem menos),
-- reclamações e pagamentos de indenização. Nenhuma linha que já existe é
-- alterada. Tudo roda dentro de um sub-bloco que termina com errcode 'P0001'
-- e é desfeito, então nada fica gravado, mesmo que algo falhe. Pode rodar em
-- produção.
-- As reclamações e os pagamentos são gravados direto, como o servidor faria:
-- o rito e o dinheiro são testados em teste_reclamacao.sql.
-- Resultado: tabela com uma linha por teste (OK / FALHOU). A seção termina
-- com a linha "Seção 1 executada até o fim" (esperado ok); se ela trouxer
-- erro, a seção parou no meio; se nem existir, o fim do script a grava como
-- "ausente" (FALHOU).
-- Pré-requisitos: pelo menos 1 categoria; segredo cpf_chave no Vault (para o
-- anexo de identificação).
-- =============================================================================

create temp table if not exists resultado_receita (
  ordem int, secao text, papel text, teste text, esperado text, obtido text, situacao text
);
truncate resultado_receita;

-- Devolve um CPF válido (só dígitos) que nenhum perfil usa. Rodar como postgres.
create or replace function pg_temp.teste_cpf_livre()
returns text
language plpgsql
as $$
declare
  v_cpf  text;
  v_soma integer;
begin
  loop
    v_cpf := lpad((floor(random() * 1000000000))::bigint::text, 9, '0');
    v_soma := 0;
    for k in 1 .. 9 loop
      v_soma := v_soma + substr(v_cpf, k, 1)::int * (11 - k);
    end loop;
    v_cpf := v_cpf || (case when v_soma % 11 < 2 then 0 else 11 - v_soma % 11 end)::text;
    v_soma := 0;
    for k in 1 .. 10 loop
      v_soma := v_soma + substr(v_cpf, k, 1)::int * (12 - k);
    end loop;
    v_cpf := v_cpf || (case when v_soma % 11 < 2 then 0 else 11 - v_soma % 11 end)::text;
    exit when privado.cpf_valido(v_cpf)
      and not exists (select 1 from public.users u where u.cpf_hash = privado.hash_cpf(v_cpf));
  end loop;
  return v_cpf;
end;
$$;

-- Cria um usuário de teste (auth.users + users) com todas as colunas
-- obrigatórias de produção e devolve id e auth_id.
create or replace function pg_temp.teste_criar_usuario(
  p_nome   text,
  out o_id   bigint,
  out o_auth uuid
)
language plpgsql
as $$
declare
  v_cpf   text := pg_temp.teste_cpf_livre();
  v_email text;
begin
  o_auth := gen_random_uuid();
  v_email := 'teste.receita.' || replace(o_auth::text, '-', '') || '@exemplo.invalid';

  insert into auth.users (id, instance_id, aud, role, email, raw_app_meta_data, raw_user_meta_data,
                          created_at, updated_at)
  values (o_auth, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
          v_email, '{}'::jsonb, '{}'::jsonb, now(), now());

  insert into public.users (auth_id, "fullName", email, cpf, "birthDate", phone, gender,
                            cep, rua, numero, bairro, cidade, estado, created_at, is_banned)
  values (o_auth, p_nome, v_email, v_cpf, date '1990-01-01',
          '(00) 9' || lpad((floor(random() * 10000))::int::text, 4, '0')
            || '-' || lpad((floor(random() * 10000))::int::text, 4, '0'),
          'other', '00000-000', 'Rua de Teste', '1', 'Centro', 'Brasília', 'DF', now(), false)
  returning id into o_id;
end;
$$;

-- Anúncio de teste gravado como servidor (dono = auth_id), completo para
-- receber pedidos. Diária R$ 25,00, reposição R$ 1.500,00.
create or replace function pg_temp.teste_item(p_dono uuid)
returns integer
language plpgsql
as $$
declare
  v_cat  integer;
  v_item integer;
begin
  select c.idcategoria into v_cat from public.categoria c order by c.idcategoria limit 1;
  if v_cat is null then
    raise exception 'É necessária 1 categoria para o teste' using errcode = '55000';
  end if;

  insert into public.item (nome, descricao, idcategoria, valor_aluguel_diario, idlocador, estado,
                           valor_reposicao, aviso_sem_caucao_aceito_em, disponivel, exige_video)
  values ('Furadeira teste receita', 'teste', v_cat, 25, p_dono, 'Novo', 1500, now(), true, false)
  returning iditem into v_item;
  return v_item;
end;
$$;

-- Aluguel de teste (R$ 75,00, contrato do modelo vigente) num anúncio novo,
-- levado como servidor até o status pedido pelo caminho normal.
create or replace function pg_temp.teste_aluguel(p_dono uuid, p_locador bigint, p_locatario bigint,
                                                 p_status text)
returns integer
language plpgsql
as $$
declare
  v_item   integer := pg_temp.teste_item(p_dono);
  v_ini    date := public.hoje_brasilia() + 10;
  v_fim    date := public.hoje_brasilia() + 13;
  v_versao text;
  v_sol    integer;
  v_s      text;
begin
  select m.versao into v_versao from public.modelo_contrato m where m.vigente;
  insert into public.solicitacao_aluguel (iditem, idlocador, idlocatario, data_inicio_prevista,
                                          data_fim_prevista, valor_total_previsto, status, hash_contrato_visto)
  values (v_item, p_locador, p_locatario, v_ini, v_fim, 75, 'pendente',
          privado.hash_texto(privado.montar_texto_contrato(v_versao, v_item, v_ini, v_fim, p_locatario)))
  returning idsolicitacao into v_sol;

  foreach v_s in array array['aprovado', 'aguardando_entrega', 'em_andamento', 'aguardando_devolucao', p_status] loop
    update public.solicitacao_aluguel set status = v_s where idsolicitacao = v_sol and status <> v_s;
    exit when v_s = p_status;
  end loop;
  return v_sol;
end;
$$;

-- Transação de teste do aluguel: pago R$ 75,00, locador R$ 67,50 (sem a
-- taxa do AlugApp), no status e com o reembolsado pedidos.
create or replace function pg_temp.teste_transacao(p_sol integer, p_status text, p_reembolsado bigint)
returns void
language plpgsql
as $$
begin
  insert into public.transacao_aluguel (idsolicitacao, iditem, idlocador, idlocatario,
                                        external_reference, valor_esperado_centavos, valor_locador_centavos,
                                        valor_pago_centavos, valor_reembolsado_centavos, moeda,
                                        status_pagamento, mp_payment_id_aprovado,
                                        data_inicio_real, data_fim_real, valor_final)
  select s.idsolicitacao, s.iditem, s.idlocador, s.idlocatario,
         'teste-receita-' || s.idsolicitacao, 7500, 6750,
         7500, p_reembolsado, 'BRL',
         p_status, '7000000' || lpad(s.idsolicitacao::text, 13, '0'),
         s.data_inicio_prevista, s.data_fim_prevista, 75
  from public.solicitacao_aluguel s
  where s.idsolicitacao = p_sol;
end;
$$;

-- Reclamação do locador com acordo cumprido (valor acordado p_valor) e um
-- checkout de indenização no status do Mercado Pago pedido (valor pago:
-- p_valor + R$ 1,00 de tarifa cobrada; p_taxa: tarifa real gravada pelo
-- webhook, ou nula).
create or replace function pg_temp.teste_indenizacao(p_sol integer, p_valor bigint, p_status_mp text,
                                                    p_taxa bigint default null)
returns void
language plpgsql
as $$
declare
  v_rec bigint;
begin
  insert into public.reclamacao (idsolicitacao, aberta_por, motivos, descricao, teto_centavos, status,
                                 valor_acordado_centavos, aberta_em, encerrada_em)
  values (p_sol, 'locador', array['atraso'], 'Teste da receita líquida.', 150000, 'acordo_cumprido',
          p_valor, now() - interval '2 days', now() - interval '1 hour')
  returning idreclamacao into v_rec;

  insert into public.reclamacao_pagamento (idreclamacao, tipo, mp_preference_id, mp_payment_id,
                                           valor_centavos, status, taxa_gateway_real_centavos)
  values (v_rec, 'indenizacao', 'teste-pref-' || v_rec,
          '7000001' || lpad(v_rec::text, 13, '0'), p_valor + 100, p_status_mp, p_taxa);
end;
$$;

-- ============================================================================
-- 1. Receita líquida e 'em_reclamacao' nas views insights
-- ============================================================================
-- A (locador) e B (locatário). Todos os aluguéis custam R$ 75,00 e o locador
-- recebe R$ 67,50:
--   p1 concluído, R$ 40,00 estornados       -> receita líquida R$ 27,50
--   p2 concluído, indenização R$ 50,00 paga, sem a tarifa real gravada
--                                           -> receita líquida R$ 117,50 (o acordado)
--   p3 em reclamação, pago                  -> "Em reclamação", aceito, sem receita
--   p4 concluído, indenização ainda pendente -> receita líquida R$ 67,50
--   p5 concluído, sem transação             -> receita líquida R$ 0,00
--   p6 concluído, indenização R$ 50,00 paga com o saldo: R$ 51,00 pagos e
--      tarifa real de R$ 1,50 -> R$ 49,50 recebidos -> receita líquida R$ 117,00
do $$
declare
  a_id bigint; a_auth uuid;
  b_id bigint; b_auth uuid;
  v_p1 integer; v_p2 integer; v_p3 integer; v_p4 integer; v_p5 integer; v_p6 integer;
  v_txt text;
  r text[] := '{}';
begin
  begin
    reset role;
    perform set_config('request.jwt.claims', '', false);
    perform set_config('request.jwt.claim.sub', '', false);

    select * into a_id, a_auth from pg_temp.teste_criar_usuario('Ana Teste Receita');
    select * into b_id, b_auth from pg_temp.teste_criar_usuario('Bruno Teste Receita');
    insert into privado.contas_recebedor (idusuario, gateway, external_account_id, status)
    values (a_id, 'mercadopago', 'teste-receita-' || a_id, 'ativa');

    v_p1 := pg_temp.teste_aluguel(a_auth, a_id, b_id, 'concluido');
    v_p2 := pg_temp.teste_aluguel(a_auth, a_id, b_id, 'concluido');
    v_p3 := pg_temp.teste_aluguel(a_auth, a_id, b_id, 'em_reclamacao');
    v_p4 := pg_temp.teste_aluguel(a_auth, a_id, b_id, 'concluido');
    v_p5 := pg_temp.teste_aluguel(a_auth, a_id, b_id, 'concluido');
    v_p6 := pg_temp.teste_aluguel(a_auth, a_id, b_id, 'concluido');

    perform pg_temp.teste_transacao(v_p1, 'reembolsado_parcial', 4000);
    perform pg_temp.teste_transacao(v_p2, 'pago', 0);
    perform pg_temp.teste_transacao(v_p3, 'pago', 0);
    perform pg_temp.teste_transacao(v_p4, 'pago', 0);
    perform pg_temp.teste_indenizacao(v_p2, 5000, 'approved');
    perform pg_temp.teste_indenizacao(v_p4, 3000, 'pending');
    perform pg_temp.teste_transacao(v_p6, 'pago', 0);
    perform pg_temp.teste_indenizacao(v_p6, 5000, 'approved', 150);

    -- ---------------------------------------------------- v_receita_aluguel
    select coalesce(string_agg(format('%s/%s/%s/%s', v.valor_locador_centavos, v.reembolsado_centavos,
                                      v.indenizacao_centavos, v.receita_liquida_centavos),
                               ' ' order by v.idsolicitacao), '(nenhuma)')
      into v_txt
    from insights.v_receita_aluguel v
    where v.idsolicitacao in (v_p1, v_p2, v_p3, v_p4, v_p5, v_p6);
    r := r || array['postgres', 'v_receita_aluguel (locador/estornado/indenização/líquida) de p1 a p4 e p6; p5 sem transação fica fora',
                    '6750/4000/0/2750 6750/0/5000/11750 6750/0/0/6750 6750/0/0/6750 6750/0/4950/11700', v_txt];

    -- -------------------------------------------------- v_fato_solicitacoes
    select coalesce(string_agg(format('%s|%s|%s|%s|%s|%s', f.status, f.resultado, f.aceitas,
                                      f.reembolsado::numeric(12, 2), f.indenizacao::numeric(12, 2),
                                      f.receita_liquida::numeric(12, 2)),
                               ' ; ' order by f.solicitacao_id), '(nenhuma)')
      into v_txt
    from insights.v_fato_solicitacoes f
    where f.solicitacao_id in (v_p1, v_p2, v_p3, v_p4, v_p5, v_p6);
    r := r || array['postgres', 'v_fato_solicitacoes (status|resultado|aceitas|estornado|indenização|líquida) de p1 a p6',
                    'Concluído|Aceito|1|40.00|0.00|27.50 ; Concluído|Aceito|1|0.00|50.00|117.50 ; '
                    || 'Em reclamação|Aceito|1|0.00|0.00|0.00 ; Concluído|Aceito|1|0.00|0.00|67.50 ; '
                    || 'Concluído|Aceito|1|0.00|0.00|0.00 ; Concluído|Aceito|1|0.00|49.50|117.00',
                    v_txt];

    select coalesce(string_agg(f.receita::numeric(12, 2)::text, ' ' order by f.solicitacao_id), '(nenhuma)')
      into v_txt
    from insights.v_fato_solicitacoes f
    where f.solicitacao_id in (v_p1, v_p3);
    r := r || array['postgres', 'Coluna receita continua o valor do pedido concluído (p1, p3)', '75.00 0.00', v_txt];

    -- --------------------------------------------------------- v_fato_itens
    select coalesce(string_agg(format('%s|%s', fi.aceitas, fi.receita_liquida::numeric(12, 2)),
                               ' ; ' order by fi.item_id), '(nenhum)')
      into v_txt
    from insights.v_fato_itens fi
    join public.solicitacao_aluguel s on s.iditem = fi.item_id
    where s.idsolicitacao in (v_p1, v_p2, v_p3, v_p4, v_p5, v_p6);
    r := r || array['postgres', 'v_fato_itens (aceitas|líquida) dos anúncios de p1 a p6',
                    '1|27.50 ; 1|117.50 ; 1|0.00 ; 1|67.50 ; 1|0.00 ; 1|117.00', v_txt];

    -- ------------------------------------------------------------- acesso
    perform set_config('request.jwt.claims',
      json_build_object('sub', b_auth, 'role', 'authenticated')::text, false);
    perform set_config('request.jwt.claim.sub', b_auth::text, false);
    begin
      set role authenticated;
      perform 1 from insights.v_receita_aluguel limit 1;
      reset role;
      r := r || array['usuário B (authenticated)', 'Ler insights.v_receita_aluguel', 'bloqueado', 'leu'];
    exception
      when insufficient_privilege then
        reset role;
        r := r || array['usuário B (authenticated)', 'Ler insights.v_receita_aluguel', 'bloqueado', 'bloqueado'];
      when others then
        reset role;
        r := r || array['usuário B (authenticated)', 'Ler insights.v_receita_aluguel', 'bloqueado', sqlerrm];
    end;
    perform set_config('request.jwt.claims', '', false);
    perform set_config('request.jwt.claim.sub', '', false);

    r := r || array['script', 'Seção 1 executada até o fim', 'ok', 'ok'];
    raise exception using errcode = 'P0001', message = 'fim';
  exception
    when sqlstate 'P0001' then
      if sqlerrm <> 'fim' then
        r := r || array['script', 'Seção 1 executada até o fim', 'ok', 'erro: ' || sqlerrm];
      end if;
    when others then
      r := r || array['script', 'Seção 1 executada até o fim', 'ok', 'erro: ' || sqlstate || ': ' || sqlerrm];
  end;

  reset role;
  perform set_config('request.jwt.claims', '', false);
  perform set_config('request.jwt.claim.sub', '', false);

  for i in 1 .. coalesce(array_length(r, 1), 0) / 4 loop
    insert into resultado_receita values (
      100 + i, '1. Receita líquida nos relatórios',
      r[(i - 1) * 4 + 1], r[(i - 1) * 4 + 2], r[(i - 1) * 4 + 3], r[(i - 1) * 4 + 4],
      case when r[(i - 1) * 4 + 3] = r[(i - 1) * 4 + 4] then 'OK' else 'FALHOU' end
    );
  end loop;
exception when others then
  reset role;
  raise;
end $$;

-- ============================================================================
-- resultado
-- ============================================================================
reset role;

-- Seção que não chegou a gravar a linha final aparece como ausente.
insert into resultado_receita
select s.n * 100 + 99, s.secao, 'script', 'Seção ' || s.n || ' executada até o fim', 'ok', 'ausente', 'FALHOU'
from (values (1, '1. Receita líquida nos relatórios')) as s(n, secao)
where not exists (
  select 1 from resultado_receita x
  where x.secao = s.secao and x.teste = 'Seção ' || s.n || ' executada até o fim'
);

select secao, papel, teste, esperado, obtido, situacao
from resultado_receita
order by ordem;
