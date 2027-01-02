// NEXORA AI Lite — shell Tauri (Windows WebView2).
//
// O aplicativo é 100% web (../dist gerado pelo Vite). Este processo só cria a
// janela nativa e garante que links externos (GitHub, docs) abram no navegador
// do sistema em vez de navegar a janela do app.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use tauri::{Manager, WebviewUrl, WebviewWindowBuilder};
use tauri_plugin_opener::OpenerExt;

fn main() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .setup(|app| {
            let handle = app.handle().clone();

            // on_navigation é do BUILDER (não da janela depois de pronta).
            WebviewWindowBuilder::new(app, "main", WebviewUrl::default())
                .title("NEXORA AI Lite")
                .inner_size(1200.0, 800.0)
                .min_inner_size(960.0, 640.0)
                .center()
                .on_navigation(move |url| {
                    let value = url.as_str();
                    let inside = value.starts_with("tauri:")
                        || value.contains("tauri.localhost")
                        || value.starts_with("about:")
                        || value.starts_with("data:");
                    if inside {
                        return true;
                    }
                    // URL externa: entrega ao navegador padrão do Windows.
                    let _ = handle.opener().open_url(value, None::<&str>);
                    false
                })
                .build()?;

            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("erro ao iniciar o NEXORA AI Lite");
}
