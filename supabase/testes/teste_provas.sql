-- =============================================================================
-- Teste das provas do aluguel (Entrega 2)
-- =============================================================================
-- Rodar no Supabase, depois de aplicar 20261221_evidencias.sql e
-- 20261222_evidencias_maquina_estados.sql: SQL Editor > New query > colar tudo
-- > Run.
-- Simula os papéis com os mesmos mecanismos da API (role + JWT):
--   * visitante (anon);
--   * usuários logados (não administradores, não banidos) criados pelo próprio
--     script; o administrador é simulado pelo JWT de um deles;
--   * servidor: service_role com JWT de service_role (Edge Functions) e o
--     postgres sem JWT (SQL Editor, pg_cron).
-- O script só cria e altera linhas próprias: usuários de teste (auth.users e
-- users, e-mail @exemplo.invalid, CPF válido gerado aqui), anúncios, pedidos,
-- um contrato v1 gravado à mão, provas (só linhas de public.evidencia, nenhum
-- arquivo) e, na seção 7, os registros que a exclusão de conta grava. Nenhuma
-- linha que já existe é alterada. storage.objects só é lido para contar.
-- Cada seção roda dentro de um sub-bloco que termina com errcode 'P0001' e é
-- desfeito, então nada fica gravado, mesmo que algo falhe. Pode rodar em
-- produção.
-- Resultado: tabela com uma linha por teste (OK / FALHOU), na ordem das seções.
-- Cada seção termina com a linha "Seção N executada até o fim" (esperado ok).
-- Se a seção parou no meio, essa linha traz o erro; se a linha nem existir, o
-- fim do script a grava como "ausente" (FALHOU).
-- As mensagens esperadas são cópias das das migrations 20261221 e 20261222
-- (e de 20261206_split_pagamentos_mp_v1 para a regra antiga das fotos).
-- Linhas "servidor (service_role)" usam set role service_role: se vier
-- "permission denied to set role", o teste não rodou (não é falha da
-- migration).
-- Pré-requisito: pelo menos 1 categoria.
--
-- Seções (cada uma é um bloco do $$ ... $$ e numera a partir de N*100):
--   1. Modelo de contrato v2 e Termos 2026-12-v2
--   2. Iniciar e registrar provas (evidencia_*_server)
--   3. Provas completas de um momento (evidencias_completas)
--   4. Máquina de estados por versão do contrato e encerrado_em
--   5. Leitura e escrita pelo app (RLS) e bucket privado
--   6. Guarda dos arquivos (evidencias_para_apagar)
--   7. Exclusão de conta com provas (Entrega 1)
-- =============================================================================

create temp table if not exists resultado_provas (
  ordem int, secao text, papel text, teste text, esperado text, obtido text, situacao text
);
truncate resultado_provas;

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
-- CPF (só dígitos, válido e que nenhum outro perfil usa). Mesmo helper de
-- teste_base_legal.sql: users tem NOT NULL em "fullName", email, cpf,
-- "birthDate", phone, gender, created_at e is_banned; p_com_cpf fica só por
-- compatibilidade (passe true). Só é chamada, como postgres, dentro dos
-- sub-blocos desfeitos das seções. Funções temporárias: somem quando a sessão
-- termina.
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
  o_email := 'teste.provas.' || replace(o_auth::text, '-', '') || '@exemplo.invalid';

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

-- Anúncio de teste gravado como servidor (dono p_dono = auth_id), completo
-- para receber pedidos, com vídeo exigido ou não. Diária R$ 25,00, reposição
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
  values (case when p_video then 'Câmera teste provas' else 'Furadeira teste provas' end,
          'teste', v_cat, 25, p_dono, 'Novo', 1500, now(), true, p_video)
  returning iditem into v_item;
  return v_item;
end;
$$;

-- Pedido de teste gravado como servidor (status pendente), de daqui a 10 dias
-- a daqui a 13. p_contrato:
--   'vigente'  contrato do modelo vigente, pelo mesmo caminho do app (o
--              gatilho regenera o texto e confere o hash);
--   'v1'       pedido sem hash e contrato v1 gravado aqui (aluguel feito antes
--              da v2);
--   'sem'      pedido sem contrato (pedido antigo).
-- Cada pedido num anúncio próprio (um aluguel ativo deixa o anúncio
-- indisponível).
create or replace function pg_temp.teste_pedido(p_item integer, p_locador bigint, p_locatario bigint, p_contrato text)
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
  if p_contrato = 'vigente' then
    select m.versao into v_versao from public.modelo_contrato m where m.vigente;
    v_texto := privado.montar_texto_contrato(v_versao, p_item, v_ini, v_fim, p_locatario);
  end if;

  insert into public.solicitacao_aluguel (iditem, idlocador, idlocatario, data_inicio_prevista,
                                          data_fim_prevista, valor_total_previsto, status, hash_contrato_visto)
  values (p_item, p_locador, p_locatario, v_ini, v_fim, 75, 'pendente', privado.hash_texto(v_texto))
  returning idsolicitacao into v_sol;

  if p_contrato = 'v1' then
    v_texto := privado.montar_texto_contrato('v1', p_item, v_ini, v_fim, p_locatario);
    insert into public.contrato_aluguel (idsolicitacao, versao_modelo, versao_numero, texto, hash_sha256,
                                         valor_aluguel_centavos, valor_reposicao_centavos,
                                         diaria_atraso_centavos, exige_video, aceite_locatario_em)
    select v_sol, 'v1', 1, v_texto, privado.hash_texto(v_texto), 7500, 150000, 2500, i.exige_video, now()
    from public.item i
    where i.iditem = p_item;
  end if;

  return v_sol;
end;
$$;

-- Prova registrada, como as Edge Functions fazem (iniciar e registrar), sem
-- arquivo no bucket. Devolve o id. Chamar como postgres.
create or replace function pg_temp.teste_prova(p_autor bigint, p_sol integer, p_momento text, p_tipo text)
returns uuid
language plpgsql
as $$
declare
  v jsonb;
begin
  v := public.evidencia_iniciar_server(p_autor, p_sol, p_momento, p_tipo);
  perform public.evidencia_registrar_server(
    (v ->> 'id')::uuid,
    encode(sha256(convert_to(gen_random_uuid()::text, 'UTF8')), 'hex'),
    1000,
    case when p_tipo = 'foto' then 'image/jpeg' else 'video/webm' end);
  return (v ->> 'id')::uuid;
end;
$$;

-- ============================================================================
-- 1. Modelo de contrato v2 e Termos 2026-12-v2
-- ============================================================================
do $$
declare
  a_id bigint; a_auth uuid; a_email text; a_cpf text;
  b_id bigint; b_auth uuid; b_email text; b_cpf text;
  v_item_foto integer; v_item_video integer;
  v_ini date; v_fim date;
  v_prev jsonb; v_sol integer;
  v_txt text;
  r text[] := '{}';
  m_provas constant text := 'Esta prova mostra que o arquivo, com a impressão digital indicada, foi enviado pela conta indicada entre a emissão do código e o registro no servidor, e que não foi alterado desde então. Com carimbo de tempo, uma entidade independente confirma que a impressão digital existia naquele horário. A prova não garante que o arquivo foi capturado pela câmera do app, quem segurava o celular, nem que o item mudou de mãos.';
  m_fim_v2 constant text := E'13. VERSÃO\nModelo de contrato {{versao}} do AlugApp.';
begin
  v_ini := public.hoje_brasilia() + 10;
  v_fim := v_ini + 3;

  begin
    -- -------------------------------------------------------------- preparação
    reset role;
    perform pg_temp.teste_jwt(null, null);

    select * into a_id, a_auth, a_email, a_cpf from pg_temp.teste_criar_usuario('Ana Teste Provas', true);
    select * into b_id, b_auth, b_email, b_cpf from pg_temp.teste_criar_usuario('Bruno Teste Provas', true);
    v_item_foto := pg_temp.teste_item(b_auth, false);
    v_item_video := pg_temp.teste_item(b_auth, true);

    -- -------------------------------------------------------------- servidor
    select coalesce(string_agg(m.versao || ' (' || m.numero || ')', ', ' order by m.numero), 'nenhum')
           || ' / ' || case when exists (select 1 from public.modelo_contrato x where x.versao = 'v1' and not x.vigente)
                            then 'v1 guardado, fora de uso' else 'v1 ausente ou vigente' end
      into v_txt
    from public.modelo_contrato m
    where m.vigente;
    r := r || array['servidor', 'Modelo de contrato vigente / modelo v1', 'v2 (2) / v1 guardado, fora de uso', v_txt];

    select case when left(m2.texto, length(replace(split_part(m1.texto, E'\n12. VERSÃO', 1), 'e no recebimento, pelo LOCATÁRIO. Na devolução, o LOCATÁRIO também pode registrar o estado do item.', 'e no recebimento e na devolução, pelo LOCATÁRIO.')))
                     = replace(split_part(m1.texto, E'\n12. VERSÃO', 1), 'e no recebimento, pelo LOCATÁRIO. Na devolução, o LOCATÁRIO também pode registrar o estado do item.', 'e no recebimento e na devolução, pelo LOCATÁRIO.')
                then 'cláusulas 1 a 11 iguais às do v1 (com a devolução registrada pelo locatário)' else 'texto antes da cláusula 12 diferente do v1' end
           || ' / ' || case when strpos(m2.texto, m_provas) > 0
                            then 'com o texto do que as provas provam' else 'sem o texto do que as provas provam' end
           || ' / ' || case when right(m2.texto, length(m_fim_v2)) = m_fim_v2
                            then 'termina na cláusula 13 (versão)' else 'final diferente' end
           || ' / ' || case when strpos(m2.texto, E'\r') > 0 then 'com CR' else 'sem CR' end
      into v_txt
    from public.modelo_contrato m1
    cross join public.modelo_contrato m2
    where m1.versao = 'v1' and m2.versao = 'v2';
    r := r || array['servidor', 'Texto do modelo v2',
                    'cláusulas 1 a 11 iguais às do v1 (com a devolução registrada pelo locatário) / com o texto do que as provas provam'
                    || ' / termina na cláusula 13 (versão) / sem CR',
                    coalesce(v_txt, '(sem v1 ou sem v2)')];

    -- -------------------------------------------------------------- visitante
    perform set_config('request.jwt.claims', '{"role":"anon"}', false);
    perform set_config('request.jwt.claim.sub', '', false);
    set role anon;

    begin
      r := r || array['anon', 'Ler termos_versao_vigente()', '2026-12-v2', public.termos_versao_vigente()];
    exception when others then
      r := r || array['anon', 'Ler termos_versao_vigente()', '2026-12-v2', 'erro: ' || sqlerrm];
    end;

    reset role;

    -- -------------------------------------------------------------- usuário A
    perform pg_temp.teste_jwt(a_auth, a_email);
    set role authenticated;

    begin
      v_prev := public.previa_contrato(v_item_video, v_ini, v_fim);
      v_txt := coalesce(v_prev ->> 'versao', '(nulo)')
        || ' / ' || case when strpos(v_prev ->> 'texto', 'registrado no app com fotos e vídeos:') > 0
                         then 'fotos e vídeos' else 'sem "fotos e vídeos"' end
        || ' / ' || case when strpos(v_prev ->> 'texto', m_provas) > 0
                         then 'com o texto do que as provas provam' else 'sem o texto do que as provas provam' end
        || ' / ' || case when strpos(v_prev ->> 'texto', 'Modelo de contrato v2 do AlugApp.') > 0
                         then 'Modelo de contrato v2' else 'sem a versão v2 no texto' end;
      r := r || array['usuário A', 'Prévia do contrato de anúncio que exige vídeo',
                      'v2 / fotos e vídeos / com o texto do que as provas provam / Modelo de contrato v2', v_txt];
    exception when others then
      r := r || array['usuário A', 'Prévia do contrato de anúncio que exige vídeo',
                      'v2 / fotos e vídeos / com o texto do que as provas provam / Modelo de contrato v2',
                      'erro: ' || sqlerrm];
    end;

    begin
      v_prev := public.previa_contrato(v_item_foto, v_ini, v_fim);
      v_txt := coalesce(v_prev ->> 'versao', '(nulo)')
        || ' / ' || case when strpos(v_prev ->> 'texto', 'registrado no app com fotos:') > 0
                              and strpos(v_prev ->> 'texto', 'registrado no app com fotos e vídeos') = 0
                         then 'fotos' else 'registro diferente de "fotos"' end;
      r := r || array['usuário A', 'Prévia do contrato de anúncio sem vídeo', 'v2 / fotos', v_txt];
    exception when others then
      r := r || array['usuário A', 'Prévia do contrato de anúncio sem vídeo', 'v2 / fotos', 'erro: ' || sqlerrm];
    end;

    -- Pedido pelo app: o contrato sai do modelo vigente.
    begin
      begin
        v_prev := public.previa_contrato(v_item_video, v_ini, v_fim);
        insert into public.solicitacao_aluguel (iditem, idlocador, idlocatario, data_inicio_prevista,
                                                data_fim_prevista, valor_total_previsto, status, hash_contrato_visto)
        values (v_item_video, b_id, a_id, v_ini, v_fim, 75, 'pendente', v_prev ->> 'hash')
        returning idsolicitacao into v_sol;

        select c.versao_modelo || ' / ' || c.versao_numero || ' / ' || c.exige_video::text
               || ' / ' || case when c.hash_sha256 = v_prev ->> 'hash' then 'hash igual ao da prévia' else 'hash diferente' end
               || ' / versão lida pelo app: ' || coalesce(public.versao_contrato_aluguel(v_sol)::text, '(nulo)')
          into v_txt
        from public.contrato_aluguel c
        where c.idsolicitacao = v_sol;
        raise exception using errcode = 'P0001', message = coalesce(v_txt, '(sem contrato)');
      end;
    exception when others then
      r := r || array['usuário A', 'Pedir pelo app: contrato v2 (versão / número / vídeo / hash)',
                      'v2 / 2 / true / hash igual ao da prévia / versão lida pelo app: 2', sqlerrm];
    end;

    reset role;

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
    insert into resultado_provas values (
      100 + i, '1. Modelo v2 e Termos v2',
      r[(i - 1) * 4 + 1], r[(i - 1) * 4 + 2], r[(i - 1) * 4 + 3], r[(i - 1) * 4 + 4],
      case when r[(i - 1) * 4 + 3] = r[(i - 1) * 4 + 4] then 'OK' else 'FALHOU' end
    );
  end loop;
exception when others then
  reset role;
  raise;
end $$;

-- ============================================================================
-- 2. Iniciar e registrar provas
-- ============================================================================
-- A (locatário), B (locador) e C (terceiro); três pedidos de A no anúncio de
-- B, todos pagos (aprovado): contrato v2, contrato v1 e sem contrato. Cada
-- teste roda num sub-bloco desfeito, então as provas de um não contam no
-- outro.
do $$
declare
  a_id bigint; a_auth uuid; a_email text; a_cpf text;
  b_id bigint; b_auth uuid; b_email text; b_cpf text;
  c_id bigint; c_auth uuid; c_email text; c_cpf text;
  v_sol integer; v_sol_v1 integer; v_sol_sem integer;
  v jsonb; v_reg jsonb; v_reg2 jsonb;
  v_id uuid;
  v_sha text;
  v_txt text; v_n bigint;
  r text[] := '{}';
  m_participantes constant text := 'Apenas participantes do aluguel podem enviar provas.';
  m_do_locador    constant text := 'Esta prova é do locador.';
  m_nao_cabe      constant text := 'Esta prova não cabe nesta etapa do aluguel.';
  m_antigo        constant text := 'Este aluguel usa o registro por fotos antigo.';
  m_tipo          constant text := 'Tipo de prova inválido.';
  m_formato       constant text := 'Formato de arquivo não aceito.';
  m_bloqueada     constant text := 'Sua conta está bloqueada. Fale com o suporte do AlugApp.';
  m_muitas        constant text := 'Há muitas provas sem envio neste aluguel. Envie as que faltam ou espere 15 minutos.';
  m_tempo         constant text := 'O tempo para enviar esta prova acabou. Grave de novo.';
  m_ja            constant text := 'Esta prova já foi registrada.';
  m_sha           constant text := 'Impressão digital inválida.';
  m_foto_formato  constant text := 'Formato de foto não aceito.';
  m_video_formato constant text := 'Formato de vídeo não aceito.';
  m_foto_grande   constant text := 'A foto passou de 5 MB.';
  m_video_grande  constant text := 'O vídeo passou de 10 MB.';
  m_vazio         constant text := 'O arquivo da prova está vazio.';
  m_nao_achou     constant text := 'Prova não encontrada.';
  m_tsa           constant text := 'Carimbo de tempo inválido.';
  m_alterar       constant text := 'Não é permitido alterar uma prova registrada.';
  m_apagar        constant text := 'Não é permitido apagar uma prova registrada.';
begin
  begin
    -- -------------------------------------------------------------- preparação
    reset role;
    perform pg_temp.teste_jwt(null, null);

    select * into a_id, a_auth, a_email, a_cpf from pg_temp.teste_criar_usuario('Ana Teste Provas', true);
    select * into b_id, b_auth, b_email, b_cpf from pg_temp.teste_criar_usuario('Bruno Teste Provas', true);
    select * into c_id, c_auth, c_email, c_cpf from pg_temp.teste_criar_usuario('Carla Teste Provas', true);

    v_sol     := pg_temp.teste_pedido(pg_temp.teste_item(b_auth, false), b_id, a_id, 'vigente');
    v_sol_v1  := pg_temp.teste_pedido(pg_temp.teste_item(b_auth, false), b_id, a_id, 'v1');
    v_sol_sem := pg_temp.teste_pedido(pg_temp.teste_item(b_auth, false), b_id, a_id, 'sem');

    -- Pagamento aprovado (como mp_processar_pagamento_server, sem passar pela
    -- máquina de estados do app).
    update public.solicitacao_aluguel set status = 'aprovado'
    where idsolicitacao in (v_sol, v_sol_v1, v_sol_sem);

    select coalesce((select c.versao_numero::text from public.contrato_aluguel c where c.idsolicitacao = v_sol), 'sem contrato')
           || ' / ' || coalesce((select c.versao_numero::text from public.contrato_aluguel c where c.idsolicitacao = v_sol_v1), 'sem contrato')
           || ' / ' || coalesce((select c.versao_numero::text from public.contrato_aluguel c where c.idsolicitacao = v_sol_sem), 'sem contrato')
      into v_txt;
    r := r || array['servidor', 'Preparação: versão do contrato dos três pedidos', '2 / 1 / sem contrato', v_txt];

    -- -------------------------------------------- servidor (service_role)
    perform set_config('request.jwt.claims', '{"role":"service_role"}', false);
    perform set_config('request.jwt.claim.sub', '', false);
    set role service_role;

    -- ------------------------------------------------------------ iniciar
    begin
      begin
        v := public.evidencia_iniciar_server(b_id, v_sol, 'entrega', 'foto');
        select case when e.id is null then 'sem linha' else 'linha criada' end
               || ' / ' || coalesce(v ->> 'codigo', 'sem código')
               || ' / ' || case when v ->> 'caminho' = v_sol || '/' || (v ->> 'id') || '.jpg'
                                then 'caminho <pedido>/<id>.jpg' else 'caminho ' || coalesce(v ->> 'caminho', '(nulo)') end
               || ' / ' || case when e.registrado_em is null then 'não registrada' else 'registrada' end
               || ' / ' || case when e.desafio_emitido_em = now() then 'desafio com a hora do servidor' else 'desafio sem a hora do servidor' end
          into v_txt
        from (select 1) x
        left join public.evidencia e on e.id = (v ->> 'id')::uuid;
        raise exception using errcode = 'P0001', message = v_txt;
      end;
    exception when others then
      r := r || array['servidor (service_role)', 'Iniciar foto da entrega pelo locador (aluguel v2 aprovado)',
                      'linha criada / sem código / caminho <pedido>/<id>.jpg / não registrada / desafio com a hora do servidor',
                      sqlerrm];
    end;

    begin
      begin
        v := public.evidencia_iniciar_server(b_id, v_sol, 'entrega', 'video');
        select case when (v ->> 'codigo') ~ '^[0-9]{4}$' then 'código de 4 dígitos'
                    else 'código: ' || coalesce(v ->> 'codigo', '(nulo)') end
               || ' / ' || case when e.codigo_desafio = v ->> 'codigo' then 'código gravado' else 'código não gravado' end
               || ' / ' || case when v ->> 'caminho' = v_sol || '/' || (v ->> 'id') || '.webm'
                                then 'caminho <pedido>/<id>.webm' else 'caminho ' || coalesce(v ->> 'caminho', '(nulo)') end
          into v_txt
        from (select 1) x
        left join public.evidencia e on e.id = (v ->> 'id')::uuid;
        raise exception using errcode = 'P0001', message = v_txt;
      end;
    exception when others then
      r := r || array['servidor (service_role)', 'Iniciar vídeo da entrega (padrão webm)',
                      'código de 4 dígitos / código gravado / caminho <pedido>/<id>.webm', sqlerrm];
    end;

    begin
      begin
        v := public.evidencia_iniciar_server(b_id, v_sol, 'entrega', 'video', 'mp4');
        raise exception using errcode = 'P0001', message =
          case when v ->> 'caminho' = v_sol || '/' || (v ->> 'id') || '.mp4'
               then 'caminho <pedido>/<id>.mp4' else 'caminho ' || coalesce(v ->> 'caminho', '(nulo)') end;
      end;
    exception when others then
      r := r || array['servidor (service_role)', 'Iniciar vídeo da entrega em mp4 (Safari)', 'caminho <pedido>/<id>.mp4', sqlerrm];
    end;

    begin
      begin
        perform public.evidencia_iniciar_server(b_id, v_sol, 'entrega', 'foto', 'webm');
        raise exception using errcode = 'P0001', message = 'iniciou';
      end;
    exception when others then
      r := r || array['servidor (service_role)', 'Iniciar foto com extensão de vídeo', m_formato, sqlerrm];
    end;

    begin
      begin
        perform public.evidencia_iniciar_server(b_id, v_sol, 'entrega', 'audio');
        raise exception using errcode = 'P0001', message = 'iniciou';
      end;
    exception when others then
      r := r || array['servidor (service_role)', 'Iniciar prova de tipo desconhecido', m_tipo, sqlerrm];
    end;

    begin
      begin
        perform public.evidencia_iniciar_server(a_id, v_sol, 'entrega', 'foto');
        raise exception using errcode = 'P0001', message = 'iniciou';
      end;
    exception when others then
      r := r || array['servidor (service_role)', 'Locatário inicia prova da entrega', m_do_locador, sqlerrm];
    end;

    begin
      begin
        perform public.evidencia_iniciar_server(a_id, v_sol, 'recebimento', 'foto');
        raise exception using errcode = 'P0001', message = 'iniciou';
      end;
    exception when others then
      r := r || array['servidor (service_role)', 'Prova do recebimento com o aluguel ainda em aprovado', m_nao_cabe, sqlerrm];
    end;

    begin
      begin
        perform public.evidencia_iniciar_server(c_id, v_sol, 'entrega', 'foto');
        raise exception using errcode = 'P0001', message = 'iniciou';
      end;
    exception when others then
      r := r || array['servidor (service_role)', 'Terceiro inicia prova do aluguel dos outros', m_participantes, sqlerrm];
    end;

    begin
      begin
        perform public.evidencia_iniciar_server(b_id, v_sol, 'reclamacao', 'foto');
        raise exception using errcode = 'P0001', message = 'iniciou';
      end;
    exception when others then
      r := r || array['servidor (service_role)', 'Prova de reclamação (só na Entrega 3)', m_nao_cabe, sqlerrm];
    end;

    begin
      begin
        v := public.evidencia_iniciar_server(a_id, v_sol, 'livre', 'video');
        raise exception using errcode = 'P0001', message =
          case when exists (select 1 from public.evidencia e
                            where e.id = (v ->> 'id')::uuid and e.autor = a_id and e.momento = 'livre')
               then 'linha criada' else 'sem linha' end;
      end;
    exception when others then
      r := r || array['servidor (service_role)', 'Prova livre do locatário (aluguel aprovado)', 'linha criada', sqlerrm];
    end;

    begin
      begin
        perform public.evidencia_iniciar_server(b_id, v_sol_v1, 'entrega', 'foto');
        raise exception using errcode = 'P0001', message = 'iniciou';
      end;
    exception when others then
      r := r || array['servidor (service_role)', 'Iniciar prova em aluguel com contrato v1', m_antigo, sqlerrm];
    end;

    begin
      begin
        perform public.evidencia_iniciar_server(b_id, v_sol_sem, 'entrega', 'foto');
        raise exception using errcode = 'P0001', message = 'iniciou';
      end;
    exception when others then
      r := r || array['servidor (service_role)', 'Iniciar prova em aluguel sem contrato', m_antigo, sqlerrm];
    end;

    begin
      begin
        reset role;
        update public.users set is_banned = true where id = b_id;
        set role service_role;
        perform public.evidencia_iniciar_server(b_id, v_sol, 'entrega', 'foto');
        raise exception using errcode = 'P0001', message = 'iniciou';
      end;
    exception when others then
      r := r || array['servidor (service_role)', 'Iniciar prova com a conta bloqueada', m_bloqueada, sqlerrm];
    end;

    begin
      begin
        v_n := 0;
        v_txt := null;
        for k in 1 .. 11 loop
          begin
            perform public.evidencia_iniciar_server(b_id, v_sol, 'livre', 'foto');
            v_n := v_n + 1;
          exception when others then
            v_txt := sqlerrm;
            exit;
          end;
        end loop;
        raise exception using errcode = 'P0001', message = v_n || ' iniciadas / ' || coalesce(v_txt, 'nenhuma recusada');
      end;
    exception when others then
      r := r || array['servidor (service_role)', 'Iniciar 11 provas sem enviar (mesma pessoa e aluguel)',
                      '10 iniciadas / ' || m_muitas, sqlerrm];
    end;

    -- ----------------------------------------------------------- registrar
    begin
      begin
        v := public.evidencia_iniciar_server(b_id, v_sol, 'entrega', 'foto');
        v_id := (v ->> 'id')::uuid;
        v_sha := encode(sha256(convert_to('foto de teste', 'UTF8')), 'hex');
        v_reg := public.evidencia_registrar_server(v_id, upper(v_sha), 2048, 'IMAGE/JPEG');
        begin
          perform public.evidencia_registrar_server(v_id, v_sha, 2048, 'image/jpeg');
          v_reg2 := '"registrou de novo"'::jsonb;
        exception when others then
          v_reg2 := to_jsonb(sqlerrm);
        end;
        select case when e.registrado_em = now() then 'hora do servidor' else 'hora: ' || coalesce(e.registrado_em::text, '(nula)') end
               || ' / ' || case when e.sha256 = v_sha then 'sha256 gravado' else 'sha256: ' || coalesce(e.sha256, '(nulo)') end
               || ' / ' || coalesce(e.tamanho_bytes::text, '(nulo)') || ' / ' || coalesce(e.mime, '(nulo)')
               || ' / ' || case when v_reg ->> 'id' = v_id::text and v_reg ->> 'sha256' = v_sha
                                     and (v_reg ->> 'registrado_em')::timestamptz = e.registrado_em
                                then 'resposta confere' else 'resposta: ' || v_reg::text end
               || ' / repetir: ' || coalesce(v_reg2 #>> '{}', '(nulo)')
          into v_txt
        from (select 1) x
        left join public.evidencia e on e.id = v_id;
        raise exception using errcode = 'P0001', message = v_txt;
      end;
    exception when others then
      r := r || array['servidor (service_role)', 'Registrar foto (SHA-256 e mime em maiúsculas) e repetir com o mesmo arquivo',
                      'hora do servidor / sha256 gravado / 2048 / image/jpeg / resposta confere / repetir: ' || m_ja,
                      sqlerrm];
    end;

    begin
      begin
        v := public.evidencia_iniciar_server(b_id, v_sol, 'entrega', 'foto');
        perform public.evidencia_registrar_server((v ->> 'id')::uuid, repeat('a', 64), 1000, 'image/jpeg');
        perform public.evidencia_registrar_server((v ->> 'id')::uuid, repeat('b', 64), 1000, 'image/jpeg');
        raise exception using errcode = 'P0001', message = 'registrou de novo';
      end;
    exception when others then
      r := r || array['servidor (service_role)', 'Registrar de novo com outro arquivo', m_ja, sqlerrm];
    end;

    begin
      begin
        v := public.evidencia_iniciar_server(b_id, v_sol, 'entrega', 'foto');
        update public.evidencia set desafio_emitido_em = now() - interval '16 minutes'
        where id = (v ->> 'id')::uuid;
        perform public.evidencia_registrar_server((v ->> 'id')::uuid, repeat('a', 64), 1000, 'image/jpeg');
        raise exception using errcode = 'P0001', message = 'registrou';
      end;
    exception when others then
      r := r || array['servidor (service_role)', 'Registrar 16 minutos depois do desafio', m_tempo, sqlerrm];
    end;

    begin
      begin
        v := public.evidencia_iniciar_server(b_id, v_sol, 'entrega', 'video');
        update public.evidencia set desafio_emitido_em = now() - interval '15 minutes'
        where id = (v ->> 'id')::uuid;
        perform public.evidencia_registrar_server((v ->> 'id')::uuid, repeat('a', 64), 1000, 'video/webm');
        raise exception using errcode = 'P0001', message = 'registrou';
      end;
    exception when others then
      r := r || array['servidor (service_role)', 'Registrar vídeo exatamente 15 minutos depois do desafio (limite)', 'registrou', sqlerrm];
    end;

    begin
      begin
        v := public.evidencia_iniciar_server(b_id, v_sol, 'entrega', 'video');
        perform public.evidencia_registrar_server((v ->> 'id')::uuid, repeat('a', 64), 10485761, 'video/webm');
        raise exception using errcode = 'P0001', message = 'registrou';
      end;
    exception when others then
      r := r || array['servidor (service_role)', 'Registrar vídeo de 10 MB + 1 byte', m_video_grande, sqlerrm];
    end;

    begin
      begin
        v := public.evidencia_iniciar_server(b_id, v_sol, 'entrega', 'video');
        perform public.evidencia_registrar_server((v ->> 'id')::uuid, repeat('a', 64), 10485760, 'video/webm;codecs=vp8,opus');
        select coalesce(e.mime, '(nulo)') || ' / ' || coalesce(e.tamanho_bytes::text, '(nulo)') into v_txt
        from public.evidencia e where e.id = (v ->> 'id')::uuid;
        raise exception using errcode = 'P0001', message = 'registrou ' || coalesce(v_txt, '(sem linha)');
      end;
    exception when others then
      r := r || array['servidor (service_role)', 'Registrar vídeo de 10 MB exatos com codecs no mime',
                      'registrou video/webm / 10485760', sqlerrm];
    end;

    begin
      begin
        v := public.evidencia_iniciar_server(b_id, v_sol, 'entrega', 'video');
        perform public.evidencia_registrar_server((v ->> 'id')::uuid, repeat('a', 64), 1000, 'video/quicktime');
        raise exception using errcode = 'P0001', message = 'registrou';
      end;
    exception when others then
      r := r || array['servidor (service_role)', 'Registrar vídeo video/quicktime', m_video_formato, sqlerrm];
    end;

    begin
      begin
        v := public.evidencia_iniciar_server(b_id, v_sol, 'entrega', 'foto');
        perform public.evidencia_registrar_server((v ->> 'id')::uuid, repeat('a', 64), 100, 'image/png');
        raise exception using errcode = 'P0001', message = 'registrou';
      end;
    exception when others then
      r := r || array['servidor (service_role)', 'Registrar foto image/png', m_foto_formato, sqlerrm];
    end;

    begin
      begin
        v := public.evidencia_iniciar_server(b_id, v_sol, 'entrega', 'foto');
        perform public.evidencia_registrar_server((v ->> 'id')::uuid, repeat('a', 64), 5242881, 'image/jpeg');
        raise exception using errcode = 'P0001', message = 'registrou';
      end;
    exception when others then
      r := r || array['servidor (service_role)', 'Registrar foto de 5 MB + 1 byte', m_foto_grande, sqlerrm];
    end;

    begin
      begin
        v := public.evidencia_iniciar_server(b_id, v_sol, 'entrega', 'foto');
        perform public.evidencia_registrar_server((v ->> 'id')::uuid, 'xyz', 1000, 'image/jpeg');
        raise exception using errcode = 'P0001', message = 'registrou';
      end;
    exception when others then
      r := r || array['servidor (service_role)', 'Registrar com SHA-256 inválido', m_sha, sqlerrm];
    end;

    begin
      begin
        v := public.evidencia_iniciar_server(b_id, v_sol, 'entrega', 'foto');
        perform public.evidencia_registrar_server((v ->> 'id')::uuid, repeat('a', 64), 0, 'image/jpeg');
        raise exception using errcode = 'P0001', message = 'registrou';
      end;
    exception when others then
      r := r || array['servidor (service_role)', 'Registrar arquivo vazio', m_vazio, sqlerrm];
    end;

    begin
      begin
        perform public.evidencia_registrar_server(gen_random_uuid(), repeat('a', 64), 1000, 'image/jpeg');
        raise exception using errcode = 'P0001', message = 'registrou';
      end;
    exception when others then
      r := r || array['servidor (service_role)', 'Registrar prova que não existe', m_nao_achou, sqlerrm];
    end;

    -- ------------------------------------------------- carimbo de tempo (TSA)
    begin
      begin
        v := public.evidencia_iniciar_server(b_id, v_sol, 'entrega', 'foto');
        v_id := (v ->> 'id')::uuid;
        perform public.evidencia_registrar_server(v_id, repeat('a', 64), 1000, 'image/jpeg');
        perform public.evidencia_tsa_server(v_id, encode(convert_to('token um', 'UTF8'), 'base64'), 'https://freetsa.org/tsr');
        perform public.evidencia_tsa_server(v_id, encode(convert_to('token dois', 'UTF8'), 'base64'), 'https://outra.tsa.invalid/tsr');
        select case when e.tsa_em = now() then 'carimbo gravado' else 'sem carimbo' end
               || ' / ' || case when convert_from(decode(e.tsa_token_base64, 'base64'), 'UTF8') = 'token um'
                                     and e.tsa_url = 'https://freetsa.org/tsr'
                                then 'segundo carimbo ignorado' else 'carimbo trocado ou ausente' end
          into v_txt
        from (select 1) x
        left join public.evidencia e on e.id = v_id;
        raise exception using errcode = 'P0001', message = v_txt;
      end;
    exception when others then
      r := r || array['servidor (service_role)', 'Gravar o carimbo de tempo duas vezes',
                      'carimbo gravado / segundo carimbo ignorado', sqlerrm];
    end;

    begin
      begin
        v := public.evidencia_iniciar_server(b_id, v_sol, 'entrega', 'foto');
        perform public.evidencia_tsa_server((v ->> 'id')::uuid, encode(convert_to('token', 'UTF8'), 'base64'), 'https://freetsa.org/tsr');
        raise exception using errcode = 'P0001', message = 'gravou';
      end;
    exception when others then
      r := r || array['servidor (service_role)', 'Carimbo de tempo de prova ainda não registrada', m_nao_achou, sqlerrm];
    end;

    begin
      begin
        v := public.evidencia_iniciar_server(b_id, v_sol, 'entrega', 'foto');
        perform public.evidencia_registrar_server((v ->> 'id')::uuid, repeat('a', 64), 1000, 'image/jpeg');
        perform public.evidencia_tsa_server((v ->> 'id')::uuid, '***', 'https://freetsa.org/tsr');
        raise exception using errcode = 'P0001', message = 'gravou';
      end;
    exception when others then
      r := r || array['servidor (service_role)', 'Carimbo de tempo que não é base64', m_tsa, sqlerrm];
    end;

    -- ------------------------------------------------ prova registrada não muda
    begin
      begin
        v := public.evidencia_iniciar_server(b_id, v_sol, 'entrega', 'foto');
        v_id := (v ->> 'id')::uuid;
        perform public.evidencia_registrar_server(v_id, repeat('a', 64), 1000, 'image/jpeg');

        begin
          update public.evidencia set sha256 = repeat('0', 64) where id = v_id;
          r := r || array['servidor (service_role)', 'Trocar o SHA-256 de uma prova registrada', m_alterar, 'alterou'];
        exception when others then
          r := r || array['servidor (service_role)', 'Trocar o SHA-256 de uma prova registrada', m_alterar, sqlerrm];
        end;

        begin
          delete from public.evidencia where id = v_id;
          get diagnostics v_n = row_count;
          r := r || array['servidor (service_role)', 'Apagar uma prova registrada', m_apagar, 'apagou ' || v_n || ' linha(s)'];
        exception when others then
          r := r || array['servidor (service_role)', 'Apagar uma prova registrada', m_apagar, sqlerrm];
        end;

        begin
          update public.evidencia set idreclamacao = 1 where id = v_id;
          begin
            update public.evidencia set idreclamacao = 2 where id = v_id;
            v_txt := 'trocou a reclamação';
          exception when others then
            v_txt := sqlerrm;
          end;
          r := r || array['servidor (service_role)', 'Ligar a prova a uma reclamação e depois trocar',
                          'ligou / ' || m_alterar, 'ligou / ' || v_txt];
        exception when others then
          r := r || array['servidor (service_role)', 'Ligar a prova a uma reclamação e depois trocar',
                          'ligou / ' || m_alterar, 'erro: ' || sqlerrm];
        end;

        begin
          update public.evidencia set arquivo_apagado_em = now() - interval '1 day' where id = v_id;
          update public.evidencia set arquivo_apagado_em = now() where id = v_id;
          select case when e.arquivo_apagado_em = now() - interval '1 day' then 'primeira data mantida'
                      else 'data: ' || coalesce(e.arquivo_apagado_em::text, '(nula)') end
            into v_txt
          from public.evidencia e where e.id = v_id;
          r := r || array['servidor (service_role)', 'Marcar o arquivo como apagado duas vezes', 'primeira data mantida', v_txt];
        exception when others then
          r := r || array['servidor (service_role)', 'Marcar o arquivo como apagado duas vezes', 'primeira data mantida',
                          'erro: ' || sqlerrm];
        end;

        v := public.evidencia_iniciar_server(b_id, v_sol, 'entrega', 'foto');
        begin
          delete from public.evidencia where id = (v ->> 'id')::uuid;
          get diagnostics v_n = row_count;
          r := r || array['servidor (service_role)', 'Apagar uma prova não registrada (limpeza de pendentes)',
                          'apagou 1 linha(s)', 'apagou ' || v_n || ' linha(s)'];
        exception when others then
          r := r || array['servidor (service_role)', 'Apagar uma prova não registrada (limpeza de pendentes)',
                          'apagou 1 linha(s)', sqlerrm];
        end;

        raise exception using errcode = 'P0001', message = 'fim';
      end;
    exception when others then
      if sqlerrm <> 'fim' then
        r := r || array['servidor (service_role)', 'Prova registrada não muda: preparação', 'fim', 'erro: ' || sqlerrm];
      end if;
    end;

    -- ------------------------------------------------- caminho para leitura
    begin
      begin
        v := public.evidencia_iniciar_server(b_id, v_sol, 'entrega', 'foto');
        v_id := (v ->> 'id')::uuid;
        perform public.evidencia_registrar_server(v_id, repeat('a', 64), 1000, 'image/jpeg');
        v_reg := public.evidencia_iniciar_server(b_id, v_sol, 'livre', 'foto');

        v_txt := 'locador: ' || case when public.evidencia_caminho_para_leitura(v_id, b_id) = v ->> 'caminho'
                                     then 'caminho' else coalesce(public.evidencia_caminho_para_leitura(v_id, b_id), '(nulo)') end
          || ' / locatário: ' || case when public.evidencia_caminho_para_leitura(v_id, a_id) = v ->> 'caminho'
                                      then 'caminho' else coalesce(public.evidencia_caminho_para_leitura(v_id, a_id), '(nulo)') end
          || ' / terceiro: ' || coalesce(public.evidencia_caminho_para_leitura(v_id, c_id), '(nulo)')
          || ' / em envio: ' || coalesce(public.evidencia_caminho_para_leitura((v_reg ->> 'id')::uuid, b_id), '(nulo)');

        update public.evidencia set arquivo_apagado_em = now() where id = v_id;
        v_txt := v_txt || ' / arquivo apagado: ' || coalesce(public.evidencia_caminho_para_leitura(v_id, b_id), '(nulo)');
        raise exception using errcode = 'P0001', message = v_txt;
      end;
    exception when others then
      r := r || array['servidor (service_role)', 'Caminho para a URL de leitura',
                      'locador: caminho / locatário: caminho / terceiro: (nulo) / em envio: (nulo) / arquivo apagado: (nulo)',
                      sqlerrm];
    end;

    reset role;
    perform pg_temp.teste_jwt(null, null);

    -- ------------------------------------- postgres (SQL Editor, job de guarda)
    begin
      begin
        v_id := pg_temp.teste_prova(b_id, v_sol, 'entrega', 'foto');
        delete from public.evidencia where id = v_id;
        get diagnostics v_n = row_count;
        raise exception using errcode = 'P0001', message = 'apagou ' || v_n || ' linha(s)';
      end;
    exception when others then
      r := r || array['postgres (SQL Editor)', 'Apagar uma prova registrada (job de guarda de 5 anos)', 'apagou 1 linha(s)',
                      case when sqlstate = 'P0001' then sqlerrm
                           else sqlerrm || ' (current_user ' || current_user || ', session_user ' || session_user || ')' end];
    end;

    -- -------------------------------------------------------------- permissões
    select coalesce(string_agg(p || ' ' || f, ', ' order by p, f), 'ninguém')
      into v_txt
    from unnest(array['anon', 'authenticated']) as p,
         unnest(array['public.evidencia_iniciar_server(bigint, integer, text, text, text)',
                      'public.evidencia_registrar_server(uuid, text, bigint, text)',
                      'public.evidencia_tsa_server(uuid, text, text)',
                      'public.evidencia_caminho_para_leitura(uuid, bigint)',
                      'public.evidencias_para_apagar(integer)']) as f
    where has_function_privilege(p, f, 'EXECUTE');
    r := r || array['servidor', 'Quem executa as funções do servidor das provas (anon, authenticated)', 'ninguém', v_txt];

    select coalesce(string_agg(f, ', ' order by f), 'todas')
      into v_txt
    from unnest(array['public.evidencia_iniciar_server(bigint, integer, text, text, text)',
                      'public.evidencia_registrar_server(uuid, text, bigint, text)',
                      'public.evidencia_tsa_server(uuid, text, text)',
                      'public.evidencia_caminho_para_leitura(uuid, bigint)',
                      'public.evidencias_para_apagar(integer)',
                      'public.evidencias_completas(integer, text)']) as f
    where not has_function_privilege('service_role', f, 'EXECUTE');
    r := r || array['servidor', 'service_role executa as funções das provas', 'todas', v_txt];

    v_txt := case when has_function_privilege('anon', 'public.evidencias_completas(integer, text)', 'EXECUTE')
                  then 'anon sim' else 'anon não' end
             || ' / ' || case when has_function_privilege('authenticated', 'public.evidencias_completas(integer, text)', 'EXECUTE')
                              then 'authenticated sim' else 'authenticated não' end;
    r := r || array['servidor', 'Quem executa evidencias_completas', 'anon não / authenticated sim', v_txt];

    r := r || array['script', 'Seção 2 executada até o fim', 'ok', 'ok'];
    raise exception using errcode = 'P0001', message = 'fim';
  exception
    when sqlstate 'P0001' then
      if sqlerrm <> 'fim' then
        r := r || array['script', 'Seção 2 executada até o fim', 'ok', 'erro: ' || sqlerrm];
      end if;
    when others then
      r := r || array['script', 'Seção 2 executada até o fim', 'ok', 'erro: ' || sqlstate || ': ' || sqlerrm];
  end;

  reset role;
  perform set_config('request.jwt.claims', '', false);
  perform set_config('request.jwt.claim.sub', '', false);

  for i in 1 .. coalesce(array_length(r, 1), 0) / 4 loop
    insert into resultado_provas values (
      200 + i, '2. Iniciar e registrar provas',
      r[(i - 1) * 4 + 1], r[(i - 1) * 4 + 2], r[(i - 1) * 4 + 3], r[(i - 1) * 4 + 4],
      case when r[(i - 1) * 4 + 3] = r[(i - 1) * 4 + 4] then 'OK' else 'FALHOU' end
    );
  end loop;
exception when others then
  reset role;
  raise;
end $$;

-- ============================================================================
-- 3. Provas completas de um momento
-- ============================================================================
-- A (locatário), B (locador), C (terceiro); dois pedidos v2 pagos: anúncio
-- sem vídeo e anúncio que exige vídeo.
do $$
declare
  a_id bigint; a_auth uuid; a_email text; a_cpf text;
  b_id bigint; b_auth uuid; b_email text; b_cpf text;
  c_id bigint; c_auth uuid; c_email text; c_cpf text;
  v_sol_foto integer; v_sol_video integer;
  v_txt text;
  r text[] := '{}';
begin
  begin
    -- -------------------------------------------------------------- preparação
    reset role;
    perform pg_temp.teste_jwt(null, null);

    select * into a_id, a_auth, a_email, a_cpf from pg_temp.teste_criar_usuario('Ana Teste Provas', true);
    select * into b_id, b_auth, b_email, b_cpf from pg_temp.teste_criar_usuario('Bruno Teste Provas', true);
    select * into c_id, c_auth, c_email, c_cpf from pg_temp.teste_criar_usuario('Carla Teste Provas', true);

    v_sol_foto  := pg_temp.teste_pedido(pg_temp.teste_item(b_auth, false), b_id, a_id, 'vigente');
    v_sol_video := pg_temp.teste_pedido(pg_temp.teste_item(b_auth, true), b_id, a_id, 'vigente');
    update public.solicitacao_aluguel set status = 'aprovado'
    where idsolicitacao in (v_sol_foto, v_sol_video);

    -- ------------------------------------------- servidor (SQL Editor, sem JWT)
    begin
      begin
        v_txt := 'nada: ' || public.evidencias_completas(v_sol_foto, 'entrega')::text;
        perform public.evidencia_iniciar_server(b_id, v_sol_foto, 'entrega', 'foto');
        v_txt := v_txt || ' / só iniciada: ' || public.evidencias_completas(v_sol_foto, 'entrega')::text;
        perform pg_temp.teste_prova(b_id, v_sol_foto, 'livre', 'foto');
        v_txt := v_txt || ' / só prova livre: ' || public.evidencias_completas(v_sol_foto, 'entrega')::text;
        perform pg_temp.teste_prova(b_id, v_sol_foto, 'entrega', 'foto');
        v_txt := v_txt || ' / foto registrada: ' || public.evidencias_completas(v_sol_foto, 'entrega')::text
                 || ' / recebimento: ' || public.evidencias_completas(v_sol_foto, 'recebimento')::text
                 || ' / momento livre: ' || public.evidencias_completas(v_sol_foto, 'livre')::text;
        raise exception using errcode = 'P0001', message = v_txt;
      end;
    exception when others then
      r := r || array['servidor', 'Anúncio sem vídeo: entrega completa só com a foto registrada do locador',
                      'nada: false / só iniciada: false / só prova livre: false / foto registrada: true'
                      || ' / recebimento: false / momento livre: false', sqlerrm];
    end;

    begin
      begin
        perform pg_temp.teste_prova(b_id, v_sol_video, 'entrega', 'foto');
        v_txt := 'só foto: ' || public.evidencias_completas(v_sol_video, 'entrega')::text;
        perform pg_temp.teste_prova(a_id, v_sol_video, 'livre', 'video');
        v_txt := v_txt || ' / vídeo livre do locatário: ' || public.evidencias_completas(v_sol_video, 'entrega')::text;
        perform pg_temp.teste_prova(b_id, v_sol_video, 'entrega', 'video');
        v_txt := v_txt || ' / foto e vídeo: ' || public.evidencias_completas(v_sol_video, 'entrega')::text;

        -- B e C pelo app (JWT de cada um)
        perform pg_temp.teste_jwt(b_auth, b_email);
        set role authenticated;
        v_txt := v_txt || ' / B (locador): ' || coalesce(public.evidencias_completas(v_sol_video, 'entrega')::text, '(nulo)');
        reset role;
        perform pg_temp.teste_jwt(c_auth, c_email);
        set role authenticated;
        v_txt := v_txt || ' / C (terceiro): ' || coalesce(public.evidencias_completas(v_sol_video, 'entrega')::text, '(nulo)');
        reset role;
        perform pg_temp.teste_jwt(null, null);
        raise exception using errcode = 'P0001', message = v_txt;
      end;
    exception when others then
      r := r || array['servidor', 'Anúncio com vídeo: entrega completa com foto e vídeo do locador; terceiro não sabe',
                      'só foto: false / vídeo livre do locatário: false / foto e vídeo: true'
                      || ' / B (locador): true / C (terceiro): false', sqlerrm];
    end;

    reset role;
    perform pg_temp.teste_jwt(null, null);

    r := r || array['script', 'Seção 3 executada até o fim', 'ok', 'ok'];
    raise exception using errcode = 'P0001', message = 'fim';
  exception
    when sqlstate 'P0001' then
      if sqlerrm <> 'fim' then
        r := r || array['script', 'Seção 3 executada até o fim', 'ok', 'erro: ' || sqlerrm];
      end if;
    when others then
      r := r || array['script', 'Seção 3 executada até o fim', 'ok', 'erro: ' || sqlstate || ': ' || sqlerrm];
  end;

  reset role;
  perform set_config('request.jwt.claims', '', false);
  perform set_config('request.jwt.claim.sub', '', false);

  for i in 1 .. coalesce(array_length(r, 1), 0) / 4 loop
    insert into resultado_provas values (
      300 + i, '3. Provas completas',
      r[(i - 1) * 4 + 1], r[(i - 1) * 4 + 2], r[(i - 1) * 4 + 3], r[(i - 1) * 4 + 4],
      case when r[(i - 1) * 4 + 3] = r[(i - 1) * 4 + 4] then 'OK' else 'FALHOU' end
    );
  end loop;
exception when others then
  reset role;
  raise;
end $$;

-- ============================================================================
-- 4. Máquina de estados por versão do contrato e encerrado_em
-- ============================================================================
-- A (locatário) e B (locador). Cada aluguel num sub-bloco desfeito: v2 sem
-- vídeo do começo ao fim, v2 com vídeo, v1, sem contrato e os encerramentos.
-- As provas são gravadas como as Edge Functions fazem; as mudanças de status
-- são do app (JWT de A ou de B).
do $$
declare
  a_id bigint; a_auth uuid; a_email text; a_cpf text;
  b_id bigint; b_auth uuid; b_email text; b_cpf text;
  v_sol integer;
  v_foto text;
  v_txt text; v_n bigint;
  r text[] := '{}';
  m_entrega     constant text := 'Registre as provas da entrega antes de continuar.';
  m_recebimento constant text := 'Registre as provas do recebimento antes de continuar.';
  m_devolucao   constant text := 'Registre as provas da devolução antes de continuar.';
  m_so_locador  constant text := 'Apenas o locador pode registrar a foto antes da entrega';
  m_foto_antes  constant text := 'A foto do estado do item antes da entrega é obrigatória';
  m_foto_receb  constant text := 'A foto de confirmação do recebimento é obrigatória';
begin
  begin
    -- -------------------------------------------------------------- preparação
    reset role;
    perform pg_temp.teste_jwt(null, null);

    select * into a_id, a_auth, a_email, a_cpf from pg_temp.teste_criar_usuario('Ana Teste Provas', true);
    select * into b_id, b_auth, b_email, b_cpf from pg_temp.teste_criar_usuario('Bruno Teste Provas', true);

    -- --------------------------------------------- v2, anúncio sem vídeo
    begin
      begin
        v_sol := pg_temp.teste_pedido(pg_temp.teste_item(b_auth, false), b_id, a_id, 'vigente');
        update public.solicitacao_aluguel set status = 'aprovado' where idsolicitacao = v_sol;

        perform pg_temp.teste_jwt(b_auth, b_email);
        set role authenticated;
        begin
          update public.solicitacao_aluguel set status = 'aguardando_entrega' where idsolicitacao = v_sol;
          r := r || array['usuário B (locador)', 'v2: entregar sem as provas', m_entrega, 'passou'];
        exception when others then
          r := r || array['usuário B (locador)', 'v2: entregar sem as provas', m_entrega, sqlerrm];
        end;

        reset role;
        perform pg_temp.teste_jwt(a_auth, a_email);
        set role authenticated;
        begin
          update public.solicitacao_aluguel set status = 'aguardando_entrega' where idsolicitacao = v_sol;
          r := r || array['usuário A (locatário)', 'v2: locatário registra a entrega', m_so_locador, 'passou'];
        exception when others then
          r := r || array['usuário A (locatário)', 'v2: locatário registra a entrega', m_so_locador, sqlerrm];
        end;

        reset role;
        perform pg_temp.teste_jwt(null, null);
        perform pg_temp.teste_prova(b_id, v_sol, 'entrega', 'foto');
        perform pg_temp.teste_jwt(b_auth, b_email);
        set role authenticated;
        begin
          update public.solicitacao_aluguel set status = 'aguardando_entrega' where idsolicitacao = v_sol;
          select s.status || ' / ' || case when s.foto_antes_url is null then 'sem foto_antes_url' else 'com foto_antes_url' end
            into v_txt
          from public.solicitacao_aluguel s where s.idsolicitacao = v_sol;
          r := r || array['usuário B (locador)', 'v2: entregar com a foto registrada',
                          'aguardando_entrega / sem foto_antes_url', coalesce(v_txt, '(sem pedido)')];
        exception when others then
          r := r || array['usuário B (locador)', 'v2: entregar com a foto registrada',
                          'aguardando_entrega / sem foto_antes_url', 'erro: ' || sqlerrm];
        end;

        reset role;
        perform pg_temp.teste_jwt(a_auth, a_email);
        set role authenticated;
        begin
          update public.solicitacao_aluguel set status = 'em_andamento' where idsolicitacao = v_sol;
          r := r || array['usuário A (locatário)', 'v2: confirmar o recebimento sem as provas', m_recebimento, 'passou'];
        exception when others then
          r := r || array['usuário A (locatário)', 'v2: confirmar o recebimento sem as provas', m_recebimento, sqlerrm];
        end;

        reset role;
        perform pg_temp.teste_jwt(null, null);
        perform pg_temp.teste_prova(a_id, v_sol, 'recebimento', 'foto');
        perform pg_temp.teste_jwt(a_auth, a_email);
        set role authenticated;
        begin
          update public.solicitacao_aluguel set status = 'em_andamento' where idsolicitacao = v_sol;
          select s.status || ' / ' || case when s.foto_recebimento_url is null then 'sem foto_recebimento_url'
                                           else 'com foto_recebimento_url' end
            into v_txt
          from public.solicitacao_aluguel s where s.idsolicitacao = v_sol;
          r := r || array['usuário A (locatário)', 'v2: confirmar o recebimento com a foto registrada',
                          'em_andamento / sem foto_recebimento_url', coalesce(v_txt, '(sem pedido)')];
        exception when others then
          r := r || array['usuário A (locatário)', 'v2: confirmar o recebimento com a foto registrada',
                          'em_andamento / sem foto_recebimento_url', 'erro: ' || sqlerrm];
        end;

        begin
          update public.solicitacao_aluguel set status = 'aguardando_devolucao' where idsolicitacao = v_sol;
          r := r || array['usuário A (locatário)', 'v2: informar a devolução sem as provas', m_devolucao, 'passou'];
        exception when others then
          r := r || array['usuário A (locatário)', 'v2: informar a devolução sem as provas', m_devolucao, sqlerrm];
        end;

        reset role;
        perform pg_temp.teste_jwt(null, null);
        perform pg_temp.teste_prova(a_id, v_sol, 'devolucao', 'foto');
        perform pg_temp.teste_jwt(a_auth, a_email);
        set role authenticated;
        begin
          update public.solicitacao_aluguel set status = 'aguardando_devolucao' where idsolicitacao = v_sol;
          select s.status into v_txt from public.solicitacao_aluguel s where s.idsolicitacao = v_sol;
          r := r || array['usuário A (locatário)', 'v2: informar a devolução com a foto registrada',
                          'aguardando_devolucao', coalesce(v_txt, '(sem pedido)')];
        exception when others then
          r := r || array['usuário A (locatário)', 'v2: informar a devolução com a foto registrada',
                          'aguardando_devolucao', 'erro: ' || sqlerrm];
        end;

        reset role;
        perform pg_temp.teste_jwt(b_auth, b_email);
        set role authenticated;
        begin
          update public.solicitacao_aluguel set status = 'concluido' where idsolicitacao = v_sol;
          select s.status || ' / ' || case when s.encerrado_em = now() then 'encerrado_em gravado (agora)'
                                           else 'encerrado_em: ' || coalesce(s.encerrado_em::text, '(nulo)') end
            into v_txt
          from public.solicitacao_aluguel s where s.idsolicitacao = v_sol;
          r := r || array['usuário B (locador)', 'Concluir o aluguel grava encerrado_em',
                          'concluido / encerrado_em gravado (agora)', coalesce(v_txt, '(sem pedido)')];
        exception when others then
          r := r || array['usuário B (locador)', 'Concluir o aluguel grava encerrado_em',
                          'concluido / encerrado_em gravado (agora)', 'erro: ' || sqlerrm];
        end;

        -- Uma parte tenta adiantar a guarda das provas.
        reset role;
        perform pg_temp.teste_jwt(a_auth, a_email);
        set role authenticated;
        begin
          update public.solicitacao_aluguel set encerrado_em = now() - interval '1 year' where idsolicitacao = v_sol;
          get diagnostics v_n = row_count;
          select 'atualizou ' || v_n || ' linha(s) / '
                 || case when s.encerrado_em = now() then 'encerrado_em não mudou'
                         else 'encerrado_em: ' || coalesce(s.encerrado_em::text, '(nulo)') end
            into v_txt
          from public.solicitacao_aluguel s where s.idsolicitacao = v_sol;
          r := r || array['usuário A (locatário)', 'Mudar encerrado_em do aluguel concluído (adiantar a guarda)',
                          'atualizou 1 linha(s) / encerrado_em não mudou', coalesce(v_txt, '(sem pedido)')];
        exception when others then
          r := r || array['usuário A (locatário)', 'Mudar encerrado_em do aluguel concluído (adiantar a guarda)',
                          'atualizou 1 linha(s) / encerrado_em não mudou', 'erro: ' || sqlerrm];
        end;

        reset role;
        raise exception using errcode = 'P0001', message = 'fim';
      end;
    exception when others then
      if sqlerrm <> 'fim' then
        r := r || array['script', 'v2 sem vídeo: preparação', 'fim', 'erro: ' || sqlerrm];
      end if;
    end;

    -- --------------------------------------------- v2, anúncio com vídeo
    begin
      begin
        reset role;
        perform pg_temp.teste_jwt(null, null);
        v_sol := pg_temp.teste_pedido(pg_temp.teste_item(b_auth, true), b_id, a_id, 'vigente');
        update public.solicitacao_aluguel set status = 'aprovado' where idsolicitacao = v_sol;
        perform pg_temp.teste_prova(b_id, v_sol, 'entrega', 'foto');

        perform pg_temp.teste_jwt(b_auth, b_email);
        set role authenticated;
        begin
          update public.solicitacao_aluguel set status = 'aguardando_entrega' where idsolicitacao = v_sol;
          r := r || array['usuário B (locador)', 'v2 com vídeo: entregar só com a foto', m_entrega, 'passou'];
        exception when others then
          r := r || array['usuário B (locador)', 'v2 com vídeo: entregar só com a foto', m_entrega, sqlerrm];
        end;

        reset role;
        perform pg_temp.teste_jwt(null, null);
        perform pg_temp.teste_prova(b_id, v_sol, 'entrega', 'video');
        perform pg_temp.teste_jwt(b_auth, b_email);
        set role authenticated;
        begin
          update public.solicitacao_aluguel set status = 'aguardando_entrega' where idsolicitacao = v_sol;
          select s.status into v_txt from public.solicitacao_aluguel s where s.idsolicitacao = v_sol;
          r := r || array['usuário B (locador)', 'v2 com vídeo: entregar com foto e vídeo',
                          'aguardando_entrega', coalesce(v_txt, '(sem pedido)')];
        exception when others then
          r := r || array['usuário B (locador)', 'v2 com vídeo: entregar com foto e vídeo',
                          'aguardando_entrega', 'erro: ' || sqlerrm];
        end;

        reset role;
        raise exception using errcode = 'P0001', message = 'fim';
      end;
    exception when others then
      if sqlerrm <> 'fim' then
        r := r || array['script', 'v2 com vídeo: preparação', 'fim', 'erro: ' || sqlerrm];
      end if;
    end;

    -- --------------------------------------------- v1: regra antiga das fotos
    begin
      begin
        reset role;
        perform pg_temp.teste_jwt(null, null);
        v_sol := pg_temp.teste_pedido(pg_temp.teste_item(b_auth, true), b_id, a_id, 'v1');
        update public.solicitacao_aluguel set status = 'aprovado' where idsolicitacao = v_sol;
        v_foto := 'https://teste.supabase.co/storage/v1/object/public/items/rental/' || v_sol || '-teste.jpg';

        perform pg_temp.teste_jwt(b_auth, b_email);
        set role authenticated;
        begin
          update public.solicitacao_aluguel set status = 'aguardando_entrega' where idsolicitacao = v_sol;
          r := r || array['usuário B (locador)', 'v1: entregar sem foto', m_foto_antes, 'passou'];
        exception when others then
          r := r || array['usuário B (locador)', 'v1: entregar sem foto', m_foto_antes, sqlerrm];
        end;

        begin
          update public.solicitacao_aluguel set status = 'aguardando_entrega', foto_antes_url = v_foto
          where idsolicitacao = v_sol;
          select s.status into v_txt from public.solicitacao_aluguel s where s.idsolicitacao = v_sol;
          r := r || array['usuário B (locador)', 'v1: entregar com foto_antes_url (sem provas)',
                          'aguardando_entrega', coalesce(v_txt, '(sem pedido)')];
        exception when others then
          r := r || array['usuário B (locador)', 'v1: entregar com foto_antes_url (sem provas)',
                          'aguardando_entrega', 'erro: ' || sqlerrm];
        end;

        reset role;
        perform pg_temp.teste_jwt(a_auth, a_email);
        set role authenticated;
        begin
          r := r || array['usuário A (locatário)', 'v1: versao_contrato_aluguel', '1',
                          coalesce(public.versao_contrato_aluguel(v_sol)::text, '(nulo)')];
        exception when others then
          r := r || array['usuário A (locatário)', 'v1: versao_contrato_aluguel', '1', 'erro: ' || sqlerrm];
        end;

        begin
          update public.solicitacao_aluguel set status = 'em_andamento' where idsolicitacao = v_sol;
          r := r || array['usuário A (locatário)', 'v1: confirmar o recebimento sem foto', m_foto_receb, 'passou'];
        exception when others then
          r := r || array['usuário A (locatário)', 'v1: confirmar o recebimento sem foto', m_foto_receb, sqlerrm];
        end;

        begin
          update public.solicitacao_aluguel set status = 'em_andamento', foto_recebimento_url = v_foto
          where idsolicitacao = v_sol;
          select s.status into v_txt from public.solicitacao_aluguel s where s.idsolicitacao = v_sol;
          r := r || array['usuário A (locatário)', 'v1: confirmar o recebimento com foto_recebimento_url',
                          'em_andamento', coalesce(v_txt, '(sem pedido)')];
        exception when others then
          r := r || array['usuário A (locatário)', 'v1: confirmar o recebimento com foto_recebimento_url',
                          'em_andamento', 'erro: ' || sqlerrm];
        end;

        begin
          update public.solicitacao_aluguel set status = 'aguardando_devolucao' where idsolicitacao = v_sol;
          select s.status into v_txt from public.solicitacao_aluguel s where s.idsolicitacao = v_sol;
          r := r || array['usuário A (locatário)', 'v1: informar a devolução sem foto nem provas (regra antiga)',
                          'aguardando_devolucao', coalesce(v_txt, '(sem pedido)')];
        exception when others then
          r := r || array['usuário A (locatário)', 'v1: informar a devolução sem foto nem provas (regra antiga)',
                          'aguardando_devolucao', 'erro: ' || sqlerrm];
        end;

        reset role;
        raise exception using errcode = 'P0001', message = 'fim';
      end;
    exception when others then
      if sqlerrm <> 'fim' then
        r := r || array['script', 'v1: preparação', 'fim', 'erro: ' || sqlerrm];
      end if;
    end;

    -- ------------------------------------- pedido sem contrato: regra antiga
    begin
      begin
        reset role;
        perform pg_temp.teste_jwt(null, null);
        v_sol := pg_temp.teste_pedido(pg_temp.teste_item(b_auth, false), b_id, a_id, 'sem');
        update public.solicitacao_aluguel set status = 'aprovado' where idsolicitacao = v_sol;
        v_foto := 'https://teste.supabase.co/storage/v1/object/public/items/rental/' || v_sol || '-teste.jpg';

        perform pg_temp.teste_jwt(b_auth, b_email);
        set role authenticated;
        begin
          update public.solicitacao_aluguel set status = 'aguardando_entrega' where idsolicitacao = v_sol;
          r := r || array['usuário B (locador)', 'Sem contrato: entregar sem foto', m_foto_antes, 'passou'];
        exception when others then
          r := r || array['usuário B (locador)', 'Sem contrato: entregar sem foto', m_foto_antes, sqlerrm];
        end;

        begin
          update public.solicitacao_aluguel set status = 'aguardando_entrega', foto_antes_url = v_foto
          where idsolicitacao = v_sol;
          select s.status into v_txt from public.solicitacao_aluguel s where s.idsolicitacao = v_sol;
          r := r || array['usuário B (locador)', 'Sem contrato: entregar com foto_antes_url',
                          'aguardando_entrega', coalesce(v_txt, '(sem pedido)')];
        exception when others then
          r := r || array['usuário B (locador)', 'Sem contrato: entregar com foto_antes_url',
                          'aguardando_entrega', 'erro: ' || sqlerrm];
        end;

        reset role;
        raise exception using errcode = 'P0001', message = 'fim';
      end;
    exception when others then
      if sqlerrm <> 'fim' then
        r := r || array['script', 'Sem contrato: preparação', 'fim', 'erro: ' || sqlerrm];
      end if;
    end;

    -- ------------------------------------------------------------ encerrado_em
    begin
      begin
        reset role;
        perform pg_temp.teste_jwt(null, null);
        v_sol := pg_temp.teste_pedido(pg_temp.teste_item(b_auth, false), b_id, a_id, 'vigente');
        perform pg_temp.teste_jwt(a_auth, a_email);
        set role authenticated;
        update public.solicitacao_aluguel set status = 'cancelado' where idsolicitacao = v_sol;
        select s.status || ' / ' || case when s.encerrado_em = now() then 'encerrado_em gravado (agora)'
                                         else 'encerrado_em: ' || coalesce(s.encerrado_em::text, '(nulo)') end
          into v_txt
        from public.solicitacao_aluguel s where s.idsolicitacao = v_sol;
        raise exception using errcode = 'P0001', message = coalesce(v_txt, '(sem pedido)');
      end;
    exception when others then
      r := r || array['usuário A (locatário)', 'Cancelar o pedido pendente grava encerrado_em',
                      'cancelado / encerrado_em gravado (agora)', sqlerrm];
    end;

    begin
      begin
        reset role;
        perform pg_temp.teste_jwt(null, null);
        v_sol := pg_temp.teste_pedido(pg_temp.teste_item(b_auth, false), b_id, a_id, 'vigente');
        perform pg_temp.teste_jwt(b_auth, b_email);
        set role authenticated;
        update public.solicitacao_aluguel set status = 'rejeitado' where idsolicitacao = v_sol;
        select s.status || ' / ' || case when s.encerrado_em = now() then 'encerrado_em gravado (agora)'
                                         else 'encerrado_em: ' || coalesce(s.encerrado_em::text, '(nulo)') end
          into v_txt
        from public.solicitacao_aluguel s where s.idsolicitacao = v_sol;
        raise exception using errcode = 'P0001', message = coalesce(v_txt, '(sem pedido)');
      end;
    exception when others then
      r := r || array['usuário B (locador)', 'Recusar o pedido pendente grava encerrado_em',
                      'rejeitado / encerrado_em gravado (agora)', sqlerrm];
    end;

    begin
      begin
        reset role;
        perform pg_temp.teste_jwt(null, null);
        v_sol := pg_temp.teste_pedido(pg_temp.teste_item(b_auth, false), b_id, a_id, 'vigente');
        perform pg_temp.teste_jwt(a_auth, a_email);
        set role authenticated;
        update public.solicitacao_aluguel set encerrado_em = now() - interval '200 days' where idsolicitacao = v_sol;
        select coalesce(s.encerrado_em::text, '(nulo)') into v_txt
        from public.solicitacao_aluguel s where s.idsolicitacao = v_sol;
        raise exception using errcode = 'P0001', message = coalesce(v_txt, '(sem pedido)');
      end;
    exception when others then
      r := r || array['usuário A (locatário)', 'Gravar encerrado_em no pedido pendente', '(nulo)', sqlerrm];
    end;

    begin
      begin
        reset role;
        perform pg_temp.teste_jwt(null, null);
        v_sol := pg_temp.teste_pedido(pg_temp.teste_item(b_auth, false), b_id, a_id, 'vigente');
        update public.solicitacao_aluguel set status = 'concluido' where idsolicitacao = v_sol;
        select 'concluido: ' || case when s.encerrado_em = now() then 'agora' else coalesce(s.encerrado_em::text, '(nulo)') end
          into v_txt
        from public.solicitacao_aluguel s where s.idsolicitacao = v_sol;
        update public.solicitacao_aluguel set encerrado_em = now() - interval '91 days' where idsolicitacao = v_sol;
        select v_txt || ' / correção do servidor: '
               || case when s.encerrado_em = now() - interval '91 days' then 'gravada' else coalesce(s.encerrado_em::text, '(nulo)') end
          into v_txt
        from public.solicitacao_aluguel s where s.idsolicitacao = v_sol;
        update public.solicitacao_aluguel set status = 'em_andamento' where idsolicitacao = v_sol;
        select v_txt || ' / reaberto: ' || coalesce(s.encerrado_em::text, '(nulo)')
          into v_txt
        from public.solicitacao_aluguel s where s.idsolicitacao = v_sol;
        raise exception using errcode = 'P0001', message = v_txt;
      end;
    exception when others then
      r := r || array['servidor', 'encerrado_em pelo servidor: concluir, corrigir a data e reabrir',
                      'concluido: agora / correção do servidor: gravada / reaberto: (nulo)', sqlerrm];
    end;

    reset role;
    perform pg_temp.teste_jwt(null, null);

    r := r || array['script', 'Seção 4 executada até o fim', 'ok', 'ok'];
    raise exception using errcode = 'P0001', message = 'fim';
  exception
    when sqlstate 'P0001' then
      if sqlerrm <> 'fim' then
        r := r || array['script', 'Seção 4 executada até o fim', 'ok', 'erro: ' || sqlerrm];
      end if;
    when others then
      r := r || array['script', 'Seção 4 executada até o fim', 'ok', 'erro: ' || sqlstate || ': ' || sqlerrm];
  end;

  reset role;
  perform set_config('request.jwt.claims', '', false);
  perform set_config('request.jwt.claim.sub', '', false);

  for i in 1 .. coalesce(array_length(r, 1), 0) / 4 loop
    insert into resultado_provas values (
      400 + i, '4. Máquina de estados',
      r[(i - 1) * 4 + 1], r[(i - 1) * 4 + 2], r[(i - 1) * 4 + 3], r[(i - 1) * 4 + 4],
      case when r[(i - 1) * 4 + 3] = r[(i - 1) * 4 + 4] then 'OK' else 'FALHOU' end
    );
  end loop;
exception when others then
  reset role;
  raise;
end $$;

-- ============================================================================
-- 5. Leitura e escrita pelo app (RLS) e bucket privado
-- ============================================================================
-- A (locatário), B (locador) e C (terceiro); um aluguel v2 pago com uma prova
-- registrada e uma em envio, as duas de B.
do $$
declare
  a_id bigint; a_auth uuid; a_email text; a_cpf text;
  b_id bigint; b_auth uuid; b_email text; b_cpf text;
  c_id bigint; c_auth uuid; c_email text; c_cpf text;
  v_sol integer;
  v_id uuid;
  v_txt text; v_n bigint;
  r text[] := '{}';
begin
  begin
    -- -------------------------------------------------------------- preparação
    reset role;
    perform pg_temp.teste_jwt(null, null);

    select * into a_id, a_auth, a_email, a_cpf from pg_temp.teste_criar_usuario('Ana Teste Provas', true);
    select * into b_id, b_auth, b_email, b_cpf from pg_temp.teste_criar_usuario('Bruno Teste Provas', true);
    select * into c_id, c_auth, c_email, c_cpf from pg_temp.teste_criar_usuario('Carla Teste Provas', true);

    v_sol := pg_temp.teste_pedido(pg_temp.teste_item(b_auth, false), b_id, a_id, 'vigente');
    update public.solicitacao_aluguel set status = 'aprovado' where idsolicitacao = v_sol;
    v_id := pg_temp.teste_prova(b_id, v_sol, 'entrega', 'foto');
    perform public.evidencia_iniciar_server(b_id, v_sol, 'livre', 'foto');

    -- Um arquivo de teste no bucket (desfeito no fim da seção, como o resto):
    -- sem ele, "0 arquivos visíveis" passaria mesmo com uma política aberta.
    begin
      insert into storage.objects (bucket_id, name)
      values ('evidencias', v_sol || '/' || gen_random_uuid() || '.jpg');
      select count(*) into v_n from storage.objects o
      where o.bucket_id = 'evidencias' and o.name like v_sol || '/%';
      r := r || array['servidor', 'Arquivo de teste no bucket evidencias (visto pelo servidor)', '1', v_n::text];
    exception when others then
      r := r || array['servidor', 'Arquivo de teste no bucket evidencias (visto pelo servidor)', '1', 'erro: ' || sqlerrm];
    end;

    -- -------------------------------------------------------------- usuário A
    perform pg_temp.teste_jwt(a_auth, a_email);
    set role authenticated;

    begin
      select count(*) into v_n from public.evidencia e where e.idsolicitacao = v_sol;
      r := r || array['usuário A (locatário)', 'Ler as provas do próprio aluguel (1 registrada, 1 em envio)', '1', v_n::text];
    exception when others then
      r := r || array['usuário A (locatário)', 'Ler as provas do próprio aluguel (1 registrada, 1 em envio)', '1', 'erro: ' || sqlerrm];
    end;

    begin
      begin
        insert into public.evidencia (idsolicitacao, momento, tipo, autor, caminho)
        values (v_sol, 'livre', 'foto', a_id, v_sol || '/' || gen_random_uuid() || '.jpg');
        raise exception using errcode = 'P0001', message = 'inseriu';
      end;
    exception
      when insufficient_privilege then
        r := r || array['usuário A (locatário)', 'Criar prova direto na tabela (INSERT)', 'bloqueado', 'bloqueado'];
      when others then
        r := r || array['usuário A (locatário)', 'Criar prova direto na tabela (INSERT)', 'bloqueado', sqlerrm];
    end;

    begin
      begin
        update public.evidencia set sha256 = repeat('0', 64) where id = v_id;
        get diagnostics v_n = row_count;
        raise exception using errcode = 'P0001', message = 'alterou ' || v_n || ' linha(s)';
      end;
    exception
      when insufficient_privilege then
        r := r || array['usuário A (locatário)', 'Alterar prova (UPDATE)', 'bloqueado', 'bloqueado'];
      when others then
        r := r || array['usuário A (locatário)', 'Alterar prova (UPDATE)', 'bloqueado', sqlerrm];
    end;

    begin
      begin
        delete from public.evidencia where id = v_id;
        get diagnostics v_n = row_count;
        raise exception using errcode = 'P0001', message = 'apagou ' || v_n || ' linha(s)';
      end;
    exception
      when insufficient_privilege then
        r := r || array['usuário A (locatário)', 'Apagar prova (DELETE)', 'bloqueado', 'bloqueado'];
      when others then
        r := r || array['usuário A (locatário)', 'Apagar prova (DELETE)', 'bloqueado', sqlerrm];
    end;

    begin
      select count(*) into v_n from storage.objects o where o.bucket_id = 'evidencias';
      r := r || array['usuário A (locatário)', 'Arquivos do bucket evidencias visíveis (storage.objects)', '0', v_n::text];
    exception when others then
      r := r || array['usuário A (locatário)', 'Arquivos do bucket evidencias visíveis (storage.objects)', '0', 'erro: ' || sqlerrm];
    end;

    -- -------------------------------------------------------------- usuário B
    reset role;
    perform pg_temp.teste_jwt(b_auth, b_email);
    set role authenticated;

    begin
      select count(*) into v_n from public.evidencia e where e.idsolicitacao = v_sol;
      r := r || array['usuário B (locador)', 'Ler as provas do próprio aluguel (a em envio não aparece)', '1', v_n::text];
    exception when others then
      r := r || array['usuário B (locador)', 'Ler as provas do próprio aluguel (a em envio não aparece)', '1', 'erro: ' || sqlerrm];
    end;

    -- -------------------------------------------------------------- usuário C
    reset role;
    perform pg_temp.teste_jwt(c_auth, c_email);
    set role authenticated;

    begin
      select count(*) into v_n from public.evidencia e where e.idsolicitacao = v_sol;
      r := r || array['usuário C (terceiro)', 'Ler as provas do aluguel dos outros', '0', v_n::text];
    exception when others then
      r := r || array['usuário C (terceiro)', 'Ler as provas do aluguel dos outros', '0', 'erro: ' || sqlerrm];
    end;

    begin
      select count(*) into v_n from storage.objects o where o.bucket_id = 'evidencias';
      r := r || array['usuário C (terceiro)', 'Arquivos do bucket evidencias visíveis (storage.objects)', '0', v_n::text];
    exception when others then
      r := r || array['usuário C (terceiro)', 'Arquivos do bucket evidencias visíveis (storage.objects)', '0', 'erro: ' || sqlerrm];
    end;

    -- -------------------------------------------------------------- visitante
    reset role;
    perform set_config('request.jwt.claims', '{"role":"anon"}', false);
    perform set_config('request.jwt.claim.sub', '', false);
    set role anon;

    begin
      select count(*) into v_n from public.evidencia;
      r := r || array['anon', 'Ler a tabela evidencia', 'bloqueado', 'leu ' || v_n || ' linha(s)'];
    exception
      when insufficient_privilege then
        r := r || array['anon', 'Ler a tabela evidencia', 'bloqueado', 'bloqueado'];
      when others then
        r := r || array['anon', 'Ler a tabela evidencia', 'bloqueado', 'erro: ' || sqlerrm];
    end;

    begin
      select count(*) into v_n from storage.objects o where o.bucket_id = 'evidencias';
      r := r || array['anon', 'Arquivos do bucket evidencias visíveis (storage.objects)', '0', v_n::text];
    exception
      when insufficient_privilege then
        r := r || array['anon', 'Arquivos do bucket evidencias visíveis (storage.objects)', '0', '0'];
      when others then
        r := r || array['anon', 'Arquivos do bucket evidencias visíveis (storage.objects)', '0', 'erro: ' || sqlerrm];
    end;

    -- -------------------------------------------------- servidor (catálogo)
    reset role;
    perform pg_temp.teste_jwt(null, null);

    select case when b.public then 'público' else 'privado' end
           || ' / ' || coalesce(b.file_size_limit::text, '(sem limite)')
           || ' / ' || coalesce(array_to_string(array(select unnest(b.allowed_mime_types) order by 1), ', '), '(todos)')
      into v_txt
    from storage.buckets b
    where b.id = 'evidencias';
    r := r || array['servidor', 'Bucket evidencias (acesso / limite / tipos)',
                    'privado / 10485760 / image/jpeg, video/mp4, video/webm', coalesce(v_txt, '(sem bucket)')];

    -- Políticas de storage.objects para clientes que valeriam no bucket:
    -- sem filtro de bucket_id ou citando evidencias.
    select coalesce(string_agg(p.policyname, ', ' order by p.policyname), 'nenhuma')
      into v_txt
    from pg_policies p
    where p.schemaname = 'storage'
      and p.tablename = 'objects'
      and p.roles && array['public', 'anon', 'authenticated']::name[]
      and ((coalesce(p.qual, '') || ' ' || coalesce(p.with_check, '')) ~ 'evidencias'
           or (coalesce(p.qual, '') || ' ' || coalesce(p.with_check, '')) !~ 'bucket_id');
    r := r || array['servidor', 'Políticas de storage.objects que alcançam o bucket evidencias (clientes)', 'nenhuma', v_txt];

    select string_agg(x.papel || ': ' || x.privs, ' / ' order by x.ordem)
      into v_txt
    from (
      select 1 as ordem, 'anon' as papel,
             coalesce((select string_agg(p, ', ' order by p) from unnest(array['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE']) p
                       where has_table_privilege('anon', 'public.evidencia', p)), 'nenhum') as privs
      union all
      select 2, 'authenticated',
             coalesce((select string_agg(p, ', ' order by p) from unnest(array['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE']) p
                       where has_table_privilege('authenticated', 'public.evidencia', p)), 'nenhum')
      union all
      select 3, 'service_role',
             coalesce((select string_agg(p, ', ' order by p) from unnest(array['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE']) p
                       where has_table_privilege('service_role', 'public.evidencia', p)), 'nenhum')
    ) x;
    r := r || array['servidor', 'Permissões na tabela evidencia',
                    'anon: nenhum / authenticated: SELECT / service_role: DELETE, INSERT, SELECT, UPDATE', v_txt];

    select c.relrowsecurity::text into v_txt from pg_class c where c.oid = 'public.evidencia'::regclass;
    r := r || array['servidor', 'RLS ligado em evidencia', 'true', coalesce(v_txt, '(sem tabela)')];

    r := r || array['script', 'Seção 5 executada até o fim', 'ok', 'ok'];
    raise exception using errcode = 'P0001', message = 'fim';
  exception
    when sqlstate 'P0001' then
      if sqlerrm <> 'fim' then
        r := r || array['script', 'Seção 5 executada até o fim', 'ok', 'erro: ' || sqlerrm];
      end if;
    when others then
      r := r || array['script', 'Seção 5 executada até o fim', 'ok', 'erro: ' || sqlstate || ': ' || sqlerrm];
  end;

  reset role;
  perform set_config('request.jwt.claims', '', false);
  perform set_config('request.jwt.claim.sub', '', false);

  for i in 1 .. coalesce(array_length(r, 1), 0) / 4 loop
    insert into resultado_provas values (
      500 + i, '5. RLS e bucket privado',
      r[(i - 1) * 4 + 1], r[(i - 1) * 4 + 2], r[(i - 1) * 4 + 3], r[(i - 1) * 4 + 4],
      case when r[(i - 1) * 4 + 3] = r[(i - 1) * 4 + 4] then 'OK' else 'FALHOU' end
    );
  end loop;
exception when others then
  reset role;
  raise;
end $$;

-- ============================================================================
-- 6. Guarda dos arquivos
-- ============================================================================
-- A (locatário) e B (locador); quatro aluguéis v2 com prova da entrega de B:
-- encerrados há 91 dias (com uma prova em envio também), há 89 dias, há 100
-- dias com o arquivo já apagado, e um ainda em andamento. As datas de
-- encerramento são gravadas pelo servidor. A consulta usa limite 1000 e
-- procura as provas deste script pelo id (provas reais vencidas também podem
-- aparecer na lista).
do $$
declare
  a_id bigint; a_auth uuid; a_email text; a_cpf text;
  b_id bigint; b_auth uuid; b_email text; b_cpf text;
  v_s91 integer; v_s89 integer; v_sap integer; v_sat integer;
  v_e91 uuid; v_e89 uuid; v_eap uuid; v_eat uuid; v_epend uuid;
  v_txt text;
  r text[] := '{}';
begin
  begin
    -- -------------------------------------------------------------- preparação
    reset role;
    perform pg_temp.teste_jwt(null, null);

    select * into a_id, a_auth, a_email, a_cpf from pg_temp.teste_criar_usuario('Ana Teste Provas', true);
    select * into b_id, b_auth, b_email, b_cpf from pg_temp.teste_criar_usuario('Bruno Teste Provas', true);

    v_s91 := pg_temp.teste_pedido(pg_temp.teste_item(b_auth, false), b_id, a_id, 'vigente');
    v_s89 := pg_temp.teste_pedido(pg_temp.teste_item(b_auth, false), b_id, a_id, 'vigente');
    v_sap := pg_temp.teste_pedido(pg_temp.teste_item(b_auth, false), b_id, a_id, 'vigente');
    v_sat := pg_temp.teste_pedido(pg_temp.teste_item(b_auth, false), b_id, a_id, 'vigente');
    update public.solicitacao_aluguel set status = 'aprovado'
    where idsolicitacao in (v_s91, v_s89, v_sap, v_sat);

    v_e91 := pg_temp.teste_prova(b_id, v_s91, 'entrega', 'foto');
    v_epend := (public.evidencia_iniciar_server(b_id, v_s91, 'livre', 'foto') ->> 'id')::uuid;
    v_e89 := pg_temp.teste_prova(b_id, v_s89, 'entrega', 'foto');
    v_eap := pg_temp.teste_prova(b_id, v_sap, 'entrega', 'foto');
    v_eat := pg_temp.teste_prova(b_id, v_sat, 'entrega', 'foto');

    update public.solicitacao_aluguel set status = 'concluido' where idsolicitacao in (v_s91, v_s89, v_sap);
    update public.solicitacao_aluguel set encerrado_em = now() - interval '91 days' where idsolicitacao = v_s91;
    update public.solicitacao_aluguel set encerrado_em = now() - interval '89 days' where idsolicitacao = v_s89;
    update public.solicitacao_aluguel set encerrado_em = now() - interval '100 days' where idsolicitacao = v_sap;
    update public.evidencia set arquivo_apagado_em = now() where id = v_eap;

    -- -------------------------------------------- servidor (service_role)
    perform set_config('request.jwt.claims', '{"role":"service_role"}', false);
    perform set_config('request.jwt.claim.sub', '', false);

    begin
      begin
        set role service_role;
        select case when exists (select 1 from public.evidencias_para_apagar(1000) x
                                 join public.evidencia e on e.id = x.id
                                 where x.id = v_e91 and x.caminho = e.caminho)
                    then 'devolve a de 91 dias (com o caminho)' else 'não devolve a de 91 dias' end
               || ' / ' || case when exists (select 1 from public.evidencias_para_apagar(1000) x where x.id = v_e89)
                                then 'devolve a de 89 dias' else 'não devolve a de 89 dias' end
               || ' / ' || case when exists (select 1 from public.evidencias_para_apagar(1000) x where x.id = v_eap)
                                then 'devolve a já apagada' else 'não devolve a já apagada' end
               || ' / ' || case when exists (select 1 from public.evidencias_para_apagar(1000) x where x.id = v_epend)
                                then 'devolve a não registrada' else 'não devolve a não registrada' end
               || ' / ' || case when exists (select 1 from public.evidencias_para_apagar(1000) x where x.id = v_eat)
                                then 'devolve a de aluguel em andamento' else 'não devolve a de aluguel em andamento' end
               || ' / limite 0: ' || (select count(*) from public.evidencias_para_apagar(0)) || ' linha(s)'
          into v_txt;

        -- Como a Edge Function faz depois de apagar o objeto.
        update public.evidencia set arquivo_apagado_em = now() where id = v_e91;
        v_txt := v_txt || ' / depois de marcar: '
                 || case when exists (select 1 from public.evidencias_para_apagar(1000) x where x.id = v_e91)
                         then 'devolve de novo' else 'não devolve' end;
        raise exception using errcode = 'P0001', message = v_txt;
      end;
    exception when others then
      r := r || array['servidor (service_role)', 'evidencias_para_apagar: 90 dias depois do fim do aluguel',
                      'devolve a de 91 dias (com o caminho) / não devolve a de 89 dias / não devolve a já apagada'
                      || ' / não devolve a não registrada / não devolve a de aluguel em andamento / limite 0: 0 linha(s)'
                      || ' / depois de marcar: não devolve', sqlerrm];
    end;

    reset role;
    perform pg_temp.teste_jwt(null, null);

    r := r || array['script', 'Seção 6 executada até o fim', 'ok', 'ok'];
    raise exception using errcode = 'P0001', message = 'fim';
  exception
    when sqlstate 'P0001' then
      if sqlerrm <> 'fim' then
        r := r || array['script', 'Seção 6 executada até o fim', 'ok', 'erro: ' || sqlerrm];
      end if;
    when others then
      r := r || array['script', 'Seção 6 executada até o fim', 'ok', 'erro: ' || sqlstate || ': ' || sqlerrm];
  end;

  reset role;
  perform set_config('request.jwt.claims', '', false);
  perform set_config('request.jwt.claim.sub', '', false);

  for i in 1 .. coalesce(array_length(r, 1), 0) / 4 loop
    insert into resultado_provas values (
      600 + i, '6. Guarda dos arquivos',
      r[(i - 1) * 4 + 1], r[(i - 1) * 4 + 2], r[(i - 1) * 4 + 3], r[(i - 1) * 4 + 4],
      case when r[(i - 1) * 4 + 3] = r[(i - 1) * 4 + 4] then 'OK' else 'FALHOU' end
    );
  end loop;
exception when others then
  reset role;
  raise;
end $$;

-- ============================================================================
-- 7. Exclusão de conta com provas (Entrega 1)
-- ============================================================================
-- A (locatário), B (locador) e C (administrador simulado pelo JWT); um
-- aluguel v2 concluído com prova da entrega (B), do recebimento (A) e uma
-- prova livre de A ainda em envio. Cada exclusão roda num sub-bloco desfeito.
-- Quem tem prova tem contrato: a conta é anonimizada e as provas ficam (as
-- chaves de evidencia para users e solicitacao_aluguel não quebram nada).
do $$
declare
  a_id bigint; a_auth uuid; a_email text; a_cpf text;
  b_id bigint; b_auth uuid; b_email text; b_cpf text;
  c_id bigint; c_auth uuid; c_email text; c_cpf text;
  v_sol integer;
  v_n bigint;
  v_ret text;
  v_txt text;
  r text[] := '{}';
begin
  begin
    -- -------------------------------------------------------------- preparação
    reset role;
    perform pg_temp.teste_jwt(null, null);

    select * into a_id, a_auth, a_email, a_cpf from pg_temp.teste_criar_usuario('Ana Teste Provas', true);
    select * into b_id, b_auth, b_email, b_cpf from pg_temp.teste_criar_usuario('Bruno Teste Provas', true);
    select * into c_id, c_auth, c_email, c_cpf from pg_temp.teste_criar_usuario('Carla Teste Provas', true);

    v_sol := pg_temp.teste_pedido(pg_temp.teste_item(b_auth, false), b_id, a_id, 'vigente');
    update public.solicitacao_aluguel set status = 'aprovado' where idsolicitacao = v_sol;
    perform pg_temp.teste_prova(b_id, v_sol, 'entrega', 'foto');
    update public.solicitacao_aluguel set status = 'aguardando_entrega' where idsolicitacao = v_sol;
    perform pg_temp.teste_prova(a_id, v_sol, 'recebimento', 'foto');
    perform public.evidencia_iniciar_server(a_id, v_sol, 'livre', 'foto');
    update public.solicitacao_aluguel set status = 'concluido' where idsolicitacao = v_sol;

    select count(*) into v_n from public.evidencia e where e.idsolicitacao = v_sol;
    r := r || array['servidor', 'Preparação: provas do aluguel concluído', '3', v_n::text];

    -- ------------------------------------- Admin exclui B (locador, com provas)
    begin
      begin
        perform pg_temp.teste_jwt(c_auth, c_email, true);
        set role authenticated;
        v_ret := public.admin_delete_user(b_id);
        reset role;
        select coalesce(v_ret, '(nulo)')
               || ' / ' || case when (select count(*) from public.evidencia e where e.idsolicitacao = v_sol) = v_n
                                then 'provas mantidas' else 'provas apagadas' end
               || ' / ' || case when exists (select 1 from public.evidencia e where e.idsolicitacao = v_sol and e.autor = b_id)
                                     and exists (select 1 from public.users u where u.id = b_id and u.anonimizado_em is not null)
                                then 'autor B anonimizado, provas ligadas ao perfil' else 'perfil de B apagado ou não anonimizado' end
          into v_txt;
        raise exception using errcode = 'P0001', message = v_txt;
      end;
    exception when others then
      r := r || array['admin (simulado em C)', 'Excluir B (com provas): anonimiza e guarda as provas',
                      'anonimizado / provas mantidas / autor B anonimizado, provas ligadas ao perfil', sqlerrm];
    end;

    -- ------------------------------------- A exclui a própria conta (com provas)
    begin
      begin
        reset role;
        perform pg_temp.teste_jwt(a_auth, a_email);
        set role authenticated;
        perform public.delete_user_account('');
        reset role;
        select case when (select count(*) from public.evidencia e where e.idsolicitacao = v_sol) = v_n
                    then 'provas mantidas' else 'provas apagadas' end
               || ' / ' || case when exists (select 1 from public.evidencia e where e.idsolicitacao = v_sol and e.autor = a_id)
                                     and exists (select 1 from public.users u where u.id = a_id and u.anonimizado_em is not null)
                                then 'autor A anonimizado, provas ligadas ao perfil' else 'perfil de A apagado ou não anonimizado' end
          into v_txt;
        raise exception using errcode = 'P0001', message = v_txt;
      end;
    exception when others then
      r := r || array['usuário A', 'Excluir a própria conta (com provas): anonimiza e guarda as provas',
                      'provas mantidas / autor A anonimizado, provas ligadas ao perfil', sqlerrm];
    end;

    reset role;
    perform pg_temp.teste_jwt(null, null);

    r := r || array['script', 'Seção 7 executada até o fim', 'ok', 'ok'];
    raise exception using errcode = 'P0001', message = 'fim';
  exception
    when sqlstate 'P0001' then
      if sqlerrm <> 'fim' then
        r := r || array['script', 'Seção 7 executada até o fim', 'ok', 'erro: ' || sqlerrm];
      end if;
    when others then
      r := r || array['script', 'Seção 7 executada até o fim', 'ok', 'erro: ' || sqlstate || ': ' || sqlerrm];
  end;

  reset role;
  perform set_config('request.jwt.claims', '', false);
  perform set_config('request.jwt.claim.sub', '', false);

  for i in 1 .. coalesce(array_length(r, 1), 0) / 4 loop
    insert into resultado_provas values (
      700 + i, '7. Exclusão de conta com provas',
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
insert into resultado_provas
select s.n * 100 + 99, s.secao, 'script', 'Seção ' || s.n || ' executada até o fim', 'ok', 'ausente', 'FALHOU'
from (values (1, '1. Modelo v2 e Termos v2'), (2, '2. Iniciar e registrar provas'), (3, '3. Provas completas'),
             (4, '4. Máquina de estados'), (5, '5. RLS e bucket privado'), (6, '6. Guarda dos arquivos'),
             (7, '7. Exclusão de conta com provas')) as s(n, secao)
where not exists (
  select 1 from resultado_provas x
  where x.secao = s.secao and x.teste = 'Seção ' || s.n || ' executada até o fim'
);

select secao, papel, teste, esperado, obtido, situacao
from resultado_provas
order by ordem;
