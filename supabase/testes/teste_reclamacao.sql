-- =============================================================================
-- Teste da reclamação (Entrega 3)
-- =============================================================================
-- Rodar no Supabase, depois de aplicar as migrations da Entrega 3
-- (20261223_reclamacao_base.sql em diante): SQL Editor > New query > colar
-- tudo > Run.
-- Simula os papéis com os mesmos mecanismos da API (role + JWT):
--   * visitante (anon);
--   * usuários logados (não administradores, não banidos) criados pelo próprio
--     script; o administrador é simulado pelo JWT de um deles;
--   * servidor: service_role com JWT de service_role (Edge Functions) e o
--     postgres sem JWT (SQL Editor, pg_cron).
-- O script só cria e altera linhas próprias: usuários de teste (auth.users e
-- users, e-mail @exemplo.invalid, CPF válido gerado aqui), anúncios, pedidos
-- (com o contrato do modelo vigente), provas (só linhas de public.evidencia,
-- nenhum arquivo), reclamações, propostas e, nas seções de dinheiro,
-- transação, pagamentos e alertas de teste dos próprios pedidos. Nenhuma
-- linha que já existe é alterada. As "viagens no tempo" são updates de datas
-- das próprias linhas. Cada seção roda dentro de um sub-bloco que termina com
-- errcode 'P0001' e é desfeito, então nada fica gravado, mesmo que algo
-- falhe. Pode rodar em produção.
-- Resultado: tabela com uma linha por teste (OK / FALHOU), na ordem das seções.
-- Cada seção termina com a linha "Seção N executada até o fim" (esperado ok).
-- Se a seção parou no meio, essa linha traz o erro; se a linha nem existir, o
-- fim do script a grava como "ausente" (FALHOU).
-- As mensagens esperadas são cópias das das migrations da Entrega 3.
-- Linhas "servidor (service_role)" usam set role service_role: se vier
-- "permission denied to set role", o teste não rodou (não é falha da
-- migration).
-- Depois desta entrega, a seção 1 de teste_provas.sql (Entrega 2) mostra o
-- modelo v3 e os Termos v3 no lugar do v2: é o esperado.
-- Pré-requisito: pelo menos 1 categoria.
--
-- Seções (cada uma é um bloco do $$ ... $$ e numera a partir de N*100):
--   1. Base: status, marcos, tetos, tabelas, disponibilidade, contrato v3
--      (20261223_reclamacao_base)
-- =============================================================================

create temp table if not exists resultado_reclamacao (
  ordem int, secao text, papel text, teste text, esperado text, obtido text, situacao text
);
truncate resultado_reclamacao;

-- Devolve um CPF válido (só dígitos) que nenhum perfil usa. Rodar como postgres
-- (lê privado.cpf_valido e privado.hash_cpf).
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

-- Cria um usuário de teste (auth.users + users) e devolve id, auth_id, e-mail e
-- CPF. Em produção, users tem NOT NULL em "fullName", email, cpf, "birthDate",
-- phone, gender, created_at e is_banned. p_com_cpf só por compatibilidade
-- (passe true). Só é chamada, como postgres, dentro dos sub-blocos desfeitos.
create or replace function pg_temp.teste_criar_usuario(
  p_nome    text,
  p_com_cpf boolean,
  out o_id    bigint,
  out o_auth  uuid,
  out o_email text,
  out o_cpf   text
)
language plpgsql
as $$
begin
  o_cpf := pg_temp.teste_cpf_livre();
  o_auth := gen_random_uuid();
  o_email := 'teste.reclamacao.' || replace(o_auth::text, '-', '') || '@exemplo.invalid';

  insert into auth.users (id, instance_id, aud, role, email, raw_app_meta_data, raw_user_meta_data,
                          created_at, updated_at)
  values (o_auth, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
          o_email, '{}'::jsonb, '{}'::jsonb, now(), now());

  insert into public.users (auth_id, "fullName", email, cpf, "birthDate", phone, gender,
                            cep, rua, numero, bairro, cidade, estado, created_at, is_banned)
  values (o_auth, p_nome, o_email, o_cpf, date '1990-01-01',
          '(00) 9' || lpad((floor(random() * 10000))::int::text, 4, '0')
            || '-' || lpad((floor(random() * 10000))::int::text, 4, '0'),
          'other', '00000-000', 'Rua de Teste', '1', 'Centro', 'Brasília', 'DF', now(), false)
  returning id into o_id;
end;
$$;

-- JWT da requisição: de um usuário (p_auth), de administrador (p_admin) ou
-- nenhum (p_auth nulo: servidor no SQL Editor). Chamar como postgres; o papel
-- (set role) é trocado no bloco que chama.
create or replace function pg_temp.teste_jwt(p_auth uuid, p_email text, p_admin boolean default false)
returns void
language plpgsql
as $$
begin
  if p_auth is null then
    perform set_config('request.jwt.claims', '', false);
  elsif p_admin then
    perform set_config('request.jwt.claims',
      json_build_object('sub', p_auth, 'role', 'authenticated', 'email', p_email,
                        'app_metadata', json_build_object('role', 'admin'))::text, false);
  else
    perform set_config('request.jwt.claims',
      json_build_object('sub', p_auth, 'role', 'authenticated', 'email', p_email)::text, false);
  end if;
  perform set_config('request.jwt.claim.sub', coalesce(p_auth::text, ''), false);
end;
$$;

-- JWT de service_role (Edge Functions). O papel é trocado no bloco que chama.
create or replace function pg_temp.teste_jwt_servidor()
returns void
language plpgsql
as $$
begin
  perform set_config('request.jwt.claims', '{"role":"service_role"}', false);
  perform set_config('request.jwt.claim.sub', '', false);
end;
$$;

-- Anúncio de teste gravado como servidor (dono p_dono = auth_id), completo
-- para receber pedidos. Diária R$ 25,00 (diária de atraso igual), reposição
-- R$ 1.500,00.
create or replace function pg_temp.teste_item(p_dono uuid, p_video boolean)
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
  values (case when p_video then 'Câmera teste reclamação' else 'Furadeira teste reclamação' end,
          'teste', v_cat, 25, p_dono, 'Novo', 1500, now(), true, p_video)
  returning iditem into v_item;
  return v_item;
end;
$$;

-- Pedido de teste gravado como servidor (status pendente), de daqui a 10 dias
-- a daqui a 13 (R$ 75,00), com o contrato do modelo vigente, pelo mesmo
-- caminho do app (o gatilho regenera o texto e confere o hash). Valores
-- congelados: aluguel 7500, reposição 150000, diária de atraso 2500.
create or replace function pg_temp.teste_pedido(p_item integer, p_locador bigint, p_locatario bigint)
returns integer
language plpgsql
as $$
declare
  v_ini    date := public.hoje_brasilia() + 10;
  v_fim    date := public.hoje_brasilia() + 13;
  v_versao text;
  v_texto  text;
  v_sol    integer;
begin
  select m.versao into v_versao from public.modelo_contrato m where m.vigente;
  v_texto := privado.montar_texto_contrato(v_versao, p_item, v_ini, v_fim, p_locatario);

  insert into public.solicitacao_aluguel (iditem, idlocador, idlocatario, data_inicio_prevista,
                                          data_fim_prevista, valor_total_previsto, status, hash_contrato_visto)
  values (p_item, p_locador, p_locatario, v_ini, v_fim, 75, 'pendente', privado.hash_texto(v_texto))
  returning idsolicitacao into v_sol;

  return v_sol;
end;
$$;

-- ============================================================================
-- 1. Base: status, marcos, tetos, tabelas, disponibilidade, contrato v3
-- ============================================================================
do $$
declare
  a_id bigint; a_auth uuid; a_email text; a_cpf text;   -- locatário
  b_id bigint; b_auth uuid; b_email text; b_cpf text;   -- locador
  c_id bigint; c_auth uuid; c_email text; c_cpf text;   -- terceiro
  v_item integer; v_item2 integer; v_item3 integer;
  v_sol integer; v_sol2 integer; v_sol_app integer;
  v_rec bigint;
  v_prev jsonb;
  v_ini date := public.hoje_brasilia() + 10;
  v_fim date := public.hoje_brasilia() + 13;
  v_txt text;
  v_n integer;
  r text[] := '{}';
  m_marcos constant text := 'Não é permitido alterar os marcos do aluguel.';
  m_restricao constant text := 'Não é permitido alterar a restrição da conta.';
  m_excluir constant text := 'Não é possível excluir um anúncio com solicitações ou aluguéis ativos';
  m_provas constant text := 'Esta prova mostra que o arquivo, com a impressão digital indicada, foi enviado pela conta indicada entre a emissão do código e o registro no servidor, e que não foi alterado desde então. Com carimbo de tempo, uma entidade independente confirma que a impressão digital existia naquele horário. A prova não garante que o arquivo foi capturado pela câmera do app, quem segurava o celular, nem que o item mudou de mãos.';
  m_fim_v3 constant text := E'18. VERSÃO\nModelo de contrato {{versao}} do AlugApp.';
begin
  begin
    -- -------------------------------------------------------------- preparação
    reset role;
    perform pg_temp.teste_jwt(null, null);

    select * into a_id, a_auth, a_email, a_cpf from pg_temp.teste_criar_usuario('Ana Teste Reclamação', true);
    select * into b_id, b_auth, b_email, b_cpf from pg_temp.teste_criar_usuario('Bruno Teste Reclamação', true);
    select * into c_id, c_auth, c_email, c_cpf from pg_temp.teste_criar_usuario('Carla Teste Reclamação', true);
    v_item := pg_temp.teste_item(b_auth, false);
    v_item2 := pg_temp.teste_item(b_auth, true);
    v_item3 := pg_temp.teste_item(b_auth, false);

    -- -------------------------------------------------------------- servidor
    select coalesce(string_agg(m.versao || ' (' || m.numero || ')', ', '), 'nenhum')
      into v_txt
    from public.modelo_contrato m
    where m.vigente;
    r := r || array['servidor', 'Modelo de contrato vigente', 'v3 (3)', v_txt];

    select case when split_part(m3.texto, E'\n8. ', 1)
                     = replace(split_part(m2.texto, E'\n8. ', 1),
                               '- O AlugApp não decide disputas entre as partes (veja a cláusula 9).',
                               '- O AlugApp não decide disputas entre as partes nem define valores (veja a cláusula 10).')
                then 'cláusulas 1 a 7 iguais às do v2' else 'cláusulas 1 a 7 diferentes do v2' end
           || ' / ' || case when strpos(m3.texto, m_provas) > 0
                            then 'com o texto do que as provas provam' else 'sem o texto do que as provas provam' end
           || ' / ' || case when strpos(m3.texto, '- reclamação do LOCATÁRIO: o valor do aluguel ({{valor_aluguel}}).') > 0
                            then 'teto do locatário = valor do aluguel' else 'sem o teto do locatário' end
           || ' / ' || case when right(m3.texto, length(m_fim_v3)) = m_fim_v3
                            then 'termina na cláusula 18 (versão)' else 'final diferente' end
           || ' / ' || case when strpos(m3.texto, E'\r') > 0 then 'com CR' else 'sem CR' end
      into v_txt
    from public.modelo_contrato m2
    cross join public.modelo_contrato m3
    where m2.versao = 'v2' and m3.versao = 'v3';
    r := r || array['servidor', 'Texto do modelo v3',
                    'cláusulas 1 a 7 iguais às do v2 / com o texto do que as provas provam'
                    || ' / teto do locatário = valor do aluguel / termina na cláusula 18 (versão) / sem CR',
                    coalesce(v_txt, '(sem v2 ou sem v3)')];

    -- Marcos gravados pelo servidor nas transições (qualquer papel).
    v_sol := pg_temp.teste_pedido(v_item, b_id, a_id);
    update public.solicitacao_aluguel set status = 'aprovado' where idsolicitacao = v_sol;
    update public.solicitacao_aluguel set status = 'aguardando_entrega' where idsolicitacao = v_sol;
    select case when s.entrega_registrada_em is not null and s.recebido_em is null and s.devolucao_informada_em is null
                then 'só a entrega' else 'entrega=' || coalesce(s.entrega_registrada_em::text, 'nulo')
                     || ' recebido=' || coalesce(s.recebido_em::text, 'nulo')
                     || ' devolução=' || coalesce(s.devolucao_informada_em::text, 'nulo') end
      into v_txt
    from public.solicitacao_aluguel s where s.idsolicitacao = v_sol;
    r := r || array['servidor', 'aprovado -> aguardando_entrega grava entrega_registrada_em', 'só a entrega', v_txt];

    update public.solicitacao_aluguel set status = 'em_andamento' where idsolicitacao = v_sol;
    update public.solicitacao_aluguel set status = 'aguardando_devolucao' where idsolicitacao = v_sol;
    select case when s.entrega_registrada_em is not null and s.recebido_em is not null
                     and s.devolucao_informada_em is not null
                then 'três marcos gravados' else 'faltam marcos' end
      into v_txt
    from public.solicitacao_aluguel s where s.idsolicitacao = v_sol;
    r := r || array['servidor', 'Recebimento e devolução informada gravam recebido_em e devolucao_informada_em',
                    'três marcos gravados', v_txt];

    -- Tetos e dias de atraso (valores congelados no contrato).
    r := r || array['servidor', 'Contrato do pedido (versão / aluguel / reposição / diária)',
                    '3 / 7500 / 150000 / 2500',
                    coalesce((select c.versao_numero || ' / ' || c.valor_aluguel_centavos || ' / '
                                     || c.valor_reposicao_centavos || ' / ' || c.diaria_atraso_centavos
                              from public.contrato_aluguel c where c.idsolicitacao = v_sol), '(sem contrato)')];

    -- -------------------------------------------------------------- visitante
    perform set_config('request.jwt.claims', '{"role":"anon"}', false);
    perform set_config('request.jwt.claim.sub', '', false);
    set role anon;

    begin
      r := r || array['anon', 'Ler termos_versao_vigente()', '2026-12-v3', public.termos_versao_vigente()];
    exception when others then
      r := r || array['anon', 'Ler termos_versao_vigente()', '2026-12-v3', 'erro: ' || sqlerrm];
    end;

    begin
      perform public.teto_reclamacao_centavos(v_sol, 'locatario', array['nao_entregue'], v_fim);
      r := r || array['anon', 'Chamar teto_reclamacao_centavos', 'permission denied for function teto_reclamacao_centavos', 'chamou'];
    exception when others then
      r := r || array['anon', 'Chamar teto_reclamacao_centavos', 'permission denied for function teto_reclamacao_centavos', sqlerrm];
    end;

    reset role;

    -- -------------------------------------------------------------- locatário A
    perform pg_temp.teste_jwt(a_auth, a_email);
    set role authenticated;

    begin
      r := r || array['locatário A', 'Teto do locador com dano e atraso, 3 dias de atraso',
                      '157500',
                      coalesce(public.teto_reclamacao_centavos(v_sol, 'locador', array['dano', 'atraso'], v_fim + 3)::text, '(nulo)')];
      r := r || array['locatário A', 'Teto do locador só com atraso, 2 dias / com não devolvido, sem atraso',
                      '5000 / 150000',
                      coalesce(public.teto_reclamacao_centavos(v_sol, 'locador', array['atraso'], v_fim + 2)::text, '(nulo)')
                      || ' / ' || coalesce(public.teto_reclamacao_centavos(v_sol, 'locador', array['nao_devolvido'], v_fim)::text, '(nulo)')];
      r := r || array['locatário A', 'Teto do locatário em não entregue', '7500',
                      coalesce(public.teto_reclamacao_centavos(v_sol, 'locatario', array['nao_entregue'], v_fim)::text, '(nulo)')];
      r := r || array['locatário A', 'Dias de atraso (3 dias depois do fim / 1 dia antes)', '3 / 0',
                      coalesce(public.dias_atraso_aluguel(v_sol, v_fim + 3)::text, '(nulo)')
                      || ' / ' || coalesce(public.dias_atraso_aluguel(v_sol, v_fim - 1)::text, '(nulo)')];
    exception when others then
      r := r || array['locatário A', 'Tetos e dias de atraso', 'sem erro', 'erro: ' || sqlerrm];
    end;

    begin
      update public.solicitacao_aluguel set recebido_em = now() - interval '1 day' where idsolicitacao = v_sol;
      r := r || array['locatário A', 'Gravar recebido_em pelo app', m_marcos, 'gravou'];
    exception when others then
      r := r || array['locatário A', 'Gravar recebido_em pelo app', m_marcos, sqlerrm];
    end;

    begin
      insert into public.reclamacao (idsolicitacao, aberta_por, motivos, descricao, teto_centavos)
      values (v_sol, 'locatario', array['nao_entregue'], 'teste', 7500);
      r := r || array['locatário A', 'Inserir em reclamacao pela API', 'permission denied for table reclamacao', 'inseriu'];
    exception when others then
      r := r || array['locatário A', 'Inserir em reclamacao pela API', 'permission denied for table reclamacao', sqlerrm];
    end;

    begin
      update public.users set restrito_por_acordo_desde = now() where id = a_id;
      r := r || array['locatário A', 'Gravar a própria restrito_por_acordo_desde', m_restricao, 'gravou'];
    exception when others then
      r := r || array['locatário A', 'Gravar a própria restrito_por_acordo_desde', m_restricao, sqlerrm];
    end;

    -- Pedido pelo app: contrato do modelo v3; marcos não entram no INSERT.
    begin
      v_prev := public.previa_contrato(v_item2, v_ini, v_fim);
      insert into public.solicitacao_aluguel (iditem, idlocador, idlocatario, data_inicio_prevista,
                                              data_fim_prevista, valor_total_previsto, status, hash_contrato_visto,
                                              recebido_em)
      values (v_item2, b_id, a_id, v_ini, v_fim, 75, 'pendente', v_prev ->> 'hash', now());
      r := r || array['locatário A', 'Pedir pelo app com recebido_em preenchido', m_marcos, 'inseriu'];
    exception when others then
      r := r || array['locatário A', 'Pedir pelo app com recebido_em preenchido', m_marcos, sqlerrm];
    end;

    begin
      begin
        v_prev := public.previa_contrato(v_item2, v_ini, v_fim);
        insert into public.solicitacao_aluguel (iditem, idlocador, idlocatario, data_inicio_prevista,
                                                data_fim_prevista, valor_total_previsto, status, hash_contrato_visto)
        values (v_item2, b_id, a_id, v_ini, v_fim, 75, 'pendente', v_prev ->> 'hash')
        returning idsolicitacao into v_sol_app;
        select c.versao_modelo || ' / ' || c.versao_numero
               || ' / ' || case when strpos(c.texto, 'Modelo de contrato v3 do AlugApp.') > 0
                                then 'texto da v3' else 'texto sem a v3' end
               || ' / versão lida pelo app: ' || coalesce(public.versao_contrato_aluguel(v_sol_app)::text, '(nulo)')
          into v_txt
        from public.contrato_aluguel c
        where c.idsolicitacao = v_sol_app;
        raise exception using errcode = 'P0001', message = coalesce(v_txt, '(sem contrato)');
      end;
    exception when others then
      r := r || array['locatário A', 'Pedir pelo app: contrato v3 (versão / número / texto)',
                      'v3 / 3 / texto da v3 / versão lida pelo app: 3', sqlerrm];
    end;

    reset role;

    -- -------------------------------------------------------------- locador B
    perform pg_temp.teste_jwt(b_auth, b_email);
    set role authenticated;

    begin
      update public.solicitacao_aluguel set status = 'em_reclamacao' where idsolicitacao = v_sol;
      r := r || array['locador B', 'Pôr o aluguel em em_reclamacao pelo app',
                      'Transição de status inválida (aguardando_devolucao -> em_reclamacao)', 'mudou'];
    exception when others then
      r := r || array['locador B', 'Pôr o aluguel em em_reclamacao pelo app',
                      'Transição de status inválida (aguardando_devolucao -> em_reclamacao)', sqlerrm];
    end;

    reset role;

    -- -------------------------------------------------------------- terceira C
    perform pg_temp.teste_jwt(c_auth, c_email);
    set role authenticated;

    begin
      r := r || array['terceira C', 'Teto e dias de atraso de aluguel alheio', '(nulo) / (nulo)',
                      coalesce(public.teto_reclamacao_centavos(v_sol, 'locador', array['dano'], v_fim)::text, '(nulo)')
                      || ' / ' || coalesce(public.dias_atraso_aluguel(v_sol, v_fim + 3)::text, '(nulo)')];
    exception when others then
      r := r || array['terceira C', 'Teto e dias de atraso de aluguel alheio', '(nulo) / (nulo)', 'erro: ' || sqlerrm];
    end;

    reset role;

    -- ------------------------------------------- servidor: reclamação e item
    perform pg_temp.teste_jwt(null, null);
    select count(*) into v_n from public.notificacoes_app where idsolicitacao = v_sol;
    update public.solicitacao_aluguel set status = 'em_reclamacao' where idsolicitacao = v_sol;
    r := r || array['servidor', 'Entrar em em_reclamacao não manda o aviso genérico do aluguel', '0',
                    ((select count(*) from public.notificacoes_app where idsolicitacao = v_sol) - v_n)::text];

    insert into public.reclamacao (idsolicitacao, aberta_por, motivos, descricao, teto_centavos)
    values (v_sol, 'locador', array['nao_devolvido'], 'teste', 150000)
    returning idreclamacao into v_rec;

    select i.disponivel::text
           || ' / ' || case when exists (select 1 from public.datas_reservadas_item(v_item) d
                                         where d.data_inicio_prevista = v_ini)
                            then 'datas reservadas' else 'datas livres' end
      into v_txt
    from public.item i where i.iditem = v_item;
    r := r || array['servidor', 'Item com reclamação "não devolvido" em andamento (disponível / datas)',
                    'false / datas reservadas', v_txt];

    update public.reclamacao set motivos = array['dano'] where idreclamacao = v_rec;
    select i.disponivel::text
           || ' / ' || case when exists (select 1 from public.datas_reservadas_item(v_item) d
                                         where d.data_inicio_prevista = v_ini)
                            then 'datas reservadas' else 'datas livres' end
      into v_txt
    from public.item i where i.iditem = v_item;
    r := r || array['servidor', 'Item com reclamação só de dano (disponível / datas)', 'true / datas livres', v_txt];

    update public.reclamacao set motivos = array['nao_devolvido'] where idreclamacao = v_rec;
    update public.reclamacao set item_devolvido_em = now() where idreclamacao = v_rec;
    r := r || array['servidor', 'Item com devolução registrada na reclamação fica disponível', 'true',
                    (select i.disponivel::text from public.item i where i.iditem = v_item)];
    update public.reclamacao set item_devolvido_em = null where idreclamacao = v_rec;

    r := r || array['servidor', 'Conta com aluguel em reclamação tem aluguel ativo / aluguel em reclamação é pago',
                    'true / true',
                    privado.usuario_tem_aluguel_ativo(a_id)::text || ' / ' || privado.status_pago('em_reclamacao')::text];

    begin
      update public.users set restrito_por_acordo_desde = now() where id = a_id;
      update public.users set restrito_por_acordo_desde = null where id = a_id;
      r := r || array['servidor', 'Servidor grava e limpa a restrição', 'gravou e limpou', 'gravou e limpou'];
    exception when others then
      r := r || array['servidor', 'Servidor grava e limpa a restrição', 'gravou e limpou', 'erro: ' || sqlerrm];
    end;

    -- Transição automática (jobs): sem o aviso genérico "Devolução confirmada!".
    v_sol2 := pg_temp.teste_pedido(v_item3, b_id, a_id);
    update public.solicitacao_aluguel set status = 'aguardando_devolucao' where idsolicitacao = v_sol2;
    perform set_config('alugapp.transicao_automatica', 'on', false);
    update public.solicitacao_aluguel set status = 'concluido' where idsolicitacao = v_sol2;
    perform set_config('alugapp.transicao_automatica', 'off', false);
    r := r || array['servidor', 'Conclusão automática não manda o aviso genérico (aluguel_concluido)', '0',
                    (select count(*) from public.notificacoes_app
                     where idsolicitacao = v_sol2 and tipo = 'aluguel_concluido')::text];

    -- -------------------------------------------------------------- locador B
    perform pg_temp.teste_jwt(b_auth, b_email);
    set role authenticated;

    begin
      update public.item set excluido_em = now() where iditem = v_item;
      r := r || array['locador B', 'Remover anúncio com aluguel em reclamação', m_excluir, 'removeu'];
    exception when others then
      r := r || array['locador B', 'Remover anúncio com aluguel em reclamação', m_excluir, sqlerrm];
    end;

    begin
      r := r || array['locador B', 'Ler a reclamação do próprio aluguel / local do aluguel', '1 / 1',
                      (select count(*) from public.reclamacao where idreclamacao = v_rec)::text
                      || ' / ' || (select count(*) from public.local_do_aluguel(v_sol))::text];
    exception when others then
      r := r || array['locador B', 'Ler a reclamação do próprio aluguel / local do aluguel', '1 / 1', 'erro: ' || sqlerrm];
    end;

    reset role;

    -- -------------------------------------------------------------- terceira C
    perform pg_temp.teste_jwt(c_auth, c_email);
    set role authenticated;
    begin
      r := r || array['terceira C', 'Ler reclamação de aluguel alheio', '0',
                      (select count(*) from public.reclamacao where idreclamacao = v_rec)::text];
    exception when others then
      r := r || array['terceira C', 'Ler reclamação de aluguel alheio', '0', 'erro: ' || sqlerrm];
    end;
    reset role;

    perform pg_temp.teste_jwt(c_auth, c_email, true);
    set role authenticated;
    begin
      r := r || array['administrador', 'Ler reclamação (só leitura)', '1',
                      (select count(*) from public.reclamacao where idreclamacao = v_rec)::text];
    exception when others then
      r := r || array['administrador', 'Ler reclamação (só leitura)', '1', 'erro: ' || sqlerrm];
    end;
    reset role;

    -- -------------------------------------------------------------- servidor
    perform pg_temp.teste_jwt_servidor();
    begin
      set role service_role;
      begin
        insert into public.reclamacao_proposta (idreclamacao, rodada, autor, valor_centavos, prazo_em)
        values (v_rec, 1, 'locador', 100, now() + interval '72 hours');
        r := r || array['servidor (service_role)', 'Inserir proposta direto na tabela',
                        'permission denied for table reclamacao_proposta', 'inseriu'];
      exception when others then
        r := r || array['servidor (service_role)', 'Inserir proposta direto na tabela',
                        'permission denied for table reclamacao_proposta', sqlerrm];
      end;
      reset role;
    exception when others then
      r := r || array['servidor (service_role)', 'Inserir proposta direto na tabela',
                      'permission denied for table reclamacao_proposta', 'erro: ' || sqlerrm];
    end;
    reset role;
    perform pg_temp.teste_jwt(null, null);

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
  perform set_config('alugapp.transicao_automatica', 'off', false);

  for i in 1 .. coalesce(array_length(r, 1), 0) / 4 loop
    insert into resultado_reclamacao values (
      100 + i, '1. Base da reclamação',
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
insert into resultado_reclamacao
select s.n * 100 + 99, s.secao, 'script', 'Seção ' || s.n || ' executada até o fim', 'ok', 'ausente', 'FALHOU'
from (values (1, '1. Base da reclamação')) as s(n, secao)
where not exists (
  select 1 from resultado_reclamacao x
  where x.secao = s.secao and x.teste = 'Seção ' || s.n || ' executada até o fim'
);

select secao, papel, teste, esperado, obtido, situacao
from resultado_reclamacao
order by ordem;
