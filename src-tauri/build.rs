use std::fs;
use std::path::Path;

fn ensure_portal_dist_fallback() {
    let portal_dist = Path::new("portal-dist");
    let index_html = portal_dist.join("index.html");
    println!("cargo:rerun-if-changed=portal-dist/index.html");

    if index_html.exists() {
        return;
    }

    if let Err(err) = fs::create_dir_all(portal_dist) {
        panic!("Failed to create portal-dist directory: {err}");
    }

    let fallback = "<!doctype html><html lang=\"pt-BR\"><head><meta charset=\"utf-8\"><title>Oficina Portal</title></head><body><p>Portal fallback build.</p></body></html>\n";
    if let Err(err) = fs::write(&index_html, fallback) {
        panic!("Failed to write portal-dist/index.html fallback: {err}");
    }
}

fn main() {
    ensure_portal_dist_fallback();
    tauri_build::build();
}
