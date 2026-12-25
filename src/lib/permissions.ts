export type Role = 'ADMIN' | 'MANAGER' | 'STAFF';

const EVERYONE: readonly Role[] = ['ADMIN', 'MANAGER', 'STAFF'];
const LEADS: readonly Role[] = ['ADMIN', 'MANAGER'];
const ADMINS: readonly Role[] = ['ADMIN'];

/** The one place that says who may do what. */
export const PERMISSIONS = {
  'app.use': EVERYONE,
  'contacts.edit': EVERYONE,
  'contacts.import': LEADS,
  'contacts.export': LEADS,
  'contacts.delete': LEADS,
  'consent.record': LEADS,
  // Anyone may stop messages to a customer who asks. Undoing that is for admins.
  'optouts.add': EVERYONE,
  'optouts.import': LEADS,
  'optouts.lift': ADMINS,
  'products.manage': LEADS,
  'segments.manage': LEADS,
  'templates.manage': LEADS,
  'campaigns.manage': LEADS,
  'tasks.update': EVERYONE,
  'conversations.log': EVERYONE,
  'conversations.delete': LEADS,
  'followups.update': EVERYONE,
  'activity.view': LEADS,
  'settings.manage': ADMINS,
  'users.manage': ADMINS,
} as const satisfies Record<string, readonly Role[]>;

export type Permission = keyof typeof PERMISSIONS;

export const can = (role: Role, permission: Permission): boolean =>
  (PERMISSIONS[permission] as readonly Role[]).includes(role);
