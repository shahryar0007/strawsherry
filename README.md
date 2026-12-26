<div align="center">

<img src="ui/icon.svg" width="128" alt="Strawsherry's icon: a strawberry with a terminal prompt on it">

# Strawsherry

**Run AI models on your own Windows PC.**<br>
Find one that fits, download it, and open it with one command.

[![Download](https://img.shields.io/github/v/release/shahryar0007/strawsherry?label=download&color=f0683a)](https://github.com/shahryar0007/strawsherry/releases/latest)
[![Licence: MIT](https://img.shields.io/badge/licence-MIT-2f9e44)](LICENSE)
![Windows 10 and 11](https://img.shields.io/badge/Windows-10%20%7C%2011-8464e0)
![Built with Rust](https://img.shields.io/badge/built%20with-Rust-d3173f)

[**Download**](https://github.com/shahryar0007/strawsherry/releases/latest) · [Quick start](#quick-start) · [Tutorials](#tutorials) · [Troubleshooting](#troubleshooting) · [Build it yourself](#build-it-yourself)

<picture>
  <source media="(prefers-color-scheme: light)" srcset="docs/images/model-light.png">
  <img src="docs/images/model-dark.png" width="860" alt="A model's page: the command sherry coder, a download button, and a bar that shows how much graphics memory the model needs">
</picture>

</div>

## What it does

```
sherry coder
```

That one command loads the model you named `coder`, opens the coding agent [opencode](https://github.com/anomalyco/opencode) in your terminal with it, and unloads it when you close opencode.

- **Shows what fits before you download.** Strawsherry compares each model with your graphics card and RAM.
- **Finds models for your PC.** Browse language, image and video models from Hugging Face, newest or most popular first.
- **Downloads safely.** Pause and resume, also after a restart. Every model file is checked against its published SHA-256.
- **Stays on your PC.** Language models run locally, and opencode can use only the model you opened.
- **Asks first.** Choose per model whether it must ask before it edits files, runs commands or uses the internet.
- **Is small.** One program of about 3.5 MB. It installs no other tool until you ask.

The app is called Strawsherry; the command is the shorter `sherry`.

## What you need

| | |
|---|---|
| **Windows** | Windows 11, or Windows 10 with [Microsoft Edge WebView2](https://developer.microsoft.com/microsoft-edge/webview2/) (most PCs have it). Not yet tested on a real Windows 10 PC. |
| **Graphics card** | Best: NVIDIA GeForce RTX (20-series or newer), AMD Radeon RX or Intel Arc, with a current driver. AMD and Intel cards are not yet tested. |
| **Disk space** | Often 5 to 20 GB for each model |

> [!WARNING]
> **Without such a card, models can be very slow.** Language models in GGUF format then run on the processor, where an answer can take minutes, so choose small ones. Image and video models don't run without a card. Strawsherry doesn't switch on integrated graphics, because some models give garbled answers there.

## Quick start

1. Download `sherry.exe` from the [latest release](https://github.com/shahryar0007/strawsherry/releases/latest). Put it in a folder of its own, for example `C:\Sherry`, and open it.
2. Open **Settings** and install the tools suggested for your PC. For language models that is opencode and Ollama.
3. In **Settings**, set up the **Terminal command**, so that `sherry` works in every new terminal.
4. Open **Find models**, choose one marked **Fits**, select **Add** and give it a short name, such as `coder`.
5. Select **Download**. When it is done, open a terminal in your project's folder and type:

   ```
   sherry coder
   ```

> [!NOTE]
> The program is not signed yet, so Windows may say that it protected your PC. If you downloaded it from this page, select **More info**, then **Run anyway**. To check the file first, see [Check your download](#check-your-download).

## Tutorials

- [Find a model that fits](#find-a-model-that-fits)
- [Add a model with a link](#add-a-model-with-a-link)
- [Code with a model in the terminal](#code-with-a-model-in-the-terminal)
- [Make images and video](#make-images-and-video)
- [Use model files you already have](#use-model-files-you-already-have)
- [Download a model that needs approval](#download-a-model-that-needs-approval)
- [Choose what a model may do](#choose-what-a-model-may-do)
- [Set the context length and RAM limit](#set-the-context-length-and-ram-limit)
- [Change folders](#change-folders)
- [Update or remove](#update-or-remove)

### Find a model that fits

<picture>
  <source media="(prefers-color-scheme: light)" srcset="docs/images/find-light.png">
  <img src="docs/images/find-dark.png" width="860" alt="Find models: a list of language models, each marked Fits or Tight, with search and filters">
</picture>

Open **Find models** and choose **Language**, **Image** or **Video**. Older models load as you scroll. Each one has a label:

| Label | Meaning |
|---|---|
| **Fits** | It should fit on your graphics card completely. Choose this for the best speed. |
| **Tight** | It is larger than your card can offer. Part of it may have to wait in RAM, which is slower. |
| **Short context** | It fits, but it was made for less than 64K of context, which is little for coding. |
| **Very slow** | It runs on the processor, because your PC has no suitable graphics card. |
| **Too big** | It needs more memory than your PC can offer. |
| **Won't run** | Its format or your graphics card is not supported. |

**Find models** lists only models that suit your PC, so you see the last two labels only on models you add with a link. The labels are estimates.

The list is a live search on Hugging Face, not a recommendation. It leaves out uncensored models and uploads with fewer than 100 downloads unless you include them.

On a model's page, the bar shows from left to right what other apps use now, what the model needs (striped until it is loaded), and what stays free. If something must be freed first, close other apps.

### Add a model with a link

1. Copy the address of a model's page on [Hugging Face](https://huggingface.co).
2. In Strawsherry, select **+** and paste it.
3. Choose a file. Strawsherry shows which ones fit. For the same model, a larger file usually gives better answers and needs more memory.
4. Give it a terminal name: 1 to 24 lowercase letters, numbers or hyphens.

If the link is for a full-size model that is too big for ordinary cards, Strawsherry lists smaller GGUF versions of it.

### Code with a model in the terminal

Open a terminal in your project's folder, then:

| Command | What it does |
|---|---|
| `sherry coder` | Loads `coder` and opens opencode in this folder |
| `sherry coder run "Explain this project"` | Passes the rest to opencode, here to answer one question |
| `sherry list` | Shows your models |
| `sherry` | Opens the window |

Ctrl+C stops a model that is still loading. Close opencode to unload the model. Only one model can be open at a time.

The first time you open a GGUF model, it is copied into Ollama. This takes a while and uses the disk space twice. The copy goes when you remove the model in Strawsherry.

If Strawsherry says that a model can't use tools, opencode can only chat with it. For coding, choose a model that supports tools.

### Make images and video

Images and video are made in [Comfy Desktop](https://github.com/Comfy-Org/Comfy-Desktop), which is a separate program.

1. In **Settings**, install Comfy Desktop. Open it once and let it finish its own setup, which downloads several GB more.
2. In Strawsherry, open **Find models**, then **Image** or **Video**, and add a model.
3. **Get the other files it needs.** Most of these models also need a text encoder and a VAE. Hugging Face doesn't say which belong together, so look on the model's own page.
4. Select **Open folder** on the model's page in Strawsherry, and put each file in its subfolder:

   | File | Subfolder |
   |---|---|
   | Main model | `diffusion_models` |
   | Text encoder, often with `t5`, `clip`, `gemma` or `qwen-vl` in its name | `text_encoders` |
   | VAE, for images, video or audio | `vae` |
   | Upscaler for some video models | `latent_upscale_models` |
   | LoRA, an optional style or speed add-on | `loras` |
   | All-in-one model, with the encoder and VAE inside | `checkpoints` |

5. In Comfy Desktop, open **Desktop settings**, then **Shared folders**, and add this model's folder. Restart Comfy Desktop.
6. On your build's page in Comfy Desktop, add `--disable-fast-disk` under **Startup arguments**. Models are then not streamed from your SSD while they work.
7. Type `sherry <name>`, or select **Open in Comfy Desktop**. Choose a workflow made for your model and select its files.

Files that end in `.gguf` also need the [ComfyUI-GGUF](https://github.com/city96/ComfyUI-GGUF) add-on in ComfyUI.

Close Comfy Desktop before you open a language model, because both need the graphics card.

### Use model files you already have

1. Add the model with its link, so that Strawsherry knows which files to expect.
2. Select **Use my files** and choose the folder they are in.

Strawsherry recognises files by their SHA-256, so their names don't matter. It looks in that folder and three levels below. Your files stay where they are, and removing the model from Strawsherry doesn't delete them.

If a model is a set of files that Strawsherry knows, it can also offer to sort them into the right subfolders. It asks first and never overwrites anything.

### Download a model that needs approval

Some authors ask you to accept their terms first. Strawsherry tells you when that is so:

1. Open the model's page with the button Strawsherry shows, sign in to Hugging Face and accept the terms.
2. Create a token with the second button. It opens a page that is already set to allow only reading such models.
3. Paste the token into Strawsherry. You do this once.

Windows Credential Manager keeps the token, and Strawsherry sends it only to Hugging Face. You can disconnect it under **Settings**.

### Choose what a model may do

Select **Edit** on a model's page. Under **Ask me before** you can tick:

- Editing files
- Running commands
- Using the internet

Models marked as uncensored always ask before all three, and this can't be switched off. A project's own opencode settings are ignored for them too, so a project can't switch the questions off.

### Set the context length and RAM limit

**Context** is how much text a model can keep in mind at once. Choose it under **Edit**. Coding needs at least 64K. More context needs more graphics memory, and Strawsherry shows at once whether it still fits.

**RAM limit:** under **Settings**, **Memory**, choose how much RAM a model may use. Automatic allows two thirds of your PC's RAM. It doesn't limit Comfy Desktop, which manages its own memory.

<picture>
  <source media="(prefers-color-scheme: light)" srcset="docs/images/settings-light.png">
  <img src="docs/images/settings-dark.png" width="860" alt="Settings: tools with install buttons, the RAM limit, the models folder and the terminal command">
</picture>

### Change folders

- **All models:** **Settings**, **Folders and terminal**, **Models folder**. At first this is `C:\SherryModels`, with a subfolder for each model.
- **One model:** select **Edit** and choose another folder, also on another drive. Strawsherry copies the files there, then deletes the old ones. Your own files are copied and never deleted.

An SSD loads models much faster than a hard disk.

### Update or remove

**Tools:** when Strawsherry opens, it looks for new versions and shows them under **Settings**. You decide when to update.

**Strawsherry:** it tells you when a new version is out. Close it, download the new `sherry.exe` and put it in place of the old one. Your models and settings stay.

**Remove it completely:**

1. Under **Settings**, disconnect your Hugging Face account if you connected one, and remove the terminal command.
2. Remove your models in Strawsherry, which also removes their copies from Ollama.
3. Delete Strawsherry's folder and your models folder.
4. Ollama and Comfy Desktop are separate programs. Uninstall them in Windows if you no longer want them.

## Tools

Strawsherry downloads these from their makers when you ask. They are separate projects with their own licences.

| Tool | For | Works on |
|---|---|---|
| [opencode](https://github.com/anomalyco/opencode) | Working with a language model on your code, in the terminal | All |
| [Ollama](https://ollama.com) | Language models in GGUF format | RTX 20-series and newer, AMD Radeon RX, Intel Arc; very slow on a processor |
| [BASALT](https://github.com/jesdga95/basalt) | Language models in BASALT format | RTX 50-series |
| [Comfy Desktop](https://github.com/Comfy-Org/Comfy-Desktop) | Images and video | RTX 20-series and newer, Radeon RX 6000 and newer, Intel Arc |

## Privacy

Strawsherry has no account, no advertising and no usage tracking. It connects only to:

- **Hugging Face**, to find, check and download models
- **GitHub**, to look for new versions (you can switch this off under **Settings**)
- **The makers of the tools**, when you install or update one

The language model servers it starts can be reached only from your own PC. If you let a model use the internet, opencode opens the pages it asks for. Comfy Desktop and the other tools have their own privacy settings.

## Troubleshooting

<details>
<summary><b>Windows says it protected my PC</b></summary>

The program is not signed yet. If you downloaded it from this page, select **More info**, then **Run anyway**. You can [check the file](#check-your-download) first.
</details>

<details>
<summary><b>The window doesn't open, or WebView2 is missing</b></summary>

Strawsherry draws its window with Microsoft Edge WebView2. If it is missing, Strawsherry offers to open [Microsoft's download page](https://developer.microsoft.com/microsoft-edge/webview2/).
</details>

<details>
<summary><b><code>sherry</code> is not recognised in a terminal</b></summary>

Set up the terminal command under **Settings**, then open a new terminal. If you moved Strawsherry's folder, set it up again.
</details>

<details>
<summary><b>It says I must free memory first</b></summary>

Other apps are using your graphics card or RAM. The model's page lists the ones that use the graphics card. Close games, browsers and other AI programs, or choose a shorter context or a smaller file.
</details>

<details>
<summary><b>It says Comfy Desktop is open</b></summary>

Close Comfy Desktop completely, then open the language model again.
</details>

<details>
<summary><b>Answers are very slow</b></summary>

Part of the model is probably in RAM or on the processor. Choose a model marked **Fits**, a smaller file or a shorter context, and close other apps that use the graphics card.
</details>

<details>
<summary><b>A download stopped</b></summary>

Select **Resume**. After a restart, up to 64 MB is downloaded again to be sure that nothing was lost, so the percentage can go back a little.
</details>

<details>
<summary><b>A very new model doesn't load</b></summary>

New kinds of model often need a newer Ollama or ComfyUI. Look for updates under **Settings**.
</details>

Something else? [Open an issue](https://github.com/shahryar0007/strawsherry/issues) and say which graphics card, model and Windows version you use. Reports from people with AMD Radeon and Intel Arc cards are especially welcome.

## Check your download

Each release has a `SHA256SUMS.txt`. In PowerShell, in the folder with `sherry.exe`:

```powershell
(Get-FileHash .\sherry.exe).Hash.ToLower()
```

The result should be the same as in that file.

## Build it yourself

You need [Rust](https://rustup.rs) and the Visual Studio C++ build tools.

```
git clone https://github.com/shahryar0007/strawsherry.git
cd strawsherry
cargo build --release
```

The result is `target\release\sherry.exe`. The checks need Node.js 22 and open the real window:

```
node test/check.js <output folder> logic
```

| Folder | What is in it |
|---|---|
| `src` | The program, in Rust with [Tauri](https://tauri.app) |
| `ui` | The window, one HTML page |
| `scripts` | Reading the hardware, finding tools, building a release |
| `test` | The checks, with invented models |

## Licence

[MIT](LICENSE). The licences of the packages inside the program are in [THIRD-PARTY-NOTICES.txt](THIRD-PARTY-NOTICES.txt). Models have their own licences; read them on each model's page.

<sub>The screenshots show an invented example PC.</sub>
