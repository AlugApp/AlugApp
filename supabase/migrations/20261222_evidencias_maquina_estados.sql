-- =============================================================================
-- Máquina de estados do aluguel decide pela versão do contrato (Entrega 2)
--
-- fn_solicitacao_protege_colunas: mesma função de
-- 20261206_split_pagamentos_mp_v1.sql (security invoker de propósito, #187;
-- conta Mercado Pago exigida no aceite; mesmas mensagens e códigos de erro),
-- com uma troca em três transições feitas pelo app:
--   aprovado -> aguardando_entrega       (locador)
--   aguardando_entrega -> em_andamento   (locatário)
--   em_andamento -> aguardando_devolucao (locatário)
-- Contrato v2 ou maior: exige as provas registradas do momento
-- (evidencias_completas: foto e, se o contrato exige vídeo, vídeo do autor
-- certo) e não pede foto_*_url. Contrato v1 e pedido sem contrato: a regra de
-- hoje (foto antes da entrega e foto do recebimento obrigatórias; devolução
-- sem foto obrigatória).
-- Quem pode fazer cada transição não muda (as checagens de papel vêm antes).
-- Os outros gatilhos de solicitacao_aluguel (trg_00_solicitacao_colunas_cliente,
-- trg_solicitacao_modalidade, trg_solicitacao_regras_contrato,
-- trg_zz_solicitacao_encerrado_em...) não mudam.
--
-- Depende de 20261217_contrato_aluguel.sql (versao_contrato_aluguel) e de
-- 20261221_evidencias.sql (evidencias_completas): para com erro sem elas.
-- Pode rodar mais de uma vez ANTES da Entrega 3 (20261223 em diante): depois
-- dela, rodar de novo volta as funções daqui à versão desta migration.
-- Desfazer: supabase/rollback/20261222_evidencias_maquina_estados_rollback.sql
-- =============================================================================
begin;

do $$
begin
  if to_regprocedure('public.versao_contrato_aluguel(integer)') is null then
    raise exception 'Aplique antes 20261217_contrato_aluguel.sql';
  end if;
  if to_regprocedure('public.evidencias_completas(integer, text)') is null then
    raise exception 'Aplique antes 20261221_evidencias.sql';
  end if;
end $$;

create or replace function public.fn_solicitacao_protege_colunas()
returns trigger
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_eu bigint;
  v_hoje date := public.hoje_brasilia();
  v_conflito boolean;
  v_pago boolean;
begin
  if new.observacoes is not null then
    new.observacoes := public.censurar_texto(new.observacoes);
  end if;

  -- Operações internas (service_role / postgres) têm permissão controlada pelas RPCs.
  if current_user not in ('anon', 'authenticated') then
    return new;
  end if;

  if new.idsolicitacao        is distinct from old.idsolicitacao
     or new.iditem            is distinct from old.iditem
     or new.idlocador         is distinct from old.idlocador
     or new.idlocatario       is distinct from old.idlocatario
     or new.data_inicio_prevista is distinct from old.data_inicio_prevista
     or new.data_fim_prevista    is distinct from old.data_fim_prevista
     or new.valor_total_previsto is distinct from old.valor_total_previsto
     or new.codigo_referencia    is distinct from old.codigo_referencia
     or new.eh_moderacao         is distinct from old.eh_moderacao then
    raise exception 'Não é permitido alterar dados estruturais, datas ou valores da solicitação'
      using errcode = '42501';
  end if;

  if old.eh_moderacao then
    if not public.is_admin() then
      raise exception 'Canal de moderação restrito a administradores' using errcode = '42501';
    end if;
    return new;
  end if;

  if new.status is not distinct from old.status then
    return new;
  end if;

  if old.status in ('concluido', 'cancelado', 'rejeitado') then
    raise exception 'Solicitação em estado terminal não pode ser alterada' using errcode = '42501';
  end if;

  v_eu := public.meu_usuario_id();
  if v_eu is null or (v_eu <> old.idlocador and v_eu <> old.idlocatario) then
    raise exception 'Apenas participantes podem atualizar esta solicitação' using errcode = '42501';
  end if;

  -- Locador aceita pedido -> exige conta MP conectada, entra em aguardando_pagamento (TTL 24h)
  if old.status = 'pendente' and new.status = 'aguardando_pagamento' then
    if v_eu <> old.idlocador then
      raise exception 'Apenas o locador pode aceitar a solicitação' using errcode = '42501';
    end if;
    if not public.locador_tem_conta_recebedor_ativa(old.idlocador, 'mercadopago') then
      raise exception 'Conecte sua conta Mercado Pago antes de aceitar a solicitação de aluguel'
        using errcode = '42501';
    end if;
    if old.data_inicio_prevista < v_hoje then
      raise exception 'Esta solicitação expirou pois a data de início já passou' using errcode = '22023';
    end if;

    perform pg_advisory_xact_lock(old.iditem);

    select exists (
      select 1
      from public.solicitacao_aluguel s
      where s.iditem = old.iditem
        and s.idsolicitacao <> old.idsolicitacao
        and s.eh_moderacao = false
        and s.status in ('aguardando_pagamento', 'aprovado', 'aguardando_entrega', 'em_andamento', 'aguardando_devolucao')
    ) into v_conflito;

    if v_conflito then
      raise exception 'Este item já possui outro aluguel ativo ou aguardando pagamento' using errcode = '23505';
    end if;

    new.pagamento_expira_em := now() + interval '24 hours';

    update public.solicitacao_aluguel
    set status = 'rejeitado'
    where iditem = old.iditem
      and idsolicitacao <> old.idsolicitacao
      and eh_moderacao = false
      and status = 'pendente';

    return new;
  end if;

  -- Locador rejeita pedido pendente
  if old.status = 'pendente' and new.status = 'rejeitado' then
    if v_eu <> old.idlocador then
      raise exception 'Apenas o locador pode rejeitar a solicitação' using errcode = '42501';
    end if;
    return new;
  end if;

  -- Locatário cancela pedido pendente
  if old.status = 'pendente' and new.status = 'cancelado' then
    if v_eu <> old.idlocatario then
      raise exception 'Apenas o locatário pode cancelar a solicitação pendente' using errcode = '42501';
    end if;
    return new;
  end if;

  -- BLOQUEIO ZERO TRUST: cliente NUNCA pode confirmar pagamento (aguardando_pagamento -> aprovado)
  if old.status = 'aguardando_pagamento' and new.status = 'aprovado' then
    raise exception 'Confirmação de pagamento é exclusiva do servidor (webhook Mercado Pago)'
      using errcode = '42501';
  end if;

  -- Cancelamento em aguardando_pagamento (qualquer participante antes do pagamento)
  if old.status = 'aguardando_pagamento' and new.status = 'cancelado' then
    select exists (
      select 1 from public.transacao_aluguel t
      where t.idsolicitacao = old.idsolicitacao
        and t.status_pagamento in ('pago', 'reembolsado_parcial')
    ) into v_pago;
    if v_pago then
      raise exception 'Pagamento já aprovado; use o fluxo de estorno no servidor' using errcode = '42501';
    end if;
    return new;
  end if;

  -- Cancelamento após pagamento e antes da entrega: exige estorno oficial no servidor
  if old.status in ('aprovado', 'aguardando_entrega') and new.status = 'cancelado' then
    select exists (
      select 1 from public.transacao_aluguel t
      where t.idsolicitacao = old.idsolicitacao
        and t.status_pagamento in ('pago', 'reembolsado_parcial')
    ) into v_pago;
    if v_pago then
      raise exception 'Aluguel pago deve ser cancelado via estorno oficial no servidor' using errcode = '42501';
    end if;
    return new;
  end if;

  -- Locador registra a entrega: provas (contrato v2+) ou foto antes da entrega
  if old.status = 'aprovado' and new.status = 'aguardando_entrega' then
    if v_eu <> old.idlocador then
      raise exception 'Apenas o locador pode registrar a foto antes da entrega' using errcode = '42501';
    end if;
    if coalesce(public.versao_contrato_aluguel(old.idsolicitacao), 0) >= 2 then
      if not public.evidencias_completas(old.idsolicitacao, 'entrega') then
        raise exception 'Registre as provas da entrega antes de continuar.' using errcode = '22023';
      end if;
    elsif coalesce(btrim(new.foto_antes_url), '') = '' then
      raise exception 'A foto do estado do item antes da entrega é obrigatória' using errcode = '22023';
    end if;
    return new;
  end if;

  -- Locatário confirma recebimento: provas (contrato v2+) ou foto
  if old.status = 'aguardando_entrega' and new.status = 'em_andamento' then
    if v_eu <> old.idlocatario then
      raise exception 'Apenas o locatário pode confirmar o recebimento' using errcode = '42501';
    end if;
    if coalesce(public.versao_contrato_aluguel(old.idsolicitacao), 0) >= 2 then
      if not public.evidencias_completas(old.idsolicitacao, 'recebimento') then
        raise exception 'Registre as provas do recebimento antes de continuar.' using errcode = '22023';
      end if;
    elsif coalesce(btrim(new.foto_recebimento_url), '') = '' then
      raise exception 'A foto de confirmação do recebimento é obrigatória' using errcode = '22023';
    end if;
    return new;
  end if;

  -- Locatário informa devolução -> aguardando_devolucao (M5); contrato v2+ exige as provas
  if old.status = 'em_andamento' and new.status = 'aguardando_devolucao' then
    if v_eu <> old.idlocatario then
      raise exception 'Apenas o locatário pode informar a devolução' using errcode = '42501';
    end if;
    if coalesce(public.versao_contrato_aluguel(old.idsolicitacao), 0) >= 2
       and not public.evidencias_completas(old.idsolicitacao, 'devolucao') then
      raise exception 'Registre as provas da devolução antes de continuar.' using errcode = '22023';
    end if;
    return new;
  end if;

  -- Locador confirma devolução/vistoria -> concluido (M5)
  if old.status = 'aguardando_devolucao' and new.status = 'concluido' then
    if v_eu <> old.idlocador then
      raise exception 'Apenas o locador pode confirmar a devolução e concluir o aluguel' using errcode = '42501';
    end if;
    return new;
  end if;

  raise exception 'Transição de status inválida (% -> %)', old.status, new.status using errcode = '42501';
end;
$$;

comment on function public.fn_solicitacao_protege_colunas() is
  'Máquina de estados do aluguel. security invoker de propósito (#187); exige conta Mercado Pago ativa ao aceitar; contrato v2+ exige as provas (evidencias_completas) na entrega, no recebimento e na devolução.';

commit;
