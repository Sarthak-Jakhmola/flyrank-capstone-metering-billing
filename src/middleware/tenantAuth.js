function extractTenantId(req, res, next) {
  const headerTenant = req.headers['x-tenant-id'];
  const queryTenant = req.query?.tenant_id;
  const raw = typeof headerTenant === 'string' ? headerTenant : queryTenant;
  const tenantId = typeof raw === 'string' ? raw.trim() : '';

  if (!tenantId) {
    return res.status(400).json({
      error: 'Missing required tenant identifier (send X-Tenant-Id header)',
    });
  }

  req.tenantId = tenantId;
  return next();
}

module.exports = { extractTenantId };
