/** Changes to the files of Raspberry Pi OS. New files are in `files`. */

export interface Account {
  name: string;
  id: number;
}

/** Fixed IDs keep the image reproducible. Neither account can log in. */
export const accounts: Account[] = [
  { name: 'lumora-agent', id: 900 },
  { name: 'lumora-kiosk', id: 901 },
];

export const enabledUnits: Record<string, string> = {
  'lumora-agent.service': 'multi-user.target',
  'lumora-kiosk.service': 'graphical.target',
};

/**
 * Desktop, printing, discovery and update services. A player needs none, and
 * package updates would leave the pinned versions.
 */
export const maskedUnits = [
  'NetworkManager-wait-online.service',
  'accounts-daemon.service',
  'apt-daily-upgrade.timer',
  'apt-daily.timer',
  'avahi-daemon.service',
  'avahi-daemon.socket',
  'bluetooth.service',
  'colord.service',
  'cups-browsed.service',
  'cups.path',
  'cups.service',
  'cups.socket',
  'glamor-test.service',
  'lightdm.service',
  'man-db.timer',
  'nfs-blkmap.service',
  'packagekit.service',
  'rp1-test.service',
  'rpcbind.service',
  'rpcbind.socket',
  'rpi-eeprom-update.service',
  'udisks2.service',
  'wayvnc.service',
];

/** Logins of the first-boot wizard of the desktop. */
export const removedFiles = [
  '/etc/sudoers.d/010_wiz-nopasswd',
  '/etc/systemd/system/getty@tty1.service.d/autologin.conf',
];

export const firmwareSettings = `
# Lumora player
[all]
# Battery-backed clock on the I2C pins. Set by the operator guide.
dtoverlay=i2c-rtc,ds3231
# Without Bluetooth the serial pins have a steady clock. They offer a login
# to an operator while the network is disconnected.
dtoverlay=disable-bt
dtparam=watchdog=on
dtparam=audio=off
disable_splash=1
`;

/**
 * Kernel options that Lumora adds. The picture stays on HDMI 0 when the
 * monitor starts later than the player or loses power.
 */
export const kernelOptions = [
  'video=HDMI-A-1:1920x1080@60D',
  'consoleblank=0',
  'vt.global_cursor_default=0',
  'logo.nologo',
  'loglevel=3',
];

/** `splash` would hold the screen until the desktop starts. */
export function kernelCommandLine(original: string): string {
  const kept = original
    .trim()
    .split(/\s+/)
    .filter((option) => option !== 'splash' && !option.startsWith('plymouth.'));
  return `${[...kept, ...kernelOptions].join(' ')}\n`;
}

/** Adds the accounts to the content of the four account files. */
export function addAccounts(files: {
  passwd: string;
  group: string;
  shadow: string;
  gshadow: string;
}): typeof files {
  const ids = new Set(
    `${files.passwd}${files.group}`
      .split('\n')
      .map((line) => Number(line.split(':')[2])),
  );
  const added = { ...files };
  for (const { name, id } of accounts) {
    if (ids.has(id)) throw new Error(`ID ${id} is in use`);
    added.passwd += `${name}:x:${id}:${id}:${name}:/nonexistent:/usr/sbin/nologin\n`;
    added.group += `${name}:x:${id}:\n`;
    // `!*` is no password that anyone can enter.
    added.shadow += `${name}:!*:20454::::::\n`;
    added.gshadow += `${name}:!*::\n`;
  }
  return added;
}
