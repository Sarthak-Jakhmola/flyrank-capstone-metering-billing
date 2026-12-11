const tenantSelect = document.getElementById('tenant-select');
const refreshBtn = document.getElementById('refresh-btn');
const healthBadge = document.getElementById('health-badge');

const planNameEl = document.getElementById('plan-name');
const tenantStatusEl = document.getElementById('tenant-status');
const tenantMetaEl = document.getElementById('tenant-meta');
const apiUsedEl = document.getElementById('api-used');
const apiLimitEl = document.getElementById('api-limit');
const apiBarEl = document.getElementById('api-bar');
const apiRemainingEl = document.getElementById('api-remaining');

const tokensUsedEl = document.getElementById('tokens-used');
const tokensLimitEl = document.getElementById('tokens-limit');
const tokensBarEl = document.getElementById('tokens-bar');
const tokensBreakdownEl = document.getElementById('tokens-breakdown');

const costInrEl = document.getElementById('cost-inr');
const costPaiseEl = document.getElementById('cost-paise');
const costMicrosEl = document.getElementById('cost-micros');

const generateForm = document.getElementById('generate-form');
const promptInput = document.getElementById('prompt-input');
const idemInput = document.getElementById('idem-input');
const newKeyBtn = document.getElementById('new-key-btn');
const retrySameBtn = document.getElementById('retry-same-btn');
const presetBoundaryBtn = document.getElementById('preset-boundary-btn');

const apiCallsInput = document.getElementById('api-calls-input');
const inputTokensInput = document.getElementById('input-tokens-input');
const cachedTokensInput = document.getElementById('cached-tokens-input');
const outputTokensInput = document.getElementById('output-tokens-input');
const reasoningTokensInput = document.getElementById('reasoning-tokens-input');
const costPreviewEl = document.getElementById('cost-preview');

const checkoutBtn = document.getElementById('checkout-btn');
const webhookActivateBtn = document.getElementById('webhook-activate-btn');
const webhookReplayBtn = document.getElementById('webhook-replay-btn');
const webhookForgedBtn = document.getElementById('webhook-forged-btn');
const webhookCancelBtn = document.getElementById('webhook-cancel-btn');
const checkoutInfoEl = document.getElementById('checkout-info');

const responseStatusEl = document.getElementById('response-status');
const responseOutputEl = document.getElementById('response-output');
const auditBodyEl = document.getElementById('audit-body');
const clearLogBtn = document.getElementById('clear-log-btn');

let lastWebhookEventId = `evt_demo_${Date.now()}`;
let lastSubscriptionId = null;
const auditRows = [];

function generateIdempotencyKey() {
  return `req_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

function formatMicrosToInr(micros) {
  const safe = Math.max(0, Math.trunc(micros));
  const whole = Math.floor(safe / 1000000);
  const frac = String(safe % 1000000).padStart(6, '0');
  return `${whole}.${frac}`;
}

function updateCostPreview() {
  const apiCalls = Math.max(0, Math.trunc(Number(apiCallsInput.value) || 0));
  const inputTok = Math.max(0, Math.trunc(Number(inputTokensInput.value) || 0));
  const cachedTok = Math.max(0, Math.trunc(Number(cachedTokensInput.value) || 0));
  const outputTok = Math.max(0, Math.trunc(Number(outputTokensInput.value) || 0));
  const reasonTok = Math.max(0, Math.trunc(Number(reasoningTokensInput.value) || 0));

  const micros =
    apiCalls * 500 +
    inputTok * 25 +
    cachedTok * 5 +
    (outputTok + reasonTok) * 100;

  costPreviewEl.textContent = `${micros.toLocaleString()} micro-INR (INR ${formatMicrosToInr(micros)})`;
}

function setProgressBar(el, used, limit) {
  const pct = limit > 0 ? Math.min(100, Math.round((used / limit) * 100)) : 0;
  el.style.width = `${pct}%`;
  el.classList.remove('warn', 'danger');
  if (pct >= 100) {
    el.classList.add('danger');
  } else if (pct >= 80) {
    el.classList.add('warn');
  }
}

function statusPillClass(status) {
  if (status >= 200 && status < 300) return 'pill-ok';
  if (status >= 400 && status < 500) return 'pill-warn';
  return 'pill-err';
}

function appendAuditRow({ endpoint, status, durationMs, outcome }) {
  const now = new Date().toTimeString().slice(0, 8);
  auditRows.unshift({ time: now, endpoint, status, durationMs, outcome });
  if (auditRows.length > 12) {
    auditRows.pop();
  }

  auditBodyEl.innerHTML = '';
  for (const row of auditRows) {
    const tr = document.createElement('tr');

    const timeTd = document.createElement('td');
    timeTd.textContent = row.time;

    const epTd = document.createElement('td');
    epTd.textContent = row.endpoint;

    const statusTd = document.createElement('td');
    const badge = document.createElement('span');
    badge.className = `pill ${statusPillClass(row.status)}`;
    badge.textContent = String(row.status);
    statusTd.appendChild(badge);

    const durTd = document.createElement('td');
    durTd.textContent = `${row.durationMs}ms`;

    const outTd = document.createElement('td');
    outTd.textContent = row.outcome;

    tr.append(timeTd, epTd, statusTd, durTd, outTd);
    auditBodyEl.appendChild(tr);
  }
}

function showResponse(status, body, note = '') {
  responseStatusEl.textContent = `HTTP ${status}${note ? ` - ${note}` : ''}`;
  responseStatusEl.className = `pill ${statusPillClass(status)}`;
  responseOutputEl.textContent = JSON.stringify(body, null, 2);
}

async function refreshHealth() {
  try {
    const res = await fetch('/health');
    const data = await res.json();
    healthBadge.textContent = `Health: ${data.status} (${data.database} / ${data.payment_provider})`;
    healthBadge.className = `pill ${res.ok ? 'pill-ok' : 'pill-err'}`;
  } catch (_) {
    healthBadge.textContent = 'Health: unreachable';
    healthBadge.className = 'pill pill-err';
  }
}

async function refreshUsage() {
  const tenantId = tenantSelect.value;
  const res = await fetch('/usage', {
    headers: { 'X-Tenant-Id': tenantId },
  });
  const data = await res.json();
  if (!res.ok) {
    showResponse(res.status, data);
    return;
  }

  planNameEl.textContent = data.plan.name;
  tenantStatusEl.textContent = data.status;
  tenantStatusEl.className = `pill ${data.status === 'active' ? 'pill-ok' : 'pill-err'}`;
  tenantMetaEl.textContent = `${data.name} | ${data.billing_month}`;

  apiUsedEl.textContent = data.api_calls.used.toLocaleString();
  apiLimitEl.textContent = data.api_calls.limit.toLocaleString();
  setProgressBar(apiBarEl, data.api_calls.used, data.api_calls.limit);
  apiRemainingEl.textContent = `Remaining: ${data.api_calls.remaining.toLocaleString()}`;

  tokensUsedEl.textContent = data.ai_tokens.used.toLocaleString();
  tokensLimitEl.textContent = data.ai_tokens.limit.toLocaleString();
  setProgressBar(tokensBarEl, data.ai_tokens.used, data.ai_tokens.limit);
  const b = data.ai_tokens.breakdown;
  tokensBreakdownEl.textContent = `in: ${b.input_tokens} | cached: ${b.cached_input_tokens} | out: ${b.output_tokens} | reason: ${b.reasoning_tokens}`;

  costInrEl.textContent = data.cost.cost_inr;
  costPaiseEl.textContent = data.cost.cost_paise;
  costMicrosEl.textContent = data.cost.cost_micros.toLocaleString();
}

async function sendGenerate() {
  const tenantId = tenantSelect.value;
  const payload = {
    prompt: promptInput.value,
    api_calls: Number(apiCallsInput.value),
    input_tokens: Number(inputTokensInput.value),
    cached_input_tokens: Number(cachedTokensInput.value),
    output_tokens: Number(outputTokensInput.value),
    reasoning_tokens: Number(reasoningTokensInput.value),
  };

  const startedAt = performance.now();
  const res = await fetch('/generate', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Tenant-Id': tenantId,
      'Idempotency-Key': idemInput.value.trim(),
    },
    body: JSON.stringify(payload),
  });
  const durationMs = Math.round(performance.now() - startedAt);
  const data = await res.json();

  let outcome = 'recorded';
  if (data.idempotent_replay) {
    outcome = 'idempotent replay';
  } else if (res.status === 429) {
    outcome = 'quota exceeded';
  } else if (res.status === 402) {
    outcome = 'payment required';
  } else if (!res.ok) {
    outcome = 'rejected';
  }

  const note = data.idempotent_replay
    ? 'idempotent replay'
    : res.headers.get('retry-after')
    ? `Retry-After: ${res.headers.get('retry-after')}s`
    : '';

  showResponse(res.status, data, note);
  appendAuditRow({ endpoint: 'POST /generate', status: res.status, durationMs, outcome });
  await refreshUsage();
}

generateForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  await sendGenerate();
});

newKeyBtn.addEventListener('click', () => {
  idemInput.value = generateIdempotencyKey();
});

retrySameBtn.addEventListener('click', sendGenerate);

presetBoundaryBtn.addEventListener('click', () => {
  apiCallsInput.value = 999;
  inputTokensInput.value = 0;
  cachedTokensInput.value = 0;
  outputTokensInput.value = 0;
  reasoningTokensInput.value = 0;
  idemInput.value = generateIdempotencyKey();
  updateCostPreview();
});

for (const inputEl of [
  apiCallsInput,
  inputTokensInput,
  cachedTokensInput,
  outputTokensInput,
  reasoningTokensInput,
]) {
  inputEl.addEventListener('input', updateCostPreview);
}

checkoutBtn.addEventListener('click', async () => {
  const startedAt = performance.now();
  const res = await fetch('/billing/checkout', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Tenant-Id': tenantSelect.value,
    },
    body: JSON.stringify({ plan_id: 'pro' }),
  });
  const durationMs = Math.round(performance.now() - startedAt);
  const data = await res.json();
  if (res.ok) {
    lastSubscriptionId = data.subscription_id;
    checkoutInfoEl.textContent = `${data.mode}: ${data.subscription_id} | ${data.checkout_url}`;
  }
  showResponse(res.status, data);
  appendAuditRow({
    endpoint: 'POST /billing/checkout',
    status: res.status,
    durationMs,
    outcome: res.ok ? 'session created' : 'error',
  });
});

async function triggerDemoWebhook(eventType, reuseEventId = false) {
  if (!reuseEventId) {
    lastWebhookEventId = `evt_demo_${Date.now()}`;
  }
  const startedAt = performance.now();
  const res = await fetch('/billing/demo-webhook', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Tenant-Id': tenantSelect.value,
    },
    body: JSON.stringify({
      event: eventType,
      event_id: lastWebhookEventId,
      subscription_id: lastSubscriptionId || 'sub_test_demo',
    }),
  });
  const durationMs = Math.round(performance.now() - startedAt);
  const data = await res.json();
  const outcome = data.duplicate ? 'duplicate ignored' : eventType;

  showResponse(res.status, data, outcome);
  appendAuditRow({
    endpoint: 'POST /webhooks/razorpay',
    status: res.status,
    durationMs,
    outcome,
  });
  await refreshUsage();
}

webhookActivateBtn.addEventListener('click', () => triggerDemoWebhook('subscription.activated', false));
webhookReplayBtn.addEventListener('click', () => triggerDemoWebhook('subscription.activated', true));
webhookCancelBtn.addEventListener('click', () => triggerDemoWebhook('subscription.cancelled', false));

webhookForgedBtn.addEventListener('click', async () => {
  const startedAt = performance.now();
  const res = await fetch('/webhooks/razorpay', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Razorpay-Signature': 'forged_invalid_signature',
    },
    body: JSON.stringify({
      id: `evt_forged_${Date.now()}`,
      event: 'subscription.activated',
      payload: {
        subscription: {
          entity: {
            notes: { tenant_id: tenantSelect.value, plan_id: 'pro' },
          },
        },
      },
    }),
  });
  const durationMs = Math.round(performance.now() - startedAt);
  const data = await res.json();
  showResponse(res.status, data, 'forged signature rejected');
  appendAuditRow({
    endpoint: 'POST /webhooks/razorpay',
    status: res.status,
    durationMs,
    outcome: 'invalid signature',
  });
  await refreshUsage();
});

clearLogBtn.addEventListener('click', () => {
  auditRows.length = 0;
  auditBodyEl.innerHTML = '<tr><td colspan="5" class="empty-row">No requests recorded yet.</td></tr>';
});

tenantSelect.addEventListener('change', refreshUsage);
refreshBtn.addEventListener('click', async () => {
  await refreshHealth();
  await refreshUsage();
});

idemInput.value = generateIdempotencyKey();
updateCostPreview();
refreshHealth();
refreshUsage();
