// Pinned integer pricing constants (in micro-INR: 1 INR = 1,000,000 micro-INR; 1 paise = 10,000 micro-INR)
// Never use floating-point numbers for money storage or accumulation.

const MICROS_PER_PAISE = 10000;
const MICROS_PER_INR = 1000000;

const PLANS = {
  free: {
    id: 'free',
    name: 'Free',
    apiCallLimit: 1000,
    aiTokenLimit: 100000,
    monthlyPricePaise: 0,
  },
  pro: {
    id: 'pro',
    name: 'Pro',
    apiCallLimit: 50000,
    aiTokenLimit: 5000000,
    monthlyPricePaise: 199900, // ₹1,999.00 / month
  },
};

// Unit rates in micro-INR per 1 unit (exact integers)
const PRICING_MICROS = {
  apiCall: 500,          // ₹0.0005 per API call (₹0.50 per 1,000 calls)
  inputToken: 25,        // ₹25.00 per 1M fresh input tokens
  cachedInputToken: 5,   // ₹5.00 per 1M cached input tokens (5x cheaper than fresh input)
  outputToken: 100,      // ₹100.00 per 1M output tokens
  reasoningToken: 100,   // ₹100.00 per 1M reasoning tokens (billed at output token rate)
};

module.exports = {
  MICROS_PER_PAISE,
  MICROS_PER_INR,
  PLANS,
  PRICING_MICROS,
};
