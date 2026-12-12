export function canUseBrowserNotifications(): boolean {
  return typeof window !== 'undefined' && 'Notification' in window;
}

export async function requestBrowserNotificationPermission(): Promise<NotificationPermission | 'unsupported'> {
  if (!canUseBrowserNotifications()) return 'unsupported';
  if (Notification.permission === 'granted') return 'granted';
  return Notification.requestPermission();
}

export function showBrowserAlertIfBackground(title: string, body: string): void {
  if (!canUseBrowserNotifications()) return;
  if (Notification.permission === 'granted' && document.visibilityState === 'hidden') {
    new Notification(title, {
      body,
      icon: '/flipzo-logo.jpg',
    });
  }
}

