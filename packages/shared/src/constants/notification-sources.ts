export const NOTIFICATION_UPDATE_SOURCES = {
  AUTHENTICATED: 'authenticated',
  UNSUBSCRIBE_TOKEN: 'unsubscribe_token',
  SYSTEM: 'system',
} as const;

export type NotificationUpdateSource =
  (typeof NOTIFICATION_UPDATE_SOURCES)[keyof typeof NOTIFICATION_UPDATE_SOURCES];
