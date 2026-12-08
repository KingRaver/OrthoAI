# Accounts, login and encrypted data

Type: guide
Status: complete (written with the code, 2026-12-07; the design is [specs/LOGIN_AND_ROLES.md](../specs/LOGIN_AND_ROLES.md))
Last verified: 2026-12-07, on branch `feat/review-01-phase-8-login-and-roles`

How to start the app now that it has login, how to create users, and how to keep the app's files on an encrypted disk image. Covers R1-52, R1-53, R1-54 and R02-C3.

## What changed for the person running the app

- Every page and every API route needs a signed-in user. Only `/login`, the sign-in route and a minimal `/api/health` are open.
- The app listens on `127.0.0.1` only. A request whose `Host` is not this computer is refused. Remote access is not supported.
- Each patient, chat, imaging study and uploaded document belongs to one user. Another user gets "not found".
- `npm run dev`, `npm run start` and `npm run chroma-start` refuse to run unless `.data` is on the mounted encrypted disk image.

## Roles

| Role | Can use |
|------|---------|
| `clinician` | Everything about their own patients: cases, chat, imaging, uploaded documents, decision support, corrections, voice, codes |
| `reviewer` | The Lessons screen: lessons, their checks, how many patients support each (a count), answers flagged by a "not helpful" vote. No patient, chat, imaging or document, and no lesson owner |
| `operator` | What a reviewer can, and approving, rejecting, undoing and editing lessons, running a learning round, and the dl-codegen routes |

An operator who also treats patients uses two accounts. A user has one role.

## First run on a computer that already has data

The app will not open the patient store while any patient, chat, imaging study or uploaded document has no owner. Do these in order, with the app and the vector database stopped.

1. **Create your clinician account and give it the old data:**
   ```bash
   npm run auth:users -- create <name> --role clinician --claim-existing
   ```
   You type the password twice. It must be at least 12 characters. The script gives every old patient, chat, imaging study and upload to this user, keeps the guidelines the app installed itself shared, moves the single profile and its consent to this user, and gives lessons drawn from patients to this user. The old profile's search copy is deleted and rebuilt the next time the profile is saved.
2. **Create the encrypted disk image** (next section), then start the app.
3. **Create the other accounts:** `npm run auth:users -- create <name> --role reviewer` (or `operator`).

On a new computer with no data, skip `--claim-existing`.

## Accounts

```bash
npm run auth:users -- create <name> --role clinician|reviewer|operator
npm run auth:users -- reset-password <name>   # also ends every session of that user
npm run auth:users -- disable <name>          # ends their sessions; enable undoes it
npm run auth:users -- delete <name>           # refused while the user still owns data
npm run auth:users -- list
```

There is no sign-up page and no admin screen. Passwords are hashed with scrypt. A session cookie (`orthoai_session`, HttpOnly, SameSite=Strict) lasts 12 hours idle and 7 days at most. Only a hash of the session token is stored. After 5 wrong passwords for a user name, the next attempts wait 15 seconds, then double, up to 15 minutes. Sign-ins are logged in the `auth_events` table (name, time, result, never a password).

To run a script that calls the app's API, such as `npm run benchmark:clinical:llm`, sign in as a clinician and pass the session cookie:

```bash
curl -si -X POST http://127.0.0.1:3000/api/auth/login -H 'content-type: application/json' \
  -d '{"name":"<name>","password":"<password>"}' | grep -i '^set-cookie'
BENCHMARK_COOKIE='orthoai_session=<value from that line>' npm run benchmark:clinical:llm
```

## The encrypted data folder (Q26)

All of `.data` (the SQLite databases, the lesson database, the vector database folder, backups and logs) lives on an AES-256 encrypted macOS disk image, `~/OrthoAIData.sparsebundle`. `.data` in the repository is a link to the mounted image. Change the places with `ORTHOAI_DATA_IMAGE` and `ORTHOAI_DATA_MOUNT`.

| Command | What it does |
|---------|--------------|
| `npm run data:setup` | Makes a random key, stores it in the login Keychain (item `orthoai-data`), creates and mounts the image, and **copies** an existing `.data` into it, then compares the copy with the original. It never moves or deletes anything. It prints the key once |
| `npm run data:mount` | Mounts the image with the key from the Keychain and links `.data` to it. Refuses if `.data` is still a real folder |
| `npm run data:unmount` | Unmounts it. Stop the app and the vector database first |
| `npm run data:status` | Says whether the image, the key and the link are in place |
| `npm run data:backup -- <folder>` | Copies the closed image into `<folder>`. The copy stays encrypted |

Moving an existing `.data`:

```bash
npm run data:setup                              # copies .data into the image
mv .data .data.unencrypted-old && npm run data:mount
# start the app, check your patients are there, then:
rm -rf .data.unencrypted-old
```

Deleting the old folder on an SSD does not securely erase it. FileVault protects it at rest, as before.

**What the copy does with links.** A symbolic link (for example the Python links in `.data/privacy-venv/bin`) is copied as a link with the same target, and the target is never opened or copied. `data:setup` prints how many files and links it copied, lists every link that points outside the data folder or to nothing, and then compares the copy with the original: every file (name and size) and every link (target) must match, and only the encryption marker may be extra. Contents are not compared. If anything differs it prints a warning, says not to move the original aside, and exits with an error; the key is still printed, because the image exists. Before 2026-12-08 links were skipped without a word, which left the privacy detector without its Python.

**Vector database.** `npm run chroma-start` publishes `127.0.0.1:8000` only and refuses to run unless `.data` is on the image. It also checks an existing `chromadb` container before starting it (R1-60) and refuses one made by older instructions: a different image, a mount other than `.data/chroma` at `/data`, or a port published on every interface. Nothing is started or created when it refuses. Back up the old container's data, check the backup, and only then replace it: the steps are in [SETUP.md](SETUP.md#replacing-a-container-that-was-refused).

Check with `lsof -nP -iTCP -sTCP:LISTEN`: the app's port and `8000` must show `127.0.0.1`.

**What it protects against.** A copied database file or `.data` folder, a stolen or imaged disk while the image is closed, and a backup sent somewhere else. **What it does not.** Anyone using this account while the image is mounted: login is the protection for that.

**Starting without the image.** The check is on in `npm run dev` and `npm run start`. `ORTHOAI_REQUIRE_ENCRYPTED_DATA=false npm run dev` turns it off. Use that only on a copy of the app with made-up data, never with real patients.

## Key loss and backup

- **The key** is in the Keychain and was shown once by `data:setup`. Store that printed copy away from this computer. It is the only way to open a backup, or the image after the Keychain item is lost.
- **Lost Keychain item, key stored elsewhere:** add it back with `security add-generic-password -a "$USER" -s orthoai-data -w` (it asks for the key), then `npm run data:mount`.
- **Lost Keychain item and no stored copy:** the data cannot be read by anyone. Nothing in this app can recover it. Restore an older backup only if you also have the key that went with it.
- **Backup:** `npm run data:unmount`, then `npm run data:backup -- <folder>`, then `npm run data:mount`. Back up regularly and keep the backup away from this computer. Test a restore: copy the backup, open it with the stored key.

## Tests

`__tests__/review01.auth-login.test.ts`, `auth-routes`, `auth-claim`, `ownership`, `encrypted-data` and `data-copy` (the copy and its comparison, on plain folders, so it also runs on the Linux CI machine). The disk-image tests create a throw-away image with a throw-away key and run on macOS only; they are skipped on the Linux CI machine. The Keychain steps of `data:setup` have no automated test, because they would write to the real login Keychain. They were run by hand with a throw-away item name on 2026-12-07 (setup, mount, unmount, backup, remount, key loss), and the item was removed afterwards. The report and the copy were run once more by hand on 2026-12-08 with a fake `.data` holding an inside link, an outside link and a dangling link, a throw-away image and a throw-away item name, which were removed afterwards.
