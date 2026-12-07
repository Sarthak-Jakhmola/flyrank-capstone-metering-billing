const { MICROS_PER_PAISE, MICROS_PER_INR, PRICING_MICROS } = require('../config/pricing');

function calculateCostMicros({
  apiCalls = 0,
  inputTokens = 0,
  cachedInputTokens = 0,
  outputTokens = 0,
  reasoningTokens = 0,
}) {
  const apiCost = apiCalls * PRICING_MICROS.apiCall;
  const freshInputCost = inputTokens * PRICING_MICROS.inputToken;
  const cachedInputCost = cachedInputTokens * PRICING_MICROS.cachedInputToken;
  // Reasoning tokens are billed at the output token rate
  const outputAndReasoningCost = (outputTokens + reasoningTokens) * PRICING_MICROS.outputToken;

  return apiCost + freshInputCost + cachedInputCost + outputAndReasoningCost;
}

function computeTotalTokens({
  inputTokens = 0,
  cachedInputTokens = 0,
  outputTokens = 0,
  reasoningTokens = 0,
}) {
  return inputTokens + cachedInputTokens + outputTokens + reasoningTokens;
}

function formatMicrosToInr(costMicros) {
  const safe = Math.trunc(costMicros);
  const whole = Math.floor(safe / MICROS_PER_INR);
  const frac = String(safe % MICROS_PER_INR).padStart(6, '0');
  return `${whole}.${frac}`;
}

function formatMoney(costMicros) {
  const safe = Math.trunc(costMicros);
  return {
    cost_micros: safe,
    cost_paise: Math.round(safe / MICROS_PER_PAISE),
    cost_inr: formatMicrosToInr(safe),
  };
}

module.exports = {
  calculateCostMicros,
  computeTotalTokens,
  formatMicrosToInr,
  formatMoney,
};
