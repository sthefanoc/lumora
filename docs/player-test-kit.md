# Player test kit

The kit has two parts. The [simulation](#simulation-on-linux) runs T01–T03 on Linux with the agent, supervisor and renderer. The [procedures](#runs-on-the-raspberry-pi) are for the Raspberry Pi. Both use the same synthetic schedules. Simulated results never close a case of the [test sheet](testing.md) or an entry of the [evidence register](external-evidence.md).

## Simulation on Linux

```sh
pnpm --filter @lumora/player-tests exec playwright install --with-deps chromium
pnpm simulate:player
```

It takes about ten minutes and is not part of `pnpm check`. `-g pt-BR` after the command selects one language. Results are written to `tests/player/test-results/simulated-*.json`.

| Case | In each of the four languages |
| --- | --- |
| T01 | Ten starts with a valid RTC show content. Ten without show only the slate. |
| T02 | 72 hours are skipped in steps, with two overlapping priority notices, a clip that ends, an RTC that drifts and three power cuts. The lease then ends in real time. |
| T02 expiry | Ten notices end in real time, five of them while the agent is suspended |
| T03 | The import is killed during download, rename and commit, and every restart must show a complete set. Then a corrupt file, a full disk, a clip that cannot be decoded and a damaged stored file follow. |
| T03 supervisor | The page crashes, the page hangs and the agent dies. The third failure enters the fallback. |

**Real parts** — Agent, SQLite database, media cache, supervisor with its production limits, built renderer and Chromium.

**Simulated parts** — The clocks, which can skip hours, and the free disk space. A boot is a new start of the processes with a new boot ID, and a power cut is SIGKILL. The kit uses a fixed binding without a service, so every run is offline. Chromium runs without a display, compositor or video hardware.

## Runs on the Raspberry Pi

Use the [lab inventory](field/lab-inventory.md) and a device set up as in the [operator guide](player-operations.md#set-up-a-device), with a login. Do every run in `pt-BR`, `en`, `es` and `fr`. Several identical devices can share the languages of T02.

### Prepare

1. On a computer with the repository, make a lab key. Build an image that pins it. Use this image only in the lab.

   ```sh
   pnpm --filter @lumora/player-tests kit keys --out ~/lumora-lab
   pnpm --filter @lumora/device build:image --keys ~/lumora-lab/lab-keys.json --output ~/lumora-lab/image
   ```

2. Set the binding in `device.json` to `ba1f68be-516c-4b9f-9de5-e6e52cc646e2`, which all kit schedules use.
3. Make schedules directly before each run, because their 96-hour lease starts at once. The computer needs the right time.

   ```sh
   pnpm --filter @lumora/player-tests kit t01 --key ~/lumora-lab/lab-private.pem --locale pt-BR --out ~/lumora-lab/t01-pt-BR
   ```

   The command prints the end of the lease, or of the notice for `expiry`. The cases are `t01`, `t02`, `t03`, `expiry`, `decode` and `quotes`.

4. On a fresh lab device, create a dedicated directory for synthetic schedules with `sudo install -d -o "$USER" -g lumora-agent -m 2750 /srv/lumora-kit`. The setgid bit makes new files inherit the agent group. With `scp`, copy only the generated case directory there, for example as `/srv/lumora-kit/t01`. Never copy the private key or change permissions on the operator’s home. After each copy run `sudo chmod -R g+rX,o-rwx /srv/lumora-kit` on the device. Import with `sudo lumora-import /srv/lumora-kit/t01/schedule`. Replace `t01` with `t02`, `expiry`, `decode` or `quotes` as needed. For `t03` use its named subdirectories instead of `schedule`.
5. Prepare the [serial console](player-operations.md#log-in-without-a-network). The runs without a network need it for every command.
6. Start a [result sheet](#result-sheet).

### Check the hardware (E-M1-01)

| Check | Procedure | Pass condition |
| --- | --- | --- |
| Rotation | Look at the slate after a start | Upright, fills the screen, no cursor, no border |
| Monitor | Start the player with the monitor off, then switch it on. Later interrupt the power of the monitor alone. | The picture appears each time without a restart of the player |
| Blanking | Leave a schedule on screen for one hour | The screen never turns off |
| Clock and storage | `sudo lumora-health` 15 minutes after a start with a network, and again after ten minutes without power | `no faults` both times |
| Watchdog | `sudo sh -c 'sync; echo c > /proc/sysrq-trigger'` stops the kernel | The device restarts by itself and shows content. Record the seconds. |
| Decoding | Import `decode` with a synthetic 1080 × 1920 clip at 30 frames per second (command below). While it plays run `vcgencmd measure_clock h264`. | The clock is above 0, so the video hardware works. The clip looks smooth in a recording at 60 frames per second or more. |
| Heat | Let `decode` play for 60 minutes in the closed enclosure and record the values each minute (command below) | `throttled=0x0` in every line. Record the highest temperature and the room temperature. |
| CPU with the most quotes | Import `t01`, wait two minutes and run `sudo lumora-measure-cpu`, which takes five minutes. Then make and import `quotes`, wait two minutes and run it again. | All 18 quotes appear in turn, and the report contains no `no-progress`. Record both results. No limit exists yet: the figures decide whether the pages must be calculated less often. |

`quotes` has six exchange rates, six shares and six indices with invented values, the most that one feed of each kind can hold. They disappear 30 minutes after the schedule was made, so make it directly before the import. `lumora-measure-cpu` prints the use of the kiosk and of the agent in percent of one core. The Raspberry Pi 4 has four.

```sh
# On the computer
ffmpeg -f lavfi -i "testsrc2=size=1080x1920:rate=30:duration=30" -c:v libx264 \
  -preset slow -b:v 8M -pix_fmt yuv420p -an -movflags +faststart decode.mp4
pnpm --filter @lumora/player-tests kit decode --clip "$PWD/decode.mp4" --seconds 30 \
  --key ~/lumora-lab/lab-private.pem --locale en --out ~/lumora-lab/decode
# On the device
for i in $(seq 60); do date -u +%T; vcgencmd measure_temp; vcgencmd get_throttled; \
  vcgencmd measure_clock h264; uptime; sleep 60; done | tee ~/heat.txt
```

### T01: cold boots (E-M1-02)

1. Import `t01`. Disconnect the network cable and disable Wi-Fi.
2. Ten times: switch the outlet off for 30 seconds, switch it on and start a stopwatch. Record the seconds until the notice is on screen. The pass limit is 60 seconds. After each start run `sudo lumora-report` on the serial console and count the lines with `no-progress`. **One such line fails the run, even below 60 seconds**, because it means that [Chromium had to be started again](player-operations.md#evidence-so-far).
3. Switch off and remove the RTC battery for ten minutes. Leave the RTC connected.
4. Ten times: switch on and watch for three minutes. Only the neutral slate may appear, and no white page. The report shows a failed read of the RTC and no synchronization.
5. Once more with the RTC module removed. The same must happen.
6. Count the lines with `no-progress` in these starts too. One fails the run.
7. Put battery and module back and connect the network until the content returns.

### T02: 72 hours (E-M1-03)

**Clock limits** — The offset between the device and true time is at most **1 second at the start** and at most **30 seconds after 72 hours**. 30 seconds in 72 hours is a drift of about 116 ppm, while a few tens are normal for this hardware. It is also a quarter of the 120 seconds that [decision 0004](decisions/0004-clock-trust-and-time-zones.md) allows before time is no longer trusted. A run above a limit fails, even if playback was right, because the clock hardware is faulty.

1. With the network connected, run `timedatectl timesync-status`. `Offset` is the offset at the start. Record it with the time.
2. Make and import `t02`, then disconnect the network. Record the end of the lease.
3. Observe these times after the start of the lease:

   | Time | Screen |
   | --- | --- |
   | 2 h 00 min | Priority notice "1" |
   | 2 h 05 min | Priority notice "2", published later |
   | 2 h 15 min | Priority notice "1" again |
   | 2 h 20 min | Normal notice, clip and still |
   | 3 h 00 min 30 s | The clip disappears and never returns. The still continues. |

   A camera with a visible clock can observe for you.

4. Switch the outlet off and on at least three times, on different days. Content must return each time without a network.
5. After 72 hours record a photograph that shows the notice, then `sudo lumora-report`. Its health section must show no faults.
6. Measure the offset at the end. Connect the network and run `timedatectl timesync-status` as soon as `Packet count` is 1. `Offset` is the offset before the correction. Disconnect the network again.
7. Advance the clock to five minutes before the end of the lease. This is the only change of the clock that the case allows. The date is an example: write the printed end minus five minutes. `End` is in UTC, and `TZ=UTC` makes `hwclock` read it as UTC. The second command must print this time with `+00:00`.

   ```sh
   sudo env TZ=UTC hwclock --set --utc --noadjfile --date '2027-05-05 13:25:30'
   sudo env TZ=UTC hwclock --show --utc
   sudo reboot
   ```

8. Measure the end of the lease as below, with its printed time. The slate must appear and stay.

### Expiry within one second (T02)

The limit is one second from the end of the content on the clock of the device to the changed picture. It includes the 500 ms that the renderer waits for a new state.

1. Import `expiry`, which has one notice and ends after ten minutes by default. The command on the computer prints the end.
2. On the device run `sudo lumora-measure-expiry <end>`. It takes pictures of the compositor's output and reports the interval in which the picture changed. The later limit counts, so `passed` means at most 1000 ms.
3. Repeat with new schedules: five times as above and five times with `--freeze`, which suspends the agent shortly before the end. This is the slowest case, because only the renderer acts.
4. Record once with a camera at 60 frames per second or more, with the clock of a synchronized phone in the picture. The delay of the panel is not part of the software measurement.

### T03: interrupted and invalid updates (E-M1-04)

Use the lab spare. Import `t03/base`. Its notice has no "+" at the end of the title. Every replacement has one.

1. Four times for each stage `download`, `rename` and `commit`, each time with the next `staged` directory:

   ```sh
   sudo runuser -u lumora-agent -- /opt/lumora/bin/node /srv/lumora-kit/t03/interrupt.mjs download /srv/lumora-kit/t03/staged-001
   ```

   Cut the power at the outlet when the message asks for it. Start again. The notice without "+" must be on screen with the still, never the slate. Record the files in staging from the report.

2. Five times start `for d in /srv/lumora-kit/t03/rapid-*; do sudo lumora-import "$d"; done` and cut the power at any moment. Either notice is right, a slate is not. Commits take milliseconds, so this is the way to hit one. Import later directories in the next round.
3. Import `corrupt`. The answer is `rejected`, and the screen does not change.
4. Fill the disk, import `full-disk` and free the disk:

   ```sh
   sudo fallocate -l $(($(df --output=avail -B1 / | tail -1) - 200000000)) /var/fill
   sudo lumora-import /srv/lumora-kit/t03/full-disk; sudo rm /var/fill
   ```

   The answer is `insufficient-storage`, and the screen does not change.

5. Import `undecodable`. The report shows `media-failed`. Branding or the still is on screen and never an error.
6. Test the supervisor. Start with `sudo pkill -KILL -f -- --type=renderer`. The slate and then the content return. Then run `sudo pkill -STOP -f -- --type=renderer` and wait 30 seconds, twice. After the third failure the slate stays, the report shows the alert `renderer-fallback`, and the device does not restart. Content returns after ten minutes.

## Result sheet

Copy this for each device and language. Keep serial numbers and names in controlled storage. Leave a field empty when nothing was measured.

| Field | Value |
| --- | --- |
| Evidence level | Hardware |
| Image file and SHA-256 | |
| Device, monitor and RTC | |
| Language, binding and generation | |
| Network | Disconnected from … to … |
| Tester and date | |

| Check | Runs | Expected | Observed | Pass? |
| --- | --- | --- | --- | --- |
| Rotation, monitor, blanking | 1 each | As above | | |
| Clock and storage health | 2 | `no faults` | | |
| Watchdog restart | 1 | Restarts by itself | … s | |
| Video hardware clock | 1 | Above 0 | | |
| Highest temperature and room temperature, 60 min | 1 | `throttled=0x0` | … °C, … °C | |
| CPU of the kiosk and agent, `t01` | 1 | Recorded | … %, … % | |
| CPU of the kiosk and agent, `quotes` | 1 | Recorded, no `no-progress` | … %, … % | |
| T01 with a valid clock, seconds of each start | 10 | At most 60 s each | …, …, …, …, …, …, …, …, …, … | |
| T01 with a valid clock, `no-progress` lines | 10 | 0 | … | |
| T01 with untrusted time | 10 + 1 | Slate only | | |
| T01 with untrusted time, `no-progress` lines | 10 + 1 | 0 | … | |
| T02 offset at the start | 1 | At most 1 s | … s | |
| T02 offset after 72 h | 1 | At most 30 s | … s | |
| T02 priorities and clip | 1 | Times in the table | | |
| T02 restarts while offline | 3 or more | Content returns | | |
| T02 end of the lease | 1 | At most 1000 ms, slate | … ms | |
| Expiry, agent running | 5 | At most 1000 ms | … ms to … ms | |
| Expiry, agent suspended | 5 | At most 1000 ms | … ms to … ms | |
| T03 staged cuts | 12 | Complete previous set | | |
| T03 cuts at any moment | 5 | Complete set | | |
| T03 corrupt, full disk, undecodable | 1 each | As above | | |
| T03 supervisor | 1 | Alert and no restart | | |

Attach the redacted output of `sudo lumora-report` for each case and list every deviation.
