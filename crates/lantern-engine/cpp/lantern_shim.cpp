#include "lantern_shim.h"

#include "llama.h"
#include "mtmd-helper.h"
#include <memory>
#include "ggml-backend.h"

#include <algorithm>
#include <cstdlib>
#include <cstdio>
#include <cstring>
#include <mutex>
#include <string>
#include <thread>
#include <vector>

struct lt_model {
    llama_model* model = nullptr;
};

struct lt_session {
    lt_model*      owner = nullptr;
    llama_context* ctx   = nullptr;
    // The tokens whose key/value state is currently in the context. Keeping this lets the next
    // turn reuse the whole conversation instead of reading it all over again.
    std::vector<llama_token> cache;
};

// ---------------------------------------------------------------- logging

static std::mutex  g_log_mutex;
static std::string g_log_errors;

static void log_cb(ggml_log_level level, const char* text, void*) {
    if (level != GGML_LOG_LEVEL_ERROR || !text) return;
    std::lock_guard<std::mutex> lock(g_log_mutex);
    g_log_errors += text;
    if (g_log_errors.size() > 4096) g_log_errors.erase(0, g_log_errors.size() - 4096);
}

static void clear_log() {
    std::lock_guard<std::mutex> lock(g_log_mutex);
    g_log_errors.clear();
}

static void set_err(char* err, size_t len, const std::string& msg) {
    if (!err || len == 0) return;
    std::snprintf(err, len, "%s", msg.c_str());
}

static std::string last_line_of_log() {
    std::lock_guard<std::mutex> lock(g_log_mutex);
    std::string s = g_log_errors;
    while (!s.empty() && (s.back() == '\n' || s.back() == '\r')) s.pop_back();
    size_t nl = s.find_last_of('\n');
    return nl == std::string::npos ? s : s.substr(nl + 1);
}

extern "C" size_t lt_last_log(char* buf, size_t buf_len) {
    std::lock_guard<std::mutex> lock(g_log_mutex);
    if (buf && buf_len) std::snprintf(buf, buf_len, "%s", g_log_errors.c_str());
    return g_log_errors.size();
}

// ---------------------------------------------------------------- backends

extern "C" void lt_backend_init(const char* dir) {
    llama_log_set(log_cb, nullptr);
    mtmd_helper_log_set(log_cb, nullptr);
    if (dir && *dir) {
        ggml_backend_load_all_from_path(dir);
    } else {
        ggml_backend_load_all();
    }
    llama_backend_init();
}

extern "C" int lt_device_count(void) {
    return (int)ggml_backend_dev_count();
}

extern "C" int lt_device_get(int index, lt_device* out) {
    if (!out || index < 0 || index >= (int)ggml_backend_dev_count()) return -1;
    ggml_backend_dev_t dev = ggml_backend_dev_get((size_t)index);
    std::snprintf(out->name, sizeof out->name, "%s", ggml_backend_dev_name(dev));
    std::snprintf(out->description, sizeof out->description, "%s", ggml_backend_dev_description(dev));
    out->is_gpu = ggml_backend_dev_type(dev) != GGML_BACKEND_DEVICE_TYPE_CPU ? 1 : 0;
    size_t free_b = 0, total_b = 0;
    ggml_backend_dev_memory(dev, &free_b, &total_b);
    out->memory_free = free_b;
    out->memory_total = total_b;
    return 0;
}

// ---------------------------------------------------------------- models

extern "C" lt_model* lt_model_load(const char* path, int32_t n_gpu_layers, int use_mmap,
                                   char* err, size_t err_len) {
    clear_log();
    llama_model_params mp = llama_model_default_params();
    if (use_mmap && llama_supports_mmap()) mp.load_mode = LLAMA_LOAD_MODE_MMAP;
    mp.n_gpu_layers = n_gpu_layers;

    llama_model* model = nullptr;
    try {
        model = llama_model_load_from_file(path, mp);
    } catch (const std::exception& e) {
        set_err(err, err_len, e.what());
        return nullptr;
    }
    if (!model) {
        std::string why = last_line_of_log();
        set_err(err, err_len, why.empty() ? "llama.cpp could not load this file" : why);
        return nullptr;
    }
    auto* m = new lt_model();
    m->model = model;
    return m;
}

extern "C" void lt_model_free(lt_model* m) {
    if (!m) return;
    if (m->model) llama_model_free(m->model);
    delete m;
}

extern "C" void lt_model_get_info(const lt_model* m, lt_model_info* out) {
    std::memset(out, 0, sizeof *out);
    if (!m || !m->model) return;
    llama_model_desc(m->model, out->description, sizeof out->description);
    out->size_bytes = llama_model_size(m->model);
    out->n_params = llama_model_n_params(m->model);
    out->n_ctx_train = llama_model_n_ctx_train(m->model);
    out->has_chat_template = llama_model_chat_template(m->model, nullptr) != nullptr ? 1 : 0;
    char buf[64] = {0};
    if (llama_model_meta_val_str(m->model, "general.architecture", buf, sizeof buf) > 0)
        std::snprintf(out->architecture, sizeof out->architecture, "%s", buf);
}

extern "C" int32_t lt_apply_chat_template(const lt_model* m, const char* const* roles,
                                          const char* const* contents, size_t n,
                                          int add_assistant_prefix, char* buf, int32_t buf_len) {
    if (!m || !m->model) return -1;
    const char* tmpl = llama_model_chat_template(m->model, nullptr);
    if (!tmpl) return -1;
    std::vector<llama_chat_message> msgs(n);
    for (size_t i = 0; i < n; i++) msgs[i] = {roles[i], contents[i]};
    return llama_chat_apply_template(tmpl, msgs.data(), n, add_assistant_prefix != 0, buf, buf_len);
}

extern "C" int32_t lt_count_tokens(const lt_model* m, const char* text, size_t len, int add_special) {
    if (!m || !m->model) return -1;
    const llama_vocab* vocab = llama_model_get_vocab(m->model);
    int32_t n = llama_tokenize(vocab, text, (int32_t)len, nullptr, 0, add_special != 0, true);
    return n < 0 ? -n : n;
}

// ---------------------------------------------------------------- sessions

extern "C" lt_session* lt_session_new(lt_model* m, uint32_t n_ctx, int32_t n_threads,
                                      char* err, size_t err_len) {
    if (!m || !m->model) {
        set_err(err, err_len, "no model loaded");
        return nullptr;
    }
    clear_log();
    llama_context_params cp = llama_context_default_params();
    cp.n_ctx = n_ctx;
    // A larger batch reads the prompt faster; 2048 is the llama.cpp default ceiling.
    cp.n_batch = std::min<uint32_t>(n_ctx ? n_ctx : 2048, 2048);
    cp.n_ubatch = std::min<uint32_t>(cp.n_batch, 512);
    if (n_threads <= 0) {
        // llama.cpp's built-in default is only 4 threads. Use the machine's cores instead
        // (the same rule llama.cpp's own tools use: half of the logical cores on Windows).
        unsigned hw = std::thread::hardware_concurrency();
        n_threads = hw == 0 ? 4 : (hw <= 4 ? (int32_t)hw : (int32_t)(hw / 2));
    }
    cp.n_threads = n_threads;
    cp.n_threads_batch = n_threads;
    llama_context* ctx = nullptr;
    try {
        ctx = llama_init_from_model(m->model, cp);
    } catch (const std::exception& e) {
        set_err(err, err_len, e.what());
        return nullptr;
    }
    if (!ctx) {
        std::string why = last_line_of_log();
        set_err(err, err_len, why.empty() ? "could not create a context (not enough memory?)" : why);
        return nullptr;
    }
    // llama.cpp's own tools apply the thread counts after creation; doing the same keeps the
    // generation pool at the requested size on every build.
    llama_set_n_threads(ctx, n_threads, n_threads);
    auto* s = new lt_session();
    s->owner = m;
    s->ctx = ctx;
    return s;
}

extern "C" void lt_session_free(lt_session* s) {
    if (!s) return;
    if (s->ctx) llama_free(s->ctx);
    delete s;
}

extern "C" uint32_t lt_session_n_ctx(const lt_session* s) {
    return s && s->ctx ? llama_n_ctx(s->ctx) : 0;
}

// Decode an image and the surrounding text together. The returned M-RoPE
// position may be smaller than the number of occupied context slots.
static int visual_prompt(lt_session* s, const char* prompt, const char* projector,
                         const unsigned char* rgb, uint32_t width, uint32_t height,
                         int32_t& pos, char* err, size_t err_len) {
    try {
        auto cfg = mtmd_context_params_default();
        cfg.use_gpu = false;
        cfg.warmup = false;
        cfg.n_threads = llama_n_threads(s->ctx);
        cfg.image_max_tokens = 1024;
        std::unique_ptr<mtmd_context, decltype(&mtmd_free)> vision(
            mtmd_init_from_file(projector, s->owner->model, cfg), mtmd_free);
        if (!vision) throw std::runtime_error("Could not load the Vision image projector.");
        std::unique_ptr<mtmd_bitmap, decltype(&mtmd_bitmap_free)> bitmap(
            mtmd_bitmap_init(width, height, rgb), mtmd_bitmap_free);
        std::unique_ptr<mtmd_input_chunks, decltype(&mtmd_input_chunks_free)> chunks(
            mtmd_input_chunks_init(), mtmd_input_chunks_free);
        const mtmd_bitmap* images[] = {bitmap.get()};
        mtmd_input_text text{prompt, std::strlen(prompt), false, true};
        if (!bitmap || !chunks || mtmd_tokenize(vision.get(), chunks.get(), &text, images, 1))
            throw std::runtime_error("Could not encode the attached image.");
        const size_t count = mtmd_helper_get_n_tokens(chunks.get());
        if (count >= llama_n_ctx(s->ctx)) return -2;
        if (mtmd_helper_eval_chunks(vision.get(), s->ctx, chunks.get(), 0, 0,
                                    llama_n_batch(s->ctx), true, &pos))
            throw std::runtime_error("Vision failed to process the image.");
        return (int)count;
    } catch (const std::exception& e) {
        set_err(err, err_len, e.what());
        return -3;
    }
}

extern "C" int lt_generate(lt_session* s, const char* prompt, const lt_params* p,
                           const char* projector, const unsigned char* rgb, uint32_t width, uint32_t height,
                           lt_token_cb cb, void* user, const volatile int* cancel,
                           lt_stats* stats, char* err, size_t err_len) {
    if (stats) std::memset(stats, 0, sizeof *stats);
    if (!s || !s->ctx) {
        set_err(err, err_len, "no active session");
        return -1;
    }
    const llama_vocab* vocab = llama_model_get_vocab(s->owner->model);

    // 1. Tokenize. The chat template already adds special tokens, so don't add them twice.
    const int32_t plen = (int32_t)std::strlen(prompt);
    int32_t n_tok = -llama_tokenize(vocab, prompt, plen, nullptr, 0, false, true);
    if (n_tok <= 0) {
        set_err(err, err_len, "the prompt produced no tokens");
        return -1;
    }
    std::vector<llama_token> tokens((size_t)n_tok);
    if (llama_tokenize(vocab, prompt, plen, tokens.data(), n_tok, false, true) < 0) {
        set_err(err, err_len, "tokenization failed");
        return -1;
    }
    const uint32_t n_ctx = llama_n_ctx(s->ctx);
    if ((uint32_t)n_tok >= n_ctx) {
        set_err(err, err_len, "the conversation does not fit in the model's context window");
        return -2;
    }
    if (stats) stats->n_prompt_tokens = n_tok;

    // 2. Reuse what is already in the context. A new turn usually only adds the previous reply
    //    and the new message, so only those new tokens have to be read. This is the difference
    //    between waiting for the whole conversation every turn and starting almost immediately.
    llama_memory_t mem = llama_get_memory(s->ctx);
    const int32_t cached_n = (int32_t)s->cache.size();
    int32_t n_common = 0;
    while (n_common < cached_n && n_common < n_tok &&
           s->cache[(size_t)n_common] == tokens[(size_t)n_common]) {
        n_common++;
    }
    if (cached_n == 0) {
        llama_memory_clear(mem, true);
    }
    // Sampling needs the logits of the last prompt token. If the prompt is already fully
    // cached (for example "try again"), evaluate that token once more to rebuild them.
    if (n_common >= n_tok) n_common = n_tok - 1;
    if (n_common < cached_n) {
        if (!llama_memory_seq_rm(mem, 0, (llama_pos)n_common, -1)) {
            // Some memory types cannot drop only the end; starting clean is always correct.
            llama_memory_clear(mem, true);
            n_common = 0;
        }
    }

    int32_t pos = n_tok;
    if (rgb) {
        s->cache.clear();
        llama_memory_clear(mem, true);
        int count = visual_prompt(s, prompt, projector, rgb, width, height, pos, err, err_len);
        if (count < 0) return count;
        if (stats) stats->n_prompt_tokens = count;
        n_common = n_tok; // mtmd has already evaluated the full prompt
        n_tok = count;
    }

    // 3. Sampler chain.
    llama_sampler_chain_params sp = llama_sampler_chain_default_params();
    llama_sampler* chain = llama_sampler_chain_init(sp);
    if (p->repeat_penalty > 1.0f)
        llama_sampler_chain_add(chain, llama_sampler_init_penalties(llama_vocab_n_tokens(vocab), 64, p->repeat_penalty, 0.0f, 0.0f));
    if (p->temperature <= 0.0f) {
        llama_sampler_chain_add(chain, llama_sampler_init_greedy());
    } else {
        if (p->top_k > 0) llama_sampler_chain_add(chain, llama_sampler_init_top_k(p->top_k));
        if (p->top_p > 0.0f && p->top_p < 1.0f) llama_sampler_chain_add(chain, llama_sampler_init_top_p(p->top_p, 1));
        llama_sampler_chain_add(chain, llama_sampler_init_temp(p->temperature));
        llama_sampler_chain_add(chain, llama_sampler_init_dist(p->seed));
    }

    // 4. Feed only the new part of the prompt, then generate one token at a time.
    int result = 0;
    const int32_t n_batch = (int32_t)llama_n_batch(s->ctx);
    // Read the prompt in smaller pieces than the maximum batch so Stop reacts within a
    // fraction of a second even while a long conversation is being read.
    const int32_t n_step = std::min<int32_t>(n_batch, 512);
    for (int32_t i = n_common; !rgb && i < n_tok && result == 0; i += n_step) {
        if (cancel && *cancel) { result = LT_CANCELLED; break; }
        int32_t n = std::min(n_step, n_tok - i);
        llama_batch batch = llama_batch_get_one(tokens.data() + i, n);
        if (llama_decode(s->ctx, batch) != 0) {
            set_err(err, err_len, "failed while reading the prompt (out of memory?)");
            result = -3;
        }
    }
    for (int32_t i = 0; !rgb && i < n_tok; i++) llama_sampler_accept(chain, tokens[(size_t)i]);

    if (!rgb && result == 0) {
        s->cache.assign(tokens.begin(), tokens.end());
    }

    int32_t n_gen = 0;
    const int32_t limit = p->max_tokens > 0 ? p->max_tokens : (int32_t)n_ctx;
    char piece[256];
    // An explicit batch with a position and sequence id per token. The convenience
    // llama_batch_get_one() leaves positions unset, which makes llama.cpp re-derive them on every
    // step and costs several times the speed of a generation.
    llama_batch gen_batch = llama_batch_init(1, 0, 1);
    while (result == 0) {
        if (cancel && *cancel) { result = LT_CANCELLED; break; }
        if (n_gen >= limit || (uint32_t)(n_tok + n_gen) >= n_ctx) {
            if (stats) stats->stopped_by_limit = 1;
            break;
        }
        llama_token tok = llama_sampler_sample(chain, s->ctx, -1);
        if (llama_vocab_is_eog(vocab, tok)) break;
        llama_sampler_accept(chain, tok);

        int32_t len = llama_token_to_piece(vocab, tok, piece, sizeof piece, 0, true);
        if (len > 0 && cb && cb(piece, (size_t)len, user) != 0) { result = LT_CANCELLED; break; }

        gen_batch.n_tokens = 1;
        gen_batch.token[0] = tok;
        gen_batch.pos[0] = pos;
        gen_batch.n_seq_id[0] = 1;
        gen_batch.seq_id[0][0] = 0;
        gen_batch.logits[0] = 1;
        if (llama_decode(s->ctx, gen_batch) != 0) {
            set_err(err, err_len, "failed while generating (out of memory?)");
            result = -3;
            break;
        }
        if (!rgb) s->cache.push_back(tok);
        n_gen++;
        pos++;
    }
    llama_batch_free(gen_batch);
    if (result != 0) {
        // A half-finished turn is not a safe prefix to build on.
        llama_memory_clear(mem, true);
        s->cache.clear();
    }
    if (stats) stats->n_generated_tokens = n_gen;
    llama_sampler_free(chain);
    return result;
}
