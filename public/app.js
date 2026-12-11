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

const checkoutBtn = document.getElementById('checkout-btn');
const webhookActivateBtn = document.getElementById('webhook-activate-btn');
const webhookReplayBtn = document.getElementById('webhook-replay-btn');
const webhookForgedBtn = document.getElementById('webhook-forged-btn');
const webhookCancelBtn = document.getElementById('webhook-cancel-btn');
const checkoutInfoEl = document.getElementById('checkout-info');

const responseStatusEl = document.getElementById('response-status');
const responseOutputEl = document.getElementById('response-output');

let lastWebhookEventId = `evt_demo_${Date.now()}`;
let lastSubscriptionId = null;

function generateIdempotencyKey() {
  return `req_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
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

function showResponse(status, body, extraNote = '') {
  responseStatusEl.textContent = `HTTP ${status}${extraNote ? ` · ${extraNote}` : ''}`;
  responseStatusEl.className = 'badge ';
  if (status >= 200 && status < 300) {
    responseStatusEl.className += 'badge-ok';
  } else if (status >= 400 && status < 500) {
    responseStatusEl.className += 'badge-warn';
  } else {
    responseStatusEl.className += 'badge-err';
  }
  responseOutputEl.textContent = JSON.stringify(body, null, 2);
}

async function refreshHealth() {
  try {
    const res = await fetch('/health');
    const data = await res.json();
    healthBadge.textContent = `OK (${data.database} · ${data.payment_provider})`;
    healthBadge.className = 'badge badge-ok';
  } catch (err) {
    healthBadge.textContent = 'Health check failed';
    healthBadge.className = 'badge badge-err';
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
  tenantStatusEl.className = `badge ${data.status === 'active' ? 'badge-ok' : 'badge-err'}`;
  tenantMetaEl.textContent = `${data.name} (${data.billing_month})`;

  apiUsedEl.textContent = data.api_calls.used.toLocaleString();
  apiLimitEl.textContent = data.api_calls.limit.toLocaleString();
  setProgressBar(apiBarEl, data.api_calls.used, data.api_calls.limit);
  apiRemainingEl.textContent = `Remaining: ${data.api_calls.remaining.toLocaleString()}`;

  tokensUsedEl.textContent = data.ai_tokens.used.toLocaleString();
  tokensLimitEl.textContent = data.ai_tokens.limit.toLocaleString();
  setProgressBar(tokensBarEl, data.ai_tokens.used, data.ai_tokens.limit);
  const b = data.ai_tokens.breakdown;
  tokensBreakdownEl.textContent = `Input: ${b.input_tokens} · Cached: ${b.cached_input_tokens} · Output: ${b.output_tokens} · Reasoning: ${b.reasoning_tokens}`;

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

  const res = await fetch('/generate', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Tenant-Id': tenantId,
      'Idempotency-Key': idemInput.value.trim(),
    },
    body: JSON.stringify(payload),
  });
  const data = await res.json();
  const note = data.idempotent_replay ? 'Idempotent Replay' : res.headers.get('retry-after') ? `Retry-After: ${res.headers.get('retry-after')}s` : '';
  showResponse(res.status, data, note);
  await refreshUsage();
}

generateForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  await sendGenerate();
});

newKeyBtn.addEventListener('click', () => {
  idemInput.value = generateIdempotencyKey();
});

retrySameBtn.addEventListener('click', async () => {
  await sendGenerate();
});

presetBoundaryBtn.addEventListener('click', () => {
  apiCallsInput.value = 999;
  inputTokensInput.value = 0;
  cachedTokensInput.value = 0;
  outputTokensInput.value = 0;
  reasoningTokensInput.value = 0;
  idemInput.value = generateIdempotencyKey();
});

checkoutBtn.addEventListener('click', async () => {
  const res = await fetch('/billing/checkout', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Tenant-Id': tenantSelect.value,
    },
    body: JSON.stringify({ plan_id: 'pro' }),
  });
  const data = await res.json();
  if (res.ok) {
    lastSubscriptionId = data.subscription_id;
    checkoutInfoEl.textContent = `Checkout (${data.mode}): ${data.subscription_id} -> ${data.checkout_url}`;
  }
  showResponse(res.status, data);
});

async function triggerDemoWebhook(eventType, reuseEventId = false) {
  if (!reuseEventId) {
    lastWebhookEventId = `evt_demo_${Date.now()}`;
  }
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
  const data = await res.json();
  showResponse(res.status, data, data.duplicate ? 'Duplicate Ignored' : 'Webhook Processed');
  await refreshUsage();
}

webhookActivateBtn.addEventListener('click', () => triggerDemoWebhook('subscription.activated', false));
webhookReplayBtn.addEventListener('click', () => triggerDemoWebhook('subscription.activated', true));
webhookCancelBtn.addEventListener('click', () => triggerDemoWebhook('subscription.cancelled', false));

webhookForgedBtn.addEventListener('click', async () => {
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
  const data = await res.json();
  showResponse(res.status, data, 'Forged Signature Rejected');
  await refreshUsage();
});

tenantSelect.addEventListener('change', refreshUsage);
refreshBtn.addEventListener('click', async () => {
  await refreshHealth();
  await refreshUsage();
});

idemInput.value = generateIdempotencyKey();
refreshHealth();
refreshUsage();
