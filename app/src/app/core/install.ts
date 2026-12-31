import { signal } from '@angular/core';

/** Chrome, Edge and Samsung Internet offer installing through an event that can come before any screen exists. */
interface InstallEvent extends Event { prompt(): Promise<void>; userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>; }

let offer: InstallEvent | null = null;
const standalone = () => matchMedia('(display-mode: standalone)').matches || (navigator as { standalone?: boolean }).standalone === true;

/** True once the app is installed or running as an app: there is nothing left to offer. */
export const installed = signal(standalone());

addEventListener('beforeinstallprompt', e => { e.preventDefault(); offer = e as InstallEvent; installed.set(false); });
addEventListener('appinstalled', () => { offer = null; installed.set(true); });

/** Opens the browser's install dialog; where the browser has none, returns the steps to do it by hand. */
export async function installApp(): Promise<string> {
  if (offer) {
    const event = offer;
    offer = null;                       // the browser lets an offer be used once
    await event.prompt();
    await event.userChoice;
    return '';
  }
  if (!isSecureContext) return 'Installing needs the https:// address of this app.';
  const ua = navigator.userAgent;
  if (/iPhone|iPad|iPod/.test(ua) || (/Mac/.test(ua) && navigator.maxTouchPoints > 1)) return 'Tap Share, then “Add to Home Screen”.';
  if (/Android/.test(ua)) return 'Open the browser menu, then tap “Install app” or “Add to Home screen”.';
  return 'Use the install icon in the address bar, or the browser menu → Install app. It may already be installed.';
}
