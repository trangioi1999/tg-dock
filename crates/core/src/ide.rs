//! Open a folder in the editor chosen in Settings (`review.ide`). "default" is opened by the app
//! with the OS default handler; the others are CLI launchers found like agent commands.

use std::path::Path;
use std::process::{Command, Stdio};

use crate::agent::resolve::resolve_command;
use crate::repos::home_dir;

pub fn ide_label(ide: &str) -> &str {
    match ide {
        "code" => "VS Code",
        "cursor" => "Cursor",
        "kiro" => "Kiro",
        _ => "ứng dụng mặc định",
    }
}

/// Start `<ide> <dir>` without a shell and without waiting for it.
pub fn open_with_cli(ide: &str, dir: &Path) -> Result<(), String> {
    let path_var = std::env::var("PATH").ok();
    let home = home_dir();
    let exists = |p: &Path| p.is_file();
    let cmd = resolve_command(ide, path_var.as_deref(), home.as_deref(), &exists).ok_or_else(|| {
        format!(
            "Không tìm thấy lệnh {ide} của {}. Cài lệnh shell của {} hoặc chọn IDE khác trong Cài đặt.",
            ide_label(ide),
            ide_label(ide)
        )
    })?;
    crate::git::no_window(&mut Command::new(cmd))
        .arg(dir)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .map(|_| ())
        .map_err(|e| format!("Không mở được {}: {e}", ide_label(ide)))
}
