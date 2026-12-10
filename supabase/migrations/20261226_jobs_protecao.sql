-- =============================================================================
-- Reclamação (Entrega 3), parte 4: prazos automáticos, lembretes e guarda
--
-- Jobs (security definer; service_role e pg_cron). Cada um devolve quantas
-- linhas mudou (ou quantos avisos mandou), pula reclamações pausada_mp e só
-- age em aluguéis com contrato v3 ou maior:
--   job_confirmar_recebimentos_vencidos()  aguardando_entrega sem confirmação
--       nem reclamação 48 h depois do mais tardio entre 00:00 do início
--       (Brasília) e o registro da entrega -> em_andamento (recebido_em pelo
--       gatilho dos marcos). Avisa as duas partes
--       (recebimento_confirmado_automatico).
--   job_concluir_devolucoes_vencidas()     aguardando_devolucao 48 h depois da
--       devolução informada, sem confirmação nem reclamação -> concluido.
--       Avisa as duas partes (aluguel_concluido_automatico).
--     Os dois pulam aluguel com o pagamento em disputa no Mercado Pago
--     (em_disputa, chargeback: prazos congelados); a confirmação do
--     recebimento (e o lembrete dela) pula também o aluguel com o estorno da
--     desistência em aberto (privado.desistencia_em_aberto, 20261225). Marcam
--     alugapp.transicao_automatica = 'on' na transação, para o aviso genérico
--     da mudança de status não sair junto (fn_notificar_solicitacao_update,
--     20261223).
--   job_validar_devolucoes_reclamacao()    devolução registrada na reclamação
--       e não contestada em 48 h: grava devolucao_validada_em (fato da linha
--       do tempo; nada muda de mãos).
--   job_expirar_propostas()                proposta sem resposta no prazo ->
--       expirada; a reclamação termina sem_acordo (privado.reclamacao_encerrar,
--       que conclui o aluguel quando é a última e avisa as duas partes).
--   job_lembrar_prazos()                   um aviso por prazo, controlado por
--       public.reclamacao_aviso:
--         confirmacao_automatica_24h  24 h antes da confirmação automática do
--                                     recebimento (ao locatário) e da
--                                     conclusão automática (ao locador);
--         prazo_reclamacao_24h        24 h antes do fim do prazo de responder
--                                     a proposta, de pagar a indenização, de
--                                     refazer o estorno ou pagar por fora
--                                     (acordo e estorno automático) e de
--                                     contestar a devolução registrada;
--         prazo_reclamacao_vencido    prazo do acordo vencido com o pagamento
--                                     por fora informado e sem resposta: pede
--                                     a quem recebe que confirme ou negue;
--         provas_serao_apagadas       30 dias antes de os arquivos das provas
--                                     serem apagados pela regra de 1 ano
--                                     (reclamação sem acordo ou com acordo
--                                     descumprido; ver evidencias_para_apagar):
--                                     as duas partes, uma vez por aluguel, só
--                                     se ainda há arquivo no bucket.
--       Prazo renovado (disputa no Mercado Pago encerrada, por fora liberado
--       ou oferecido) ganha aviso novo: a hora do prazo faz parte do tipo
--       gravado em reclamacao_aviso.
--   job_apagar_registros_vencidos()        guarda de 5 anos (só o dono do
--       banco: pg_cron ou SQL Editor). Nos aluguéis com encerrado_em há mais
--       de 5 anos, sem arquivo de prova ainda no bucket (arquivo_apagado_em
--       nulo) e sem acordo ou estorno automático em aberto (o estorno com o
--       recebimento do por fora negado conta como em aberto por 5 anos a
--       partir da negativa; depois, segue a guarda normal), apaga, nesta
--       ordem, dossie_gerado, reclamacao_aviso, reclamacao_proposta,
--       reclamacao_pagamento, evidencia, reclamacao, estorno_automatico e
--       contrato_aluguel (até 1000 aluguéis por vez; o pedido, a transação e
--       os pagamentos ficam). Apaga as denúncias de avaliação decididas há mais
--       de 5 anos (20261231, se aplicada; as abertas ficam). Limpa cpf_hash
--       das contas anonimizadas sem acordo em aberto
--       (privado.tem_acordo_em_aberto). Apagar prova registrada e contrato
--       exige estar conectado como postgres (gatilhos de 20261217 e 20261221):
--       por isso nem a service role executa este job.
-- Nenhum job marca acordo_descumprido nem descumprido: só a Edge Function
-- acordos-executar, depois de consultar o Mercado Pago.
-- Cada job chama uma função interna em privado com o mesmo trabalho e um
-- filtro de pedidos (e de contas): o job passa nulo (todos); o script de teste
-- passa só os próprios pedidos e contas, para nunca mexer em linhas reais.
-- Aluguéis encerrados antes de 20261221 têm encerrado_em nulo e ficam fora da
-- guarda automática (a limpeza deles é manual).
--
-- Também:
--   * public.reclamacao_aviso (ref_tipo, ref_id, tipo, enviado_em): só o
--     servidor lê e grava.
--   * evidencias_para_apagar(limite) redefinida (guarda dos arquivos; mesma
--     assinatura, retorno e permissões de 20261221): sem reclamação, 90 dias
--     depois de encerrado_em (como antes); com reclamação, só depois que todas
--     terminaram: 90 dias depois da última encerrada_em se todas terminaram em
--     acordo_cumprido ou resolvida_no_mp; 365 dias se alguma terminou em
--     sem_acordo ou acordo_descumprido (as partes recebem o aviso
--     provas_serao_apagadas 30 dias antes, por job_lembrar_prazos). A regra
--     fica em privado.evidencias_para_apagar(limite, pedidos), que a pública
--     chama com nulo (todos) e o script de teste com os próprios pedidos.
--   * privado.fn_users_cpf_aceite (versão de 20261218_guarda_exclusao.sql)
--     ganha um desvio: em conta anonimizada, cpf_hash pode ficar nulo quando
--     quem grava é o job de guarda (alugapp.limpar_cpf_hash = 'on' na
--     transação). Fora dele, continua como estava.
--   * Bloco comentado no fim com os agendamentos (pg_cron), para rodar depois
--     de aplicar.
--
-- Nenhum dado existente é alterado. Pode rodar mais de uma vez.
-- Depende de 20261225_reclamacao_dinheiro.sql e de 20261218_guarda_exclusao.sql.
-- Desfazer: supabase/rollback/20261226_jobs_protecao_rollback.sql
-- =============================================================================
begin;

do $$
begin
  if to_regclass('public.estorno_automatico') is null
     or to_regclass('public.reclamacao_pagamento') is null
     or to_regprocedure('privado.notificar_partes(integer, text, text, text, bigint)') is null
     or to_regprocedure('privado.reclamacao_encerrar(bigint, text)') is null
     or to_regprocedure('privado.prazo_confirmar_recebimento(date, timestamptz)') is null
     or to_regprocedure('privado.desistencia_em_aberto(integer)') is null then
    raise exception 'Aplique antes 20261225_reclamacao_dinheiro.sql';
  end if;
  if not exists (
       select 1 from information_schema.columns
       where table_schema = 'public' and table_name = 'users' and column_name = 'anonimizado_em'
     ) then
    raise exception 'Aplique antes 20261218_guarda_exclusao.sql';
  end if;
end $$;

-- -----------------------------------------------------------------------------
-- 1. Avisos de prazo já enviados
-- -----------------------------------------------------------------------------
-- tipo: o aviso e o prazo a que ele se refere, por exemplo
-- 'confirmacao_automatica_24h:recebimento' ou
-- 'prazo_reclamacao_24h:1797000000' (hora do prazo em segundos desde 1970).
create table if not exists public.reclamacao_aviso (
  ref_tipo   text not null
               check (ref_tipo in ('solicitacao', 'reclamacao', 'proposta', 'estorno_automatico')),
  ref_id     bigint not null,
  tipo       text not null,
  enviado_em timestamptz not null default now(),
  constraint reclamacao_aviso_unico unique (ref_tipo, ref_id, tipo)
);

comment on table public.reclamacao_aviso is
  'Avisos de prazo já enviados por job_lembrar_prazos (um por prazo). Só o servidor lê e grava. Apagados com os registros do aluguel pela guarda de 5 anos.';

alter table public.reclamacao_aviso enable row level security;
revoke all on public.reclamacao_aviso from public, anon, authenticated, service_role;

-- -----------------------------------------------------------------------------
-- 2. Auxiliares internas
-- -----------------------------------------------------------------------------
-- Pagamento do aluguel em disputa no Mercado Pago (prazos congelados).
create or replace function privado.transacao_em_disputa(p_idsolicitacao integer)
returns boolean
language sql stable
set search_path = ''
as $$
  select exists (
    select 1 from public.transacao_aluguel t
    where t.idsolicitacao = p_idsolicitacao
      and t.status_pagamento in ('em_disputa', 'chargeback')
  );
$$;
revoke all on function privado.transacao_em_disputa(integer) from public, anon, authenticated, service_role;

-- Prazo por extenso nos avisos (horário de Brasília): '10/12 às 14:30'.
create or replace function privado.formatar_prazo(p_em timestamptz)
returns text
language sql stable
set search_path = ''
as $$
  select to_char(p_em at time zone 'America/Sao_Paulo', 'DD/MM "às" HH24:MI');
$$;
revoke all on function privado.formatar_prazo(timestamptz) from public, anon, authenticated, service_role;

-- Chave de um prazo em reclamacao_aviso: tipo do aviso e a hora do prazo.
create or replace function privado.chave_prazo(p_tipo text, p_em timestamptz)
returns text
language sql immutable
set search_path = ''
as $$
  select p_tipo || ':' || floor(extract(epoch from p_em))::bigint::text;
$$;
revoke all on function privado.chave_prazo(text, timestamptz) from public, anon, authenticated, service_role;

-- A pessoa ainda pode dever por um acordo: reclamação em andamento em que ela
-- é quem paga (o outro lado abriu), acordo descumprido sem quitação, ou
-- estorno automático de aluguel em que ela é o locador ainda não resolvido
-- (pendente, falhou, descumprido sem quitação, ou com o recebimento do por
-- fora negado há menos de 5 anos: a disputa entre as partes não terminou, mas
-- não guarda os dados da pessoa para sempre; depois de 5 anos da negativa,
-- segue a guarda normal, como a reclamação sem_acordo).
-- Enquanto isso, o cpf_hash de uma conta anonimizada fica.
create or replace function privado.tem_acordo_em_aberto(p_iduser bigint)
returns boolean
language sql stable
set search_path = ''
as $$
  select exists (
           select 1
           from public.reclamacao r
           join public.solicitacao_aluguel s on s.idsolicitacao = r.idsolicitacao
           where p_iduser = case when r.aberta_por = 'locador' then s.idlocatario else s.idlocador end
             and (r.encerrada_em is null
                  or (r.status = 'acordo_descumprido' and r.quitado_em is null))
         )
      or exists (
           select 1
           from public.estorno_automatico e
           join public.solicitacao_aluguel s on s.idsolicitacao = e.idsolicitacao
           where s.idlocador = p_iduser
             and (e.status in ('pendente', 'falhou')
                  or (e.status = 'recebimento_negado'
                      and coalesce(e.recebimento_negado_em, now()) > now() - interval '5 years')
                  or (e.descumprido_em is not null and e.quitado_em is null))
         );
$$;
revoke all on function privado.tem_acordo_em_aberto(bigint) from public, anon, authenticated, service_role;

-- -----------------------------------------------------------------------------
-- 3. Confirmação automática do recebimento
-- -----------------------------------------------------------------------------
create or replace function privado.confirmar_recebimentos_vencidos(p_somente integer[])
returns integer
language plpgsql
set search_path = ''
as $$
declare
  v       record;
  v_n     integer := 0;
  v_antes text := current_setting('alugapp.transicao_automatica', true);
begin
  perform set_config('alugapp.transicao_automatica', 'on', true);

  for v in
    select s.idsolicitacao
    from public.solicitacao_aluguel s
    join public.contrato_aluguel c on c.idsolicitacao = s.idsolicitacao
    where s.status = 'aguardando_entrega'
      and not coalesce(s.eh_moderacao, false)
      and c.versao_numero >= 3
      and (p_somente is null or s.idsolicitacao = any (p_somente))
      and now() >= privado.prazo_confirmar_recebimento(s.data_inicio_prevista, s.entrega_registrada_em)
      and not privado.transacao_em_disputa(s.idsolicitacao)
      and not privado.desistencia_em_aberto(s.idsolicitacao)
    order by s.idsolicitacao
  loop
    -- Confere de novo com a linha travada: o locatário pode ter confirmado ou
    -- reclamado agora.
    update public.solicitacao_aluguel s
       set status = 'em_andamento'
     where s.idsolicitacao = v.idsolicitacao
       and s.status = 'aguardando_entrega';
    if found then
      perform privado.notificar_partes(v.idsolicitacao, 'recebimento_confirmado_automatico',
        'Recebimento confirmado automaticamente: "' || privado.nome_item_aluguel(v.idsolicitacao) || '"',
        'Passaram 48 horas sem confirmação do recebimento nem reclamação, então o AlugApp confirmou o recebimento. O aluguel está em andamento.');
      v_n := v_n + 1;
    end if;
  end loop;

  perform set_config('alugapp.transicao_automatica', coalesce(v_antes, ''), true);
  return v_n;
end;
$$;
revoke all on function privado.confirmar_recebimentos_vencidos(integer[]) from public, anon, authenticated, service_role;

-- -----------------------------------------------------------------------------
-- 4. Conclusão automática depois da devolução informada
-- -----------------------------------------------------------------------------
create or replace function privado.concluir_devolucoes_vencidas(p_somente integer[])
returns integer
language plpgsql
set search_path = ''
as $$
declare
  v       record;
  v_n     integer := 0;
  v_antes text := current_setting('alugapp.transicao_automatica', true);
begin
  perform set_config('alugapp.transicao_automatica', 'on', true);

  for v in
    select s.idsolicitacao
    from public.solicitacao_aluguel s
    join public.contrato_aluguel c on c.idsolicitacao = s.idsolicitacao
    where s.status = 'aguardando_devolucao'
      and not coalesce(s.eh_moderacao, false)
      and c.versao_numero >= 3
      and (p_somente is null or s.idsolicitacao = any (p_somente))
      and s.devolucao_informada_em is not null
      and now() >= s.devolucao_informada_em + interval '48 hours'
      and not privado.transacao_em_disputa(s.idsolicitacao)
    order by s.idsolicitacao
  loop
    -- Confere de novo com a linha travada: o locador pode ter confirmado ou
    -- reclamado agora.
    update public.solicitacao_aluguel s
       set status = 'concluido'
     where s.idsolicitacao = v.idsolicitacao
       and s.status = 'aguardando_devolucao';
    if found then
      perform privado.notificar_partes(v.idsolicitacao, 'aluguel_concluido_automatico',
        'Aluguel concluído automaticamente: "' || privado.nome_item_aluguel(v.idsolicitacao) || '"',
        'Passaram 48 horas da devolução informada sem confirmação nem reclamação do locador, então o aluguel foi concluído. Vocês já podem se avaliar no Chat.');
      v_n := v_n + 1;
    end if;
  end loop;

  perform set_config('alugapp.transicao_automatica', coalesce(v_antes, ''), true);
  return v_n;
end;
$$;
revoke all on function privado.concluir_devolucoes_vencidas(integer[]) from public, anon, authenticated, service_role;

-- -----------------------------------------------------------------------------
-- 5. Devolução registrada na reclamação e não contestada em 48 h
-- -----------------------------------------------------------------------------
-- Só grava o fato. Reclamação pausada espera a disputa no Mercado Pago acabar.
create or replace function privado.validar_devolucoes_reclamacao(p_somente integer[])
returns integer
language plpgsql
set search_path = ''
as $$
declare
  v_n integer;
begin
  update public.reclamacao r
     set devolucao_validada_em = now()
   where r.item_devolvido_em is not null
     and r.devolucao_validada_em is null
     and r.item_devolvido_em <= now() - interval '48 hours'
     and r.status <> 'pausada_mp'
     and (p_somente is null or r.idsolicitacao = any (p_somente));
  get diagnostics v_n = row_count;
  return v_n;
end;
$$;
revoke all on function privado.validar_devolucoes_reclamacao(integer[]) from public, anon, authenticated, service_role;

-- -----------------------------------------------------------------------------
-- 6. Proposta sem resposta no prazo
-- -----------------------------------------------------------------------------
-- Ordem das travas das RPCs: pedido, reclamação, proposta. Linha travada por
-- outra chamada fica para a próxima rodada.
create or replace function privado.expirar_propostas(p_somente integer[])
returns integer
language plpgsql
set search_path = ''
as $$
declare
  v   record;
  v_n integer := 0;
begin
  for v in
    select p.idproposta, r.idreclamacao, r.idsolicitacao
    from public.reclamacao_proposta p
    join public.reclamacao r on r.idreclamacao = p.idreclamacao
    join public.contrato_aluguel c on c.idsolicitacao = r.idsolicitacao
    where p.resposta is null
      and p.prazo_em <= now()
      and r.status = 'aberta'
      and c.versao_numero >= 3
      and (p_somente is null or r.idsolicitacao = any (p_somente))
    order by p.prazo_em, p.idproposta
  loop
    perform 1 from public.solicitacao_aluguel s
     where s.idsolicitacao = v.idsolicitacao
       for update skip locked;
    if not found then
      continue;
    end if;
    perform 1 from public.reclamacao r
     where r.idreclamacao = v.idreclamacao
       for update skip locked;
    if not found then
      continue;
    end if;

    update public.reclamacao_proposta p
       set resposta = 'expirada',
           respondida_em = now()
     where p.idproposta = v.idproposta
       and p.resposta is null
       and p.prazo_em <= now()
       and exists (select 1 from public.reclamacao r
                   where r.idreclamacao = v.idreclamacao and r.status = 'aberta');
    if found then
      perform privado.reclamacao_encerrar(v.idreclamacao, 'sem_acordo');
      v_n := v_n + 1;
    end if;
  end loop;

  return v_n;
end;
$$;
revoke all on function privado.expirar_propostas(integer[]) from public, anon, authenticated, service_role;

-- -----------------------------------------------------------------------------
-- 7. Lembretes de prazo
-- -----------------------------------------------------------------------------
-- "Por fora informado e sem resposta": por_fora_oferecido_em preenchido e
-- nenhuma das duas respostas (20261225 limpa as respostas a cada oferta).
create or replace function privado.lembrar_prazos(p_somente integer[])
returns integer
language plpgsql
set search_path = ''
as $$
declare
  v   record;
  v_n integer := 0;
begin
  for v in
    select a.*
    from (
      -- Confirmação automática do recebimento (locatário).
      select 'solicitacao'::text as ref_tipo, s.idsolicitacao::bigint as ref_id,
             'confirmacao_automatica_24h:recebimento'::text as chave,
             'confirmacao_automatica_24h'::text as tipo,
             s.idlocatario as idusuario, s.idsolicitacao,
             'Confirme o recebimento: "' || privado.nome_item_aluguel(s.idsolicitacao) || '"' as titulo,
             'Se você não confirmar o recebimento nem abrir reclamação até ' || privado.formatar_prazo(x.prazo)
               || ', o recebimento será confirmado automaticamente.' as mensagem,
             null::bigint as valor
      from public.solicitacao_aluguel s
      join public.contrato_aluguel c on c.idsolicitacao = s.idsolicitacao
      cross join lateral (
        select privado.prazo_confirmar_recebimento(s.data_inicio_prevista, s.entrega_registrada_em) as prazo
      ) x
      where s.status = 'aguardando_entrega'
        and not coalesce(s.eh_moderacao, false)
        and c.versao_numero >= 3
        and (p_somente is null or s.idsolicitacao = any (p_somente))
        and now() >= x.prazo - interval '24 hours'
        and now() < x.prazo
        and not privado.transacao_em_disputa(s.idsolicitacao)
        and not privado.desistencia_em_aberto(s.idsolicitacao)

      union all
      -- Conclusão automática depois da devolução informada (locador).
      select 'solicitacao', s.idsolicitacao::bigint,
             'confirmacao_automatica_24h:devolucao',
             'confirmacao_automatica_24h',
             s.idlocador, s.idsolicitacao,
             'Confira a devolução: "' || privado.nome_item_aluguel(s.idsolicitacao) || '"',
             'Se você não confirmar a devolução nem abrir reclamação até '
               || privado.formatar_prazo(s.devolucao_informada_em + interval '48 hours')
               || ', o aluguel será concluído automaticamente.',
             null::bigint
      from public.solicitacao_aluguel s
      join public.contrato_aluguel c on c.idsolicitacao = s.idsolicitacao
      where s.status = 'aguardando_devolucao'
        and not coalesce(s.eh_moderacao, false)
        and c.versao_numero >= 3
        and (p_somente is null or s.idsolicitacao = any (p_somente))
        and s.devolucao_informada_em is not null
        and now() >= s.devolucao_informada_em + interval '24 hours'
        and now() < s.devolucao_informada_em + interval '48 hours'
        and not privado.transacao_em_disputa(s.idsolicitacao)

      union all
      -- Responder a proposta (quem não é o autor).
      select 'proposta', p.idproposta,
             privado.chave_prazo('prazo_reclamacao_24h', p.prazo_em),
             'prazo_reclamacao_24h',
             case when p.autor = 'locador' then s.idlocatario else s.idlocador end, s.idsolicitacao,
             'Responda à proposta: "' || privado.nome_item_aluguel(s.idsolicitacao) || '"',
             'A proposta de ' || public.formatar_brl_centavos(p.valor_centavos) || ' vence em '
               || privado.formatar_prazo(p.prazo_em) || '. Sem resposta, a reclamação termina sem acordo.',
             p.valor_centavos
      from public.reclamacao_proposta p
      join public.reclamacao r on r.idreclamacao = p.idreclamacao
      join public.solicitacao_aluguel s on s.idsolicitacao = r.idsolicitacao
      where p.resposta is null
        and r.status = 'aberta'
        and (p_somente is null or s.idsolicitacao = any (p_somente))
        and now() >= p.prazo_em - interval '24 hours'
        and now() < p.prazo_em

      union all
      -- Pagar a indenização (locatário).
      select 'reclamacao', r.idreclamacao,
             privado.chave_prazo('prazo_reclamacao_24h', r.prazo_pagamento_em),
             'prazo_reclamacao_24h',
             s.idlocatario, s.idsolicitacao,
             'Pague o acordo: "' || privado.nome_item_aluguel(s.idsolicitacao) || '"',
             'O prazo para pagar ' || public.formatar_brl_centavos(r.valor_acordado_centavos) || ' vence em '
               || privado.formatar_prazo(r.prazo_pagamento_em)
               || '. Pague pelo Chat; sem o pagamento, sua conta pode ficar restrita até a quitação.',
             r.valor_acordado_centavos
      from public.reclamacao r
      join public.solicitacao_aluguel s on s.idsolicitacao = r.idsolicitacao
      where r.status = 'aguardando_pagamento'
        and r.aberta_por = 'locador'
        and (p_somente is null or s.idsolicitacao = any (p_somente))
        and not (r.por_fora_oferecido_em is not null
                 and r.recebido_confirmado_em is null and r.recebimento_negado_em is null)
        and now() >= r.prazo_pagamento_em - interval '24 hours'
        and now() < r.prazo_pagamento_em

      union all
      -- Estorno do acordo que falhou: tentar de novo ou pagar por fora (locador).
      select 'reclamacao', r.idreclamacao,
             privado.chave_prazo('prazo_reclamacao_24h', r.prazo_pagamento_em),
             'prazo_reclamacao_24h',
             s.idlocador, s.idsolicitacao,
             'Estorno pendente: "' || privado.nome_item_aluguel(s.idsolicitacao) || '"',
             'O estorno de ' || public.formatar_brl_centavos(r.valor_acordado_centavos)
               || ' não saiu e o prazo vence em ' || privado.formatar_prazo(r.prazo_pagamento_em)
               || '. No Chat, tente o estorno de novo ou pague por fora; sem isso, sua conta pode ficar restrita até a quitação.',
             r.valor_acordado_centavos
      from public.reclamacao r
      join public.solicitacao_aluguel s on s.idsolicitacao = r.idsolicitacao
      where r.status = 'aguardando_estorno'
        and r.aberta_por = 'locatario'
        and r.por_fora_disponivel
        and r.quitacao_pedida_em is null
        and (p_somente is null or s.idsolicitacao = any (p_somente))
        and not (r.por_fora_oferecido_em is not null
                 and r.recebido_confirmado_em is null and r.recebimento_negado_em is null)
        and now() >= r.prazo_pagamento_em - interval '24 hours'
        and now() < r.prazo_pagamento_em

      union all
      -- Estorno automático que falhou (locador).
      select 'estorno_automatico', e.id,
             privado.chave_prazo('prazo_reclamacao_24h', e.prazo_em),
             'prazo_reclamacao_24h',
             s.idlocador, s.idsolicitacao,
             'Estorno pendente: "' || privado.nome_item_aluguel(s.idsolicitacao) || '"',
             'O estorno automático de ' || public.formatar_brl_centavos(e.valor_centavos)
               || ' não saiu e o prazo vence em ' || privado.formatar_prazo(e.prazo_em)
               || '. No Chat, tente o estorno de novo ou pague por fora; sem isso, sua conta pode ficar restrita até a quitação.',
             e.valor_centavos
      from public.estorno_automatico e
      join public.solicitacao_aluguel s on s.idsolicitacao = e.idsolicitacao
      where e.status = 'falhou'
        and (p_somente is null or s.idsolicitacao = any (p_somente))
        and not (e.por_fora_oferecido_em is not null
                 and e.recebido_confirmado_em is null and e.recebimento_negado_em is null)
        and now() >= e.prazo_em - interval '24 hours'
        and now() < e.prazo_em

      union all
      -- Contestar a devolução registrada na reclamação (locador; uma vez por
      -- aluguel: a devolução é gravada em todas as reclamações dele).
      select distinct on (s.idsolicitacao)
             'solicitacao', s.idsolicitacao::bigint,
             privado.chave_prazo('prazo_reclamacao_24h:devolucao', r.item_devolvido_em),
             'prazo_reclamacao_24h',
             s.idlocador, s.idsolicitacao,
             'Devolução registrada: "' || privado.nome_item_aluguel(s.idsolicitacao) || '"',
             'Se você não recebeu o item, responda "Não recebi" no Chat até '
               || privado.formatar_prazo(r.item_devolvido_em + interval '48 hours')
               || '. Depois disso, a devolução registrada passa a valer.',
             null::bigint
      from public.reclamacao r
      join public.solicitacao_aluguel s on s.idsolicitacao = r.idsolicitacao
      where r.item_devolvido_em is not null
        and r.devolucao_validada_em is null
        and r.status in ('aberta', 'aguardando_pagamento', 'aguardando_estorno')
        and s.status = 'em_reclamacao'
        and (p_somente is null or s.idsolicitacao = any (p_somente))
        and now() >= r.item_devolvido_em + interval '24 hours'
        and now() < r.item_devolvido_em + interval '48 hours'

      union all
      -- Prazo do acordo vencido com pagamento por fora sem resposta (quem recebe).
      select 'reclamacao', r.idreclamacao,
             privado.chave_prazo('prazo_reclamacao_vencido', r.prazo_pagamento_em),
             'prazo_reclamacao_vencido',
             case when r.aberta_por = 'locador' then s.idlocador else s.idlocatario end, s.idsolicitacao,
             'Responda sobre o pagamento por fora: "' || privado.nome_item_aluguel(s.idsolicitacao) || '"',
             'O prazo do acordo terminou e a outra parte informou que pagou '
               || public.formatar_brl_centavos(r.valor_acordado_centavos)
               || ' por fora. Confirme no Chat se recebeu ou não.',
             r.valor_acordado_centavos
      from public.reclamacao r
      join public.solicitacao_aluguel s on s.idsolicitacao = r.idsolicitacao
      where r.status in ('aguardando_pagamento', 'aguardando_estorno')
        and r.por_fora_oferecido_em is not null
        and r.recebido_confirmado_em is null
        and r.recebimento_negado_em is null
        and (p_somente is null or s.idsolicitacao = any (p_somente))
        and r.prazo_pagamento_em <= now()

      union all
      select 'estorno_automatico', e.id,
             privado.chave_prazo('prazo_reclamacao_vencido', e.prazo_em),
             'prazo_reclamacao_vencido',
             s.idlocatario, s.idsolicitacao,
             'Responda sobre o pagamento por fora: "' || privado.nome_item_aluguel(s.idsolicitacao) || '"',
             'O prazo do estorno terminou e o locador informou que pagou '
               || public.formatar_brl_centavos(e.valor_centavos)
               || ' por fora. Confirme no Chat se recebeu ou não.',
             e.valor_centavos
      from public.estorno_automatico e
      join public.solicitacao_aluguel s on s.idsolicitacao = e.idsolicitacao
      where e.status = 'falhou'
        and e.por_fora_oferecido_em is not null
        and e.recebido_confirmado_em is null
        and e.recebimento_negado_em is null
        and (p_somente is null or s.idsolicitacao = any (p_somente))
        and e.prazo_em <= now()

      union all
      -- Provas apagadas em até 30 dias pela regra de 1 ano (reclamação sem
      -- acordo ou com acordo descumprido; mesma conta de
      -- evidencias_para_apagar): as duas partes, uma vez por aluguel, se
      -- ainda há arquivo de prova no bucket.
      select 'solicitacao', s.idsolicitacao::bigint,
             'provas_serao_apagadas:' || pt.papel,
             'provas_serao_apagadas',
             case when pt.papel = 'locador' then s.idlocador else s.idlocatario end, s.idsolicitacao,
             'Provas serão apagadas: "' || privado.nome_item_aluguel(s.idsolicitacao) || '"',
             'As fotos e os vídeos de prova deste aluguel serão apagados a partir de '
               || to_char(g.apaga_em at time zone 'America/Sao_Paulo', 'DD/MM/YYYY')
               || ', 1 ano depois do fim da reclamação. Se precisar deles, baixe os arquivos pelo Chat antes dessa data.',
             null::bigint
      from public.solicitacao_aluguel s
      cross join lateral (
        select greatest(s.encerrado_em, max(r.encerrada_em)) + interval '365 days' as apaga_em
        from public.reclamacao r
        where r.idsolicitacao = s.idsolicitacao
        having count(*) > 0
           and count(*) filter (where r.encerrada_em is null) = 0
           and coalesce(bool_or(r.status in ('sem_acordo', 'acordo_descumprido')), false)
      ) g
      cross join (values ('locador'), ('locatario')) as pt(papel)
      where s.encerrado_em is not null
        and (p_somente is null or s.idsolicitacao = any (p_somente))
        and now() >= g.apaga_em - interval '30 days'
        and now() < g.apaga_em
        and exists (select 1 from public.evidencia e
                    where e.idsolicitacao = s.idsolicitacao
                      and e.registrado_em is not null
                      and e.arquivo_apagado_em is null)
    ) a
    order by a.idsolicitacao, a.ref_tipo, a.ref_id, a.chave
  loop
    insert into public.reclamacao_aviso (ref_tipo, ref_id, tipo)
    values (v.ref_tipo, v.ref_id, v.chave)
    on conflict on constraint reclamacao_aviso_unico do nothing;
    if found then
      perform privado.notificar(v.idusuario, v.idsolicitacao, v.tipo, v.titulo, v.mensagem, v.valor);
      v_n := v_n + 1;
    end if;
  end loop;

  return v_n;
end;
$$;
revoke all on function privado.lembrar_prazos(integer[]) from public, anon, authenticated, service_role;

-- -----------------------------------------------------------------------------
-- 8. Guarda de 5 anos
-- -----------------------------------------------------------------------------
-- p_somente / p_usuarios: os dois nulos = todos os aluguéis e contas (o job);
-- com filtro, só os pedidos e as contas da lista (e nenhuma denúncia).
create or replace function privado.apagar_registros_vencidos(p_somente integer[], p_usuarios bigint[])
returns integer
language plpgsql
set search_path = ''
as $$
declare
  v_todos boolean := p_somente is null and p_usuarios is null;
  v_sols  integer[];
  v_recs  bigint[];
  v_props bigint[];
  v_ests  bigint[];
  v_n     integer := 0;
  v_k     integer;
  v_antes text;
begin
  select coalesce(array_agg(x.idsolicitacao order by x.idsolicitacao), '{}'::integer[])
    into v_sols
  from (
    select s.idsolicitacao
    from public.solicitacao_aluguel s
    where s.encerrado_em < now() - interval '5 years'
      and (v_todos or s.idsolicitacao = any (coalesce(p_somente, '{}'::integer[])))
      -- Arquivo de prova ainda no bucket: espera a guarda dos arquivos.
      and not exists (select 1 from public.evidencia e
                      where e.idsolicitacao = s.idsolicitacao and e.arquivo_apagado_em is null)
      -- Acordo ou estorno automático em aberto (inclusive com o recebimento do
      -- por fora negado há menos de 5 anos; depois disso, segue a guarda
      -- normal, como a reclamação sem_acordo): o registro fica.
      and not exists (select 1 from public.reclamacao r
                      where r.idsolicitacao = s.idsolicitacao
                        and (r.encerrada_em is null
                             or (r.status = 'acordo_descumprido' and r.quitado_em is null)))
      and not exists (select 1 from public.estorno_automatico e
                      where e.idsolicitacao = s.idsolicitacao
                        and (e.status in ('pendente', 'falhou')
                             or (e.status = 'recebimento_negado'
                                 and coalesce(e.recebimento_negado_em, now()) > now() - interval '5 years')
                             or (e.descumprido_em is not null and e.quitado_em is null)))
      and (exists (select 1 from public.contrato_aluguel c where c.idsolicitacao = s.idsolicitacao)
           or exists (select 1 from public.evidencia e where e.idsolicitacao = s.idsolicitacao)
           or exists (select 1 from public.reclamacao r where r.idsolicitacao = s.idsolicitacao)
           or exists (select 1 from public.estorno_automatico e where e.idsolicitacao = s.idsolicitacao))
    order by s.encerrado_em, s.idsolicitacao
    limit 1000
  ) x;

  if cardinality(v_sols) > 0 then
    select coalesce(array_agg(r.idreclamacao), '{}'::bigint[]) into v_recs
    from public.reclamacao r where r.idsolicitacao = any (v_sols);
    select coalesce(array_agg(p.idproposta), '{}'::bigint[]) into v_props
    from public.reclamacao_proposta p where p.idreclamacao = any (v_recs);
    select coalesce(array_agg(e.id), '{}'::bigint[]) into v_ests
    from public.estorno_automatico e where e.idsolicitacao = any (v_sols);

    delete from public.dossie_gerado d where d.idreclamacao = any (v_recs);
    get diagnostics v_k = row_count;
    v_n := v_n + v_k;

    delete from public.reclamacao_aviso a
     where (a.ref_tipo = 'solicitacao' and a.ref_id = any (v_sols::bigint[]))
        or (a.ref_tipo = 'reclamacao' and a.ref_id = any (v_recs))
        or (a.ref_tipo = 'proposta' and a.ref_id = any (v_props))
        or (a.ref_tipo = 'estorno_automatico' and a.ref_id = any (v_ests));
    get diagnostics v_k = row_count;
    v_n := v_n + v_k;

    delete from public.reclamacao_proposta p where p.idreclamacao = any (v_recs);
    get diagnostics v_k = row_count;
    v_n := v_n + v_k;

    delete from public.reclamacao_pagamento p where p.idreclamacao = any (v_recs);
    get diagnostics v_k = row_count;
    v_n := v_n + v_k;

    -- Antes da reclamação: evidencia.idreclamacao aponta para ela.
    delete from public.evidencia e where e.idsolicitacao = any (v_sols);
    get diagnostics v_k = row_count;
    v_n := v_n + v_k;

    delete from public.reclamacao r where r.idreclamacao = any (v_recs);
    get diagnostics v_k = row_count;
    v_n := v_n + v_k;

    delete from public.estorno_automatico e where e.id = any (v_ests);
    get diagnostics v_k = row_count;
    v_n := v_n + v_k;

    delete from public.contrato_aluguel c where c.idsolicitacao = any (v_sols);
    get diagnostics v_k = row_count;
    v_n := v_n + v_k;
  end if;

  -- Denúncias de avaliação decididas há mais de 5 anos (20261231).
  if v_todos and to_regclass('public.avaliacao_denuncia') is not null then
    execute 'delete from public.avaliacao_denuncia '
            || 'where status <> ''aberta'' and decidida_em < now() - interval ''5 years''';
    get diagnostics v_k = row_count;
    v_n := v_n + v_k;
  end if;

  -- cpf_hash das contas anonimizadas sem acordo em aberto.
  v_antes := current_setting('alugapp.limpar_cpf_hash', true);
  perform set_config('alugapp.limpar_cpf_hash', 'on', true);
  update public.users u
     set cpf_hash = null
   where u.anonimizado_em is not null
     and u.cpf_hash is not null
     and coalesce(u.cpf, '') = ''
     and u.restrito_por_acordo_desde is null
     and not privado.tem_acordo_em_aberto(u.id)
     and (v_todos or u.id = any (coalesce(p_usuarios, '{}'::bigint[])));
  get diagnostics v_k = row_count;
  v_n := v_n + v_k;
  perform set_config('alugapp.limpar_cpf_hash', coalesce(v_antes, ''), true);

  return v_n;
end;
$$;
revoke all on function privado.apagar_registros_vencidos(integer[], bigint[]) from public, anon, authenticated, service_role;

-- -----------------------------------------------------------------------------
-- 9. Os jobs
-- -----------------------------------------------------------------------------
create or replace function public.job_confirmar_recebimentos_vencidos()
returns integer
language sql security definer
set search_path = ''
as $$
  select privado.confirmar_recebimentos_vencidos(null);
$$;

create or replace function public.job_concluir_devolucoes_vencidas()
returns integer
language sql security definer
set search_path = ''
as $$
  select privado.concluir_devolucoes_vencidas(null);
$$;

create or replace function public.job_validar_devolucoes_reclamacao()
returns integer
language sql security definer
set search_path = ''
as $$
  select privado.validar_devolucoes_reclamacao(null);
$$;

create or replace function public.job_expirar_propostas()
returns integer
language sql security definer
set search_path = ''
as $$
  select privado.expirar_propostas(null);
$$;

create or replace function public.job_lembrar_prazos()
returns integer
language sql security definer
set search_path = ''
as $$
  select privado.lembrar_prazos(null);
$$;

create or replace function public.job_apagar_registros_vencidos()
returns integer
language sql security definer
set search_path = ''
as $$
  select privado.apagar_registros_vencidos(null, null);
$$;

revoke all on function public.job_confirmar_recebimentos_vencidos() from public, anon, authenticated;
revoke all on function public.job_concluir_devolucoes_vencidas() from public, anon, authenticated;
revoke all on function public.job_validar_devolucoes_reclamacao() from public, anon, authenticated;
revoke all on function public.job_expirar_propostas() from public, anon, authenticated;
revoke all on function public.job_lembrar_prazos() from public, anon, authenticated;
revoke all on function public.job_apagar_registros_vencidos() from public, anon, authenticated, service_role;
grant execute on function public.job_confirmar_recebimentos_vencidos() to service_role;
grant execute on function public.job_concluir_devolucoes_vencidas() to service_role;
grant execute on function public.job_validar_devolucoes_reclamacao() to service_role;
grant execute on function public.job_expirar_propostas() to service_role;
grant execute on function public.job_lembrar_prazos() to service_role;

-- -----------------------------------------------------------------------------
-- 10. Guarda dos arquivos das provas
-- -----------------------------------------------------------------------------
-- A regra fica numa função interna com o filtro de pedidos (como os jobs):
-- public.evidencias_para_apagar passa nulo (todos); o script de teste passa só
-- os próprios pedidos, para a conferência não depender de quantas provas
-- reais estão na fila. Os mais antigos primeiro; até 1000 por chamada.
create or replace function privado.evidencias_para_apagar(p_limite integer, p_somente integer[])
returns table (id uuid, caminho text)
language sql stable
set search_path = ''
as $$
  select e.id, e.caminho
  from public.evidencia e
  join public.solicitacao_aluguel s on s.idsolicitacao = e.idsolicitacao
  cross join lateral (
    select count(*) as total,
           count(*) filter (where r.encerrada_em is null) as em_andamento,
           coalesce(bool_or(r.status in ('sem_acordo', 'acordo_descumprido')), false) as sem_acordo,
           max(r.encerrada_em) as ultima
    from public.reclamacao r
    where r.idsolicitacao = s.idsolicitacao
  ) rc
  where e.registrado_em is not null
    and e.arquivo_apagado_em is null
    and s.encerrado_em is not null
    and (p_somente is null or e.idsolicitacao = any (p_somente))
    and case
          when rc.total = 0 then s.encerrado_em < now() - interval '90 days'
          when rc.em_andamento > 0 then false
          when rc.sem_acordo then greatest(s.encerrado_em, rc.ultima) < now() - interval '365 days'
          else greatest(s.encerrado_em, rc.ultima) < now() - interval '90 days'
        end
  order by s.encerrado_em, e.registrado_em
  limit greatest(least(coalesce(p_limite, 100), 1000), 0);
$$;
revoke all on function privado.evidencias_para_apagar(integer, integer[]) from public, anon, authenticated, service_role;

-- Mesma assinatura, retorno e permissões de 20261221_evidencias.sql.
create or replace function public.evidencias_para_apagar(p_limite integer)
returns table (id uuid, caminho text)
language sql stable security definer
set search_path = ''
as $$
  select x.id, x.caminho from privado.evidencias_para_apagar(p_limite, null) x;
$$;

revoke all on function public.evidencias_para_apagar(integer) from public, anon, authenticated;
grant execute on function public.evidencias_para_apagar(integer) to service_role;

-- -----------------------------------------------------------------------------
-- 11. CPF: mesma função de 20261218, com a limpeza do cpf_hash pelo job
-- -----------------------------------------------------------------------------
create or replace function privado.fn_users_cpf_aceite()
returns trigger
language plpgsql security definer
set search_path = ''
as $$
declare
  v_digitos text;
begin
  -- Conta anonimizada, CPF vazio (users.cpf é NOT NULL): cpf_hash fica como
  -- estava, na anonimização e em qualquer gravação seguinte (sem o desvio, ''
  -- daria "CPF inválido" e nulo apagaria o hash).
  -- Quem marca a anonimização precisa ser o servidor, um administrador
  -- (admin_delete_user) ou o dono da conta (delete_user_account). security
  -- definer: current_user é o dono da função, então vale o JWT. O app nunca
  -- chega aqui com anonimizado_em (trg_users_anonimizado_protege recusa antes).
  if tg_op = 'UPDATE' and new.anonimizado_em is not null and coalesce(new.cpf, '') = '' then
    if old.anonimizado_em is null
       and not (privado.chamada_do_servidor() or public.is_admin()
                or coalesce(old.auth_id = auth.uid(), false)) then
      raise exception 'Somente o AlugApp anonimiza contas.' using errcode = '42501';
    end if;
    -- (20261226) A guarda de 5 anos (job_apagar_registros_vencidos) limpa o
    -- cpf_hash da conta já anonimizada sem acordo em aberto: só ela marca
    -- alugapp.limpar_cpf_hash na transação.
    if old.anonimizado_em is not null
       and new.cpf_hash is null
       and coalesce(current_setting('alugapp.limpar_cpf_hash', true), '') = 'on' then
      return new;
    end if;
    new.cpf_hash := old.cpf_hash;
    return new;
  end if;

  if new.cpf like 'enc:v1:%' then
    v_digitos := privado.decifrar_cpf(new.cpf);  -- falha se não foi cifrado aqui
  else
    v_digitos := regexp_replace(new.cpf, '\D', '', 'g');
    if not privado.cpf_valido(v_digitos) then
      raise exception 'CPF inválido' using errcode = '22023';
    end if;
    new.cpf := 'enc:v1:' || replace(
      encode(
        extensions.pgp_sym_encrypt(v_digitos, privado.chave_cpf(), 'cipher-algo=aes256'),
        'base64'),
      E'\n', '');
  end if;
  new.cpf_hash := privado.hash_cpf(v_digitos);

  if tg_op = 'UPDATE' and old.aceite_privacidade_em is not null then
    new.aceite_privacidade_em := old.aceite_privacidade_em;
  elsif new.aceite_privacidade_em is not null then
    new.aceite_privacidade_em := now();
  end if;

  return new;
end;
$$;
revoke all on function privado.fn_users_cpf_aceite() from public, anon, authenticated;

notify pgrst, 'reload schema';

commit;

-- -----------------------------------------------------------------------------
-- Agendamentos (rodar depois de aplicar; os jobs agendam a própria função)
-- -----------------------------------------------------------------------------
-- select cron.unschedule(jobid) from cron.job
-- where jobname in ('reclamacao-confirmar-recebimentos', 'reclamacao-concluir-devolucoes',
--                   'reclamacao-validar-devolucoes', 'reclamacao-expirar-propostas',
--                   'reclamacao-lembrar-prazos', 'guarda-apagar-registros');
--
-- select cron.schedule('reclamacao-confirmar-recebimentos', '*/15 * * * *',
--   $$select public.job_confirmar_recebimentos_vencidos();$$);
-- select cron.schedule('reclamacao-concluir-devolucoes', '*/15 * * * *',
--   $$select public.job_concluir_devolucoes_vencidas();$$);
-- select cron.schedule('reclamacao-validar-devolucoes', '*/15 * * * *',
--   $$select public.job_validar_devolucoes_reclamacao();$$);
-- select cron.schedule('reclamacao-expirar-propostas', '*/15 * * * *',
--   $$select public.job_expirar_propostas();$$);
-- select cron.schedule('reclamacao-lembrar-prazos', '5 * * * *',
--   $$select public.job_lembrar_prazos();$$);
-- select cron.schedule('guarda-apagar-registros', '0 7 1 * *',
--   $$select public.job_apagar_registros_vencidos();$$);
--
-- Conferência (rodar depois):
--   select jobname, schedule, active from cron.job
--   where jobname like 'reclamacao-%' or jobname = 'guarda-apagar-registros' order by jobname;
--   select j.jobname, d.status, d.return_message, d.start_time
--   from cron.job_run_details d join cron.job j using (jobid)
--   where j.jobname like 'reclamacao-%' or j.jobname = 'guarda-apagar-registros'
--   order by d.start_time desc limit 10;
