LANTERN MODELS FOLDER
=====================

This folder holds the models that are packed inside the installer.

Lantern's own models
  Lantern Ember   ember-v1.gguf          chat
  Lantern Logic   logic-v1.gguf          code and file work (Auto picks it)
  Lantern Iris    iris-v1.safetensors    image generation (not enabled yet)
  Lantern Vision  vision-v1.gguf         image understanding (not enabled yet)

All four come from huggingface.co/Tonuxy/Lantern. Inside the app you can open
the model menu and press Download to fetch whichever ones you need. Downloads
are checked against Hugging Face's published SHA-256 checksum before they are
accepted. If a model has not been uploaded to the repository yet, Lantern says
so instead of pretending it worked.

Packing models into the installer
  1. Copy finished .gguf files here.
  2. (Optional) Describe them in manifest.json in this folder. See
     manifest.example.json. Without it Lantern still works: it uses the file
     name as the model name and guesses the role from the file name.
  3. Build with scripts\build-windows.ps1.

Which model answers which request
  "kind": "chat"   -> general conversation
  "kind": "code"   -> coding and file requests (Auto picks it)
  "kind": "image"  -> image generation (no engine in this build yet)
  "kind": "vision" -> image understanding (no engine in this build yet)

There is one conversation list for everything. Choose Auto in the composer to
let Lantern pick, or pick a model yourself to override Auto.

Notes
  * Only .gguf and .safetensors files are listed as models. This README, the
    manifests and the .json sidecar files are ignored.
  * The installer size grows with your models. A single Windows installer .exe
    can hold about 2 GB. For more, build with:  scripts\build-windows.ps1 -Large
  * Do not commit big model files to git normally (GitHub rejects files over
    100 MB). Use Git LFS or keep this folder outside the repository.
