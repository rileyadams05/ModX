// UnRAR source code may be used in any software to handle
// RAR archives without limitations free of charge, but cannot be
// used to develop RAR (WinRAR) compatible archiver and to
// re-create RAR compression algorithm, which is proprietary.
// Distribution of modified UnRAR source code in separate form
// or as a part of other software is permitted, provided that
// full text of this paragraph, starting from "UnRAR source code"
// words, is included in license, or in documentation if license
// is not available, and in source code comments of resulting package.
use super::{
    tools::{self, Tool},
    *,
};
use std::{collections::HashSet, fs::File, io::Write, path::PathBuf, process::Stdio};

#[derive(Debug)]
pub(super) struct Member {
    pub name: String,
    pub size: u64,
    index: usize,
}
pub(crate) fn clean(name: &str) -> Result<String, String> {
    let path = name.replace('\\', "/");
    if path.len() > 512
        || path.starts_with(['@', '-'])
        || path.split('/').any(|p| !packages::safe_name(p))
    {
        return Err(format!("Unsafe archive path: {name}"));
    }
    Ok(path)
}
fn err(e: impl std::fmt::Display) -> String {
    format!("Cannot read archive: {e}")
}

pub(super) struct Archive {
    pub path: PathBuf,
    pub files: Vec<Member>,
    pub manifest: usize,
    rar: bool,
}
impl Archive {
    pub fn open(path: PathBuf) -> Result<Self, String> {
        let ext = path
            .extension()
            .unwrap_or_default()
            .to_string_lossy()
            .to_ascii_lowercase();
        if !path.is_absolute()
            || !matches!(ext.as_str(), "rar" | "zip")
            || !path.symlink_metadata().map_err(err)?.is_file()
        {
            return Err("Choose a local ZIP or RAR file.".into());
        }
        let file = File::open(&path).map_err(err)?;
        if file.metadata().map_err(err)?.len() > 256 * 1024 * 1024 {
            return Err("Archive exceeds 256 MB.".into());
        }
        let mut files = Vec::new();
        let mut seen = HashSet::new();
        let mut total = 0;
        let mut push =
            |index, name: &str, dir: bool, size: u64, blocked: bool| -> Result<(), String> {
                let name = clean(if dir {
                    name.trim_end_matches(['/', '\\'])
                } else {
                    name
                })?;
                if blocked || !seen.insert(name.to_lowercase()) {
                    return Err(format!("Duplicate, linked, or encrypted entry: {name}"));
                }
                if !dir {
                    if size > 64 * 1024 * 1024 || total + size > 128 * 1024 * 1024 {
                        return Err(
                            "Archive exceeds the 64 MB file or 128 MB expanded limit.".into()
                        );
                    }
                    total += size;
                    files.push(Member { index, name, size });
                }
                Ok(())
            };
        let rar = ext == "rar";
        if rar {
            let rar = unrar_rs::RarArchive::open(file).map_err(err)?;
            if rar.len() > 256 {
                return Err("Too many RAR entries.".into());
            }
            for (i, m) in rar.entries().enumerate() {
                push(
                    i,
                    &m.raw_name,
                    m.is_directory,
                    m.unpacked_size
                        .unwrap_or(if m.is_directory { 0 } else { u64::MAX }),
                    m.is_encrypted
                        || m.is_symlink
                        || m.is_hardlink
                        || m.is_file_copy
                        || m.link_target.is_some()
                        || rar.member_redirection(i).map_err(err)?.is_some(),
                )?;
            }
        } else {
            let mut zip = zip::ZipArchive::new(file).map_err(err)?;
            if zip.len() > 256 {
                return Err("Too many ZIP entries.".into());
            }
            for i in 0..zip.len() {
                let m = zip.by_index_raw(i).map_err(err)?;
                let kind = m.unix_mode().unwrap_or(0) & 0o170000;
                push(
                    i,
                    m.name(),
                    m.is_dir(),
                    m.size(),
                    m.encrypted() || m.is_symlink() || !matches!(kind, 0 | 0o040000 | 0o100000),
                )?;
            }
        }
        let mut manifests = files
            .iter()
            .enumerate()
            .filter(|(_, m)| m.name.rsplit('/').next() == Some("modx.json"));
        let (manifest, metadata) = manifests
            .next()
            .ok_or("The archive must contain modx.json.")?;
        if manifests.next().is_some() || metadata.size > 65536 {
            return Err("Include exactly one modx.json under 64 KB.".into());
        }
        Ok(Self {
            path,
            files,
            manifest,
            rar,
        })
    }
}

pub(super) trait Extractor {
    fn label(&self) -> &str;
    fn read(&self, archive: &Archive, member: &Member) -> Result<Vec<u8>, String>;
}

fn bounded(input: impl Read, size: u64) -> Result<Vec<u8>, String> {
    let mut bytes = Vec::new();
    input.take(size + 1).read_to_end(&mut bytes).map_err(err)?;
    if bytes.len() as u64 != size {
        return Err("Archive entry size mismatch.".into());
    }
    Ok(bytes)
}
pub(super) struct BuiltIn;
impl Extractor for BuiltIn {
    fn label(&self) -> &str {
        tools::OFFLINE_LABEL
    }
    fn read(&self, a: &Archive, m: &Member) -> Result<Vec<u8>, String> {
        let file = File::open(&a.path).map_err(err)?;
        if a.rar {
            let mut rar = unrar_rs::RarArchive::open(file).map_err(err)?;
            struct Sink(Vec<u8>, u64);
            impl Write for Sink {
                fn write(&mut self, buf: &[u8]) -> std::io::Result<usize> {
                    if self.0.len() + buf.len() > self.1 as usize {
                        return Err(std::io::Error::other("RAR entry too large"));
                    }
                    self.0.extend_from_slice(buf);
                    Ok(buf.len())
                }
                fn flush(&mut self) -> std::io::Result<()> {
                    Ok(())
                }
            }
            let mut sink = Sink(Vec::new(), m.size);
            rar.by_index(m.index)
                .map_err(err)?
                .copy_to(&mut sink)
                .map_err(err)?;
            if sink.0.len() as u64 != m.size {
                return Err("RAR size mismatch".into());
            }
            Ok(sink.0)
        } else {
            let mut zip = zip::ZipArchive::new(file).map_err(err)?;
            bounded(zip.by_index(m.index).map_err(err)?, m.size)
        }
    }
}
impl Extractor for Tool {
    fn label(&self) -> &str {
        self.label
    }
    fn read(&self, a: &Archive, m: &Member) -> Result<Vec<u8>, String> {
        let mut cmd = tools::command(&self.path);
        let exe = self
            .path
            .file_name()
            .unwrap_or_default()
            .to_string_lossy()
            .to_ascii_lowercase();
        // Stream a single validated member. Only Mod X chooses the destination paths.
        let native_name = m.name.replace('/', std::path::MAIN_SEPARATOR_STR);
        if exe.starts_with('7') {
            cmd.args(["x", "-so", "-y", "-bsp0", "-bd", "-spd", "-p-", "--"])
                .arg(&a.path)
                .arg(&m.name);
        } else if exe == "winrar.exe" {
            let dest = tempfile::tempdir().map_err(err)?;
            let output = dest.path().join(m.name.rsplit('/').next().unwrap());
            let status = cmd
                .args(["e", "-y", "-inul", "-ibck", "-o+", "-p-", "-cfg-"])
                .arg(&a.path)
                .arg(&native_name)
                .arg(format!("{}\\", dest.path().display()))
                .stdout(Stdio::null())
                .status()
                .map_err(err)?;
            if !status.success() || !output.symlink_metadata().map_err(err)?.is_file() {
                return Err("WinRAR extraction failed".into());
            }
            return bounded(File::open(output).map_err(err)?, m.size);
        } else {
            cmd.args(["p", "-inul", "-p-", "-y", "-cfg-"])
                .arg(&a.path)
                .arg(&native_name);
        }
        let mut child = cmd.stdout(Stdio::piped()).spawn().map_err(err)?;
        let result = bounded(child.stdout.take().unwrap(), m.size);
        if result.is_err() {
            let _ = child.kill();
        }
        if !child.wait().map_err(err)?.success() {
            return Err(format!("{} could not read {}", self.label, m.name));
        }
        result
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use zip::write::SimpleFileOptions;

    #[test]
    fn rejects_unsafe_entries_even_if_not_declared_in_manifest() {
        let temp = tempfile::tempdir().unwrap();
        for (index, name) in ["../outside", "C:/absolute.txt", "linked-file"]
            .iter()
            .enumerate()
        {
            let path = temp.path().join(format!("invalid-{index}.zip"));
            let mut writer = zip::ZipWriter::new(File::create(&path).unwrap());
            let opts =
                SimpleFileOptions::default().compression_method(zip::CompressionMethod::Stored);
            writer.start_file("modx.json", opts).unwrap();
            writer.write_all(b"{}").unwrap();
            if index == 2 {
                writer.add_symlink(*name, "../outside", opts).unwrap();
            } else {
                writer.start_file(*name, opts).unwrap();
            }
            writer.finish().unwrap();
            assert!(Archive::open(path).is_err());
        }
        assert!(!temp.path().join("outside").exists());
    }
}
