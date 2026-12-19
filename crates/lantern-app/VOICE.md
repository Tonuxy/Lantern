# Windows dictation assets

Lantern uses the local whisper.cpp 1.9.5 CLI in the `crates/lantern-app/whisper/` directory. The Windows builds package this folder beside Lantern.exe, separately from the llama.cpp DLLs. The app streams 16 kHz mono WAV via stdin and reads the transcript from stdout. No cloud API or audio file is needed.

## Rebuilding the engines

From the whisper.cpp 1.9.5 source directory, run the following in PowerShell with CMake and the Visual Studio C++ tools installed.

```powershell
foreach ($simd in 'OFF','ON') {
    $out = "build-$simd"
    cmake -S . -B $out -A x64 -DBUILD_SHARED_LIBS=OFF -DWHISPER_BUILD_TESTS=OFF -DWHISPER_BUILD_SERVER=OFF -DGGML_NATIVE=OFF "-DGGML_AVX2=$simd" "-DGGML_FMA=$simd" "-DGGML_F16C=$simd" "-DGGML_AVX=$simd" -DGGML_OPENMP=OFF -DGGML_AVX_VNNI=OFF -DGGML_BMI2=OFF
    cmake --build $out --config Release --target whisper-cli --parallel 5
}
```

Copy build-OFF/bin/Release/whisper-cli.exe to crates/lantern-app/whisper/ as whisper-cli.exe and build-ON/bin/Release/whisper-cli.exe as whisper-avx2.exe. The app chooses the faster build when the CPU supports it.

The multilingual model is [Whisper Base](https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-base.bin). Its SHA-1 in the upstream model list is 465707469ff3a37a2b9b8d8f89f2f99de7299dac. Keep the two MIT license files alongside the assets.
