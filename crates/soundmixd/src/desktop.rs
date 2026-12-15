//! A small, read-only index of installed desktop entries.
//!
//! Audio streams often identify themselves poorly ("spotify", no icon). The
//! matching `.desktop` file has the proper name and icon, so we look it up.
//! Only the standard XDG application directories are read, files are size
//! capped, and nothing from them is ever executed.

use std::{
    collections::HashMap,
    env, fs,
    path::{Path, PathBuf},
    time::{Duration, Instant},
};

use crate::model::{AppHints, DesktopMatch, clean_text};

const MAX_FILE_BYTES: u64 = 64 * 1024;
const MAX_ENTRIES: usize = 4096;
const MAX_DEPTH: usize = 2;
/// A lookup miss may trigger a rescan (a new app was installed), at most this often.
const RESCAN_INTERVAL: Duration = Duration::from_secs(30);

#[derive(Debug, Default)]
pub struct DesktopIndex {
    entries: Vec<DesktopMatch>,
    /// Lower-cased lookup key to position in `entries`.
    keys: HashMap<String, usize>,
    scanned_at: Option<Instant>,
}

impl DesktopIndex {
    /// Finds the desktop entry for a stream, scanning the disk when needed.
    pub fn lookup(&mut self, hints: &AppHints) -> Option<DesktopMatch> {
        if self.scanned_at.is_none() {
            self.rescan();
        }
        if let Some(found) = self.find(hints) {
            return Some(found);
        }
        if self.scanned_at.is_some_and(|t| t.elapsed() >= RESCAN_INTERVAL) {
            self.rescan();
            return self.find(hints);
        }
        None
    }

    fn find(&self, hints: &AppHints) -> Option<DesktopMatch> {
        [&hints.app_id, &hints.binary, &hints.icon_name, &hints.app_name]
            .into_iter()
            .filter(|c| !c.is_empty())
            .find_map(|c| self.keys.get(&c.to_lowercase()))
            .and_then(|&i| self.entries.get(i))
            .cloned()
    }

    fn rescan(&mut self) {
        self.entries.clear();
        self.keys.clear();
        for dir in application_dirs() {
            self.scan_dir(&dir, &dir, 0);
        }
        self.scanned_at = Some(Instant::now());
        tracing::debug!(entries = self.entries.len(), "desktop entries indexed");
    }

    fn scan_dir(&mut self, root: &Path, dir: &Path, depth: usize) {
        let Ok(read_dir) = fs::read_dir(dir) else {
            return;
        };
        for entry in read_dir.flatten() {
            if self.entries.len() >= MAX_ENTRIES {
                return;
            }
            let path = entry.path();
            // `metadata` follows symlinks: Flatpak exports are symlinks.
            let Ok(meta) = fs::metadata(&path) else {
                continue;
            };
            if meta.is_dir() {
                if depth < MAX_DEPTH {
                    self.scan_dir(root, &path, depth + 1);
                }
            } else if meta.is_file()
                && meta.len() <= MAX_FILE_BYTES
                && path.extension().is_some_and(|e| e == "desktop")
                && let Some(id) = desktop_id(root, &path)
                && let Ok(text) = fs::read_to_string(&path)
                && let Some(parsed) = parse_entry(&text)
            {
                self.insert(id, parsed);
            }
        }
    }

    fn insert(&mut self, id: String, parsed: ParsedEntry) {
        let position = self.entries.len();
        let mut keys = vec![id.to_lowercase()];
        // "org.mozilla.firefox" is also findable as "firefox".
        if let Some(last) = id.rsplit('.').next() {
            keys.push(last.to_lowercase());
        }
        keys.extend(parsed.wm_class.iter().map(|s| s.to_lowercase()));
        keys.extend(parsed.exec_binary.iter().map(|s| s.to_lowercase()));
        keys.push(parsed.name.to_lowercase());

        self.entries.push(DesktopMatch {
            id,
            name: parsed.name,
            icon: parsed.icon,
        });
        for key in keys {
            // Earlier directories take precedence, as in the XDG spec.
            if !key.is_empty() {
                self.keys.entry(key).or_insert(position);
            }
        }
    }
}

/// The desktop-file id: path below the applications directory with `/`
/// replaced by `-`, without the extension.
fn desktop_id(root: &Path, path: &Path) -> Option<String> {
    let relative = path.strip_prefix(root).ok()?.with_extension("");
    let id = relative
        .components()
        .map(|c| c.as_os_str().to_string_lossy())
        .collect::<Vec<_>>()
        .join("-");
    let id = clean_text(&id);
    (!id.is_empty()).then_some(id)
}

fn application_dirs() -> Vec<PathBuf> {
    let home = env::var_os("HOME").map(PathBuf::from);
    let data_home = env::var_os("XDG_DATA_HOME")
        .map(PathBuf::from)
        .filter(|p| p.is_absolute())
        .or_else(|| home.as_ref().map(|h| h.join(".local/share")));
    let data_dirs = env::var("XDG_DATA_DIRS")
        .ok()
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| "/usr/local/share:/usr/share".to_owned());

    let mut dirs: Vec<PathBuf> = Vec::new();
    dirs.extend(data_home);
    dirs.extend(
        data_dirs
            .split(':')
            .map(PathBuf::from)
            .filter(|p| p.is_absolute()),
    );
    // Flatpak and Snap exports, in case the service environment lacks them.
    dirs.extend(home.map(|h| h.join(".local/share/flatpak/exports/share")));
    dirs.push(PathBuf::from("/var/lib/flatpak/exports/share"));
    dirs.push(PathBuf::from("/var/lib/snapd/desktop"));

    let mut seen = Vec::new();
    for dir in dirs {
        let apps = dir.join("applications");
        if !seen.contains(&apps) {
            seen.push(apps);
        }
    }
    seen
}

#[derive(Debug, PartialEq, Eq)]
struct ParsedEntry {
    name: String,
    icon: String,
    wm_class: Option<String>,
    exec_binary: Option<String>,
}

/// Parses the `[Desktop Entry]` group. Returns `None` for entries that are not
/// applications or have no name.
fn parse_entry(text: &str) -> Option<ParsedEntry> {
    let mut in_group = false;
    let (mut name, mut icon, mut wm_class, mut exec, mut kind) = (None, None, None, None, None);

    for line in text.lines() {
        let line = line.trim();
        if line.starts_with('[') {
            if in_group {
                break;
            }
            in_group = line == "[Desktop Entry]";
            continue;
        }
        if !in_group || line.starts_with('#') {
            continue;
        }
        let Some((key, value)) = line.split_once('=') else {
            continue;
        };
        let value = clean_text(value);
        match key.trim() {
            "Name" => name = Some(value),
            "Icon" => icon = Some(value),
            "StartupWMClass" => wm_class = Some(value),
            "Exec" => exec = Some(value),
            "Type" => kind = Some(value),
            _ => {}
        }
    }

    if kind.as_deref().is_some_and(|k| k != "Application") {
        return None;
    }
    let name = name.filter(|n| !n.is_empty())?;
    Some(ParsedEntry {
        name,
        icon: icon.unwrap_or_default(),
        wm_class: wm_class.filter(|s| !s.is_empty()),
        exec_binary: exec.as_deref().and_then(exec_binary),
    })
}

/// The program name of an `Exec=` line, skipping `env VAR=value` prefixes.
/// Wrappers such as `flatpak run` are ignored because they say nothing about
/// the app.
fn exec_binary(exec: &str) -> Option<String> {
    let program = exec_words(exec)
        .into_iter()
        .find(|word| word != "env" && !word.contains('='))?;
    let base = program.rsplit('/').next()?;
    let generic = ["flatpak", "snap", "sh", "bash", "python", "python3", "java", "gapplication"];
    (!base.is_empty() && !generic.contains(&base)).then(|| base.to_owned())
}

/// Splits an `Exec=` value into words, honouring double quotes.
fn exec_words(exec: &str) -> Vec<String> {
    let mut words = Vec::new();
    let mut current = String::new();
    let mut quoted = false;
    for c in exec.chars() {
        match c {
            '"' => quoted = !quoted,
            c if c.is_whitespace() && !quoted => {
                if !current.is_empty() {
                    words.push(std::mem::take(&mut current));
                }
            }
            c => current.push(c),
        }
    }
    if !current.is_empty() {
        words.push(current);
    }
    words
}

#[cfg(test)]
mod tests {
    use super::*;

    const SPOTIFY: &str = "[Desktop Entry]\nType=Application\nName=Spotify\nName[de]=Spotify DE\n\
        Icon=com.spotify.Client\nExec=env FOO=1 /usr/bin/spotify --uri=%U\nStartupWMClass=spotify\n\
        [Desktop Action New]\nName=Ignored\n";

    #[test]
    fn parses_main_group_only() {
        let parsed = parse_entry(SPOTIFY);
        assert_eq!(
            parsed,
            Some(ParsedEntry {
                name: "Spotify".into(),
                icon: "com.spotify.Client".into(),
                wm_class: Some("spotify".into()),
                exec_binary: Some("spotify".into()),
            })
        );
    }

    #[test]
    fn skips_non_applications_and_nameless_entries() {
        assert_eq!(parse_entry("[Desktop Entry]\nType=Link\nName=x\n"), None);
        assert_eq!(parse_entry("[Desktop Entry]\nType=Application\n"), None);
        assert_eq!(parse_entry("garbage\u{0}\n=\n[["), None);
    }

    #[test]
    fn exec_binary_ignores_wrappers() {
        assert_eq!(exec_binary("flatpak run org.x.Y"), None);
        assert_eq!(exec_binary("\"/opt/My App/app\" %U").as_deref(), Some("app"));
        assert_eq!(exec_binary("mpv --player-operation-mode=pseudo-gui -- %U").as_deref(), Some("mpv"));
        assert_eq!(exec_binary(""), None);
    }

    #[test]
    fn index_matches_by_binary_id_suffix_and_class() {
        let mut index = DesktopIndex::default();
        index.insert("com.spotify.Client".into(), parse_entry(SPOTIFY).unwrap_or_else(|| unreachable!()));
        index.scanned_at = Some(Instant::now());

        for (id, binary) in [("", "spotify"), ("com.spotify.Client", ""), ("", "Client")] {
            let hints = AppHints {
                app_id: id.into(),
                binary: binary.into(),
                ..AppHints::default()
            };
            let found = index.lookup(&hints);
            assert_eq!(found.map(|f| f.id), Some("com.spotify.Client".to_owned()), "{id} {binary}");
        }
        assert_eq!(index.lookup(&AppHints { binary: "nope".into(), ..AppHints::default() }), None);
    }

    #[test]
    fn desktop_id_flattens_subdirectories() {
        let id = desktop_id(Path::new("/usr/share/applications"), Path::new("/usr/share/applications/kde/foo.desktop"));
        assert_eq!(id.as_deref(), Some("kde-foo"));
    }
}
