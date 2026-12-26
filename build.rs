fn main() {
    println!("cargo:rerun-if-changed=sherry.manifest");
    let windows = tauri_build::WindowsAttributes::new().app_manifest(include_str!("sherry.manifest"));
    tauri_build::try_build(tauri_build::Attributes::new().windows_attributes(windows)).unwrap();
}
