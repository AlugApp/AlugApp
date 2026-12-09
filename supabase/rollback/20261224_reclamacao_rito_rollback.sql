-- =============================================================================
-- Desfaz 20261224_reclamacao_rito.sql.
--   * evidencia_iniciar_server volta à versão de 20261221_evidencias.sql
--     (momentos 'reclamacao' e 'devolucao_reclamacao' recusados);
--   * remove as RPCs abrir_reclamacao, responder_proposta, acrescentar_dano,
--     registrar_devolucao_reclamacao e contestar_devolucao, as funções
--     internas (privado.reclamacao_encerrar, privado.notificar e auxiliares)
--     e a tabela dossie_gerado.
--
-- Para com erro se 20261225_reclamacao_dinheiro ainda estiver aplicada (rode
-- antes o rollback dela) ou se já houver reclamação ou dossiê gravado: sem
-- as RPCs, um aluguel em reclamação ficaria parado. Pode rodar mais de uma
-- vez.
-- =============================================================================
begin;

do $$
declare
  v_total bigint;
begin
  if to_regclass('public.reclamacao_pagamento') is not null
     or to_regclass('public.estorno_automatico') is not null then
    raise exception 'Rode antes o rollback de 20261225_reclamacao_dinheiro (e o de 20261226_jobs_protecao, se aplicada).';
  end if;

  if to_regclass('public.reclamacao') is not null then
    execute 'select count(*) from public.reclamacao' into v_total;
    if v_total > 0 then
      raise exception 'Existem % reclamações gravadas. Guarde uma cópia de public.reclamacao e public.reclamacao_proposta antes de decidir.', v_total;
    end if;
  end if;

  if to_regclass('public.dossie_gerado') is not null then
    execute 'select count(*) from public.dossie_gerado' into v_total;
    if v_total > 0 then
      raise exception 'Existem % dossiês registrados. Guarde uma cópia de public.dossie_gerado antes de decidir.', v_total;
    end if;
  end if;
end $$;

create or replace function public.evidencia_iniciar_server(
  p_idusuario     bigint,
  p_idsolicitacao integer,
  p_momento       text,
  p_tipo          text,
  p_extensao      text default null
)
returns jsonb
language plpgsql security definer
set search_path = ''
as $$
declare
  v_sol      record;
  v_versao   integer;
  v_status   text[];
  v_autor    bigint;
  v_extensao text;
  v_id       uuid := gen_random_uuid();
  v_caminho  text;
  v_codigo   text;
  v_bytes    bytea;
begin
  select s.idsolicitacao, s.idlocador, s.idlocatario, s.status, s.eh_moderacao
    into v_sol
  from public.solicitacao_aluguel s
  where s.idsolicitacao = p_idsolicitacao
  for update;

  if not found
     or coalesce(v_sol.eh_moderacao, false)
     or p_idusuario is null
     or (p_idusuario is distinct from v_sol.idlocador and p_idusuario is distinct from v_sol.idlocatario) then
    raise exception 'Apenas participantes do aluguel podem enviar provas.' using errcode = '42501';
  end if;

  if exists (select 1 from public.users u where u.id = p_idusuario and u.is_banned) then
    raise exception 'Sua conta está bloqueada. Fale com o suporte do AlugApp.' using errcode = '42501';
  end if;

  select c.versao_numero into v_versao
  from public.contrato_aluguel c
  where c.idsolicitacao = p_idsolicitacao;
  if coalesce(v_versao, 0) < 2 then
    raise exception 'Este aluguel usa o registro por fotos antigo.' using errcode = '22023';
  end if;

  if p_tipo is null or p_tipo not in ('foto', 'video') then
    raise exception 'Tipo de prova inválido.' using errcode = '22023';
  end if;

  -- Status em que cada momento cabe e quem registra (nulo: qualquer parte).
  case p_momento
    when 'entrega' then
      v_status := array['aprovado'];
      v_autor  := v_sol.idlocador;
    when 'recebimento' then
      v_status := array['aguardando_entrega'];
      v_autor  := v_sol.idlocatario;
    when 'devolucao' then
      v_status := array['em_andamento'];
      v_autor  := v_sol.idlocatario;
    when 'livre' then
      v_status := array['aprovado', 'aguardando_entrega', 'em_andamento', 'aguardando_devolucao'];
      v_autor  := null;
    else
      -- reclamacao e devolucao_reclamacao: a Entrega 3 libera.
      v_status := array[]::text[];
  end case;

  if not coalesce(v_sol.status = any (v_status), false) then
    raise exception 'Esta prova não cabe nesta etapa do aluguel.' using errcode = '22023';
  end if;

  if v_autor is not null and p_idusuario is distinct from v_autor then
    if v_autor = v_sol.idlocador then
      raise exception 'Esta prova é do locador.' using errcode = '42501';
    end if;
    raise exception 'Esta prova é do locatário.' using errcode = '42501';
  end if;

  v_extensao := lower(coalesce(nullif(btrim(p_extensao), ''),
                               case when p_tipo = 'foto' then 'jpg' else 'webm' end));
  if not ((p_tipo = 'foto' and v_extensao = 'jpg')
          or (p_tipo = 'video' and v_extensao in ('webm', 'mp4'))) then
    raise exception 'Formato de arquivo não aceito.' using errcode = '22023';
  end if;

  -- Cada URL de envio aceita até 10 MB: limite de provas em envio por pessoa
  -- e aluguel (a trava do pedido acima deixa a contagem exata).
  if (select count(*)
      from public.evidencia e
      where e.idsolicitacao = p_idsolicitacao
        and e.autor = p_idusuario
        and e.registrado_em is null
        and e.desafio_emitido_em > now() - interval '15 minutes') >= 10 then
    raise exception 'Há muitas provas sem envio neste aluguel. Envie as que faltam ou espere 15 minutos.'
      using errcode = '22023';
  end if;

  if p_tipo = 'video' then
    v_bytes  := extensions.gen_random_bytes(3);
    v_codigo := lpad(((get_byte(v_bytes, 0) * 65536 + get_byte(v_bytes, 1) * 256
                       + get_byte(v_bytes, 2)) % 10000)::text, 4, '0');
  end if;

  v_caminho := p_idsolicitacao::text || '/' || v_id::text || '.' || v_extensao;

  insert into public.evidencia (id, idsolicitacao, momento, tipo, autor, caminho, codigo_desafio,
                                desafio_emitido_em)
  values (v_id, p_idsolicitacao, p_momento, p_tipo, p_idusuario, v_caminho, v_codigo, now());

  return jsonb_build_object('id', v_id, 'caminho', v_caminho, 'codigo', v_codigo);
end;
$$;

drop function if exists public.contestar_devolucao(bigint);
drop function if exists public.registrar_devolucao_reclamacao(bigint, uuid[]);
drop function if exists public.acrescentar_dano(bigint, bigint, text, uuid[]);
drop function if exists public.responder_proposta(bigint, text, bigint, text);
drop function if exists public.abrir_reclamacao(integer, text[], text, bigint, text, uuid[]);

drop function if exists privado.reclamacao_encerrar(bigint, text);
drop function if exists privado.conferir_provas_reclamacao(uuid[], integer, text, bigint);
drop function if exists privado.texto_proposta(text);
drop function if exists privado.validar_valor_proposta(bigint, bigint);
drop function if exists privado.reclamacao_data_ref(text[], timestamptz, timestamptz);
drop function if exists privado.prazo_confirmar_recebimento(date, timestamptz);
drop function if exists privado.data_brasilia(timestamptz);
drop function if exists privado.meia_noite_brasilia(date);
drop function if exists privado.nome_item_aluguel(integer);
drop function if exists privado.notificar(bigint, integer, text, text, text, bigint, text);

drop table if exists public.dossie_gerado;

notify pgrst, 'reload schema';

commit;
