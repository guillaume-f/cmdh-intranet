import * as fs from 'fs';
import * as path from 'path';
import { ROLES, USERS } from '../../database/seed-data';
import { PERMISSIONS } from './permissions.constants';

// US-004 · R3, R4 — Scenario: Toutes les permissions utilisées sont déclarées.
// Compares the back reference list with the permissions granted by the seed
// (roles, extra / denied permissions) and with those read in the front
// sources (Permission type + `permissions: [...]` of every *.routes.ts).
// Assumes the full repository is checked out (front next to backend).
describe('PERMISSIONS reference list (US-004 R3, R4)', () => {
  const declared = new Set<string>(Object.values(PERMISSIONS));
  const FRONT_APP = path.resolve(__dirname, '../../../../front/src/app');
  const PERMISSION_LITERAL = /['"]([a-z]+:[a-z]+)['"]/g;

  const literalsIn = (text: string): string[] =>
    [...text.matchAll(PERMISSION_LITERAL)].map((m) => m[1]);

  const readFront = (relative: string): string => {
    const file = path.join(FRONT_APP, relative);
    if (!fs.existsSync(file)) {
      throw new Error(
        `Front file not found (full repository required): ${file}`,
      );
    }
    return fs.readFileSync(file, 'utf8');
  };

  const routeFiles = (dir: string): string[] =>
    fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) return routeFiles(full);
      return entry.name.endsWith('.routes.ts') ? [full] : [];
    });

  const undeclared = (used: Iterable<string>): string[] =>
    [...new Set(used)].filter((p) => !declared.has(p)).sort();

  it('declares activity:read', () => {
    expect(PERMISSIONS.ACTIVITY_READ).toBe('activity:read');
    expect(declared.has('activity:read')).toBe(true);
  });

  it('declares every permission granted by the seed roles', () => {
    const used = ROLES.flatMap((r) => [...r.permissions]);

    expect(used.length).toBeGreaterThan(0);
    expect(undeclared(used)).toEqual([]);
  });

  it('declares every extra / denied permission of the seed users', () => {
    const used = USERS.flatMap((u) => [
      ...u.extraPermissions,
      ...u.deniedPermissions,
    ]);

    expect(used.length).toBeGreaterThan(0); // julie.special, encoder.limite
    expect(undeclared(used)).toEqual([]);
  });

  it('declares every permission of the front Permission type', () => {
    const used = literalsIn(readFront('core/auth/permissions.type.ts'));

    expect(used).toContain('activity:read');
    expect(undeclared(used)).toEqual([]);
  });

  it('declares every permission required by the front routes', () => {
    const files = routeFiles(FRONT_APP);
    expect(files.length).toBeGreaterThan(0);

    const used = files.flatMap((file) => {
      const text = fs.readFileSync(file, 'utf8');
      return [...text.matchAll(/permissions\s*:\s*\[([^\]]*)\]/g)].flatMap(
        (m) => literalsIn(m[1]),
      );
    });

    expect(used).toContain('activity:read'); // activities list + detail
    expect(undeclared(used)).toEqual([]);
  });
});
