#!/usr/bin/env python3
"""Writes a tiny random-weight llama-architecture GGUF used ONLY to test Lantern's plumbing
(load, stream, cancel, unload). It produces gibberish by design; it is not a real model.

usage: make_test_model.py OUT.gguf
"""
import sys, os
import numpy as np
sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "vendor", "llama.cpp", "gguf-py"))
import gguf

out = sys.argv[1]
rng = np.random.default_rng(7)

tokens, scores, types = [], [], []
def add(t, ty, sc=0.0):
    tokens.append(t.encode()); types.append(ty); scores.append(sc)

add("<unk>", 2); add("<s>", 3); add("</s>", 3)
add("<|im_start|>", 3); add("<|im_end|>", 3)
for i in range(256):
    add(f"<0x{i:02X}>", 6)
add("▁", 1, -1.0)
for c in "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789.,!?'-:;()\n":
    if c != "\n":
        add(c, 1, -2.0)
for w in ["▁the", "▁a", "▁is", "▁and", "▁to", "▁of", "▁Hello", "▁you"]:
    add(w, 1, -0.5)
n_vocab = len(tokens)

n_embd, n_head, n_layer, n_ff, n_ctx = 64, 4, 2, 128, 512
w = gguf.GGUFWriter(out, "llama")
w.add_name("lantern-test-tiny")
w.add_context_length(n_ctx)
w.add_embedding_length(n_embd)
w.add_block_count(n_layer)
w.add_feed_forward_length(n_ff)
w.add_head_count(n_head)
w.add_head_count_kv(n_head)
w.add_layer_norm_rms_eps(1e-5)
w.add_rope_dimension_count(n_embd // n_head)
w.add_vocab_size(n_vocab)
w.add_file_type(0)

w.add_tokenizer_model("llama")
w.add_token_list(tokens)
w.add_token_scores(scores)
w.add_token_types(types)
w.add_bos_token_id(1)
w.add_eos_token_id(4)       # <|im_end|> ends a reply
w.add_unk_token_id(0)
w.add_add_bos_token(False)
w.add_chat_template(
    "{% for m in messages %}<|im_start|>{{ m['role'] }}\n{{ m['content'] }}<|im_end|>\n{% endfor %}"
    "{% if add_generation_prompt %}<|im_start|>assistant\n{% endif %}")

def t(name, *shape, scale=0.08):
    w.add_tensor(name, (rng.standard_normal(shape) * scale).astype(np.float32))
def ones(name, n):
    w.add_tensor(name, np.ones(n, dtype=np.float32))

t("token_embd.weight", n_vocab, n_embd)
ones("output_norm.weight", n_embd)
t("output.weight", n_vocab, n_embd)
for i in range(n_layer):
    ones(f"blk.{i}.attn_norm.weight", n_embd)
    t(f"blk.{i}.attn_q.weight", n_embd, n_embd)
    t(f"blk.{i}.attn_k.weight", n_embd, n_embd)
    t(f"blk.{i}.attn_v.weight", n_embd, n_embd)
    t(f"blk.{i}.attn_output.weight", n_embd, n_embd)
    ones(f"blk.{i}.ffn_norm.weight", n_embd)
    t(f"blk.{i}.ffn_gate.weight", n_ff, n_embd)
    t(f"blk.{i}.ffn_down.weight", n_embd, n_ff)
    t(f"blk.{i}.ffn_up.weight", n_ff, n_embd)

w.write_header_to_file(); w.write_kv_data_to_file(); w.write_tensors_to_file(); w.close()
print("wrote", out, os.path.getsize(out), "bytes")
