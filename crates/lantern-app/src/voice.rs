//! Offline voice input. The WebView sends 16 kHz mono PCM, never a path or a command.
use std::{
    io::Write,
    path::Path,
    process::{Command, Stdio},
    sync::Mutex,
};

const RATE: u32 = 16_000;
const BYTE_RATE: u32 = RATE * 2;
static DECODER: Mutex<()> = Mutex::new(());

fn wav_header(len: u32) -> Vec<u8> {
    let mut wav = Vec::with_capacity(44);
    wav.extend(b"RIFF");
    wav.extend((36 + len).to_le_bytes());
    wav.extend(b"WAVEfmt ");
    wav.extend(16u32.to_le_bytes());
    wav.extend(1u16.to_le_bytes()); // signed PCM
    wav.extend(1u16.to_le_bytes()); // mono
    wav.extend(RATE.to_le_bytes());
    wav.extend(BYTE_RATE.to_le_bytes());
    wav.extend(2u16.to_le_bytes());
    wav.extend(16u16.to_le_bytes());
    wav.extend(b"data");
    wav.extend(len.to_le_bytes());
    wav
}

fn transcribe(dir: &Path, pcm: &[u8]) -> Result<String, &'static str> {
    if pcm.len() < 8000 || pcm.len() > BYTE_RATE as usize * 91 || pcm.len() % 2 != 0 {
        return Err("voice.invalid");
    }
    let _guard = DECODER.try_lock().map_err(|_| "voice.busy")?;
    let mut exe = dir.join("whisper-cli.exe");
    #[cfg(target_arch = "x86_64")]
    if is_x86_feature_detected!("avx2")
        && is_x86_feature_detected!("fma")
        && is_x86_feature_detected!("f16c")
        && dir.join("whisper-avx2.exe").is_file()
    {
        exe = dir.join("whisper-avx2.exe");
    }
    let model = dir.join("ggml-base.bin");
    if !exe.is_file() || !model.is_file() {
        return Err("voice.missing");
    }
    let mut cmd = Command::new(exe);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x08000000); // CREATE_NO_WINDOW
    }
    // A non-dash output prefix enables the segment callback for stdin on Windows.
    // No output format is requested, so no file is created.
    let mut child = cmd
        .current_dir(dir)
        .arg("-m")
        .arg("ggml-base.bin")
        .args([
            "-l",
            "auto",
            "-nt",
            "-np",
            "-ng",
            "-bs",
            "1",
            "-bo",
            "1",
            "-of",
            "transcript",
            "-f",
            "-",
        ])
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|_| "voice.failed")?;
    let written = {
        let mut input = child.stdin.take().ok_or("voice.failed")?;
        input
            .write_all(&wav_header(pcm.len() as u32))
            .and_then(|_| input.write_all(pcm))
    };
    let output = child.wait_with_output().map_err(|_| "voice.failed")?;
    if written.is_err() || !output.status.success() {
        return Err("voice.failed");
    }
    let text = String::from_utf8_lossy(&output.stdout)
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ");
    if text.is_empty() || text == "[BLANK_AUDIO]" {
        return Err("voice.silent");
    }
    Ok(text)
}

#[tauri::command(async)]
pub fn dictate(request: tauri::ipc::Request<'_>) -> Result<String, &'static str> {
    let tauri::ipc::InvokeBody::Raw(pcm) = request.body() else {
        return Err("voice.invalid");
    };
    let exe = std::env::current_exe().map_err(|_| "voice.missing")?;
    let dir = exe.parent().ok_or("voice.missing")?.join("whisper");
    transcribe(&dir, pcm)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn rejects_invalid_lengths() {
        for n in [0, 8001, 92 * 32000] {
            assert_eq!(
                transcribe(Path::new("."), &vec![0; n]),
                Err("voice.invalid")
            );
        }
    }
    #[test]
    fn header_is_pcm_mono() {
        let header = wav_header(32000);
        assert_eq!(header.len(), 44);
        assert_eq!(&header[24..28], &16000u32.to_le_bytes());
        assert_eq!(&header[40..], &32000u32.to_le_bytes());
    }

    #[test]
    #[ignore = "requires WHISPER_SAMPLE pointing at whisper.cpp samples/jfk.wav"]
    fn transcribes_speech() {
        let wav = std::fs::read(std::env::var("WHISPER_SAMPLE").unwrap()).unwrap();
        let data = wav.windows(4).position(|w| w == b"data").unwrap() + 8;
        let dir = Path::new(env!("CARGO_MANIFEST_DIR")).join("whisper");
        let text = transcribe(&dir, &wav[data..]).unwrap();
        assert!(text.to_lowercase().contains("fellow americans"), "{text}");
    }
}
