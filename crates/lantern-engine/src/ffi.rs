//! Raw declarations for cpp/lantern_shim.h. Nothing outside this crate should touch these.
#![allow(non_camel_case_types)]
use std::os::raw::{c_char, c_int, c_void};

#[repr(C)]
pub struct lt_model {
    _p: [u8; 0],
}
#[repr(C)]
pub struct lt_session {
    _p: [u8; 0],
}

#[repr(C)]
#[derive(Clone, Copy)]
pub struct lt_params {
    pub temperature: f32,
    pub top_p: f32,
    pub top_k: i32,
    pub repeat_penalty: f32,
    pub seed: u32,
    pub max_tokens: i32,
}

#[repr(C)]
#[derive(Default, Clone, Copy)]
pub struct lt_stats {
    pub n_prompt_tokens: i32,
    pub n_generated_tokens: i32,
    pub stopped_by_limit: i32,
}

#[repr(C)]
pub struct lt_device {
    pub name: [c_char; 64],
    pub description: [c_char; 160],
    pub is_gpu: i32,
    pub memory_free: u64,
    pub memory_total: u64,
}

#[repr(C)]
pub struct lt_model_info {
    pub description: [c_char; 160],
    pub architecture: [c_char; 64],
    pub size_bytes: u64,
    pub n_params: u64,
    pub n_ctx_train: i32,
    pub has_chat_template: i32,
}

pub type lt_token_cb = unsafe extern "C" fn(*const c_char, usize, *mut c_void) -> c_int;

extern "C" {
    pub fn lt_backend_init(dir: *const c_char);
    pub fn lt_device_count() -> c_int;
    pub fn lt_device_get(index: c_int, out: *mut lt_device) -> c_int;
    pub fn lt_model_load(
        path: *const c_char,
        n_gpu_layers: i32,
        use_mmap: c_int,
        err: *mut c_char,
        err_len: usize,
    ) -> *mut lt_model;
    pub fn lt_model_free(m: *mut lt_model);
    pub fn lt_model_get_info(m: *const lt_model, out: *mut lt_model_info);
    pub fn lt_apply_chat_template(
        m: *const lt_model,
        roles: *const *const c_char,
        contents: *const *const c_char,
        n: usize,
        add_assistant_prefix: c_int,
        buf: *mut c_char,
        buf_len: i32,
    ) -> i32;
    pub fn lt_count_tokens(m: *const lt_model, text: *const c_char, len: usize, add_special: c_int) -> i32;
    pub fn lt_session_new(
        m: *mut lt_model,
        n_ctx: u32,
        n_threads: i32,
        err: *mut c_char,
        err_len: usize,
    ) -> *mut lt_session;
    pub fn lt_session_free(s: *mut lt_session);
    pub fn lt_session_n_ctx(s: *const lt_session) -> u32;
    pub fn lt_generate(
        s: *mut lt_session,
        prompt: *const c_char,
        p: *const lt_params,
        projector: *const c_char, rgb: *const u8, width: u32, height: u32,
        cb: lt_token_cb,
        user: *mut c_void,
        cancel: *const c_int,
        stats: *mut lt_stats,
        err: *mut c_char,
        err_len: usize,
    ) -> c_int;
}
