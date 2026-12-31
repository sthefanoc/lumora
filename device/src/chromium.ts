import { PORT } from './paths.ts';

/**
 * The browser binary itself. The wrapper in /usr/bin adds flags for desktops,
 * such as remote extensions, and can open dialogs. Navigation and developer
 * tools are blocked by policy in image/files.
 */
export const chromiumCommand = [
  '/usr/lib/chromium/chromium',
  '--kiosk',
  '--ozone-platform=wayland',
  '--use-angle=gles',
  '--enable-gpu-rasterization',
  '--no-first-run',
  '--no-default-browser-check',
  '--noerrdialogs',
  '--hide-crash-restore-bubble',
  '--password-store=basic',
  '--disable-background-networking',
  '--disable-component-update',
  '--disable-breakpad',
  '--disable-extensions',
  '--disable-pings',
  '--disable-sync',
  '--disable-features=Translate,MediaRouter',
  // The profile is in memory and the agent forbids caching.
  '--disk-cache-size=1',
  `http://127.0.0.1:${PORT}/`,
];
