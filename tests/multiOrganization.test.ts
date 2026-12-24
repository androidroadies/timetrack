import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');

describe('Multi-Organization & Super Admin Implementation', () => {
  it('defines an idempotent migration that preserves org_001', () => {
    const sql = fs.readFileSync(
      path.join(root, 'supabase/migrations/202612180001_multi_organization.sql'),
      'utf8',
    );
    expect(sql).toContain("create table if not exists public.organizations");
    expect(sql).toContain("values ('org_001', 'Default Organization', 'default', 'active', 'supabase')");
    expect(sql).toContain('on conflict (id) do nothing');
    expect(sql).toContain("check (role in ('super_admin', 'admin', 'employee'))");
    expect(sql).toContain('create table if not exists public.admin_audit_logs');
    expect(sql).toContain('revoke all on public.organizations from anon, authenticated');
    expect(sql).toContain('revoke all on public.admin_audit_logs from anon, authenticated');
  });

  it('enforces organization isolation and super_admin RBAC in admin-api', () => {
    const apiCode = fs.readFileSync(
      path.join(root, 'supabase/functions/admin-api/index.ts'),
      'utf8',
    );
    expect(apiCode).toContain('function resolveOrgId(actor: AuthUser, requestedOrgId: unknown): string');
    expect(apiCode).toContain("if (!org || org.status !== 'active') fail(403, 'Organization is inactive')");
    expect(apiCode).toContain("if (admin.role !== 'super_admin') fail(403, 'Super Admin access required')");
    expect(apiCode).toContain('if (!targetUser || targetUser.organization_id !== orgId) fail(403, \'Access denied\')');
    expect(apiCode).toContain('organizations/${encodeURIComponent(orgId)}/employees/${encodeURIComponent(user.user_id)}/${date}/${ownedId}.jpg');
    expect(apiCode).toContain("action === 'super_dashboard'");
    expect(apiCode).toContain("action === 'create_organization'");
    expect(apiCode).toContain("action === 'toggle_organization_status'");
    expect(apiCode).toContain("action === 'delete_organization'");
    expect(apiCode).toContain("if (orgId === 'org_001') fail(400, 'Cannot delete the default organization')");
    expect(apiCode).toContain("db.storage.from('screenshots').remove(paths)");
    expect(apiCode).toContain("orgStorage.storage_provider === 'google_drive'");
    expect(apiCode).toContain('uploadDriveJpeg');
    expect(apiCode).toContain('fetchDriveDataUrl');
  });

  it('scopes retention-cleanup per organization and supports google_drive', () => {
    const cleanupCode = fs.readFileSync(
      path.join(root, 'supabase/functions/retention-cleanup/index.ts'),
      'utf8',
    );
    expect(cleanupCode).toContain("select('organization_id,retention_days')");
    expect(cleanupCode).toContain(".eq('organization_id', orgId)");
    expect(cleanupCode).toContain('deleteDriveFile');
  });

  it('supports public organization sign-up from the landing page', () => {
    const apiCode = fs.readFileSync(
      path.join(root, 'supabase/functions/admin-api/index.ts'),
      'utf8',
    );
    const webMain = fs.readFileSync(
      path.join(root, 'web-admin/src/main.tsx'),
      'utf8',
    );
    const webLanding = fs.readFileSync(
      path.join(root, 'web-admin/src/LandingPage.tsx'),
      'utf8',
    );
    expect(apiCode).toContain("if (action === 'signup_organization')");
    expect(apiCode).toContain('async function provisionOrganization(');
    expect(apiCode).toContain("consume_admin_login_attempt', { p_key: await digest('signup-ip:' + clientIp)");
    expect(apiCode).toContain("consume_admin_login_attempt', { p_key: await digest('signup-email:' + adminEmail)");
    expect(webMain).toContain("api<Session>('signup_organization'");
    expect(webLanding).toContain('Create organization');
  });
});
