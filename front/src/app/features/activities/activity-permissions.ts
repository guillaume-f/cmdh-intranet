import { Permission } from '../../core/auth/permissions.type';

/** Mirror of backend `ACTIVITY_MANAGER_PERMISSIONS` (backend/src/activities/activity-access.ts): sees drafts. */
export const ACTIVITY_MANAGER_PERMISSIONS: Permission[] = ['activity:edit', 'activity:publish'];
