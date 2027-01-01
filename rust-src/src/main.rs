#![recursion_limit = "256"]
//! starlink-dish — thin gRPC client for the Starlink dish API.
//!
//! Designed as a drop-in replacement for grpcurl in luci-app-starlink-panel.
//! Outputs JSON on stdout; errors write {"available":false,"error":"..."}.
//!
//! Usage:
//!   starlink-dish dish            — full dish telemetry JSON
//!   starlink-dish reboot          — reboot the dish, outputs {"success":true|false}
//!   starlink-dish -d http://192.168.100.1:9200 dish   — override address

use clap::Parser;
use serde_json::{json, Value};
mod device {
    tonic::include_proto!("space_x.api.device");
}
use device::{request::Request as Call, response::Response as Reply};

type Error = Box<dyn std::error::Error>;

async fn handle(addr: &str, request: Call) -> Result<Reply, Error> {
    let mut client = device::device_client::DeviceClient::connect(addr.to_owned()).await?;
    let response = client.handle(device::Request { request: Some(request) }).await?;
    response.into_inner().response.ok_or_else(|| "Empty dish response".into())
}

#[derive(Parser)]
#[command(name = "starlink-dish", about = "Starlink dish gRPC CLI")]
struct Args {
    /// Command: dish | reboot | history | obstruction-map
    command: String,

    /// gRPC address override
    #[arg(short = 'd', long = "dish", default_value = "http://192.168.100.1:9200")]
    addr: String,
}

#[tokio::main]
async fn main() {
    let args = Args::parse();

    let seconds = if args.command == "dish" { 3 } else { 5 };
    let request = async {
        match args.command.as_str() {
            "dish" => dish_status(&args.addr).await,
            "reboot" => reboot_dish(&args.addr).await,
            "history" => dish_history(&args.addr).await,
            "obstruction-map" => obstruction_map(&args.addr).await,
            other => {
                eprintln!("Unknown command: {other}. Use dish, history, obstruction-map or reboot.");
                std::process::exit(1);
            }
        }
    };
    let output = match tokio::time::timeout(std::time::Duration::from_secs(seconds), request).await {
        Ok(Ok(value)) => value,
        result => {
            let message = match result {
                Ok(Err(e)) => e.to_string(),
                _ => format!("Dish request timed out after {seconds}s"),
            };
            json!({"available": false, "success": false, "error": message})
        }
    };
    println!("{}", output);
}

fn outage_cause(outage: &device::DishOutage) -> String {
    let cause = outage.cause();
    if cause as i32 == outage.cause {
        cause.as_str_name().to_owned()
    } else {
        format!("UNKNOWN_OUTAGE_{}", outage.cause)
    }
}

fn connection(dish: &device::DishGetStatusResponse) -> (String, String) {
    let code = dish.disablement_code();
    let reason = if code as i32 == dish.disablement_code {
        code.as_str_name().to_owned()
    } else {
        format!("UNKNOWN_CODE_{}", dish.disablement_code)
    };
    // As in starlink-grpc-tools, this describes the satellite link. Access
    // restrictions and RF initialization are independent status fields.
    let state = match dish.outage.as_ref().map(outage_cause).as_deref() {
        None => "CONNECTED".to_owned(),
        Some("NO_SCHEDULE") => "SEARCHING".to_owned(),
        Some(cause) => cause.to_owned(),
    };
    (state, reason)
}

// ── dish status ───────────────────────────────────────────────────────────────

async fn dish_status(addr: &str) -> Result<Value, Error> {
    match handle(addr, Call::GetStatus(Default::default())).await? {
        Reply::DishGetStatus(dish) => Ok(status_json(&dish)),
        _ => Err("response did not contain DishGetStatus".into()),
    }
}

fn status_json(dish: &device::DishGetStatusResponse) -> Value {
    let info   = dish.device_info.as_ref();
    let dstate = dish.device_state.as_ref();
    let alerts = dish.alerts.as_ref();
    let obst   = dish.obstruction_stats.as_ref();
    let align  = dish.alignment_stats.as_ref();
    let ready  = dish.ready_states.as_ref();
    let init   = dish.initialization_duration_seconds.as_ref();
    let gps    = dish.gps_stats.as_ref();

    let (state_str, dis_str) = connection(dish);

    let outages: Value = dish.outage.iter().map(|o| {
        json!({
            "cause":            outage_cause(o),
            "startTimestampNs": o.start_timestamp_ns,
            "duration":         o.duration_ns as f64 / 1_000_000_000.0,
        })
    }).collect();

    let prolonged = obst.filter(|o| o.avg_prolonged_obstruction_duration_s > 0.0
        && o.avg_prolonged_obstruction_interval_s.is_finite());
    let power = dish.power_source_stats.as_ref();
    let update = dish.software_update_stats.as_ref();
    let map_valid = obst.and_then(|o| o.map_valid).or_else(|| {
        // Proto3 may omit false. A reset is explicit evidence the map is incomplete.
        alerts.filter(|a| a.obstruction_map_reset).map(|_| false)
    });
    json!({
        "available":               true,
        "alerts":                  alerts,
        "signal_quality":          dish.signal_quality.filter(|v| (0.0..=1.0).contains(v)),
        "map_valid":               map_valid,
        "observation_s":           obst.map(|o| o.valid_s),
        "power_source":            power.filter(|p| p.power_source != 0).map(|p| p.power_source().as_str_name()),
        "battery":                 power.and_then(|p| p.battery_stats.as_ref()).filter(|b| b.battery_attached),
        "usbc":                    power.and_then(|p| p.usbc_stats.as_ref()).filter(|u| u.source_detected || u.sink_detected || u.power_w > 0.0),
        "reboot_reason":           dish.reboot_reason().as_str_name().trim_start_matches("REBOOT_REASON_"),
        "update_progress":         update.map(|u| u.software_update_progress).filter(|v| *v > 0.0),
        "update_reboot_required":  update.is_some_and(|u| u.update_requires_reboot) || dish.swupdate_reboot_ready,
        "update_reboot_utc":       update.map(|u| u.reboot_scheduled_utc_time).filter(|t| *t > 0),
        "gps_inhibited":           gps.map(|g| g.inhibit_gps),
        "has_actuators":           align.map(|a| a.has_actuators().as_str_name()),
        "actuator_state":          align.filter(|a| a.has_actuators == 1).map(|a| a.actuator_state().as_str_name()),
        "orientation":             dish.ned2dish_quaternion.as_ref().map(|q| [q.q_scalar,q.q_x,q.q_y,q.q_z]),
        "state":                   state_str,
        "service_restricted":      dish.disablement_code > 1 && dish.disablement_code() as i32 == dish.disablement_code,
        "uptime":                  dstate.map(|s| s.uptime_s),
        "hardware":                info.map(|d| d.hardware_version.as_str()).unwrap_or(""),
        "software":                info.map(|d| d.software_version.as_str()).unwrap_or(""),
        "latency_ms":              (dish.pop_ping_drop_rate < 1.0).then_some(dish.pop_ping_latency_ms),
        "drop_rate":               dish.pop_ping_drop_rate,
        "fraction_obstructed":     obst.map(|o| o.fraction_obstructed),
        "downlink_bps":            dish.downlink_throughput_bps,
        "uplink_bps":              dish.uplink_throughput_bps,
        "snr_above_noise":         dish.is_snr_above_noise_floor.to_string(),
        "eth_speed_mbps":          dish.eth_speed_mbps,
        "gps_sats":                gps.map(|g| g.gps_sats).unwrap_or(0),
        "elevation_deg":           dish.boresight_elevation_deg,
        "attitude":                align.map(|a| a.attitude_estimation_state().as_str_name()).unwrap_or(""),
        "tilt_angle_deg":          align.map(|a| a.tilt_angle_deg).unwrap_or(0.0),
        "bore_elevation_deg":      align.map(|a| a.boresight_elevation_deg).unwrap_or(dish.boresight_elevation_deg),
        "desired_elevation_deg":   align.map(|a| a.desired_boresight_elevation_deg).unwrap_or(0.0),
        "bore_azimuth_deg":        align.map(|a| a.boresight_azimuth_deg).unwrap_or(dish.boresight_azimuth_deg),
        "desired_azimuth_deg":     align.map(|a| a.desired_boresight_azimuth_deg).unwrap_or(0.0),
        "gps_valid":               gps.map(|g| g.gps_valid.to_string()),
        "snr_persistently_low":    dish.is_snr_persistently_low.to_string(),
        "sw_reboot_ready":         dish.swupdate_reboot_ready.to_string(),
        "class_of_service":        dish.class_of_service().as_str_name(),
        "mobility_class":          dish.mobility_class().as_str_name(),
        "seconds_to_slot":         dish.seconds_to_first_nonempty_slot,
        "avg_obstruction_dur":     prolonged.map(|o| o.avg_prolonged_obstruction_duration_s),
        "avg_obstruction_int":     prolonged.map(|o| o.avg_prolonged_obstruction_interval_s),
        "sw_update_state":         dish.software_update_state().as_str_name(),
        "currently_obstructed":    obst.map(|o| o.currently_obstructed.to_string()),
        "al_heating":              alerts.map(|a| a.is_heating).unwrap_or(false).to_string(),
        "al_throttle":             alerts.map(|a| a.thermal_throttle).unwrap_or(false).to_string(),
        "al_shutdown":             alerts.map(|a| a.thermal_shutdown).unwrap_or(false).to_string(),
        "al_psu_throttle":         alerts.map(|a| a.power_supply_thermal_throttle).unwrap_or(false).to_string(),
        "al_motors":               alerts.map(|a| a.motors_stuck).unwrap_or(false).to_string(),
        "al_mast":                 alerts.map(|a| a.mast_not_near_vertical).unwrap_or(false).to_string(),
        "al_slow_eth":             alerts.map(|a| a.slow_ethernet_speeds).unwrap_or(false).to_string(),
        "al_roaming":              alerts.map(|a| a.roaming).unwrap_or(false).to_string(),
        "al_unexpected_location":  alerts.map(|a| a.unexpected_location).unwrap_or(false).to_string(),
        "al_install_pending":      alerts.map(|a| a.install_pending).unwrap_or(false).to_string(),
        "disablement":             dis_str,
        "dish_id":                 info.map(|d| d.id.as_str()).unwrap_or(""),
        "country_code":            info.map(|d| d.country_code.as_str()).unwrap_or(""),
        "bootcount":               info.map(|d| d.bootcount).unwrap_or(0),
        "has_signed_cals":         dish.has_signed_cals.to_string(),
        "rs_rf":                   ready.map(|r| r.rf.to_string()),
        "rs_cady":                 ready.map(|r| r.cady).unwrap_or(false).to_string(),
        "rs_scp":                  ready.map(|r| r.scp).unwrap_or(false).to_string(),
        "rs_l1l2":                 ready.map(|r| r.l1l2).unwrap_or(false).to_string(),
        "rs_xphy":                 ready.map(|r| r.xphy).unwrap_or(false).to_string(),
        "rs_aap":                  ready.map(|r| r.aap).unwrap_or(false).to_string(),
        "attitude_uncertainty_deg":align.map(|a| a.attitude_uncertainty_deg).unwrap_or(0.0),
        "dl_restrict":             dish.dl_bandwidth_restricted_reason().as_str_name(),
        "ul_restrict":             dish.ul_bandwidth_restricted_reason().as_str_name(),
        "swupdate_reboot_hour":    dish.config.as_ref().map(|c| c.swupdate_reboot_hour).unwrap_or(3),
        "snow_melt_mode":          dish.config.as_ref().map(|c| c.snow_melt_mode().as_str_name()).unwrap_or("AUTO"),
        "obst_patches_valid":      obst.map(|o| o.patches_valid).unwrap_or(0),
        "init_stable_s":           init.map(|i| i.stable_connection).unwrap_or(0),
        "init_first_ping_s":       init.map(|i| i.first_pop_ping).unwrap_or(0),
        "init_gps_s":              init.map(|i| i.gps_valid).unwrap_or(0),
        "outages":                 outages,
    })
}

// ── dish-owned history ───────────────────────────────────────────────────────

// current counts samples written since boot. The next write replaces the oldest.
fn chronological(values: &mut Vec<f32>, current: u64) {
    let capacity = values.len() as u64;
    if current < capacity {
        values.truncate(current as usize);
    } else if capacity > 0 {
        values.rotate_left((current % capacity) as usize);
    }
}

async fn dish_history(addr: &str) -> Result<Value, Error> {
    match handle(addr, Call::GetHistory(Default::default())).await? {
        Reply::DishGetHistory(history) => Ok(history_json(history)),
        _ => Err("response did not contain DishGetHistory".into()),
    }
}

fn history_json(mut history: device::DishGetHistoryResponse) -> Value {
    if !history.power_consumption_w.is_empty() {
        history.power_in = history.power_consumption_w;
    }
    for series in [
        &mut history.pop_ping_drop_rate, &mut history.pop_ping_latency_ms,
        &mut history.downlink_throughput_bps, &mut history.uplink_throughput_bps,
        &mut history.power_in,
    ] {
        chronological(series, history.current);
    }
    history.outages.sort_by_key(|o| o.start_timestamp_ns);
    let events = history.event_log.map(|mut log| {
        log.events.sort_by_key(|event| event.start_timestamp_ns);
        log.events.iter().rev().take(12).map(|event| {
            let reason = event.reason();
            let label = if reason as i32 == event.reason {
                reason.as_str_name().trim_start_matches("EVENT_REASON_").to_string()
            } else {
                format!("UNKNOWN_{}", event.reason)
            };
            json!({
                "reason": label,
                "severity": event.severity().as_str_name().trim_start_matches("EVENT_SEVERITY_"),
                "start_ms": event.start_timestamp_ns / 1_000_000,
                "duration_s": event.duration_ns as f64 / 1e9,
            })
        }).collect::<Vec<_>>()
    });

    // Match samples by age, even when a firmware provides shorter series.
    let drops = &history.pop_ping_drop_rate;
    let latency: Vec<_> = history.pop_ping_latency_ms.iter().rev().enumerate().map(|(i, ms)| {
        let lost = drops.iter().rev().nth(i).is_some_and(|loss| *loss >= 1.0);
        (!lost && ms.is_finite()).then_some(*ms)
    }).rev().collect();
    json!({
        "available": true,
        "events": events,
        "current": history.current,
        "sample_count": drops.len().max(latency.len()).max(history.power_in.len())
            .max(history.downlink_throughput_bps.len()).max(history.uplink_throughput_bps.len()),
        "pop_ping_drop_rate": history.pop_ping_drop_rate,
        "pop_ping_latency_ms": latency,
        "downlink_throughput_bps": history.downlink_throughput_bps,
        "uplink_throughput_bps": history.uplink_throughput_bps,
        "power_in": history.power_in,
        "outages": history.outages.iter().map(|outage| {
            json!({
                "cause": outage_cause(outage),
                "startTimestampNs": outage.start_timestamp_ns,
                "duration": outage.duration_ns as f64 / 1_000_000_000.0,
            })
        }).collect::<Vec<_>>(),
    })
}

// ── dish-owned obstruction map ───────────────────────────────────────────────

async fn obstruction_map(addr: &str) -> Result<Value, Error> {
    let map = match handle(addr, Call::DishGetObstructionMap(Default::default())).await? {
        Reply::DishGetObstructionMap(m) => m,
        _ => return Err("response did not contain DishGetObstructionMap".into()),
    };

    if map.num_rows == 0 || map.num_cols == 0 || map.snr.len() != (map.num_rows * map.num_cols) as usize {
        return Err("dish returned an invalid obstruction map".into());
    }

    Ok(json!({
        "available": true,
        "rows": map.num_rows,
        "cols": map.num_cols,
        "maxThetaDeg": map.max_theta_deg,
        "referenceFrame": map.map_reference_frame().as_str_name(),
        "snr": map.snr,
    }))
}

// ── reboot ────────────────────────────────────────────────────────────────────

async fn reboot_dish(addr: &str) -> Result<Value, Error> {
    let ok = matches!(handle(addr, Call::Reboot(Default::default())).await?, Reply::Reboot(_));
    Ok(json!({ "success": ok }))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ring_order() {
        for (current, expected) in [(0, vec![]), (2, vec![5., 6.]), (4, vec![5., 6., 3., 4.]), (6, vec![3., 4., 5., 6.])] {
            let mut data = vec![5., 6., 3., 4.];
            chronological(&mut data, current);
            assert_eq!(data, expected);
        }
        chronological(&mut vec![], 100);
    }

    #[test]
    fn connection_states() {
        let mut dish = device::DishGetStatusResponse::default();
        assert_eq!(connection(&dish), ("CONNECTED".into(), "UNKNOWN_STATE".into()));
        dish.disablement_code = 1;
        assert_eq!(connection(&dish), ("CONNECTED".into(), "OKAY".into()));
        dish.outage.get_or_insert_with(Default::default).cause = 4;
        assert_eq!(connection(&dish).0, "SEARCHING");
        dish.outage.as_mut().unwrap().cause = 6;
        dish.disablement_code = 12;
        assert_eq!(connection(&dish), ("OBSTRUCTED".into(), "ACCOUNT_DISABLED".into()));
        assert_eq!(status_json(&dish)["service_restricted"], true);
        dish.outage.as_mut().unwrap().cause = 456;
        dish.disablement_code = 999;
        assert_eq!(connection(&dish), ("UNKNOWN_OUTAGE_456".into(), "UNKNOWN_CODE_999".into()));
        assert_eq!(status_json(&dish)["service_restricted"], false);
    }

    #[test]
    fn mini_and_legacy_status() {
        let mut d = device::DishGetStatusResponse::default();
        assert!(status_json(&d)["signal_quality"].is_null());
        assert!(status_json(&d)["map_valid"].is_null());
        d.signal_quality = Some(0.75);
        d.pop_ping_drop_rate = 1.0;
        let a = d.alerts.get_or_insert_with(Default::default);
        a.lower_signal_than_predicted = true;
        a.dish_water_detected = true;
        a.roaming = true;
        a.obstruction_map_reset = true;
        let power = d.power_source_stats.get_or_insert_with(Default::default);
        power.battery_stats = Some(Default::default());
        power.usbc_stats = Some(Default::default());
        let v = status_json(&d);
        assert_eq!(v["signal_quality"], 0.75);
        assert_eq!(v["map_valid"], false);
        assert!(v["latency_ms"].is_null());
        assert!(v["battery"].is_null() && v["usbc"].is_null());
        for key in ["lower_signal_than_predicted", "dish_water_detected", "roaming"] {
            assert_eq!(v["alerts"][key], true);
        }
        let power = d.power_source_stats.as_mut().unwrap();
        power.power_source = 3;
        power.battery_stats.as_mut().unwrap().battery_attached = true;
        power.usbc_stats.as_mut().unwrap().source_detected = true;
        let v = status_json(&d);
        assert_eq!(v["power_source"], "usbc_and_battery");
        assert_eq!(v["battery"]["battery_attached"], true);
        assert_eq!(v["usbc"]["source_detected"], true);
    }

    #[test]
    fn power_fallback_loss_and_recent_events() {
        let mut h = device::DishGetHistoryResponse {
            current: 3,
            power_in: vec![8., 9.],
            pop_ping_drop_rate: vec![1., 0.],
            pop_ping_latency_ms: vec![0., 31.],
            ..Default::default()
        };
        let legacy = history_json(h.clone());
        assert_eq!(legacy["power_in"], json!([9., 8.]));
        assert_eq!(legacy["pop_ping_latency_ms"], json!([31., null]));
        h.power_consumption_w = vec![15., 16.];
        h.event_log = Some(device::EventLog {
            events: (1..=14).map(|i| device::UxEvent {
                start_timestamp_ns: i * 1_000_000, severity: 1, reason: 7, duration_ns: 500_000_000
            }).collect()
        });
        let v = history_json(h);
        assert_eq!(v["power_in"], json!([16., 15.]));
        assert_eq!(v["events"].as_array().unwrap().len(), 12);
        assert_eq!(v["events"][0], json!({"reason":"OUTAGE_OBSTRUCTED","severity":"WARNING","start_ms":14,"duration_s":0.5}));
    }
}
