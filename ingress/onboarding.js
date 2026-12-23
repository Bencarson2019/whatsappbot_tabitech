import express from 'express';
import { createRateLimiter, requireBearer } from './lib/security.js';
import { BUSINESS_TYPES, flowSet, insertFlow } from './lib/flow-sets.js';

const PLAN_QUOTAS = { starter: 1000, growth: 3500, pro: 12000 };
const ONBOARD_STATUSES = ['trialing', 'active'];
const DEFAULT_PROMPT = 'You are a concise, helpful WhatsApp assistant.';

const str = (v, max) => (typeof v === 'string' && v.trim().length > 0 && v.trim().length <= max ? v.trim() : null);

/** @param adminPool pg Pool for a role allowed to INSERT into tenants / wa_phone_numbers (never the runtime role). */
export function registerOnboardingRoute(app, adminPool, { limiter = createRateLimiter({ windowMs: 60_000, max: 30, name: 'onboard' }) } = {}) {
  app.post(
    '/api/admin/tenants/onboard',
    limiter,
    requireBearer(() => process.env.ADMIN_API_TOKEN),
    express.json({ limit: '64kb' }),
    async (req, res) => {
      const body = req.body ?? {};
      const businessName = str(body.business_name, 200);
      const phoneNumberId = str(String(body.phone_number_id ?? ''), 64);
      const displayPhone = str(String(body.display_phone_number ?? ''), 32);
      const systemPrompt = body.system_prompt == null || body.system_prompt === '' ? DEFAULT_PROMPT : str(body.system_prompt, 8000);
      const planCode = body.plan_code ?? 'starter';
      const status = body.subscription_status ?? 'active';
      // Billing contact (optional): owner's WhatsApp for reminders / past-due notices, email for Flutterwave checkout.
      const billingWaId = body.billing_contact_wa_id == null || body.billing_contact_wa_id === ''
        ? null : String(body.billing_contact_wa_id).replace(/[\s+()-]/g, '');
      const billingEmail = body.billing_email == null || body.billing_email === '' ? null : str(body.billing_email, 254);
      const billingLanguage = body.billing_language ?? 'fr';
      const businessType = body.business_type || null; // ready-made chat menus, added switched off

      if (phoneNumberId && displayPhone && phoneNumberId.replace(/\D/g, '') === displayPhone.replace(/\D/g, '')) {
        return res.status(400).json({ error: 'phone_number_id must be the ID Meta shows under API Setup, not the phone number' });
      }
      // Without a number, the client's owner connects it on /connect. One of the two without the other is a mistake.
      const noNumber = [body.phone_number_id, body.display_phone_number].every((v) => v == null || v === '');
      if (!businessName || (!noNumber && (!phoneNumberId || !displayPhone)) || !systemPrompt ||
          !Object.hasOwn(PLAN_QUOTAS, planCode) || !ONBOARD_STATUSES.includes(status) ||
          (billingWaId !== null && !/^[1-9][0-9]{7,14}$/.test(billingWaId)) ||
          (body.billing_email != null && body.billing_email !== '' && (!billingEmail || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(billingEmail))) ||
          !['fr', 'en'].includes(billingLanguage) || (businessType && !BUSINESS_TYPES.includes(businessType))) {
        return res.status(400).json({ error: 'Invalid input' });
      }

      let client;
      try {
        // An 'active' tenant gets one full month from today, then must pay (db/14_billing_fixes.sql).
        // A 'trialing' tenant gets its 14-day trial_ends_at from the trigger in db/11_free_trial_end.sql.
        client = await adminPool.connect();
        await client.query('BEGIN');
        const tenant = (await client.query(
          `INSERT INTO tenants (business_name, plan_code, subscription_status, system_prompt, monthly_ai_reply_quota, ai_replies_used,
                                billing_contact_wa_id, billing_email, billing_language, billing_period_start, billing_period_end)
           VALUES ($1,$2,$3,$4,$5,0,$6,$7,$8, NOW(), NOW() + INTERVAL '1 month')
           RETURNING id, business_name, plan_code, subscription_status, monthly_ai_reply_quota, billing_contact_wa_id, billing_email, billing_language,
                     trial_ends_at`,
          [businessName, planCode, status, systemPrompt, PLAN_QUOTAS[planCode], billingWaId, billingEmail, billingLanguage]
        )).rows[0];
        const phone = noNumber ? null : (await client.query(
          `INSERT INTO wa_phone_numbers (tenant_id, phone_number_id, display_phone_number, is_active)
           VALUES ($1::uuid,$2,$3,TRUE) RETURNING id, tenant_id, phone_number_id, display_phone_number, is_active`,
          [tenant.id, phoneNumberId, displayPhone]
        )).rows[0];
        if (businessType) for (const flow of flowSet(businessType)) await insertFlow(client, tenant.id, flow, false);
        await client.query('COMMIT');

        if (!phone) {
          console.info(JSON.stringify({ audit: 'tenant_onboarded', tenant_id: tenant.id, phone_number_id: null, ip: req.ip }));
          return res.status(201).json({ tenant, phone: null, next_step: 'Create the owner login on /portal; the owner then connects the number on /connect' });
        }
        // Smoke check after commit; only booleans are returned so no tenant data (e.g. system_prompt) leaks.
        const route = (await adminPool.query('SELECT tenant_id, has_quota FROM resolve_wa_tenant($1) LIMIT 1', [phone.phone_number_id])
          .catch((err) => { console.error('onboarding smoke check failed', err.message); return { rows: [] }; })).rows[0];
        console.info(JSON.stringify({ audit: 'tenant_onboarded', tenant_id: tenant.id, phone_number_id: phone.phone_number_id, ip: req.ip }));
        return res.status(201).json({
          tenant, phone,
          smoke_check: { routing_resolved: route?.tenant_id === tenant.id, has_quota: Boolean(route?.has_quota) }
        });
      } catch (err) {
        await client?.query('ROLLBACK').catch(() => {});
        if (err.code === '23505') return res.status(409).json({ error: 'Tenant or phone number already exists' });
        console.error('onboarding failed', err);
        return res.status(500).json({ error: 'Internal error' });
      } finally {
        client?.release();
      }
    }
  );
}
