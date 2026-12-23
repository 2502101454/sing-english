# Sing English on Windows

On Windows 11 x64 with virtualization enabled, double-click `setup-finch.cmd` in the project folder. Accept Windows installation prompts for WSL 2 and Finch when needed. If Windows requests a restart, restart and run setup again. The first build needs internet access.

The launcher uses Windows PowerShell with a process-only execution policy. Setup uses the installed Finch client or installs the pinned, SHA-256 and signature-checked Finch 1.19.0 MSI. It creates new disk and download directories under E:\DevTools using directory junctions. Existing installations, storage paths, data and .env are preserved. On a machine without a WSL 2 distribution, setup temporarily imports Finch's own root filesystem under a unique name and removes that instance after initialization.

Run these commands from the project folder in PowerShell.

```powershell
.\setup-finch.cmd check
.\setup-finch.cmd start
.\setup-finch.cmd logs
.\setup-finch.cmd stop
.\setup-finch.cmd setup
```

Setup builds the local image and starts the application. Run it again after editing code. Start reuses the built image. Stop removes the application container while keeping the VM, database and recordings. Check verifies Finch and Compose without starting the VM. For a fresh installation on D: use ` .\setup-finch.cmd setup -Tools D:\DevTools` and pass the same tools path on later runs.

Open http://127.0.0.1:3000. Set OPENAI_API_KEY in the local .env for AI features and stop/start the app. Keep .env and data/ private. Stop the app before backing up data/.
