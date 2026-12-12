# Set up a second Mac for the writer model

Type: guide
Status: complete
Last verified: 2026-12-12, on a Mac mini with macOS 27.2.1. That Mac ran the `llama-server` bundled with Ollama, so step 3 (Homebrew) and the Undo section were not run.

This guide turns a second Apple silicon Mac into the model server for OrthoAI. It is written for Claude Code running on that Mac, with its owner present. It assumes no knowledge of earlier work.

- **Main Mac:** runs the app, the data, the embeddings and ChromaDB. It is already set up.
- **Second Mac:** runs one model, Qwen3.5-9B, and nothing else from this project.

```text
Main Mac                                      Second Mac
app -> 127.0.0.1:8080 == SSH tunnel (encrypted) ==> 127.0.0.1:8080 Qwen
```

Qwen listens only on the second Mac itself, so other devices on the network cannot reach it. The app needs no changes, because the tunnel makes Qwen appear at its usual address on the main Mac.

## Start here (owner)

1. Connect both Macs to the same network, by Ethernet if possible. Give the second Mac a fixed IP address in the router's settings. Do not forward any ports from the internet.
2. On the **main Mac**, create a key used only for the tunnel, then copy the line the second command prints. It is the public half and is safe to copy to the second Mac. Never copy the file without `.pub`.

   ```zsh
   ssh-keygen -t ed25519 -f ~/.ssh/orthoai_tunnel -N "" -C orthoai-tunnel
   cat ~/.ssh/orthoai_tunnel.pub
   ```

3. On the **second Mac**, get this repository and open its folder in VS Code:

   ```zsh
   git clone https://github.com/KingRaver/OrthoAI.git
   ```

4. Open Claude Code there and send:

   > Read guides/SECOND_MAC.md and set up this Mac by following it. Start with step 1 and tell me when you need me.

## Rules for Claude

- **This repository is public.** Never commit, push or open a pull request from this Mac. Give IP addresses, usernames, keys and test results to the owner in the chat only.
- Use made-up text in every test. Do not send real patient text to this Mac until the owner has decided to allow it.
- Use the model, file and flags given here. If something does not work, stop and tell the owner. Do not substitute another model, add flags or raise the GPU memory limit.
- Ask before stopping a process, replacing a file or removing anything you did not create.
- The owner types passwords and runs any command that needs `sudo`. Never ask for a password in the chat.
- Do not install the app, Docker, ChromaDB or the embedding model here, and do not run `npm install`. This Mac does not need them.
- Run a step's check before starting the next step. Report what you saw, including failures.

## 1. Check this Mac

These commands change nothing:

```zsh
sw_vers; uname -m; sysctl -n hw.memsize; df -h ~
fdesetup status
which brew llama-server
pgrep -fl llama-server; lsof -nP -iTCP:8080 -sTCP:LISTEN
sysctl vm.swapusage; pmset -g | grep -E "^ *(sleep|autorestart)"
```

| Check | Needed | If not |
|-------|--------|--------|
| `uname -m` | `arm64` | Stop |
| Memory | 16 GB (`17179869184`) or more | Stop |
| Free disk space | At least 15 GB | Ask the owner to free some |
| FileVault | On | Ask the owner to turn it on in System Settings > Privacy & Security. Setup can continue, but no patient text may be sent here until it is on |
| Port 8080 and `llama-server` | Nothing running | Show the owner what is running and ask |

## 2. Settings only the owner can change

Ask the owner to open System Settings and:

1. **General > Sharing:** turn on **Remote Login**, and allow only their own user.
2. **Energy:** turn on the setting that prevents automatic sleeping when the display is off, and the one that starts the Mac up after a power failure.

Check:

```zsh
nc -z 127.0.0.1 22 && echo "Remote Login is on"
pmset -g | grep -E "^ *(sleep|autorestart)"
```

Expect `sleep 0` and `autorestart 1`.

## 3. Install llama.cpp

If Homebrew is missing, ask the owner to install it from [brew.sh](https://brew.sh), because it asks for their password. Then:

```zsh
brew install llama.cpp
llama-server --version
```

The main Mac had version 1.1.0 (build 12774) on 2026-12-12. If this Mac gets another version, continue and include it in the report.

## 4. Download the model

The file is 5.7 GB and needs no account. The link names an exact revision, so this Mac gets the same file the project tested.

```zsh
mkdir -p ~/models
curl -L --fail -C - -o ~/models/Qwen3.5-9B-Q4_K_M.gguf \
  https://huggingface.co/unsloth/Qwen3.5-9B-GGUF/resolve/3885219b6810b007914f3a7950a8d1b469d598a5/Qwen3.5-9B-Q4_K_M.gguf
shasum -a 256 ~/models/Qwen3.5-9B-Q4_K_M.gguf
```

If the download is interrupted, run the `curl` command again and it continues. The checksum must be:

```text
03b74727a860a56338e042c4420bb3f04b2fec5734175f4cb9fa853daf52b7e8
```

If it differs, stop. Do not run the file.

## 5. Run it once by hand

Record `sysctl vm.swapusage` and the largest running programs first. Then start the server in the background, so that you can stop it yourself in step 6:

```zsh
llama-server -m ~/models/Qwen3.5-9B-Q4_K_M.gguf --alias qwen3.5-9b \
  --host 127.0.0.1 --port 8080 -c 16384 --reasoning off --cache-ram 2048
```

`-c 16384` is the largest size the app allows for this model ([Context size](CONFIGURATION.md#context-size)), and `--reasoning off` matches how it was scored. `--cache-ram 2048` limits the memory kept for earlier prompts to 2 GB ([Memory use](#memory-use)). When it has loaded, check:

```zsh
curl -s http://127.0.0.1:8080/health
curl -s http://127.0.0.1:8080/v1/models
curl -s http://127.0.0.1:8080/props | grep -o '"n_ctx": *[0-9]*'
lsof -nP -iTCP:8080 -sTCP:LISTEN
curl -s http://127.0.0.1:8080/v1/chat/completions -H 'Content-Type: application/json' \
  -d '{"model":"qwen3.5-9b","max_tokens":300,"messages":[{"role":"user","content":"PURPLE-LANTERN is a test word. In one paragraph, explain what a meniscus does."}]}'
sysctl vm.swapusage
```

Expect:

- health is `ok` and the model id is `qwen3.5-9b`
- `n_ctx` is 16384
- `lsof` shows `127.0.0.1:8080`. If it shows `*:8080`, stop the server at once: the network can reach it
- the reply is readable and answers the question. Show it to the owner. Its `timings` give the speed in `predicted_per_second`; the main Mac measured about 16 tokens a second

## 6. Keep it running

Stop the server you started in step 5. Then create a launch agent, which starts Qwen when the owner logs in and restarts it if it stops. If the file already exists, show it to the owner before replacing it.

```zsh
mkdir -p ~/Library/LaunchAgents ~/Library/Logs
cat > ~/Library/LaunchAgents/com.orthoai.qwen.plist <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>com.orthoai.qwen</string>
  <key>ProgramArguments</key>
  <array>
    <string>$(which llama-server)</string>
    <string>-m</string><string>$HOME/models/Qwen3.5-9B-Q4_K_M.gguf</string>
    <string>--alias</string><string>qwen3.5-9b</string>
    <string>--host</string><string>127.0.0.1</string>
    <string>--port</string><string>8080</string>
    <string>-c</string><string>16384</string>
    <string>--reasoning</string><string>off</string>
    <string>--cache-ram</string><string>2048</string>
  </array>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>StandardOutPath</key><string>$HOME/Library/Logs/orthoai-qwen.log</string>
  <key>StandardErrorPath</key><string>$HOME/Library/Logs/orthoai-qwen.log</string>
</dict>
</plist>
PLIST
plutil -lint ~/Library/LaunchAgents/com.orthoai.qwen.plist
launchctl bootstrap gui/$(id -u) ~/Library/LaunchAgents/com.orthoai.qwen.plist
```

Repeat the checks from step 5, including the test question. Then confirm that the log does not keep what is sent to the model:

```zsh
grep -c "PURPLE-LANTERN" ~/Library/Logs/orthoai-qwen.log
```

Expect `0`. Any other number means prompts are written to disk: stop and tell the owner.

After a restart or power cut, Qwen starts only once the owner has logged in. With FileVault on, someone must also unlock the disk.

## 7. Allow the tunnel

Ask the owner for the public key from the main Mac. It is one line starting with `ssh-ed25519`. If they paste a block that says `PRIVATE KEY`, do not use it: tell them to delete that key and create a new one.

Put the key in place of `PASTE_PUBLIC_KEY_HERE`. The command adds to the file and leaves other keys alone. Run it once.

```zsh
mkdir -p ~/.ssh && chmod 700 ~/.ssh
touch ~/.ssh/authorized_keys && chmod 600 ~/.ssh/authorized_keys
[ -s ~/.ssh/authorized_keys ] && [ -n "$(tail -c1 ~/.ssh/authorized_keys)" ] && echo >> ~/.ssh/authorized_keys
echo 'command="/usr/bin/false",restrict,port-forwarding,permitopen="127.0.0.1:8080" PASTE_PUBLIC_KEY_HERE' >> ~/.ssh/authorized_keys
tail -1 ~/.ssh/authorized_keys
```

The text before the key limits it: it cannot run commands or open a shell, and through this Mac it can reach only Qwen's port.

## 8. Report to the owner

Give the owner this list in the chat. Do not save it in the repository.

```zsh
whoami
for port in $(networksetup -listallhardwareports | awk '/^Device:/{print $2}'); do
  ip=$(ipconfig getifaddr "$port") && echo "$port $ip"
done
ssh-keyscan -t ed25519 127.0.0.1 > /dev/null 2>&1
ssh-keygen -lf /etc/ssh/ssh_host_ed25519_key.pub
```

macOS creates the host key at the first SSH connection. The `ssh-keyscan` line makes one, so that the file exists for the last command.

Report:

- username, IP address and which connection it belongs to (the fixed address should be the Ethernet one)
- host key fingerprint, the line starting with `256 SHA256:`
- macOS and llama.cpp versions
- FileVault on or off
- checksum matched or not, speed in tokens a second, and swap before and after the test
- anything that failed or was skipped

Setup on this Mac is now finished, apart from the last part of step 9.

## 9. Connect from the main Mac

Run these on the **main Mac**. Stop any local Qwen server first, because it uses the same port. Replace `USER` and `ADDRESS` with the values from the report.

```zsh
ssh -N -i ~/.ssh/orthoai_tunnel -o IdentitiesOnly=yes -o ExitOnForwardFailure=yes \
  -o ServerAliveInterval=30 -L 127.0.0.1:8080:127.0.0.1:8080 USER@ADDRESS
```

The first time, SSH shows a fingerprint. Type `yes` only if it matches the one in the report. The command then stays open and prints nothing. In another Terminal window:

```zsh
curl http://127.0.0.1:8080/v1/models
```

If the reply names `qwen3.5-9b`, the Macs are connected. The app settings are the normal ones in [SETUP.md](SETUP.md#5-configure-the-app). The tunnel closes with its window; reconnecting automatically is set up separately on the main Mac.

**Last, turn off password login over SSH on the second Mac.** Do this only after the tunnel works, and only if the owner agrees: it also stops them from logging in to this Mac over SSH with a password. The owner runs:

```zsh
printf 'PasswordAuthentication no\nKbdInteractiveAuthentication no\n' | sudo tee /etc/ssh/sshd_config.d/010-orthoai.conf
sudo sshd -t && sudo sshd -T | grep -i -E "^(passwordauthentication|kbdinteractiveauthentication)"
```

Expect both to say `no`. Then check that the tunnel still connects.

## Memory use

`llama-server` keeps earlier prompts in memory, up to 8 GB unless told otherwise. On a 16 GB Mac that pushes other memory to disk. Measured on the second Mac on 2026-12-12:

| | No limit, after 25 replies | `--cache-ram 2048`, after 28 requests |
|---|---|---|
| Server memory | 8.4 GB | 3.2 GB |
| Swap used | 5.9 GB | 1.2 GB |
| Speed | 16.9 tokens a second | 17.0 tokens a second |

The second test was lighter: about 90,000 tokens, against 122,000. To check a running server:

```zsh
footprint $(pgrep -f 'qwen3.5-9b') | grep phys_footprint
sysctl vm.swapusage
```

## Undo

On the second Mac, each line removes one part:

```zsh
launchctl bootout gui/$(id -u)/com.orthoai.qwen
rm ~/Library/LaunchAgents/com.orthoai.qwen.plist ~/Library/Logs/orthoai-qwen.log
rm ~/models/Qwen3.5-9B-Q4_K_M.gguf
sudo rm /etc/ssh/sshd_config.d/010-orthoai.conf
```

Also delete the line ending in `orthoai-tunnel` from `~/.ssh/authorized_keys`, and turn off Remote Login if nothing else uses it.
