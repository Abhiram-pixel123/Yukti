# Isolated Yukti ASR benchmark

This directory is an opt-in experiment. It does not change Yukti's production
voice workflow, backend provider, frontend, parser, authentication, or Docker
configuration.

The runner sends every WAV in a CSV manifest to:

1. Yukti's existing local whisper.cpp HTTP server (`whisper.cpp-base`).
2. SraVaani 1.0 loaded from a local Hugging Face model directory using the
   model card's `AutoModel.from_pretrained(..., trust_remote_code=True)` API.

The SraVaani loader uses CPU explicitly and `local_files_only=True`. It will not
download model files. The expected transcript and each raw prediction are
written unchanged to the results CSV. The summary reports exact matches, WER,
and CER, plus any per-clip errors. No benchmark quality results are claimed
until real recordings and reference transcripts are supplied.

## What the official model material establishes

- The [model card](https://huggingface.co/ARTPARK-IISc/SraVaani-1.0) requires
  agreeing to gated model conditions. It documents the `AutoModel` loading and
  `model.transcribe(..., return_hypotheses=True)` calls. It reports an
  approximately 900 MB FP16 checkpoint and evaluation WERs; those are not
  Yukti benchmark results.
- Its documented inference returns hypothesis text and does not request
  translation. The runner records that text without transliteration or
  language conversion.
- The model card links an official Google Drive archive named
  `sravaani_onnx.zip`, but does not document its graph inputs/outputs, opset,
  runtime/provider requirements, or CPU support on the model-card page. The
  archive and its inference example were not downloaded or executed here.
  Therefore ONNX Runtime compatibility and practical CPU performance remain
  **unverified**. This benchmark uses the documented Hugging Face implementation
  only; `onnxruntime` is intentionally not an assumed dependency.

## Access and local model download (Windows PowerShell)

1. Sign in to Hugging Face and request/accept access on the
   [SraVaani model page](https://huggingface.co/ARTPARK-IISc/SraVaani-1.0).
2. Create a Hugging Face read token in your account settings. Store it locally
   as the `HF_TOKEN` user environment variable using Windows **Environment
   Variables** settings. Do not put it in this repository, a CSV, or a command
   that will be saved in shell history. Open a new PowerShell terminal after
   setting it.
3. From the repository root, create a Python environment and install CPU
   dependencies:

   ```powershell
   py -3.11 -m venv experiments\asr_benchmark\.venv
   .\experiments\asr_benchmark\.venv\Scripts\Activate.ps1
   python -m pip install --upgrade pip
   python -m pip install "torch>=2.4,<3" --index-url https://download.pytorch.org/whl/cpu
   python -m pip install -r experiments\asr_benchmark\requirements.txt
   ```

4. Download the gated repository explicitly to the ignored local `models`
   directory. `hf download` reads `HF_TOKEN` from the process environment:

   ```powershell
   hf download ARTPARK-IISc/SraVaani-1.0 --local-dir experiments\asr_benchmark\models\sravaani-1.0
   ```

   The official model repository includes a roughly 909 MB TorchScript model
   plus its processor, tokenizer, and custom Python files. The script itself
   does not fetch them. Model files, audio, manifests, and result CSVs are
   excluded by this directory's `.gitignore`.

## Prepare real recordings and run both models

1. Put the **same real WAV clips** and their verified transcripts in a local
   folder such as `experiments\asr_benchmark\audio\`. Do not use generated text
   or the dataset utterance text as a substitute for recorded audio.
2. Copy `manifest_template.csv` to `manifest.csv`, then fill one row per clip:
   - `audio_filename`: WAV path relative to the manifest, for example
     `audio\waiter_001.wav`.
   - `expected_transcript`: verified text in the language/script spoken.
   - `language`: `te`, `hi`, `en`, or `auto`. For code-switched clips, set the
     dominant language (`te` or `hi`); mark the mix in `speech_type`.
   - `speech_type`: exactly `Telugu`, `Hindi`, `English`, `Telugu-English`, or
     `Hindi-English`.
   - `notes`: optional recording conditions; leave prediction and metric columns
     empty.
3. Start the existing Whisper service if it is not already running. The current
   Compose configuration exposes it at `http://127.0.0.1:8080`:

   ```powershell
   docker compose up -d whisper
   ```

   This uses the existing Compose service unchanged. Its existing startup
   behavior may download the Whisper base checkpoint if it is not already in
   the Docker volume.
4. From the repository root, run:

   ```powershell
   python experiments\asr_benchmark\benchmark.py `
     --manifest experiments\asr_benchmark\manifest.csv `
     --output experiments\asr_benchmark\results.csv `
     --sravaani-dir experiments\asr_benchmark\models\sravaani-1.0 `
     --whisper-url http://127.0.0.1:8080 `
     --torch-threads 4
   ```

The first clip is run once as an untimed warm-up for each model, then all clips
are timed. The results CSV has one row per model per audio clip. SraVaani model
loading time and sampled process peak RSS are recorded. Whisper loading time
and server RAM are blank because the existing HTTP endpoint does not expose
those measurements; its warm inference time is measured client-side.

WER and CER are computed separately by model and speech type. WER tokenizes on
whitespace; CER counts NFC-normalized Unicode code points. These simple metrics
are useful for comparisons on the same references, but can penalize script and
word-boundary variation; review the raw expected/predicted transcripts and
`notes` column as well. Failed requests are listed in `notes` and excluded from
WER/CER, with failure counts shown in the console summary.
