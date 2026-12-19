use std::env;
use std::fs;
use std::path::{Path, PathBuf};

fn main() {
    let manifest = PathBuf::from(env::var("CARGO_MANIFEST_DIR").unwrap());
    let llama_src = manifest.join("../../vendor/llama.cpp");
    println!("cargo:rerun-if-changed=cpp/lantern_shim.cpp");
    println!("cargo:rerun-if-changed=cpp/lantern_shim.h");
    println!("cargo:rerun-if-changed=build.rs");
    println!("cargo:rerun-if-env-changed=LANTERN_LLAMA_DIR");

    let llama_src = env::var("LANTERN_LLAMA_DIR")
        .map(PathBuf::from)
        .unwrap_or(llama_src);
    assert!(
        llama_src.join("CMakeLists.txt").exists(),
        "llama.cpp not found at {} (run scripts/fetch-llama.sh)",
        llama_src.display()
    );

    let sycl = env::var("CARGO_FEATURE_SYCL").is_ok();
    let variants = env::var("CARGO_FEATURE_CPU_VARIANTS").is_ok();

    // Build llama.cpp as shared libraries with every backend as a separate DLL.
    // That lets the app pick the best backend (Intel GPU or fastest CPU) when it starts.
    let mut cfg = cmake::Config::new(&llama_src);
    cfg.define("BUILD_SHARED_LIBS", "ON")
        .define("GGML_BACKEND_DL", "ON")
        .define("GGML_NATIVE", "OFF")
        .define("GGML_CPU_ALL_VARIANTS", if variants { "ON" } else { "OFF" })
        .define("GGML_SYCL", if sycl { "ON" } else { "OFF" })
        .define("LLAMA_BUILD_COMMON", "OFF")
        .define("LLAMA_BUILD_TESTS", "OFF")
        .define("LLAMA_BUILD_TOOLS", "OFF")
        .define("LLAMA_BUILD_MTMD", "ON")
        .define("MTMD_VIDEO", "OFF")
        .define("LLAMA_BUILD_EXAMPLES", "OFF")
        .define("LLAMA_BUILD_SERVER", "OFF")
        .define("LLAMA_BUILD_APP", "OFF")
        .define("LLAMA_OPENSSL", "OFF")
        .define("CMAKE_BUILD_TYPE", "Release")
        .profile("Release");
    // cmake-rs can leave the MSVC release flags with no optimization flag at all, which
    // compiles llama.cpp unoptimized (about 3x slower generation). Pin them explicitly.
    if cfg!(target_env = "msvc") {
        cfg.define("CMAKE_C_FLAGS_RELEASE", "/O2 /Ob2 /DNDEBUG")
            .define("CMAKE_CXX_FLAGS_RELEASE", "/O2 /Ob2 /DNDEBUG");
    } else {
        cfg.define("CMAKE_C_FLAGS_RELEASE", "-O3 -DNDEBUG")
            .define("CMAKE_CXX_FLAGS_RELEASE", "-O3 -DNDEBUG");
    }
    if sycl {
        cfg.define("GGML_SYCL_TARGET", "INTEL");
        if cfg!(windows) {
            // As documented by llama.cpp: Ninja generator, MSVC for C, Intel icx for C++.
            cfg.generator("Ninja")
                .define("CMAKE_C_COMPILER", "cl")
                .define("CMAKE_CXX_COMPILER", "icx");
        } else {
            cfg.define("CMAKE_C_COMPILER", "icx")
                .define("CMAKE_CXX_COMPILER", "icpx");
        }
    }
    let dst = cfg.build();

    // Find where cmake put the libraries.
    let mut lib_dirs = vec![dst.join("lib"), dst.join("lib64"), dst.join("bin")];
    lib_dirs.retain(|d| d.exists());
    for d in &lib_dirs {
        println!("cargo:rustc-link-search=native={}", d.display());
    }
    println!("cargo:rustc-link-lib=dylib=mtmd");
    println!("cargo:rustc-link-lib=dylib=llama");
    println!("cargo:rustc-link-lib=dylib=ggml");
    println!("cargo:rustc-link-lib=dylib=ggml-base");

    // The shim.
    cc::Build::new()
        .cpp(true)
        .std("c++17")
        .file("cpp/lantern_shim.cpp")
        .include("cpp")
        .include(llama_src.join("tools/mtmd"))
        .include(llama_src.join("include"))
        .include(llama_src.join("ggml/include"))
        .warnings(false)
        .compile("lantern_shim");

    // Linux: look next to the executable first, then in the build folder (for dev and tests).
    if cfg!(target_os = "linux") {
        println!("cargo:rustc-link-arg=-Wl,-rpath,$ORIGIN");
        for d in &lib_dirs {
            println!("cargo:rustc-link-arg=-Wl,-rpath,{}", d.display());
        }
    }

    // Collect every runtime library into one folder so packaging can copy it as a unit.
    let out_runtime = PathBuf::from(env::var("OUT_DIR").unwrap()).join("runtime");
    let _ = fs::remove_dir_all(&out_runtime);
    fs::create_dir_all(&out_runtime).unwrap();
    for d in &lib_dirs {
        copy_runtime_libs(d, &out_runtime);
    }
    // Windows has no rpath: the loader only looks next to the .exe, so put the DLLs beside every
    // executable cargo builds (app, tests, examples). target/<profile>/build/<pkg>/out -> target/<profile>
    if cfg!(windows) || env::var("CARGO_CFG_TARGET_OS").map_or(false, |t| t == "windows") {
        if let Some(profile_dir) = PathBuf::from(env::var("OUT_DIR").unwrap()).ancestors().find(|p| p.file_name().is_some_and(|s|s=="build")).and_then(Path::parent).map(|p| p.to_path_buf()) {
            for sub in ["", "deps", "examples"] {
                let d = profile_dir.join(sub);
                let _ = fs::create_dir_all(&d);
                copy_runtime_libs(&out_runtime, &d);
            }
        }
    }
    println!("cargo:rustc-env=LANTERN_RUNTIME_DIR={}", out_runtime.display());
    // Tell dependent build scripts / packaging where the runtime folder is.
    println!("cargo:runtime_dir={}", out_runtime.display());
}

fn copy_runtime_libs(from: &Path, to: &Path) {
    let Ok(rd) = fs::read_dir(from) else { return };
    for e in rd.flatten() {
        let p = e.path();
        let name = p.file_name().unwrap().to_string_lossy().to_string();
        let is_lib = name.ends_with(".dll")
            || name.contains(".so")
            || name.ends_with(".dylib");
        if is_lib {
            let _ = fs::copy(&p, to.join(&name));
        }
    }
}
