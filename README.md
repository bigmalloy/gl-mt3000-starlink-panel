# starlink-panel — GL.iNet 4.x (MT-3000 / MT-5000)

Starlink dish telemetry dashboard for **GL.iNet 4.x stock firmware**
(including GL.iNet Beryl AX / MT-3000 and Brume 3 / MT-5000). Adds a
**Starlink** entry under the Network tab in the GL.iNet web interface.

Designed for compatible `aarch64` GL.iNet routers running stock GL.iNet 4.x
with Starlink Mini or Gen3.

This fork follows the GL.iNet theme system instead of embedding light-theme
colors. The cards, typography, dividers, alerts, and status badges use the
router's CSS variables, so they remain consistent in light and dark modes.

![screenshot](docs/screenshot.png)

---

## Features

- **Connection status** — satellite link, service restrictions and RF readiness with separate status and traffic timestamps
- **Performance** — download/upload throughput, latency, drop rate, uptime, Ethernet speed
- **Signal & Obstruction** — signal quality when available, signal above noise floor, map validity, obstruction percentage, GPS, download and upload restrictions, disablement reason
- **Antenna Alignment** — tilt angle, boresight elevation/azimuth, desired elevation/azimuth, attitude uncertainty, attitude state (filter convergence)
- **Device Info** — hardware version, software version, country code, boot count, snow melt mode
- **Recent events** — up to 12 entries from the dish event log, with a fallback for older firmware
- **Ready States** — RF, L1/L2, xPHY, SCP, AAP ready flags
- **Reboot Dish** button with confirmation dialog
- **Interactive 3D obstruction dome** — dish samples projected onto a rotatable,
  tiltable hemisphere with zoom, signal/binary modes, and azimuth/elevation
  inspection
- **Antenna alignment view** — projected dish and target outline, angular error and adjustment directions when the attitude estimate has converged
- **Dish-owned history graphs** — the dish's existing latency, loss, throughput,
  and power ring buffer; no router-side history database is required

### Mini telemetry

The GL.iNet panel reads signal quality and alert flags independently. The dish
can report good signal quality while also reporting a weaker signal than it
predicts for its location. Heating, power saving and map resets are informational.
A valid map is labeled when the dish confirms validity. Missing fields do not
count as a confirmed valid map.

The dome marks estimated obstructions where a signal value below 0.8 has a
neighbour below the same threshold. The dish supplies the obstruction
percentage and current status independently. The map count includes all
mapped points, even when the renderer draws a subset.

**Live performance** shows the available history window. The header and
chart captions use the newest individual sample. Hover or drag to inspect
individual seconds. Charts display up to 150 groups, averaging throughput,
latency and power for each group. Scales include raw peaks. Packet loss uses
the highest value in each group on a fixed 0–100% scale. Amber indicates
partial loss and red indicates complete loss.

- Transfer totals sum one-second bit rates and convert to decimal bytes.
- Starlink latency measures the round trip to the Starlink point of presence.
  Full loss leaves a gap. The mean (dashed line), median and P95 weight
  samples by the fraction of pings answered. Technical details show the
  population standard deviation for loss-free samples and the mean latency
  by combined traffic rate for groups with at least ten loss-free samples.
  These groups start below 0.5 Mbps and double in width from 0.5–1 Mbps.
- Complete loss counts consecutive seconds of 100% loss. Gaps break a run.
- Energy sums one-second power samples, excluding gaps. Power uses
  `power_consumption_w` with `power_in` as the fallback. After 60 valid
  samples the daily projection assumes the same average power for 24 hours.

**Recent events** uses the dish event log in browser local time. Its outage
total covers only the listed records and can extend beyond the graph window.
If the log is empty or unavailable, the panel uses legacy outages without
dates because their timestamp epoch varies. The separate LuCI view shows
the current outage without an inferred start time. **Technical details**
also includes update and restart information and available battery or USB-C
readings.

The helper compiles the four supported requests from `rust-src/dish.proto`.
The field tags were checked against the Mini's live gRPC descriptors on
firmware `2026.12.09.mr93135.1`. The schema includes older alert flags for
compatibility. A firmware upgrade that adds fields may require a schema
update. No reflection client runs on the router.

### Refresh rates

One history request supplies all four graphs and the newest download, upload,
latency and packet loss readings in the header. A missing series falls back
to status when possible. A lost ping shows a dash. Alignment comes with status.

| Local dish request | Normal | Live alignment |
|---|---:|---:|
| History and graph readings | 5 s | 5 s |
| Status, alerts and alignment | 30 s | 2 s |
| Obstruction map | 5 min | 30 s |

Turn on **Live alignment** in the antenna card when moving the dish. It turns
off after five minutes, on a failed status check or when the tab is hidden.
Normal operation uses 71 requests in five minutes per visible dashboard.
Live alignment uses approximately 44 requests per minute. Reboots, map changes,
manual retries and request failures can change these counts. The full history
response is larger than the status response, so refreshing charts faster can
increase local network traffic even with fewer RPCs. No cloud API is used.

### Power loss and recovery

The dashboard first checks the local dish with the normal status request.
A history failure prompts a status check unless the same cycle already
checked status. A decrease in the history sample counter also prompts a
status check to detect restarts. No extra periodic heartbeat is needed.

One failed status request shows **Reconnecting**. Two consecutive failures
show **Dish unreachable**. This can mean power loss or a problem reaching
the local dish API. A reachable dish can still report a satellite outage.
The dashboard dims cached readings, pauses history and map requests, and
replaces the reboot action with **Retry now**. While the tab is visible,
status checks start about 10 seconds apart. Hidden tabs pause polling.

When the dish responds again, the dashboard immediately requests history
and the map. A decrease in reported uptime also triggers this refresh and
displays a restart notice. The displayed time is when the dashboard detected
the restart. A reboot can clear the dish's own history. Cached readings last
only while the dashboard stays open. Independent history failures back off
up to two minutes. Map errors back off up to ten minutes.

Hover over or touch a graph to inspect the raw samples. The graph displays the
available time span. For longer histories, the line uses bucket averages for
throughput, latency and power, and the peak for packet loss. The latest value
comes from the newest raw sample.

The dome shows geographic bearings only for Earth-referenced maps. Red dots
are a visual estimate based on adjacent low-signal samples. The displayed
obstruction percentage comes directly from the dish. The alignment graphic
uses boresight and target angles. Its rotation and elevation deltas are
geometric differences, independent of any Starlink service tolerance.

---

## Requirements

| Requirement | Notes |
|-------------|-------|
| Router | GL.iNet Beryl AX (MT-3000) or compatible GL.iNet 4.x device |
| Firmware | GL.iNet 4.x stock firmware (tested on 4.9.0) |
| Architecture | `aarch64_cortex-a53` — the IPK includes the static ARM64 helper |
| Package manager | `opkg` (built into GL.iNet firmware) |

---

## Installation

### Step 1 — Download the IPK

Use the `aarch64_cortex-a53` IPK from `output/` or a matching [release](../../releases/latest). Check the supported architectures with `opkg print-architecture` on the router.

### Step 2 — Install via GL.iNet web interface

1. Open the GL.iNet web interface (http://192.168.1.1)
2. Go to **System → Advanced Settings** to open LuCI
3. In LuCI go to **System → Software**
4. Click **Upload Package...**, select the `.ipk` file, click **Upload**

**Or install via SSH:**
```sh
scp -O output/luci-app-starlink-panel_2.2.0-3_aarch64_cortex-a53.ipk root@192.168.1.1:/tmp/
ssh root@192.168.1.1 'opkg install /tmp/luci-app-starlink-panel_2.2.0-3_aarch64_cortex-a53.ipk'
```

### Step 3 — Navigate to the dashboard

Go to **Network → Starlink** in the GL.iNet web interface.

The package owns `/usr/bin/starlink-dish`. Installation needs no helper
download and leaves existing `grpcurl` installations alone. The router must
have a route to the dish at `192.168.100.1:9200`.

## How it works

The GL.iNet Vue component calls the native Lua module at
`/usr/lib/oui-httpd/rpc/starlink`. Each request starts the bundled Rust
client. The status deadline is three seconds. History, map and reboot each
have a five-second deadline. History samples are returned oldest first.
The client reads the generated disablement enum. Code 1 means OKAY.
Following [starlink-grpc-tools](https://github.com/sparky8512/starlink-grpc-tools/blob/main/starlink_grpc.py),
the satellite link state comes from the current outage, with NO_SCHEDULE
displayed as Searching. With no outage the link is considered connected.
A connected link can still have a service restriction. RF readiness and
service eligibility appear under Technical details, and the alert strip
flags active restrictions.

The separate LuCI Advanced view uses rpcd. Viewing the dashboard does not
change firewall settings. The legacy `openwrt-feed/` tree is separate from
the stock GL.iNet IPK build.

---

## Build from Source

Requires Docker or compatible Podman on an x86-64 Linux host and network access for build dependencies. Run `node tests/dashboard.js`, `node tests/recovery.js` and `node tests/luci.js` for the frontend checks. The IPK script runs the Rust tests, cross-compiles the helper and packages it with the dashboard.

```sh
git clone https://github.com/bigmalloy/gl-mt3000-starlink-panel
cd gl-mt3000-starlink-panel
./build-ipk-docker.sh
# Output: output/luci-app-starlink-panel_2.2.0-3_aarch64_cortex-a53.ipk
```

To separately cross-compile the `starlink-dish` binary:
```sh
./build-rust-cross.sh
# Output: output/starlink-dish  (aarch64 musl, ~1.4 MB stripped)
```

To verify a built IPK against the local sources and binary, run
`python3 tests/check-ipk.py output/luci-app-starlink-panel_2.2.0-3_aarch64_cortex-a53.ipk`.

### Quick iteration (JS/Lua only — no rebuild needed)

Use the complete IPK for the initial upgrade to 2.2.0 so the dashboard and
its telemetry helper are updated together.

```sh
# Push JS view update (gzip on the fly):
gzip -c files/gl-sdk4-ui-starlink.common.js | ssh root@192.168.1.1 'cat > /www/views/gl-sdk4-ui-starlink.common.js.gz'

# Push Lua RPC backend update:
scp -O files/oui-rpc-starlink.lua root@192.168.1.1:/usr/lib/oui-httpd/rpc/starlink
```

---

## Hardware tested

| Router | SoC / target | GL.iNet firmware | OpenWrt base | Dish |
|---|---|---|---|---|
| GL.iNet Brume 3 (GL-MT5000) | ARMv8 / `mediatek/mt7987` | 4.9.2 | 21.02-SNAPSHOT | Starlink Mini `mini1_panda_prod2`, software `2026.12.09.mr93135.1` |
| GL.iNet Beryl AX (MT-3000) | MediaTek MT7981B | 4.9.0 | 21.02-SNAPSHOT | Gen3 `rev4_panda_prod2` |

The MT-5000 / Starlink Mini test covered the native GL.iNet dashboard, live
status, 900-sample dish history, the 123×123 obstruction map, reboot controls,
dark mode, power-loss recovery, and LuCI Advanced compatibility. The dish API
is an unofficial local interface and field availability can vary by dish
firmware; unsupported fields are omitted or shown as unavailable.

---

## Related

- [starlink-panel](https://github.com/bigmalloy/starlink-panel) — the OpenWrt 25.x variant of this package (APK, LuCI Advanced)

---

## Buy me a beer

If this saved you some time, feel free to shout me a beer!

[![PayPal](https://img.shields.io/badge/PayPal-Buy%20me%20a%20beer-blue?logo=paypal)](https://paypal.me/bergfirmware)

---

## License

MIT
