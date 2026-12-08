-- Desfaz 20261214_agendamentos_mp.sql: desliga os dois agendamentos.
-- Não mexe no 'mp-sync-tarifas-diario'.
select cron.unschedule(jobid)
from cron.job
where jobname in ('mp-expirar-pagamentos', 'mp-reconcile-30m');
