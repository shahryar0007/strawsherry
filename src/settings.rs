// Settings live next to the program, so moving Strawsherry's folder moves them too.
// Folders inside Strawsherry's own folder are stored relative to it; the rest of the program always sees full paths.
use crate::system;
use serde_json::{Value, json};
use std::{fs, io, io::Write, path::{Path, PathBuf}};

pub fn sherry_folder() -> io::Result<PathBuf> {
    Ok(std::env::current_exe()?.parent().ok_or(io::ErrorKind::NotFound)?.to_path_buf())
}

pub fn data_folder() -> io::Result<PathBuf> {
    Ok(sherry_folder()?.join("data"))
}

/// A list of models to begin with, from `data/starting-models.json`. Strawsherry comes without one, so the list begins empty.
pub fn starting_models() -> io::Result<Value> {
    let file = data_folder()?.join("starting-models.json");
    match fs::read_to_string(&file) {
        Ok(text) => serde_json::from_str(&text).ok().filter(Value::is_array).ok_or_else(|| io::Error::other(format!("{} is damaged", file.display()))),
        Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(json!([])),
        Err(e) => Err(e),
    }
}

/// Reads the settings, writing the starting ones on first use. A damaged file is reported, never overwritten.
pub fn load() -> io::Result<Value> {
    let file = data_folder()?.join("settings.json");
    let damaged = |why: String| io::Error::other(format!("{}: {why}", file.display()));
    let mut settings: Value = match fs::read_to_string(&file) {
        Ok(text) => serde_json::from_str(text.trim_start_matches('\u{feff}')).map_err(|e| damaged(e.to_string()))?,
        Err(e) if e.kind() == io::ErrorKind::NotFound => {
            let start = json!({ "version": 1, "theme": null, "ramLimit": null, "modelsFolder": r"C:\SherryModels", "models": starting_models()? });
            save(start.clone())?;
            start
        }
        Err(e) => return Err(damaged(e.to_string())),
    };
    let home = sherry_folder()?;
    change_folders(&mut settings, |f| full(&home, f));
    let models = settings["models"].as_array_mut().ok_or_else(|| damaged("it has no list of models".into()))?;
    for m in models {
        if !m["name"].is_string() { return Err(damaged("a model has no name".into())); }
        // Uncensored models always ask, whatever the file says
        if m["careful"] == true { m["askEdit"] = true.into(); m["askRun"] = true.into(); m["askWeb"] = true.into(); }
    }
    Ok(settings)
}

/// How much RAM a model may use, in GB: the user's own limit, or two thirds of this PC's RAM. The page uses the same rule.
pub fn ram_limit(settings: &Value) -> f64 {
    settings["ramLimit"].as_f64().filter(|l| *l > 0.0).unwrap_or_else(|| (system::usage()["ram"].as_f64().unwrap_or(0.0) * 2.0 / 3.0).floor())
}

/// Writes a new file and then swaps it in, so a crash or power cut leaves the old or the new settings, never half of one.
pub fn save(mut settings: Value) -> io::Result<()> {
    if !settings["models"].is_array() { return Err(io::Error::other("the list of models is missing")); }
    let home = sherry_folder()?;
    change_folders(&mut settings, |f| short(&home, f));
    let data = data_folder()?;
    fs::create_dir_all(&data)?;
    let new = data.join("settings.json.new");
    let mut out = fs::File::create(&new)?;
    out.write_all(format!("{settings:#}\n").as_bytes())?;
    out.sync_all()?;
    drop(out);
    fs::rename(new, data.join("settings.json"))
}

/// Applies `change` to every chosen folder, and to `at`, where a model's files really are. An empty one means "use the models folder".
fn change_folders(settings: &mut Value, change: impl Fn(&str) -> String) {
    let apply = |v: Option<&mut Value>| if let Some(v) = v && let Some(f) = v.as_str().filter(|f| !f.is_empty()) { *v = change(f).into() };
    apply(settings.get_mut("modelsFolder"));
    settings["models"].as_array_mut().into_iter().flatten().for_each(|m| { apply(m.get_mut("folder")); apply(m.get_mut("at")) });
}

fn short(home: &Path, folder: &str) -> String {
    let mut rest = Path::new(folder).components();
    for part in home.components() {
        if !rest.next().is_some_and(|c| c.as_os_str().eq_ignore_ascii_case(part.as_os_str())) { return folder.into(); }
    }
    let rest = rest.as_path();
    if rest.as_os_str().is_empty() { ".".into() } else { rest.display().to_string() }
}

fn full(home: &Path, folder: &str) -> String {
    // Collecting the parts also drops a "."
    home.join(folder).components().collect::<PathBuf>().display().to_string()
}
