import { PERMISSIONS } from '../auth/constants/permissions.constants';

/** R1 / D1 : voit les brouillons quiconque a l'une de ces permissions. */
export const ACTIVITY_MANAGER_PERMISSIONS: readonly string[] = [
  PERMISSIONS.ACTIVITY_EDIT,
  PERMISSIONS.ACTIVITY_PUBLISH,
];

/** `permissions` must be the effective ones (`RolesService.resolvePermissions`). */
export function canSeeDrafts(permissions: readonly string[]): boolean {
  return ACTIVITY_MANAGER_PERMISSIONS.some((permission) =>
    permissions.includes(permission),
  );
}
