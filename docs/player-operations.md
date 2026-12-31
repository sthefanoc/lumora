# Player operator guide

This guide covers the image of the player, the setup of one device and the behavior of its supervisor. The [test kit](player-test-kit.md) covers T01–T03. No step has been confirmed on a Raspberry Pi yet. [Evidence so far](#evidence-so-far) lists what ran and where.

## Build the image

The build needs Linux with Node.js and pnpm as in [the development guide](development.md), and `curl`, `xz`, `sfdisk`, `e2fsprogs`, `mtools` and `dpkg-deb`. It needs 25 GB of free space, and no root, mount or container.

```sh
pnpm install --frozen-lockfile
pnpm --filter @lumora/device build:image --keys /path/to/keys.json --output /path/to/output
```

- **Keys** — `keys.json` is an array of the public keys that the agent pins, as `kid`, `kty`, `crv` and `x`. The repository has no key for a release. The build refuses a private key and the key of the contract fixtures.
- **Inputs** — `device/image/manifest.json` pins the URL, version and SHA-256 of Raspberry Pi OS, Node.js, Chromium and the fonts. The build stops at a wrong checksum. Raspberry Pi OS no longer contains Chromium, so its packages are separate inputs. The archive of Raspberry Pi removes old packages after some months. Keep the cache directory (`--cache`, by default `device/dist/cache`) with every release.
- **Output** — `lumora-player-<commit>.img` and a JSON file with its SHA-256, all versions, the pinned keys and the versions of the build tools. The same commit, keys and tools give the same bytes. The build time is the time of the commit. A build from changed files has `-dirty` in its name and must not leave the lab.

The build also stops if a program is missing that this guide, the [test kit](player-test-kit.md), our scripts or our services call, or a package that an added package depends on. It reads the commands from these files, so write device commands in the guides as shell blocks or with `sudo`.

The build stops if the image has a machine ID, an SSH host key, a password, an authorized key, a saved network or the configuration or data of a player.

To update an input, change its version, URL and checksum together, compare the checksum with the one that the publisher signs, build twice and repeat the hardware checks.

### Changes to Raspberry Pi OS

| Area | Setting |
| --- | --- |
| Accounts | `lumora-agent` runs the agent and `lumora-kiosk` the screen. Neither has a password, a shell or `sudo`. The setup wizard and its account rights are removed. |
| Screen | The kiosk session starts by itself on the first terminal, without a desktop. HDMI 0 stays active at 1920 × 1080 when the monitor is off or starts later. The kernel never blanks it, and no program that could is started. |
| Clock | An overlay loads the DS3231 clock. The system clock is set from it before the agent starts, unless the network has already set the time. `systemd-timesyncd` is the only time service, because the agent reads [its evidence](player-agent.md#time). |
| Time zone | UTC for operators and logs. The schedule brings the zone of the venue. |
| Serial console | A login on the serial pins, for work [without a network](#log-in-without-a-network) |
| Logs | The journal is on disk, at most 200 MB and 30 days |
| Watchdog | The hardware watchdog restarts a device whose kernel or systemd hangs for 30 seconds |
| Fonts | Noto Sans for most scripts, for Chinese, Japanese and Korean, and for emoji. The template brings its own font for the four languages. |
| Removed work | Package updates, printing, discovery, Bluetooth and cloud-init are off. Updates come as new images. |

## Set up a device

1. Compare the SHA-256 of the image with the build record. Write it to the storage card with Raspberry Pi Imager, without its customization step, which the image ignores.
2. Fit the RTC to the I2C pins. Connect the monitor to HDMI 0, the port beside the power connector.
3. On the boot partition create `lumora/device.json`:

   ```json
   { "bindingId": "ba1f68be-516c-4b9f-9de5-e6e52cc646e2", "rotation": 90 }
   ```

   For a managed screen replace the fixed binding above with this device configuration, using the real service origin and audience:

   ```json
   { "service": { "url": "https://api.example.org", "audience": "lumora" }, "rotation": 90 }
   ```

   `rotation` is 90 or 270, depending on the side to which the monitor is turned. It is the only choice about the screen. An invalid file changes nothing and is logged as `not-provisioned`.

4. For access, add the files `ssh` (empty) and `userconf.txt` (`name:password-hash` from `openssl passwd -6`) to the boot partition, as Raspberry Pi documents. Without them nobody can log in, because the image has no default password. Choose a new password for each device. Do this in the lab only: a venue network must not reach the device.
5. Start the device with a network that offers time. The neutral slate appears in four languages. Wait 15 minutes, so that the kernel copies the network time to the RTC. Then run `sudo lumora-health`. It must print `no faults`.
6. For a managed screen run `sudo lumora-pair "$CODE"` on the trusted device with a fresh code from the administrator. Follow the [fingerprint and confirmation procedure](player-agent.md#connected-mode). Check `sudo lumora-pair` for the current binding and verify the first activation. For a standalone screen copy a schedule to the device and activate it. This first import provisions the player:

   ```sh
   sudo lumora-import /boot/firmware/lumora/schedule
   ```

   The directory holds `schedule.jws` and `media/`. The answer `activated` appears in the output and the content on screen a second later. `clock-untrusted` means that neither the network nor the RTC gave a trusted time.

7. Record the build, the binding and the output of `sudo lumora-report`.

A wired network needs no setup. For Wi-Fi use `sudo nmcli device wifi connect <name> --ask`.

To give a device a new binding, or after lab schedules, stop `lumora-agent`, delete the content of `/var/lib/lumora` and start again at step 3. **This also deletes playback records that were not sent, and nothing can restore them.** Before replacing a managed screen, wait for zero queued events and revoke its old binding. Allow the connected agent to remove its data automatically. For a device from a venue, first copy the directory to controlled storage. Lab schedules have very high generations, so the player would refuse real ones.

## Log in without a network

T01 to T03 need a disconnected player, so SSH does not work. Use the serial console:

1. The account from `userconf.txt` must exist. Create it before the run, because it is made at a start.
2. Connect a USB serial adapter **with 3.3 V levels**, while the power is off: its ground to pin 6, its receiver to pin 8 and its transmitter to pin 10. Do not connect its power pin. The RTC uses pins 1 to 9 on the other row, so both fit.
3. On the laptop open the port with 115200 baud, for example `screen /dev/ttyUSB0 115200`. Press Enter and log in.

The console carries no network and does not touch the screen. A keyboard at the player is no replacement: switching to another terminal hides the kiosk, Chromium then draws nothing, and the supervisor restarts it after 30 seconds. Do not use it during a run. The serial login has not been tried on a Raspberry Pi yet.

## What the services do

| Unit | Work |
| --- | --- |
| `lumora-clock` | Sets the system clock from the RTC once per boot |
| `lumora-provision` | Combines the release with `device.json` into `/etc/lumora` |
| `lumora-agent` | Runs the [agent](player-agent.md) and writes `/run/lumora/status.json` every second. systemd restarts it when it ends, or when it does not respond for 30 seconds. It is ready without a network. |
| `lumora-kiosk` | Runs the compositor `labwc` and in it the supervisor, which starts Chromium. It starts after the agent, but also when the agent failed. |

The neutral slate is also the picture behind Chromium. It is on screen before the browser has started, between two starts and during the fallback.

The supervisor acts on these failures:

| Failure | Detected when | Action |
| --- | --- | --- |
| `no-progress` | The page has drawn no frame for 30 seconds | Restart Chromium |
| `page-lost` | The page closed its connection and opened none for 1.5 seconds, for example after a crash | Restart Chromium |
| `browser-exited` | Chromium ended | Restart Chromium |
| `agent-stopped` | The agent ended or stopped responding | Keep a loaded page, which shows its slate and connects again |

The third failure in five minutes enters the **fallback**. The supervisor ends Chromium, shows the slate and records the alert `renderer-fallback`. After ten minutes it tries once more. Another failure within five minutes returns to the fallback at once. No rule restarts the device, so there is no reboot loop. If no agent runs for 60 seconds, the alert is `agent-unavailable`.

An alert is in `/var/lib/lumora-kiosk/alert.json` and in the journal. It disappears after five minutes without a failure, also when it is from before a restart of the device. Nothing sends it yet: the alerts of task M2-07 will.

A crashed page can show an error of Chromium for up to two seconds before the slate replaces it. Chromium has no setting that prevents this.

### Protection

- Both services run without capabilities, cannot gain privileges, see a read-only system and can write only to their own directories.
- The kiosk can connect to loopback addresses only. Chromium still tries to reach servers of Google, and this limit stops it. The limit is on the slice of the user and not on the unit, because the login moves the processes to a session. When the compositor ends, the whole session ends with it.
- The agent may connect to any address, because those of the service and its storage can change. The only port that it can open is 8080 on the device itself. These rules of its unit have not run on a Raspberry Pi yet.
- A Chromium policy allows only the address of the agent and blocks developer tools, downloads, extensions and pop-ups. No keyboard shortcut of the compositor exists. Someone with a keyboard still reaches a login prompt on another terminal.
- Anyone who can remove the storage card can read and change everything on it. The enclosure protects the device, not this image.

## Check the clock and the storage

`sudo lumora-health` takes three seconds. It prints `no faults`, or one line for each fault, and then ends with 1. `lumora-report` contains the same lines. Nothing sends them yet.

| Fault | Meaning | Action |
| --- | --- | --- |
| `rtc-missing` | No hardware clock was found | Check the module and its pins |
| `rtc-invalid` | The clock lost its power or cannot be read | Replace the battery, then start once with a network |
| `rtc-stopped` | The clock does not advance | Replace the module |
| `rtc-offset` | The clock differs from the system clock by more than 2 seconds | Connect the network, wait 15 minutes and check again. If it returns, replace the module. |
| `storage-read-only` | The storage card refuses writes | Replace the card with a new image |
| `storage-errors` | The file system has recorded errors | Replace the card soon |

Run it at the installation, at each visit and after each unexplained restart. Without a network, compare the time also with a phone, because the system clock was set from the same hardware clock. A read-only disk together with a wrong hardware clock can lose playback records [without a trace](player-agent.md#playback-events), so treat reports from that period as incomplete.

## Diagnosis

`sudo lumora-report` prints the build, the clocks, the temperature, the state of the services, an alert and the last events. It contains no notice text or key.

| Screen | Look for |
| --- | --- |
| Slate, `not-provisioned` or no `agent.json` | `device.json` on the boot partition |
| Slate, `untrusted-time` cases | `rtc:` and `synchronized:` in the report. A replaced battery needs one start with a network. |
| Slate, `storage-damaged` or `history-lost` | [Storage failures](player-agent.md#storage-failures). Provision the device again. |
| Slate, `renderer-fallback` | The failures in the alert, then temperature and memory |
| Black | Monitor input, cable, HDMI port, then `systemctl status lumora-kiosk` |

## Evidence so far

None of this is hardware evidence. The [test kit](player-test-kit.md) lists what a Raspberry Pi must show.

| Part | How it was tested |
| --- | --- |
| Image build | Run on Linux. Repeated builds of one commit gave the same bytes. |
| Boot and services | The image started in QEMU 8.2 as a **Raspberry Pi 3**, because QEMU of that version has no Raspberry Pi 4. The kernel, systemd, the provisioning, the agent with `READY` and watchdog messages, the import and the time synchronization of the image ran. |
| Kiosk | In the same emulation, without video hardware (`headless` output, software rendering). The compositor, rotation, slate and Chromium with its policy ran. A signed schedule in French appeared at 1080 × 1920 in portrait. |
| Protection | In the emulation Chromium reached the agent and no other address. No process was left after the compositor was killed. |
| Supervisor | In the emulation a killed page was detected and Chromium was restarted, and repeated failures led to the slate and the alert. The emulation is too slow for the times to mean anything. The [simulation](player-test-kit.md#simulation-on-linux) measures them on Linux. |
| Checked only as files | `config.txt`, the HDMI mode, the RTC overlay and the hardware watchdog, which the emulation cannot run |

**First start of Chromium** — In three cold starts under emulation Chromium showed a white page and never opened the agent. In each the log says that its network service had been terminated during the start. Of five later starts, with the files in memory, three opened the agent and two were ended by the limit of 30 seconds before they did. The cause is probably the time limit of Chromium for a very slow start, but this is not proven. A reviewer got the same result on Linux by ending the network service during the first start. It is an open item of [E-M1-02](external-evidence.md#white-page-at-a-cold-start). In normal operation the supervisor restarts Chromium after 30 seconds without a frame. T01 on the Raspberry Pi must show that a cold start needs no restart: `lumora-report` must contain no `no-progress`.
