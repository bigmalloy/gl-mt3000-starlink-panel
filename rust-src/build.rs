fn main() {
    tonic_build::configure()
        .build_server(false)
        .type_attribute("DishAlerts", "#[derive(serde::Serialize)]")
        .type_attribute("DishBatteryStats", "#[derive(serde::Serialize)]")
        .type_attribute("DishUsbcStats", "#[derive(serde::Serialize)]")
        .compile(&["dish.proto"], &["."])
        .expect("compile Starlink telemetry schema");
}
