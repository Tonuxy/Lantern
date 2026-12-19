use crate::ffi;
use serde::{Deserialize, Serialize};
use std::ffi::{CStr, CString};
use std::os::raw::{c_char, c_int, c_void};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicI32, Ordering};
use std::sync::Once;

// ------------------------------------------------------------------ errors

#[derive(Debug, thiserror::Error)]
pub enum EngineError {
    #[error("model file not found: {0}")]
    FileNotFound(PathBuf),
    #[error("this does not look like a GGUF model file: {0}")]
    NotGguf(PathBuf),
    #[error("not enough memory to load this model: it needs about {needed_mb} MB but only about {available_mb} MB is free. Close other programs or choose a smaller model.")]
    InsufficientMemory { needed_mb: u64, available_mb: u64 },
    #[error("a GPU was requested but no compatible GPU backend is available")]
    NoGpu,
    #[error("the model could not be loaded: {0}")]
    LoadFailed(String),
    #[error("no model is loaded")]
    NoModelLoaded,
    #[error("generation failed: {0}")]
    GenerationFailed(String),
    #[error("the message is too long for this model's context window")]
    ContextTooSmall,
}

pub type Result<T> = std::result::Result<T, EngineError>;

// ------------------------------------------------------------------ backend

static INIT: Once = Once::new();

/// Starts llama.cpp once per process and reports the hardware it found.
pub struct Backend;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DeviceInfo {
    pub name: String,
    pub description: String,
    pub is_gpu: bool,
    pub memory_free_mb: u64,
    pub memory_total_mb: u64,
}

impl Backend {
    /// `runtime_dir` is the folder holding the ggml/llama libraries and backend plug-ins.
    pub fn init(runtime_dir: Option<&Path>) {
        INIT.call_once(|| {
            let dir = runtime_dir.map(|p| CString::new(p.to_string_lossy().as_bytes()).unwrap());
            unsafe {
                ffi::lt_backend_init(dir.as_ref().map_or(std::ptr::null(), |d| d.as_ptr()));
            }
        });
    }

    pub fn devices() -> Vec<DeviceInfo> {
        let n = unsafe { ffi::lt_device_count() };
        (0..n)
            .filter_map(|i| {
                let mut d: ffi::lt_device = unsafe { std::mem::zeroed() };
                if unsafe { ffi::lt_device_get(i, &mut d) } != 0 {
                    return None;
                }
                Some(DeviceInfo {
                    name: cstr(&d.name),
                    description: cstr(&d.description),
                    is_gpu: d.is_gpu != 0,
                    memory_free_mb: d.memory_free / (1024 * 1024),
                    memory_total_mb: d.memory_total / (1024 * 1024),
                })
            })
            .collect()
    }

    pub fn has_gpu() -> bool {
        Self::devices().iter().any(|d| d.is_gpu)
    }
}

fn cstr(buf: &[c_char]) -> String {
    unsafe { CStr::from_ptr(buf.as_ptr()) }.to_string_lossy().into_owned()
}

// ------------------------------------------------------------------ options

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Compute {
    /// Use the GPU if there is one, otherwise the CPU.
    Auto,
    Cpu,
    Gpu,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct LoadOptions {
    pub compute: Compute,
    /// Context window in tokens. 0 = pick a sensible size from the model and available memory.
    pub n_ctx: u32,
    /// 0 = let llama.cpp decide.
    pub n_threads: i32,
}

impl Default for LoadOptions {
    fn default() -> Self {
        Self { compute: Compute::Auto, n_ctx: 0, n_threads: 0 }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct GenerationParams {
    pub temperature: f32,
    pub top_p: f32,
    pub top_k: i32,
    pub repeat_penalty: f32,
    pub max_tokens: i32,
    pub seed: Option<u32>,
}

impl Default for GenerationParams {
    fn default() -> Self {
        Self { temperature: 0.7, top_p: 0.9, top_k: 40, repeat_penalty: 1.1, max_tokens: 1024, seed: None }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ChatMessage {
    pub role: String, // "system" | "user" | "assistant"
    pub content: String,
}

impl ChatMessage {
    pub fn new(role: &str, content: &str) -> Self {
        Self { role: role.into(), content: content.into() }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ModelDetails {
    pub description: String,
    pub architecture: String,
    pub size_mb: u64,
    pub parameters_millions: u64,
    pub trained_context: u32,
    pub active_context: u32,
    pub has_chat_template: bool,
    pub on_gpu: bool,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct GenerationStats {
    pub prompt_tokens: u32,
    pub generated_tokens: u32,
    pub cancelled: bool,
    pub hit_limit: bool,
    pub seconds: f32,
}

// ------------------------------------------------------------------ engine

struct Loaded {
    model: *mut ffi::lt_model,
    session: *mut ffi::lt_session,
    n_ctx: u32,
    details: ModelDetails,
}

/// Holds at most one loaded model. Wrap in a `Mutex` to share between threads.
pub struct Engine {
    loaded: Option<Loaded>,
}

// The raw pointers are only ever used through `&mut self`, so moving an Engine between threads is fine.
unsafe impl Send for Engine {}

impl Default for Engine {
    fn default() -> Self {
        Self::new()
    }
}

impl Engine {
    pub fn new() -> Self {
        Self { loaded: None }
    }

    pub fn is_loaded(&self) -> bool {
        self.loaded.is_some()
    }

    pub fn details(&self) -> Option<&ModelDetails> {
        self.loaded.as_ref().map(|l| &l.details)
    }

    /// Loads a model, unloading the previous one first (so switching never holds two in memory).
    pub fn load(&mut self, path: &Path, opts: &LoadOptions) -> Result<ModelDetails> {
        self.load_inner(path,opts,false)
    }

    /// During a sequential model switch, permit a bounded portion of a CPU
    /// model to remain file-backed. Keep context and working buffers in RAM.
    pub fn load_after_vision(&mut self,path:&Path,opts:&LoadOptions)->Result<ModelDetails>{
        self.load_inner(path,opts,true)
    }

    fn load_inner(&mut self,path:&Path,opts:&LoadOptions,after_vision:bool)->Result<ModelDetails>{
        if !path.is_file() {
            return Err(EngineError::FileNotFound(path.to_path_buf()));
        }
        check_gguf_magic(path)?;
        self.unload();

        let devices = Backend::devices();
        let gpu_free: u64 = devices.iter().filter(|d| d.is_gpu).map(|d| d.memory_free_mb).sum();
        let cpu_free: u64 = devices.iter().filter(|d| !d.is_gpu).map(|d| d.memory_free_mb).sum();
        let has_gpu = gpu_free > 0 || devices.iter().any(|d| d.is_gpu);

        let use_gpu = match opts.compute {
            Compute::Cpu => false,
            Compute::Auto => has_gpu,
            Compute::Gpu if has_gpu => true,
            Compute::Gpu => return Err(EngineError::NoGpu),
        };

        // Resource check. Weights go to the GPU when offloaded, otherwise into system memory.
        let file_mb = std::fs::metadata(path).map(|m| m.len() / (1024 * 1024)).unwrap_or(0);
        let needed_mb = file_mb + file_mb / 10 + 256; // weights + working buffers
        let available_mb = if use_gpu { gpu_free + cpu_free } else { cpu_free };
        let paged = after_vision && cfg!(windows) && !use_gpu && file_mb<=6144
            && available_mb >= file_mb*6/10 + 384 && available_mb<needed_mb;
        if available_mb > 0 && needed_mb > available_mb && !paged {
            return Err(EngineError::InsufficientMemory { needed_mb, available_mb });
        }

        let cpath = CString::new(path.to_string_lossy().as_bytes())
            .map_err(|_| EngineError::LoadFailed("invalid path".into()))?;
        let mut err = [0 as c_char; 512];
        let model = unsafe {
            ffi::lt_model_load(cpath.as_ptr(), if use_gpu { -1 } else { 0 }, 1, err.as_mut_ptr(), err.len())
        };
        if model.is_null() {
            return Err(EngineError::LoadFailed(cstr(&err)));
        }

        let mut info: ffi::lt_model_info = unsafe { std::mem::zeroed() };
        unsafe { ffi::lt_model_get_info(model, &mut info) };

        // Context size: ask for the caller's choice, otherwise 4096 capped by what the model was trained for.
        let trained = info.n_ctx_train.max(0) as u32;
        let mut n_ctx = if opts.n_ctx > 0 { opts.n_ctx } else { 4096 };
        if paged { n_ctx=n_ctx.min(4096); }
        if trained > 0 {
            n_ctx = n_ctx.min(trained);
        }

        let session = unsafe { ffi::lt_session_new(model, n_ctx, opts.n_threads, err.as_mut_ptr(), err.len()) };
        if session.is_null() {
            unsafe { ffi::lt_model_free(model) };
            return Err(EngineError::LoadFailed(cstr(&err)));
        }
        let active = unsafe { ffi::lt_session_n_ctx(session) };

        let details = ModelDetails {
            description: cstr(&info.description),
            architecture: cstr(&info.architecture),
            size_mb: info.size_bytes / (1024 * 1024),
            parameters_millions: info.n_params / 1_000_000,
            trained_context: trained,
            active_context: active,
            has_chat_template: info.has_chat_template != 0,
            on_gpu: use_gpu,
        };
        self.loaded = Some(Loaded { model, session, n_ctx: active, details: details.clone() });
        Ok(details)
    }

    pub fn unload(&mut self) {
        if let Some(l) = self.loaded.take() {
            unsafe {
                ffi::lt_session_free(l.session);
                ffi::lt_model_free(l.model);
            }
        }
    }

    /// Counts tokens in a piece of text with the loaded model's tokenizer.
    pub fn count_tokens(&self, text: &str) -> Result<u32> {
        let l = self.loaded.as_ref().ok_or(EngineError::NoModelLoaded)?;
        let n = unsafe { ffi::lt_count_tokens(l.model, text.as_ptr() as *const c_char, text.len(), 0) };
        Ok(n.max(0) as u32)
    }

    /// Runs one chat turn. `on_text` receives each newly generated piece of text; return `false` to stop.
    /// Setting `cancel` to true also stops it. Old messages are dropped (never the system prompt or the
    /// newest message) when the conversation would not fit in the context window.
    pub fn chat(
        &mut self,
        messages: &[ChatMessage],
        params: &GenerationParams,
        cancel: &AtomicBool,
        on_text: impl FnMut(&str) -> bool,
    ) -> Result<GenerationStats> {
        self.generate(messages,params,cancel,None,on_text)
    }

    pub fn vision(&mut self, messages:&[ChatMessage], params:&GenerationParams, cancel:&AtomicBool,
                  projector:&Path, image:(&[u8],u32,u32), on_text:impl FnMut(&str)->bool)->Result<GenerationStats>{
        let (rgb,w,h)=image;
        if w==0 || h==0 || w>2048 || h>2048 || rgb.len()!=w as usize*h as usize*3 {
            return Err(EngineError::GenerationFailed("Invalid image dimensions".into()))
        }
        let path=CString::new(projector.to_string_lossy().as_bytes()).map_err(|_|EngineError::FileNotFound(projector.into()))?;
        self.generate(messages,params,cancel,Some((&path,rgb,w,h)),on_text)
    }

    fn generate(&mut self,messages:&[ChatMessage],params:&GenerationParams,cancel:&AtomicBool,
                image:Option<(&CString,&[u8],u32,u32)>,mut on_text:impl FnMut(&str)->bool)->Result<GenerationStats>{
        let n_ctx = self.loaded.as_ref().ok_or(EngineError::NoModelLoaded)?.n_ctx;
        let reserve = (params.max_tokens.max(64) as u32).min(n_ctx / 2);
        let budget = n_ctx.saturating_sub(reserve);
        let prompt = self.fit_prompt(messages, budget)?;
        let l = self.loaded.as_ref().unwrap();

        let cprompt = CString::new(prompt.replace('\0', "")).unwrap();
        let p = ffi::lt_params {
            temperature: params.temperature,
            top_p: params.top_p,
            top_k: params.top_k,
            repeat_penalty: params.repeat_penalty,
            seed: params.seed.unwrap_or(0xFFFF_FFFF),
            max_tokens: params.max_tokens.min(reserve as i32).max(1),
        };

        struct Ctx<'a> {
            pending: Vec<u8>,
            on_text: &'a mut dyn FnMut(&str) -> bool,
            stop: bool,
        }
        unsafe extern "C" fn trampoline(bytes: *const c_char, len: usize, user: *mut c_void) -> c_int {
            let ctx = &mut *(user as *mut Ctx);
            ctx.pending.extend_from_slice(std::slice::from_raw_parts(bytes as *const u8, len));
            // Only hand over complete UTF-8; keep a trailing partial character for the next token.
            let valid = match std::str::from_utf8(&ctx.pending) {
                Ok(_) => ctx.pending.len(),
                Err(e) if e.error_len().is_none() => e.valid_up_to(),
                Err(_) => {
                    let s = String::from_utf8_lossy(&ctx.pending).into_owned();
                    ctx.pending.clear();
                    ctx.pending.extend_from_slice(s.as_bytes());
                    ctx.pending.len()
                }
            };
            if valid > 0 {
                let text = String::from_utf8_unchecked(ctx.pending.drain(..valid).collect());
                let r = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| (ctx.on_text)(&text)));
                if r.unwrap_or(false) == false {
                    ctx.stop = true;
                    return 1;
                }
            }
            0
        }

        let mut ctx = Ctx { pending: Vec::new(), on_text: &mut on_text, stop: false };
        let cancel_flag = AtomicI32::new(0);
        // Bridge the AtomicBool into the int the C++ side polls. A tiny watcher thread keeps them in sync.
        let done = AtomicBool::new(false);
        let mut stats = ffi::lt_stats::default();
        let mut err = [0 as c_char; 512];
        let started = std::time::Instant::now();

        let rc = std::thread::scope(|scope| {
            scope.spawn(|| {
                while !done.load(Ordering::Relaxed) {
                    if cancel.load(Ordering::Relaxed) {
                        cancel_flag.store(1, Ordering::Relaxed);
                    }
                    std::thread::sleep(std::time::Duration::from_millis(10));
                }
            });
            let rc = unsafe {
                ffi::lt_generate(
                    l.session,
                    cprompt.as_ptr(),
                    &p,
                    image.map_or(std::ptr::null(),|v|v.0.as_ptr()),
                    image.map_or(std::ptr::null(),|v|v.1.as_ptr()),
                    image.map_or(0,|v|v.2),image.map_or(0,|v|v.3),
                    trampoline,
                    &mut ctx as *mut Ctx as *mut c_void,
                    cancel_flag.as_ptr(),
                    &mut stats,
                    err.as_mut_ptr(),
                    err.len(),
                )
            };
            done.store(true, Ordering::Relaxed);
            rc
        });

        // Flush anything left (a broken final character becomes the replacement character).
        if !ctx.pending.is_empty() {
            let tail = String::from_utf8_lossy(&ctx.pending).into_owned();
            (ctx.on_text)(&tail);
        }

        match rc {
            0 | 1 => Ok(GenerationStats {
                prompt_tokens: stats.n_prompt_tokens as u32,
                generated_tokens: stats.n_generated_tokens as u32,
                cancelled: rc == 1,
                hit_limit: stats.stopped_by_limit != 0,
                seconds: started.elapsed().as_secs_f32(),
            }),
            -2 => Err(EngineError::ContextTooSmall),
            _ => Err(EngineError::GenerationFailed(cstr(&err))),
        }
    }

    /// Formats messages with the model's template and drops the oldest turns until it fits `budget` tokens.
    fn fit_prompt(&self, messages: &[ChatMessage], budget: u32) -> Result<String> {
        let l = self.loaded.as_ref().ok_or(EngineError::NoModelLoaded)?;
        let has_system = messages.first().map_or(false, |m| m.role == "system");
        let first_droppable = if has_system { 1 } else { 0 };
        let mut start = first_droppable;
        loop {
            let mut view: Vec<&ChatMessage> = Vec::new();
            if has_system {
                view.push(&messages[0]);
            }
            view.extend(messages[start..].iter());
            let prompt = self.format_prompt(l, &view);
            let tokens = unsafe { ffi::lt_count_tokens(l.model, prompt.as_ptr() as *const c_char, prompt.len(), 0) };
            if (tokens.max(0) as u32) <= budget {
                return Ok(prompt);
            }
            // Keep at least the newest message.
            if messages.len() - start <= 1 {
                return Err(EngineError::ContextTooSmall);
            }
            start += 1;
            // Don't leave an assistant reply dangling at the front.
            while start < messages.len() - 1 && messages[start].role == "assistant" {
                start += 1;
            }
        }
    }

    fn format_prompt(&self, l: &Loaded, msgs: &[&ChatMessage]) -> String {
        let roles: Vec<CString> = msgs.iter().map(|m| CString::new(m.role.replace('\0', "")).unwrap()).collect();
        let contents: Vec<CString> = msgs.iter().map(|m| CString::new(m.content.replace('\0', "")).unwrap()).collect();
        let rp: Vec<*const c_char> = roles.iter().map(|c| c.as_ptr()).collect();
        let cp: Vec<*const c_char> = contents.iter().map(|c| c.as_ptr()).collect();

        let need = unsafe {
            ffi::lt_apply_chat_template(l.model, rp.as_ptr(), cp.as_ptr(), msgs.len(), 1, std::ptr::null_mut(), 0)
        };
        if need > 0 {
            let mut buf = vec![0u8; need as usize + 1];
            let n = unsafe {
                ffi::lt_apply_chat_template(
                    l.model, rp.as_ptr(), cp.as_ptr(), msgs.len(), 1,
                    buf.as_mut_ptr() as *mut c_char, buf.len() as i32,
                )
            };
            if n > 0 {
                buf.truncate(n as usize);
                return String::from_utf8_lossy(&buf).into_owned();
            }
        }
        // The model carries no template: fall back to the widely used ChatML layout.
        let mut s = String::new();
        for m in msgs {
            s.push_str(&format!("<|im_start|>{}\n{}<|im_end|>\n", m.role, m.content));
        }
        s.push_str("<|im_start|>assistant\n");
        s
    }
}

impl Drop for Engine {
    fn drop(&mut self) {
        self.unload();
    }
}

fn check_gguf_magic(path: &Path) -> Result<()> {
    use std::io::Read;
    let mut magic = [0u8; 4];
    let ok = std::fs::File::open(path).and_then(|mut f| f.read_exact(&mut magic)).is_ok();
    if ok && &magic == b"GGUF" {
        Ok(())
    } else {
        Err(EngineError::NotGguf(path.to_path_buf()))
    }
}

/// Where the runtime libraries were collected at build time (used by tests and dev runs).
pub fn dev_runtime_dir() -> PathBuf {
    PathBuf::from(env!("LANTERN_RUNTIME_DIR"))
}
