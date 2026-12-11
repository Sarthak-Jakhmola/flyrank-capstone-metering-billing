const crypto = require('crypto');
const { AppError } = require('./meterService');

function signRazorpayPayload(rawBody, secret) {
  return crypto.createHmac('sha256', secret).update(rawBody).digest('hex');
}

function verifyRazorpaySignature(rawBody, signatureHeader, secret) {
  if (!signatureHeader || typeof signatureHeader !== 'string' || !secret) {
    return false;
  }

  const expected = signRazorpayPayload(rawBody, secret);
  const sigBuf = Buffer.from(signatureHeader.trim(), 'utf8');
  const expBuf = Buffer.from(expected, 'utf8');
  if (sigBuf.length !== expBuf.length) {
    return false;
  }
  return crypto.timingSafeEqual(sigBuf, expBuf);
}

function createRazorpayService({ db, repos }) {
  function isLiveTestKeysConfigured() {
    const keyId = process.env.RAZORPAY_KEY_ID || '';
    const keySecret = process.env.RAZORPAY_KEY_SECRET || '';
    return (
      keyId.startsWith('rzp_test_') &&
      keyId !== 'rzp_test_placeholder' &&
      keySecret &&
      keySecret !== 'rzp_test_secret_placeholder'
    );
  }

  return {
    isLiveTestKeysConfigured,

    async createCheckoutSession({ tenantId, planId = 'pro' }) {
      const tenant = await repos.getTenantReadOnly(tenantId);
      if (!tenant) {
        throw new AppError(404, `Tenant "${tenantId}" not found`);
      }

      if (isLiveTestKeysConfigured()) {
        const auth = Buffer.from(
          `${process.env.RAZORPAY_KEY_ID}:${process.env.RAZORPAY_KEY_SECRET}`
        ).toString('base64');

        const response = await fetch('https://api.razorpay.com/v1/subscriptions', {
          method: 'POST',
          headers: {
            Authorization: `Basic ${auth}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            plan_id: process.env.RAZORPAY_PRO_PLAN_ID,
            total_count: 12,
            customer_notify: 1,
            notes: {
              tenant_id: tenantId,
              plan_id: planId,
            },
          }),
        });

        const data = await response.json();
        if (!response.ok) {
          throw new AppError(502, `Razorpay checkout error: ${data.error?.description || 'upstream failure'}`);
        }

        return {
          provider: 'razorpay',
          mode: 'test',
          tenant_id: tenantId,
          target_plan: planId,
          subscription_id: data.id,
          checkout_url: data.short_url,
          status: data.status,
        };
      }

      const simId = `sub_test_${crypto.randomBytes(6).toString('hex')}`;
      return {
        provider: 'razorpay',
        mode: 'test_simulated',
        tenant_id: tenantId,
        target_plan: planId,
        subscription_id: simId,
        checkout_url: `https://rzp.io/i/${simId}`,
        status: 'created',
      };
    },

    async processWebhook({ rawBody, signature, eventIdHeader }) {
      const secret = process.env.RAZORPAY_WEBHOOK_SECRET;
      if (!verifyRazorpaySignature(rawBody, signature, secret)) {
        throw new AppError(400, 'Invalid Razorpay webhook signature');
      }

      let payload;
      try {
        payload = JSON.parse(rawBody.toString('utf8'));
      } catch (_) {
        throw new AppError(400, 'Invalid JSON webhook payload');
      }

      const eventType = payload.event;
      if (!eventType || typeof eventType !== 'string') {
        throw new AppError(400, 'Missing webhook event type');
      }

      const eventId =
        (typeof eventIdHeader === 'string' && eventIdHeader.trim()) ||
        payload.id ||
        `evt_hash_${crypto.createHash('sha256').update(rawBody).digest('hex').slice(0, 24)}`;

      return db.withTransaction(async (tx) => {
        const existing = await repos.findWebhookEvent(tx, eventId);
        if (existing) {
          return {
            statusCode: 200,
            body: {
              received: true,
              duplicate: true,
              event_id: eventId,
              event_type: eventType,
            },
          };
        }

        const subEntity = payload.payload?.subscription?.entity || {};
        const notes = subEntity.notes || payload.notes || {};
        const tenantId = notes.tenant_id || payload.tenant_id;
        const providerSubId = subEntity.id || `sub_${crypto.randomBytes(6).toString('hex')}`;
        const nowIso = new Date().toISOString();
        const periodEndIso = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString();

        if (tenantId) {
          const tenant = await repos.getTenantWithPlan(tx, tenantId);
          if (tenant) {
            let nextPlanId = tenant.plan_id;
            let nextTenantStatus = tenant.status;
            let nextSubStatus = subEntity.status || 'active';

            if (
              eventType === 'subscription.activated' ||
              eventType === 'subscription.charged' ||
              eventType === 'subscription.authenticated'
            ) {
              nextPlanId = notes.plan_id === 'free' ? 'free' : 'pro';
              nextTenantStatus = 'active';
              nextSubStatus = 'active';
            } else if (
              eventType === 'subscription.pending' ||
              eventType === 'subscription.halted' ||
              eventType === 'payment.failed'
            ) {
              nextTenantStatus = 'past_due';
              nextSubStatus = 'past_due';
            } else if (eventType === 'subscription.cancelled' || eventType === 'subscription.completed') {
              nextPlanId = 'free';
              nextTenantStatus = 'active';
              nextSubStatus = 'cancelled';
            } else if (eventType === 'subscription.updated') {
              if (notes.plan_id === 'free' || notes.plan_id === 'pro') {
                nextPlanId = notes.plan_id;
              }
              if (subEntity.status === 'halted' || subEntity.status === 'pending') {
                nextTenantStatus = 'past_due';
                nextSubStatus = 'past_due';
              } else if (subEntity.status === 'cancelled') {
                nextPlanId = 'free';
                nextTenantStatus = 'active';
                nextSubStatus = 'cancelled';
              } else {
                nextTenantStatus = 'active';
                nextSubStatus = 'active';
              }
            }

            await repos.updateTenantPlanAndStatus(tx, tenantId, {
              planId: nextPlanId,
              status: nextTenantStatus,
            });

            await repos.upsertSubscription(tx, {
              id: `lsub_${tenantId}`,
              tenantId,
              provider: 'razorpay',
              providerSubscriptionId: providerSubId,
              planId: nextPlanId,
              status: nextSubStatus,
              currentPeriodStart: nowIso,
              currentPeriodEnd: periodEndIso,
              updatedAt: nowIso,
            });
          }
        }

        await repos.insertWebhookEvent(tx, {
          eventId,
          provider: 'razorpay',
          eventType,
          payload: rawBody.toString('utf8'),
          processedAt: nowIso,
        });

        return {
          statusCode: 200,
          body: {
            received: true,
            duplicate: false,
            event_id: eventId,
            event_type: eventType,
            tenant_id: tenantId || null,
          },
        };
      });
    },
  };
}

module.exports = {
  signRazorpayPayload,
  verifyRazorpaySignature,
  createRazorpayService,
};
