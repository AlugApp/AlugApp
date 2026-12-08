-- =============================================================================
-- Liga os dois agendamentos do Mercado Pago documentados em
-- 20261125_mercadopago_pagamentos.sql (Etapa 8) e nunca ativados.
-- Em 08/12/2026, cron.job só tinha 'mp-sync-tarifas-diario'.
--
--   mp-expirar-pagamentos  (a cada 5 min)  cancela pedidos em aguardando_pagamento
--                                          com pagamento_expira_em vencido.
--   mp-reconcile-30m       (a cada 30 min) chama a Edge Function mp-reconcile, que
--                                          reprocessa pagamentos cujo webhook se perdeu
--                                          (mesmo caminho idempotente do webhook).
--
-- Mesmo padrão do 'mp-sync-tarifas-diario': URL do projeto no comando e segredo
-- lido do Vault ('mp_worker_internal_secret'), nunca escrito no comando.
-- Pré-requisitos (já existem no projeto): pg_cron, pg_net, segredo no Vault,
-- função mp_expirar_pagamentos_pendentes e Edge Function mp-reconcile publicada.
-- Idempotente: pode rodar de novo. Desfazer: rollback/20261214_agendamentos_mp_rollback.sql
-- =============================================================================

do $$
begin
  if not exists (select 1 from vault.secrets where name = 'mp_worker_internal_secret') then
    raise exception 'Crie o segredo mp_worker_internal_secret no Vault antes de aplicar.';
  end if;
  if to_regproc('public.mp_expirar_pagamentos_pendentes') is null then
    raise exception 'Função mp_expirar_pagamentos_pendentes não encontrada. Aplique 20261125_mercadopago_pagamentos.sql antes.';
  end if;
end $$;

select cron.unschedule(jobid)
from cron.job
where jobname in ('mp-expirar-pagamentos', 'mp-reconcile-30m');

select cron.schedule(
  'mp-expirar-pagamentos',
  '*/5 * * * *',
  $$select public.mp_expirar_pagamentos_pendentes();$$
);

select cron.schedule(
  'mp-reconcile-30m',
  '*/30 * * * *',
  $$
  select net.http_post(
    url := 'https://qpoecvsparsmarnraskz.supabase.co/functions/v1/mp-reconcile',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-internal-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'mp_worker_internal_secret')
    ),
    body := '{}'::jsonb
  );
  $$
);

-- Conferência (rodar depois de aplicar):
--   select jobname, schedule, active from cron.job order by jobname;
--   -- depois de 30 min, a resposta do mp-reconcile deve ter status 200:
--   select status_code, created, left(coalesce(content::text, error_msg, ''), 120)
--   from net._http_response order by created desc limit 5;
--   select jobname, status, return_message, start_time
--   from cron.job_run_details d join cron.job j using (jobid)
--   order by start_time desc limit 10;
