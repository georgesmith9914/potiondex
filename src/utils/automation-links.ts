// Shared, browser-safe link policy. These URLs are display-only, never fetch targets.
export function automationLink(value: string): boolean {
  try {
    const url = new URL(value);
    if (url.protocol !== 'https:' || url.username || url.password || url.port || /[\s\\\x00-\x1f\x7f]/.test(value)) return false;
    if (url.hostname === 'app.asana.com') return !url.search && !url.hash && /^\/0\/[1-9]\d*\/(?:[1-9]\d*|list)$/.test(url.pathname);
    if (url.hostname === 'monday.com' || url.hostname.endsWith('.monday.com')) {
      const tenant = url.hostname.slice(0, -'.monday.com'.length);
      if (!/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(tenant) || /^(?:www|api|auth|localhost|local|internal|private|intranet|metadata|loopback|\d+)$/.test(tenant)) return false;
      return !url.search && !url.hash && /^\/boards\/[1-9]\d*(?:\/pulses\/[1-9]\d*)?$/.test(url.pathname);
    }
    return ['app.slack.com', 'github.com', 'calendar.google.com', 'mail.google.com', 'app.hubspot.com', 'linear.app', 'www.notion.so'].includes(url.hostname);
  } catch { return false; }
}