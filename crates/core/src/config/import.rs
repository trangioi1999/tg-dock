//! Import settings from TaskPilot: the VS Code / Kiro user `settings.json` (JSONC).
//! Tokens cannot be imported (they live in the IDE's encrypted SecretStorage).

use serde_json::{Map, Value};

use super::validate::{validate_patch, ValidatedPatch, PATCH_KEYS};

const PREFIX: &str = "taskpilot.";

/// Remove `//` and `/* */` comments and trailing commas (before `}` or `]`), leaving strings
/// untouched (so `"https://…"` survives). A leading BOM is dropped. One pass for comments, one
/// for commas, both string-aware.
pub fn strip_jsonc(text: &str) -> String {
    let text = text.strip_prefix('\u{feff}').unwrap_or(text);

    // Pass 1: comments.
    let mut out = String::with_capacity(text.len());
    let mut chars = text.chars().peekable();
    let mut in_string = false;
    while let Some(c) = chars.next() {
        if in_string {
            out.push(c);
            match c {
                '\\' => {
                    if let Some(next) = chars.next() {
                        out.push(next);
                    }
                }
                '"' => in_string = false,
                _ => {}
            }
            continue;
        }
        match (c, chars.peek()) {
            ('"', _) => {
                in_string = true;
                out.push(c);
            }
            ('/', Some('/')) => {
                // Line comment: drop up to (not including) the newline.
                while chars.peek().is_some_and(|&n| n != '\n') {
                    chars.next();
                }
            }
            ('/', Some('*')) => {
                chars.next();
                let mut prev = '\0';
                for n in chars.by_ref() {
                    if prev == '*' && n == '/' {
                        break;
                    }
                    prev = n;
                }
            }
            _ => out.push(c),
        }
    }

    // Pass 2: a comma followed only by whitespace and then `}` or `]` is dropped.
    let chars: Vec<char> = out.chars().collect();
    let mut result = String::with_capacity(out.len());
    let mut in_string = false;
    let mut i = 0;
    while i < chars.len() {
        let c = chars[i];
        if in_string {
            result.push(c);
            if c == '\\' && i + 1 < chars.len() {
                result.push(chars[i + 1]);
                i += 2;
                continue;
            }
            if c == '"' {
                in_string = false;
            }
        } else if c == '"' {
            in_string = true;
            result.push(c);
        } else if c == ',' {
            let next = chars[i + 1..].iter().find(|n| !n.is_whitespace());
            if !matches!(next, Some('}') | Some(']')) {
                result.push(c);
            }
        } else {
            result.push(c);
        }
        i += 1;
    }
    result
}

/// Read TaskPilot's keys (`taskpilot.*`) from a VS Code settings file and validate them like a
/// settings patch. Keys tg-dock no longer has (`start.*`, `sessions.*`, `agent.claude.args`…) are
/// skipped without an error; the legacy `gitlab.groupId` joins `gitlab.groupIds`.
pub fn from_vscode_settings(text: &str) -> ValidatedPatch {
    let parsed: Value = match serde_json::from_str(&strip_jsonc(text)) {
        Ok(v) => v,
        Err(e) => {
            return ValidatedPatch {
                values: Map::new(),
                errors: vec![format!("Không đọc được file settings.json: {e}.")],
                ..Default::default()
            }
        }
    };
    let Some(settings) = parsed.as_object() else {
        return ValidatedPatch {
            values: Map::new(),
            errors: vec!["File settings.json không phải là một đối tượng JSON.".to_string()],
            ..Default::default()
        };
    };

    let mut patch = Map::new();
    let mut legacy_group: Option<Value> = None;
    for (key, value) in settings {
        let Some(key) = key.strip_prefix(PREFIX) else {
            continue;
        };
        if key == "gitlab.groupId" {
            legacy_group = Some(value.clone());
        } else if PATCH_KEYS.contains(&key) {
            patch.insert(key.to_string(), value.clone());
        }
    }
    if let Some(Value::String(group)) = legacy_group {
        if !group.trim().is_empty() {
            let mut groups = match patch.remove("gitlab.groupIds") {
                Some(Value::Array(list)) => list,
                Some(other) => vec![other],
                None => Vec::new(),
            };
            groups.push(Value::String(group));
            patch.insert("gitlab.groupIds".to_string(), Value::Array(groups));
        }
    }
    validate_patch(&Value::Object(patch))
}

/// Where VS Code and Kiro keep user settings, for this OS (existing or not).
pub fn settings_candidates(
    home: &std::path::Path,
    appdata: Option<&std::path::Path>,
) -> Vec<std::path::PathBuf> {
    let bases: Vec<std::path::PathBuf> = if cfg!(target_os = "macos") {
        vec![home.join("Library/Application Support")]
    } else if cfg!(windows) {
        appdata.map(|a| vec![a.to_path_buf()]).unwrap_or_default()
    } else {
        vec![home.join(".config")]
    };
    bases
        .iter()
        .flat_map(|b| ["Code", "Kiro"].map(|app| b.join(app).join("User").join("settings.json")))
        .collect()
}

/// TaskPilot settings from the first files that exist: keys from later files only fill gaps.
/// Returns the patch and the files that were read.
pub fn import_from_files(paths: &[std::path::PathBuf]) -> (ValidatedPatch, Vec<String>) {
    let mut merged = ValidatedPatch::default();
    let mut used = Vec::new();
    for path in paths {
        let Ok(text) = std::fs::read_to_string(path) else {
            continue;
        };
        let patch = from_vscode_settings(&text);
        if patch.values.is_empty() && patch.errors.is_empty() {
            continue; // no TaskPilot keys in this file
        }
        used.push(path.display().to_string());
        let field_messages: Vec<String> = patch.field_errors.values().cloned().collect();
        for (k, v) in patch.values {
            merged.values.entry(k).or_insert(v);
        }
        for (k, m) in patch.field_errors {
            merged.field_errors.entry(k).or_insert(m);
        }
        // File-level errors (unreadable JSON); key errors are listed once, at the end.
        merged.errors.extend(
            patch
                .errors
                .into_iter()
                .filter(|e| !field_messages.contains(e))
                .map(|e| format!("{}: {e}", path.display())),
        );
    }
    // A bad value in one file does not count when another file gave a good one.
    merged
        .field_errors
        .retain(|k, _| !merged.values.contains_key(k));
    merged.errors.extend(merged.field_errors.values().cloned());
    (merged, used)
}

/// What a file picked with "Nhập từ file…" turned out to be.
#[derive(Debug)]
pub enum FileImport {
    /// A TG Dock `config.json` (a backup, or the file from another machine): replaces the config.
    TgDock(Box<crate::config::Config>),
    /// A VS Code / Kiro `settings.json` with TaskPilot keys: applied as a settings patch.
    TaskPilot(ValidatedPatch),
}

pub fn read_import_file(text: &str) -> Result<FileImport, String> {
    let text = text.strip_prefix('\u{feff}').unwrap_or(text);
    let value: Value = serde_json::from_str(&strip_jsonc(text))
        .map_err(|e| format!("File không phải JSON hợp lệ: {e}."))?;
    let obj = value
        .as_object()
        .ok_or("File JSON không phải là một đối tượng.")?;
    if obj.get("jira").is_some_and(Value::is_object)
        || obj.get("gitlab").is_some_and(Value::is_object)
    {
        return Ok(FileImport::TgDock(Box::new(
            crate::config::Config::from_value(&value),
        )));
    }
    if obj.keys().any(|k| k.starts_with(PREFIX)) {
        return Ok(FileImport::TaskPilot(from_vscode_settings(text)));
    }
    Err("File này không phải config.json của TG Dock, cũng không có cài đặt TaskPilot (taskpilot.*).".into())
}
