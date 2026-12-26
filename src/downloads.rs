// Downloads, checks, moves and deletes model files. Each job runs in its own thread; the page asks for progress.
// A file is called `<name>.part` until its SHA-256 matches, so a file with its final name is always complete.
use crate::{account, hub};
use serde::{Deserialize, Serialize};
use std::{
    collections::{HashMap, VecDeque}, fs, io, io::{Read, Seek, Write}, path::{Component, Path, PathBuf}, ptr::{null, null_mut},
    sync::{Arc, Condvar, Mutex, atomic::{AtomicBool, AtomicU64, Ordering::Relaxed}}, thread, time::{Duration, Instant},
};
use std::os::windows::ffi::OsStrExt;
use windows_sys::Win32::{Security::Cryptography::*, Storage::FileSystem::MoveFileExW};

const MB: u64 = 1 << 20;
const SYNC_EVERY: u64 = 64 * MB;
/// Bigger files come over several connections at once, in pieces kept in memory until it is their turn: 48 MB at most
const PIECE: u64 = 8 * MB;
const CONNECTIONS: usize = 6;

/// One published file. `to` is its place inside the model's folder.
#[derive(Clone, Deserialize)]
pub struct Part {
    repo: String, rev: String, path: String, pub to: String, size: u64, pub sha: String,
    /// host/path of a file that is not on Hugging Face. Only this program can set it, never the page or the settings file.
    #[serde(skip)]
    from: Option<String>,
}
impl Part {
    pub fn fixed(from: &str, size: u64, sha: &str) -> Self {
        let to = from.rsplit('/').next().unwrap_or(from).to_string();
        Self { repo: String::new(), rev: String::new(), path: to.clone(), to, size, sha: sha.into(), from: Some(from.into()) }
    }
    /// Only a place inside a folder, for `place` to check
    fn fixed_place(to: &str) -> Self { Self { to: to.into(), ..Self::fixed("", 0, "") } }
    fn address(&self) -> (&str, String) {
        match self.from.as_deref().and_then(|f| f.split_once('/')) {
            Some((host, path)) => (host, format!("/{path}")),
            None => (hub::HUGGING_FACE, format!("/{}/resolve/{}/{}", self.repo, self.rev, hub::escape(&self.path))),
        }
    }
}

#[derive(Clone, Serialize)]
pub struct Progress { state: &'static str, done: u64, error: String, #[serde(skip_serializing_if = "Vec::is_empty")] found: Vec<String> }

pub struct Job { found: Mutex<Vec<String>>, stop: AtomicBool, done: AtomicU64, state: Mutex<(&'static str, String)>, thread: Mutex<Option<thread::JoinHandle<()>>> }

/// Why work ended early
pub enum End { Stopped, Retry(String), Failed(String) }

/// One job per folder. A finished one stays listed, so the page can see how it ended.
static JOBS: Mutex<Option<HashMap<String, Arc<Job>>>> = Mutex::new(None);

fn job(folder: &str) -> Option<Arc<Job>> { JOBS.lock().unwrap().as_ref()?.get(folder).cloned() }

impl Job {
    pub fn set(&self, state: &'static str) { *self.state.lock().unwrap() = (state, String::new()); }
    fn progress(&self) -> Progress {
        let (state, error) = self.state.lock().unwrap().clone();
        Progress { state, done: self.done.load(Relaxed), error, found: self.found.lock().unwrap().clone() }
    }
    pub fn go_on(&self) -> Result<(), End> { if self.stop.load(Relaxed) { Err(End::Stopped) } else { Ok(()) } }
    fn wait(&self) { if let Some(t) = self.thread.lock().unwrap().take() { let _ = t.join(); } }
}

/// Other work that takes a while, listed under a name instead of a folder
pub fn run(name: &str, work: impl FnOnce(&Job) -> Result<(), End> + Send + 'static) { start(name, "installing", 0, work) }

fn start(folder: &str, state: &'static str, done: u64, work: impl FnOnce(&Job) -> Result<(), End> + Send + 'static) {
    let job = Arc::new(Job { found: Mutex::default(), stop: false.into(), done: done.into(), state: Mutex::new((state, String::new())), thread: Mutex::new(None) });
    let mine = job.clone();
    // Listed before it starts, so it can always be stopped
    let mut own = job.thread.lock().unwrap();
    JOBS.lock().unwrap().get_or_insert_default().insert(folder.into(), job.clone());
    *own = Some(thread::spawn(move || {
        let end = match work(&mine) {
            Ok(()) => ("ready", String::new()),
            Err(End::Stopped) => ("paused", String::new()),
            Err(End::Retry(e) | End::Failed(e)) => ("paused", e),
        };
        *mine.state.lock().unwrap() = end;
    }));
}

/// Settings can be edited by hand and names come from the internet, so a file may never land outside the model's folder.
fn place(folder: &str, part: &Part) -> Result<PathBuf, String> {
    let to = Path::new(&part.to);
    let plain = !part.to.is_empty() && !part.to.contains(['<', '>', ':', '"', '|', '?', '*', '\\']) && !part.to.contains(|c: char| c.is_control())
        && to.components().all(|c| matches!(c, Component::Normal(_)));
    if !plain { return Err(format!("Strawsherry can't use the file name \"{}\".", part.to)); }
    if !Path::new(folder).is_absolute() { return Err("The model's folder is not a full path.".into()); }
    Ok(Path::new(folder).join(to))
}
fn places(folder: &str, parts: &[Part]) -> Result<Vec<PathBuf>, String> {
    if parts.is_empty() { return Err("Strawsherry doesn't know which files belong to this model. Use Edit, then Replace, to choose them.".into()); }
    parts.iter().map(|p| place(folder, p)).collect()
}
fn partial(file: &Path) -> PathBuf {
    let mut name = file.as_os_str().to_owned();
    name.push(".part");
    name.into()
}
fn length(file: &Path) -> Option<u64> { fs::metadata(file).ok().filter(|m| m.is_file()).map(|m| m.len()) }

/// Files that were there before belong to the user: never overwrite, and never delete later.
fn refuse_existing(files: &[PathBuf]) -> Result<(), String> {
    match files.iter().flat_map(|f| [f.clone(), partial(f)]).find(|f| f.symlink_metadata().is_ok()) {
        Some(f) => Err(format!("{} already exists. If it is this model, select Use my files. Otherwise move it away or choose another folder.", f.display())),
        None => Ok(()),
    }
}

pub fn on_disk(folder: &str, parts: &[Part]) -> Result<Progress, String> {
    let (mut done, mut ready) = (0, true);
    for (file, part) in places(folder, parts)?.iter().zip(parts) {
        if length(file) == Some(part.size) { done += part.size; continue; }
        ready = false;
        done += length(&partial(file)).unwrap_or(0).min(part.size);
    }
    Ok(Progress { state: if ready { "ready" } else { "paused" }, done, error: String::new(), found: Vec::new() })
}

pub fn progress() -> HashMap<String, Progress> {
    JOBS.lock().unwrap().iter().flatten().map(|(folder, j)| (folder.clone(), j.progress())).collect()
}

/// Returns once the job has really ended and its files are closed
pub fn stop(folder: &str) -> Option<Progress> {
    let j = job(folder)?;
    j.stop.store(true, Relaxed);
    j.wait();
    Some(j.progress())
}

/// `fresh`: the first start, when none of the files may exist yet
pub fn download(folder: &str, parts: Vec<Part>, fresh: bool) -> Result<(), String> { download_then(folder, parts, fresh, |_| Ok(())) }

/// `then` runs in the same job, once every file is complete and checked
pub fn download_then(folder: &str, parts: Vec<Part>, fresh: bool, then: impl FnOnce(&Job) -> Result<(), End> + Send + 'static) -> Result<(), String> {
    let files = places(folder, &parts)?;
    if let Some(p) = parts.iter().find(|p| p.from.is_none() && (!hub::valid_repo(&p.repo) || !hub::valid_word(&p.rev)) || p.sha.len() != 64) {
        return Err(format!("The download details of {} are not valid.", p.path));
    }
    // After a restart the last part may not have reached the disk, for example after a power cut
    let restarted = stop(folder).is_none();
    if fresh {
        refuse_existing(&files)?;
        // Claim the folder now, so a problem with it shows before anything is saved
        let first = partial(&files[0]);
        make_folder(&first).and_then(|_| fs::File::create_new(&first)).map_err(|e| format!("Can't write in {folder}: {e}"))?;
    }
    let done = on_disk(folder, &parts)?.done;
    start(folder, "loading", done, move |job| {
        let mut before = 0;
        for (file, part) in files.iter().zip(&parts) {
            if length(file) != Some(part.size) { fetch(job, file, part, before, restarted && !fresh)?; }
            before += part.size;
            job.done.store(before, Relaxed);
        }
        then(job)
    });
    Ok(())
}

fn make_folder(file: &Path) -> io::Result<()> { fs::create_dir_all(file.parent().ok_or(io::ErrorKind::NotFound)?) }
fn disk(e: io::Error) -> End { End::Failed(format!("Could not write the file: {e}")) }

/// Downloads one file, trying again when the connection drops, then checks it and gives it its final name
fn fetch(job: &Job, file: &Path, part: &Part, before: u64, step_back: bool) -> Result<(), End> {
    make_folder(file).map_err(disk)?;
    let temp = partial(file);
    let mut out = fs::OpenOptions::new().create(true).truncate(false).write(true).open(&temp).map_err(disk)?;
    let mut have = out.metadata().map_err(disk)?.len();
    if have > part.size { have = 0; } else if step_back && have < part.size { have = have.saturating_sub(SYNC_EVERY); }
    out.set_len(have).map_err(disk)?;
    let (mut tries, mut several) = (0u32, true);
    while have < part.size {
        let old = have;
        job.done.store(before + have, Relaxed);
        several &= part.size - have > 2 * PIECE;
        let result = if several { receive_pieces(job, &mut out, part, before, &mut have, &mut several) } else { receive(job, &mut out, part, before, &mut have) };
        out.sync_data().map_err(disk)?;
        match result {
            Err(End::Retry(e)) => {
                tries = if have > old { 1 } else { tries + 1 };
                if tries > 5 { return Err(End::Failed(format!("The download stopped: {e} Select Resume to try again."))); }
                for _ in 0..(5 << tries) { job.go_on()?; thread::sleep(Duration::from_millis(100)); }
            }
            other => other?,
        }
    }
    drop(out);
    job.set("checking");
    if !matches(job, &temp, &part.sha, false)? {
        fs::remove_file(&temp).map_err(disk)?;
        job.done.store(before, Relaxed);
        return Err(End::Failed(format!("{} arrived damaged: it doesn't match the published SHA-256. Strawsherry deleted it. Select Resume to download it again.", part.to)));
    }
    fs::rename(&temp, file).map_err(disk)?;
    job.set("loading");
    Ok(())
}

fn lost(e: io::Error) -> End { End::Retry(format!("the connection was lost ({e}).")) }

/// Asks for a file, or for a piece of it. The answer's status is 200, 206 or 416.
fn ask(part: &Part, range: (u64, Option<u64>), terms: &AtomicBool) -> Result<hub::Answer, End> {
    let (host, address) = part.address();
    let as_user = || account::token().map(|token| hub::get_as_user(&address, range, &token).map_err(lost));
    // The token is used only for files that can't be had without it
    let known = if terms.load(Relaxed) { as_user() } else { None };
    let anonymous = known.is_none();
    let mut answer = match known { Some(a) => a?, None => hub::get_range(host, &address, range).map_err(lost)? };
    if part.from.is_none() && matches!(answer.status, 401 | 403) && anonymous && let Some(a) = as_user() { terms.store(true, Relaxed); answer = a?; }
    match answer.status {
        200 | 206 | 416 => Ok(answer),
        408 | 429 | 500.. => Err(End::Retry(format!("{host} answered with error {}.", answer.status))),
        401 | 403 if part.from.is_none() => Err(End::Failed("Hugging Face didn't give access to this model. Check that you accepted its terms on its page and that your account is still connected under Settings, then select Resume.".into())),
        s => Err(End::Failed(format!("{host} refused the file {} (error {s}).", part.path))),
    }
}

/// A piece on its way. Up to three connections may race for a slow one: whoever is ahead adds to it.
struct Piece { start: u64, size: usize, data: Vec<u8>, readers: u32, since: Instant }
#[derive(Default)]
struct Pieces { list: VecDeque<Piece>, end: Option<End>, whole: bool, over: bool, failures: usize }
struct Race { part: Part, terms: AtomicBool, pieces: Mutex<Pieces>, news: Condvar }

impl Race {
    /// Work of one connection at a time, until the race is over
    fn run(&self) {
        let mut p = self.pieces.lock().unwrap();
        while !p.over {
            // A piece nobody reads comes first, then one that takes long: some connections to the same server are 10 times slower than others
            let next = p.list.iter().position(|x| x.readers == 0 && x.data.len() < x.size)
                .or_else(|| p.list.iter().position(|x| x.readers < 3 && x.data.len() < x.size && x.since.elapsed() > Duration::from_secs(4)));
            let Some(i) = next else { p = self.news.wait_timeout(p, Duration::from_millis(500)).unwrap().0; continue };
            let x = &mut p.list[i];
            x.since = Instant::now();
            x.readers += 1;
            let start = x.start;
            drop(p);
            let result = self.read(start);
            p = self.pieces.lock().unwrap();
            if let Some(x) = p.list.iter_mut().find(|x| x.start == start) { x.readers -= 1; }
            match result {
                Ok(()) => continue,
                Err(End::Retry(e)) => {
                    p.failures += 1;
                    if p.failures >= 2 * CONNECTIONS { p.end.get_or_insert(End::Retry(e)); }
                }
                Err(e) => { p.end.get_or_insert(e); }
            }
            self.news.notify_all();
            drop(p);
            thread::sleep(Duration::from_secs(1));
            p = self.pieces.lock().unwrap();
        }
    }

    /// Continues the piece at `start` until it is complete, or another connection is ahead
    fn read(&self, start: u64) -> Result<(), End> {
        let (mut at, size) = match self.pieces.lock().unwrap().list.iter().find(|x| x.start == start) { Some(x) => (x.data.len(), x.size), None => return Ok(()) };
        if at == size { return Ok(()); }
        let mut answer = ask(&self.part, (start + at as u64, Some(start + size as u64 - 1)), &self.terms)?;
        if answer.status != 206 {
            self.pieces.lock().unwrap().whole = true;
            return Err(End::Retry("the server sends only whole files.".into()));
        }
        let mut buf = vec![0u8; 64 << 10];
        while at < size {
            let room = (size - at).min(buf.len());
            let n = answer.read(&mut buf[..room]).map_err(lost)?;
            if n == 0 { return Err(End::Retry("the connection was lost.".into())); }
            at += n;
            let mut p = self.pieces.lock().unwrap();
            if p.over { return Ok(()); }
            let Some(x) = p.list.iter_mut().find(|x| x.start == start) else { return Ok(()) };
            if at <= x.data.len() { return Ok(()); }
            let new = at - x.data.len();
            x.data.extend_from_slice(&buf[n - new..n]);
            p.failures = 0;
            if at == size { self.news.notify_all(); }
        }
        Ok(())
    }
}

/// Reads a big file over several connections. The file on disk still grows from start to end, so its length says how far it is.
/// `several` becomes false when the server can't send pieces.
fn receive_pieces(job: &Job, out: &mut fs::File, part: &Part, before: u64, have: &mut u64, several: &mut bool) -> Result<(), End> {
    let race = Arc::new(Race { part: part.clone(), terms: false.into(), pieces: Mutex::default(), news: Condvar::new() });
    // Not waited for at the end: a silent connection can take a minute to give up
    for _ in 0..CONNECTIONS { let race = race.clone(); thread::spawn(move || race.run()); }
    let result = write_pieces(job, &race, out, part, before, have);
    let mut p = race.pieces.lock().unwrap();
    *several = !p.whole;
    p.over = true;
    p.list.clear();
    race.news.notify_all();
    result
}

fn write_pieces(job: &Job, race: &Race, out: &mut fs::File, part: &Part, before: u64, have: &mut u64) -> Result<(), End> {
    out.set_len(*have).and_then(|_| out.seek(io::SeekFrom::Start(*have))).map_err(disk)?;
    let (mut asked, mut unsynced) = (*have, 0);
    while *have < part.size {
        let (data, end) = {
            let mut p = race.pieces.lock().unwrap();
            while p.list.len() < CONNECTIONS && asked < part.size {
                let size = PIECE.min(part.size - asked);
                p.list.push_back(Piece { start: asked, size: size as usize, data: Vec::new(), readers: 0, since: Instant::now() });
                asked += size;
                race.news.notify_all();
            }
            let complete = |p: &Pieces| p.list.front().is_some_and(|x| x.data.len() == x.size);
            if !complete(&p) && p.end.is_none() { p = race.news.wait_timeout(p, Duration::from_millis(100)).unwrap().0; }
            // Before stopping, what follows on from the file is kept
            let end = if complete(&p) { None } else { job.go_on().err().or_else(|| p.end.take()) };
            if complete(&p) || end.is_some() { (p.list.pop_front().map(|x| x.data).unwrap_or_default(), end) } else {
                job.done.store(before + *have + p.list.front().map_or(0, |x| x.data.len()) as u64, Relaxed);
                continue;
            }
        };
        out.write_all(&data).map_err(disk)?;
        *have += data.len() as u64;
        job.done.store(before + *have, Relaxed);
        if let Some(end) = end { return Err(end); }
        job.go_on()?;
        unsynced += data.len() as u64;
        if unsynced >= SYNC_EVERY { out.sync_data().map_err(disk)?; unsynced = 0; }
    }
    Ok(())
}

/// Reads one answer until the file is complete or the connection ends
fn receive(job: &Job, out: &mut fs::File, part: &Part, before: u64, have: &mut u64) -> Result<(), End> {
    let mut answer = ask(part, (*have, None), &AtomicBool::new(false))?;
    match answer.status {
        206 => {}
        416 => { *have = 0; out.set_len(0).map_err(disk)?; return Err(End::Retry("the server refused to continue the file.".into())); }
        _ => *have = 0, // the server ignored the starting point, so this is the whole file again
    }
    out.set_len(*have).and_then(|_| out.seek(io::SeekFrom::Start(*have))).map_err(disk)?;
    let (mut buf, mut unsynced) = (vec![0u8; MB as usize], 0);
    while *have < part.size {
        job.go_on()?;
        let room = (part.size - *have).min(MB) as usize;
        let n = answer.read(&mut buf[..room]).map_err(lost)?;
        if n == 0 { return Err(End::Retry("the connection was lost.".into())); }
        out.write_all(&buf[..n]).map_err(disk)?;
        *have += n as u64;
        job.done.store(before + *have, Relaxed);
        unsynced += n as u64;
        if unsynced >= SYNC_EVERY { out.sync_data().map_err(disk)?; unsynced = 0; }
    }
    Ok(())
}

struct Hash(BCRYPT_HASH_HANDLE);
impl Drop for Hash {
    fn drop(&mut self) { unsafe { BCryptDestroyHash(self.0) }; }
}

/// Compares a file with its published SHA-256, using Windows' own implementation
fn matches(job: &Job, file: &Path, sha: &str, count: bool) -> Result<bool, End> {
    let read = |e: io::Error| End::Failed(format!("Could not read the file: {e}"));
    let good = |status: i32| if status == 0 { Ok(()) } else { Err(End::Failed(format!("Windows could not compute the SHA-256 (error {status:#x})."))) };
    let mut input = fs::File::open(file).map_err(read)?;
    let mut hash = Hash(null_mut());
    good(unsafe { BCryptCreateHash(BCRYPT_SHA256_ALG_HANDLE, &mut hash.0, null_mut(), 0, null(), 0, 0) })?;
    let mut buf = vec![0u8; MB as usize];
    loop {
        job.go_on()?;
        let n = input.read(&mut buf).map_err(read)?;
        if n == 0 { break; }
        good(unsafe { BCryptHashData(hash.0, buf.as_ptr(), n as u32, 0) })?;
        if count { job.done.fetch_add(n as u64, Relaxed); }
    }
    let mut sum = [0u8; 32];
    good(unsafe { BCryptFinishHash(hash.0, sum.as_mut_ptr(), 32, 0) })?;
    Ok(sum.iter().map(|b| format!("{b:02x}")).collect::<String>().eq_ignore_ascii_case(sha))
}

/// Looks in a folder the user chose for files they already have. Size and SHA-256 decide, so names don't matter.
/// Nothing is changed. The job ends as ready, with each file's place inside the folder in `found`.
pub fn find(folder: &str, parts: Vec<Part>) -> Result<(), String> {
    places(folder, &parts)?;
    let mut files = Vec::new();
    list(Path::new(folder), 3, &mut files).map_err(|e| format!("Could not read {folder}: {e}"))?;
    let root = PathBuf::from(folder);
    start(folder, "checking", 0, move |job| {
        let (mut before, mut found) = (0, Vec::new());
        for part in &parts {
            let mut hit = None;
            for (file, _) in files.iter().filter(|(_, size)| *size == part.size) {
                job.done.store(before, Relaxed);
                if matches(job, file, &part.sha, true)? { hit = Some(file); break; }
            }
            let Some(file) = hit else {
                return Err(End::Failed(format!("This folder has no exact copy of {} ({:.1} GB). It may be another size or version of the model, or an incomplete copy.", part.path, part.size as f64 / 1e9)));
            };
            found.push(file.strip_prefix(&root).unwrap_or(file).to_string_lossy().replace('\\', "/"));
            before += part.size;
            job.done.store(before, Relaxed);
        }
        *job.found.lock().unwrap() = found;
        Ok(())
    });
    Ok(())
}
/// Files in a folder and a few levels below it. Folders that can't be opened are skipped, and links are not followed.
fn list(folder: &Path, levels: u32, into: &mut Vec<(PathBuf, u64)>) -> io::Result<()> {
    for entry in fs::read_dir(folder)?.flatten() {
        let Ok(kind) = entry.file_type() else { continue };
        if kind.is_dir() && levels > 0 { let _ = list(&entry.path(), levels - 1, into); }
        else if kind.is_file() && let Ok(m) = entry.metadata() { into.push((entry.path(), m.len())); }
    }
    Ok(())
}

/// One file of the user's own to put elsewhere. Both places are inside their folders.
#[derive(Deserialize)]
pub struct Step { from: String, to: String }

/// Moves the user's own files to the subfolders where ComfyUI looks for them. Nothing is ever overwritten,
/// and when one file can't be moved, those before it go back.
pub fn sort(from: &str, to: &str, steps: Vec<Step>) -> Result<(), String> {
    let plan = steps.iter().map(|s| {
        let inside = |folder: &str, name: &str| place(folder, &Part::fixed_place(name));
        Ok((inside(from, &s.from)?, inside(to, &s.to)?))
    }).collect::<Result<Vec<_>, String>>()?;
    for (i, (old, new)) in plan.iter().enumerate() {
        if let Err(e) = make_folder(new).and_then(|_| rename_new(old, new)) {
            let stuck = plan[..i].iter().rev().filter(|(old, new)| rename_new(new, old).is_err()).count();
            let why = if new.symlink_metadata().is_ok() { format!("{} already exists.", new.display()) } else { format!("Could not move {}: {e}", old.display()) };
            return Err(format!("{why} {}", if stuck == 0 { "Your files are where they were." } else { "Some files were already moved and could not be put back. Select Use my files again." }));
        }
    }
    Ok(())
}

/// Renames a file on the same drive. Unlike fs::rename, it never replaces a file that is there.
fn rename_new(old: &Path, new: &Path) -> io::Result<()> {
    let wide = |p: &Path| p.as_os_str().encode_wide().chain([0]).collect::<Vec<u16>>();
    if unsafe { MoveFileExW(wide(old).as_ptr(), wide(new).as_ptr(), 0) } == 0 { Err(io::Error::last_os_error()) } else { Ok(()) }
}

/// Makes a model's folder and the subfolders its files belong in
pub fn make_places(folder: &str, subfolders: &[String]) -> Result<(), String> {
    if !Path::new(folder).is_absolute() { return Err("The model's folder is not a full path.".into()); }
    for f in subfolders { make_folder(&place(folder, &Part::fixed_place(&format!("{f}/x")))?).map_err(|e| format!("Can't write in {folder}: {e}"))?; }
    fs::create_dir_all(folder).map_err(|e| format!("Can't write in {folder}: {e}"))
}

/// Puts the files in a second place too. The page saves the new folder first and only then deletes the old files,
/// so there is a complete model in a known place at every moment. The job is listed under the new folder.
pub fn copy(from: &str, to: &str, parts: Vec<Part>) -> Result<(), String> {
    let (old, new) = (places(from, &parts)?, places(to, &parts)?);
    refuse_existing(&new)?;
    fs::create_dir_all(to).map_err(|e| format!("Can't write in {to}: {e}"))?;
    let to = to.to_string();
    start(&to.clone(), "moving", 0, move |job| {
        let mut made = 0;
        let result = old.iter().zip(&new).zip(&parts).try_for_each(|((old, new), part)| { made += 1; copy_one(job, old, new, part) });
        if result.is_err() { let _ = delete_files(&to, &new[..made]); }
        result
    });
    Ok(())
}

fn copy_one(job: &Job, old: &Path, new: &Path, part: &Part) -> Result<(), End> {
    job.go_on()?;
    make_folder(new).map_err(disk)?;
    // On the same drive a second name for the same data is instant. Elsewhere this fails and the data is copied.
    if fs::hard_link(old, new).is_ok() { job.done.fetch_add(part.size, Relaxed); return Ok(()); }
    let temp = partial(new);
    let mut input = fs::File::open(old).map_err(|e| End::Failed(format!("Could not read {}: {e}", old.display())))?;
    let mut out = fs::File::create_new(&temp).map_err(disk)?;
    let mut buf = vec![0u8; MB as usize];
    loop {
        job.go_on()?;
        let n = input.read(&mut buf).map_err(|e| End::Failed(format!("Could not read {}: {e}", old.display())))?;
        if n == 0 { break; }
        out.write_all(&buf[..n]).map_err(disk)?;
        job.done.fetch_add(n as u64, Relaxed);
    }
    out.sync_all().map_err(disk)?;
    drop(out);
    if !matches(job, &temp, &part.sha, false)? { return Err(End::Failed(format!("The copy of {} is damaged. The model stays where it was.", part.to))); }
    fs::rename(&temp, new).map_err(disk)
}

/// Deletes only this model's files, then the folders that are empty because of it
pub fn delete(folder: &str, parts: &[Part]) -> Result<(), String> {
    let files = places(folder, parts)?;
    stop(folder);
    if let Some(jobs) = JOBS.lock().unwrap().as_mut() { jobs.remove(folder); }
    delete_files(folder, &files)
}
fn delete_files(folder: &str, files: &[PathBuf]) -> Result<(), String> {
    for f in files.iter().flat_map(|f| [f.clone(), partial(f)]) {
        match fs::remove_file(&f) {
            Err(e) if e.kind() != io::ErrorKind::NotFound => return Err(format!("Could not delete {}: {e}", f.display())),
            _ => {}
        }
    }
    // remove_dir refuses a folder that still has something in it
    for f in files { for dir in f.ancestors().skip(1).take_while(|d| d.starts_with(folder)) { let _ = fs::remove_dir(dir); } }
    Ok(())
}
