function createRollupWorker({ repos, logger = console, handlers = {} }) {
  const defaultHandlers = {
    async usage_rollup_and_alert(job) {
      const payload = JSON.parse(job.payload || '{}');
      if (payload.api_pct >= 100 || payload.token_pct >= 100) {
        logger.log(
          `[USAGE_ALERT] tenant=${job.tenant_id} reached 100% quota (api=${payload.api_pct}%, tokens=${payload.token_pct}%)`
        );
      } else if (payload.api_pct >= 80 || payload.token_pct >= 80) {
        logger.log(
          `[USAGE_ALERT] tenant=${job.tenant_id} reached >=80% quota (api=${payload.api_pct}%, tokens=${payload.token_pct}%)`
        );
      }
    },
    ...handlers,
  };

  let timer = null;

  async function processOnce(now = new Date()) {
    const nowIso = now.toISOString();
    const dueJobs = await repos.getDueJobs(nowIso, 20);
    let processed = 0;

    for (const job of dueJobs) {
      processed += 1;
      const handler = defaultHandlers[job.job_type];
      try {
        if (!handler) {
          throw new Error(`Unknown job type: ${job.job_type}`);
        }
        await handler(job);
        await repos.markJobDone(job.id, new Date().toISOString());
      } catch (err) {
        const nextAttempts = job.attempts + 1;
        const exhausted = nextAttempts >= job.max_attempts;
        const backoffMs = Math.pow(2, nextAttempts - 1) * 1000;
        const nextRunAt = new Date(now.getTime() + backoffMs).toISOString();

        await repos.markJobRetryOrFailed(job.id, {
          status: exhausted ? 'failed' : 'retrying',
          attempts: nextAttempts,
          lastError: err.message,
          nextRunAt,
          updatedAt: new Date().toISOString(),
        });

        if (exhausted) {
          logger.error(
            `[JOB_ALERT_FAILURE] job=${job.id} type=${job.job_type} tenant=${job.tenant_id} failed permanently after ${nextAttempts} attempts: ${err.message}`
          );
        }
      }
    }

    return processed;
  }

  function start(intervalMs = 2000) {
    if (timer) return;
    timer = setInterval(() => {
      processOnce().catch((err) => logger.error('[WORKER_ERROR]', err.message));
    }, intervalMs);
    if (typeof timer.unref === 'function') {
      timer.unref();
    }
  }

  function stop() {
    if (timer) {
      clearInterval(timer);
      timer = null;
    }
  }

  return { processOnce, start, stop };
}

module.exports = { createRollupWorker };
