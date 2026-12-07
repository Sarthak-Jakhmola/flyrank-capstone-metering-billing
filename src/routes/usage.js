const express = require('express');
const { extractTenantId } = require('../middleware/tenantAuth');

function createUsageRouter({ usageService }) {
  const router = express.Router();

  router.get('/usage', extractTenantId, async (req, res, next) => {
    try {
      const monthParam = typeof req.query.month === 'string' ? req.query.month.trim() : undefined;
      if (monthParam && !/^\d{4}-\d{2}$/.test(monthParam)) {
        return res.status(400).json({
          error: 'Invalid field "month": expected YYYY-MM format',
        });
      }

      const usage = await usageService.getUsage(req.tenantId, monthParam);
      return res.status(200).json(usage);
    } catch (err) {
      if (err.statusCode) {
        return res.status(err.statusCode).json({ error: err.message });
      }
      return next(err);
    }
  });

  return router;
}

module.exports = { createUsageRouter };
