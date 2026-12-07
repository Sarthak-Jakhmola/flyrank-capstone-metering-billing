const { formatMoney } = require('./pricingService');
const { AppError, getCurrentBillingMonth } = require('./meterService');

function createUsageService({ db, repos }) {
  return {
    async getUsage(tenantId, billingMonth = getCurrentBillingMonth()) {
      const tenant = await repos.getTenantReadOnly(tenantId);
      if (!tenant) {
        throw new AppError(404, `Tenant "${tenantId}" not found`);
      }

      const summary = await repos.getMonthlyUsageSummary(db, tenantId, billingMonth);
      const subscription = await repos.getSubscriptionByTenant(tenantId);

      return {
        tenant_id: tenant.id,
        name: tenant.name,
        plan: {
          id: tenant.plan_id,
          name: tenant.plan_name,
          monthly_price_paise: tenant.monthly_price_paise,
        },
        status: tenant.status,
        subscription: subscription
          ? {
              provider: subscription.provider,
              provider_subscription_id: subscription.provider_subscription_id,
              status: subscription.status,
              current_period_end: subscription.current_period_end,
            }
          : null,
        billing_month: billingMonth,
        api_calls: {
          used: summary.api_calls,
          limit: tenant.api_call_limit,
          remaining: Math.max(0, tenant.api_call_limit - summary.api_calls),
        },
        ai_tokens: {
          used: summary.ai_tokens,
          limit: tenant.ai_token_limit,
          remaining: Math.max(0, tenant.ai_token_limit - summary.ai_tokens),
          breakdown: {
            input_tokens: summary.input_tokens,
            cached_input_tokens: summary.cached_input_tokens,
            output_tokens: summary.output_tokens,
            reasoning_tokens: summary.reasoning_tokens,
          },
        },
        cost: formatMoney(summary.cost_micros),
      };
    },
  };
}

module.exports = { createUsageService };
