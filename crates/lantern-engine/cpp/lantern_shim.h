// Lantern C++ shim: a tiny, stable C interface over llama.cpp.
// Rust only ever talks to this file, never to llama.cpp directly, so a llama.cpp
// upgrade only means touching lantern_shim.cpp.
#pragma once
#include <stddef.h>
#include <stdint.h>

#ifdef __cplusplus
extern "C" {
#endif

typedef struct lt_model lt_model;
typedef struct lt_session lt_session;

typedef struct {
    float    temperature;     // <= 0 means greedy
    float    top_p;
    int32_t  top_k;
    float    repeat_penalty;
    uint32_t seed;            // 0xFFFFFFFF = random
    int32_t  max_tokens;      // <= 0 means "until the context is full"
} lt_params;

typedef struct {
    int32_t n_prompt_tokens;
    int32_t n_generated_tokens;
    int32_t stopped_by_limit; // 1 if max_tokens or context size ended it
} lt_stats;

typedef struct {
    char     name[64];
    char     description[160];
    int32_t  is_gpu;
    uint64_t memory_free;
    uint64_t memory_total;
} lt_device;

// Return value of lt_generate when the caller asked to cancel.
#define LT_CANCELLED 1

// Called for every piece of text (raw UTF-8 bytes, may end mid-character).
// Return non-zero to stop generation.
typedef int (*lt_token_cb)(const char* bytes, size_t len, void* user);

// Load backends from `dir` (the folder that holds ggml-*.dll / .so), then init llama.cpp.
void lt_backend_init(const char* dir);

int  lt_device_count(void);
int  lt_device_get(int index, lt_device* out);

// `n_gpu_layers`: 0 = CPU only, negative = as many as possible.
// Returns NULL on failure and writes a readable reason into err.
lt_model* lt_model_load(const char* path, int32_t n_gpu_layers, int use_mmap,
                        char* err, size_t err_len);
void      lt_model_free(lt_model* m);

typedef struct {
    char     description[160];
    char     architecture[64];
    uint64_t size_bytes;
    uint64_t n_params;
    int32_t  n_ctx_train;
    int32_t  has_chat_template;
} lt_model_info;
void lt_model_get_info(const lt_model* m, lt_model_info* out);

// Format chat messages with the model's own template. Returns the number of bytes
// needed (call once with buf=NULL to size it), or <0 if the model has no usable template.
int32_t lt_apply_chat_template(const lt_model* m, const char* const* roles,
                               const char* const* contents, size_t n,
                               int add_assistant_prefix, char* buf, int32_t buf_len);

// Count tokens in a text (used to trim long conversations).
int32_t lt_count_tokens(const lt_model* m, const char* text, size_t len, int add_special);

lt_session* lt_session_new(lt_model* m, uint32_t n_ctx, int32_t n_threads,
                           char* err, size_t err_len);
void        lt_session_free(lt_session* s);
uint32_t    lt_session_n_ctx(const lt_session* s);

// Generate a reply for a fully formatted prompt. `cancel` is read between tokens.
// Returns 0 = finished, LT_CANCELLED = stopped by caller, <0 = error (see err).
int lt_generate(lt_session* s, const char* prompt, const lt_params* p,
                const char* projector, const unsigned char* rgb, uint32_t width, uint32_t height,
                lt_token_cb cb, void* user, const volatile int* cancel,
                lt_stats* stats, char* err, size_t err_len);

// The most recent error-level messages llama.cpp printed (helps explain load failures).
size_t lt_last_log(char* buf, size_t buf_len);

#ifdef __cplusplus
}
#endif
