/** Places on the device. The units in image/files use the same ones. */
export const paths = {
  release: '/opt/lumora/release.json',
  renderer: '/opt/lumora/renderer',
  slate: '/opt/lumora/kiosk/slate.png',
  /** Written by the operator on the boot partition. */
  device: '/boot/firmware/lumora/device.json',
  agentConfig: '/etc/lumora/agent.json',
  kioskConfig: '/etc/lumora/kiosk.json',
  data: '/var/lib/lumora',
  status: '/run/lumora/status.json',
  alert: '/var/lib/lumora-kiosk/alert.json',
  profile: '/run/lumora-kiosk/profile',
} as const;

export const PORT = 8080;
