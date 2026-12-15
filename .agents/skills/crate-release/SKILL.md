---
name: crate-release
description: Exact steps to bump versions across package.json, Cargo.toml, and tauri.conf.json, tag, and ship a GitHub Release (HalilMan/crate) for Windows + Android.
---

# Crate Release Workflow (`HalilMan/crate`)

Use this skill when bumping Crate's version, cutting a release tag, and shipping Windows + Android builds via GitHub Actions.

## 1. Bump Versions (Must Match Everywhere)
Update the version string (`X.Y.Z`) in all three files:
1. `package.json` → `"version": "X.Y.Z"`
2. `src-tauri/Cargo.toml` → `version = "X.Y.Z"` (under `[package]`)
3. `src-tauri/tauri.conf.json` → `"version": "X.Y.Z"`

*(Optional: update `android/app/build.gradle` `versionName` / `versionCode` if not automated by CI.)*

## 2. Local Verification Before Tagging
Run all checks from the repo root (`C:\Users\roblo\Documents\PROJEKT CODE\music-manager`):
```powershell
pnpm typecheck
pnpm build
```
And in `src-tauri`:
```powershell
$env:Path = "$env:USERPROFILE\.cargo\bin;C:\Users\roblo\scoop\apps\gcc\current\bin;$env:Path"
cargo test
```
Ensure `git status` is clean of untracked secrets, `.keystore`, `.key`, `*.db`, `config.toml`, `dist/`, `release/`, or `app/`.

## 3. Commit, Tag & Push
```powershell
git add package.json src-tauri/Cargo.toml src-tauri/tauri.conf.json
git commit -m "chore: bump version to vX.Y.Z"
git tag vX.Y.Z
git push origin main
git push origin vX.Y.Z
```

## 4. CI & GitHub Release Structure
- Pushing a `v*` tag triggers `.github/workflows/release.yml` on `HalilMan/crate`.
- **Jobs:**
  1. `Build Windows NSIS & Updater`: Builds `Crate_X.Y.Z_x64-setup.exe`, `Crate_X.Y.Z_x64-setup.exe.sig`, and `latest.json` (for Tauri in-app updater).
  2. `Build Signed Android APK`: Builds `Crate-X.Y.Z-android.apk`.
- **Published Release:** `https://github.com/HalilMan/crate/releases/tag/vX.Y.Z` with all 4 assets attached.
