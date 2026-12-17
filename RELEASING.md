# Release checklist

This checklist makes a new Lifepoint Beam release. A release has a version, a Git tag, and a GitHub Release. The installed app reads the GitHub Release to find updates.

The release repository is `iamanthonyterry/lifepoint-beam`. It must stay **public**. A private repository stops the installed app from reading releases, because the app has no GitHub login token. If you move the repository, change `build.publish` in `package.json` and make a new release.

## 1. Pick the version

Use three numbers: `X.Y.Z`.

- `X` (major): changes that break how people use the app, for example `1.0.0`.
- `Y` (minor): new features, for example `0.4.0`.
- `Z` (patch): bug fixes and small changes, for example `0.3.6`.

Use the same version in `package.json`, `package-lock.json`, and the tag. The tag has a `v` in front: `v0.3.6`.

## 2. Set the version

From the `Lifepoint Beam` folder, with `X.Y.Z` replaced by the new version:

```bash
npm version X.Y.Z --no-git-tag-version
```

`npm version` changes the version in `package.json` and `package-lock.json`. The flag stops npm from making its own commit and tag.

Some files hold version text that npm does not change. Update them by hand:

- In `README.md`, change the example file names `LifepointBeam-<old>-mac.dmg` and `.zip` to the new version. Keep the note that `0.3.5` was the first version with the updater.
- In `test/beam.test.cjs`, set the app version to the same version as `package.json`. Set the test update version to the next patch version, so the test update is newer than the app.

## 3. Test and check

```bash
npm test
```

Wait for `checks passed` at the end. Every check must pass. If a check fails, fix the cause before you commit.

You can also test a local Mac build:

```bash
CSC_IDENTITY_AUTO_DISCOVERY=false npm run build:mac
```

Open `dist/LifepointBeam-X.Y.Z-mac.dmg` on this Mac. The GitHub workflow builds the release files again. Do not add `dist/` to Git.

Look at what you will commit:

```bash
git status
git diff
```

Commit only the app, test, documentation, and workflow files. Do not commit `dist/`, `certs/`, `node_modules/`, `results.json`, or `.DS_Store`.

## 4. Commit on main

```bash
git switch main
git add <changed files>
git commit -m "Release X.Y.Z"
```

In the commit body, write one or two sentences that say what changed.

## 5. Make the tag

Tag the release commit. Use the same version as `package.json`, with `v` in front:

```bash
git tag vX.Y.Z
```

For example, if `package.json` has version `0.4.0`, make the tag `v0.4.0`. Check that the tag points at the release commit:

```bash
git show --stat vX.Y.Z
```

Do not move or delete a tag after its GitHub Release is public. If the release has a problem, make a new patch version.

## 6. Push main and the tag

For the first push to a new repository:

```bash
git push -u origin main
git push origin vX.Y.Z
```

For later releases:

```bash
git push origin main
git push origin vX.Y.Z
```

Push `main` first, then the tag. A pushed `v*` tag starts the **Build installers** workflow (`.github/workflows/build.yml`). A push to `main` alone does not make a release.

## 7. Watch the workflow

Open <https://github.com/iamanthonyterry/lifepoint-beam/actions/workflows/build.yml>, or run:

```bash
gh run list --workflow build.yml --limit 5
gh run watch <run-id>
```

For a tag, the workflow runs `npm run release:mac` with `GH_TOKEN`. It builds:

- `LifepointBeam-X.Y.Z-mac.dmg`
- `LifepointBeam-X.Y.Z-mac.zip`
- `LifepointBeam-X.Y.Z-mac.dmg.blockmap`
- `LifepointBeam-X.Y.Z-mac.zip.blockmap`
- `latest-mac.yml`

Then it publishes these files in a GitHub Release for the tag. The `.zip` and `latest-mac.yml` are for the updater. Keep them on the release.

If you start **Build installers** by hand from the Actions tab, it signs and notarizes the Mac build, uploads the files as workflow artifacts, and makes no GitHub Release.

### Signing and notarization

The workflow signs the Mac app with an Apple Developer ID certificate and sends it to Apple for notarization. GitHub runs these steps with five repository secrets:

- `CSC_LINK`: the `.p12` certificate file as one line of base64 text.
- `CSC_KEY_PASSWORD`: the password for the `.p12` file.
- `APPLE_ID`: the Apple Account email for the team.
- `APPLE_APP_SPECIFIC_PASSWORD`: an app-specific password for that Apple Account.
- `APPLE_TEAM_ID`: `GAYT638PXY`.

Both the tag release step and the manual build step use these secrets. If a secret is missing or wrong, the Mac job fails. Fix the secret on GitHub, then follow **The workflow fails after it starts** below. Do not make a public release with an unsigned build.

The certificate expires on **February 1, 2027**. Export a new certificate before then and update `CSC_LINK` and `CSC_KEY_PASSWORD` in the repository secrets.

## 8. Check the GitHub Release

```bash
gh release view vX.Y.Z
```

Open the release page and check:

- The tag is `vX.Y.Z`.
- The release is public and not a draft.
- All five files from step 7 are attached.
- `latest-mac.yml` shows version `X.Y.Z` and names the `.zip` and `.dmg` files.
- A public download works without a GitHub login:

```bash
curl -fsSL https://github.com/iamanthonyterry/lifepoint-beam/releases/latest/download/latest-mac.yml
```

Download the `.dmg` on a Mac and open it. The build is signed and notarized, so macOS does not block it. To check the app, run:

```bash
codesign -dv --verbose=4 "/Applications/Lifepoint Beam.app"
spctl -a -vv "/Applications/Lifepoint Beam.app"
```

The first command must show `Developer ID Application: Roses as Humans LLC (GAYT638PXY)` and `TeamIdentifier=GAYT638PXY`. The second command must say `accepted` and `Notarized Developer ID`.

Optional: on the release page, press the edit button, add a short note about what changed, then press **Update release**. This changes only the text, not the files.

## 9. Check the update

- Install the new version on a test Mac. Open **Settings > Updates** and press **Check for updates**. It must say **Up to date**.
- Users with a build before `v0.4.0` must install the first signed version by hand one time. Those builds have no Developer ID signature, so macOS cannot install a signed update over them. After that, later signed builds can use **Restart to update**.
- On a Mac with a signed version installed, press **Check for updates**. It must find the newer signed version and show **Restart to update**. Press it and check that the new version opens.
- `0.3.5` is the first version with the updater. Older versions cannot find updates.

## 10. If a release fails

### The job is cancelled before it starts

If the annotation says `The job was not acquired by Runner of type hosted`, GitHub had no Mac runner free. The tag and commit are fine. Get the run ID from `gh run list --workflow build.yml --limit 5`, then run the workflow again:

```bash
gh run rerun <run-id>
```

If it fails the same way more than once, wait and run `gh run rerun` again. Do not delete the tag for this error.

### The workflow fails after it starts

If there is no public GitHub Release for the tag (no release, or only draft releases):

1. Read the failed log:
   ```bash
   gh run view <run-id> --log-failed
   ```
2. Fix the cause and commit the fix on `main`.
3. Delete every draft release for the version on the GitHub **Releases** page.
4. Delete the tag locally and on GitHub:
   ```bash
   git tag -d vX.Y.Z
   git push origin :refs/tags/vX.Y.Z
   ```
5. Make the tag again on the fixed commit, then push `main` and the tag again.

Do this only when no public GitHub Release exists for the tag.

### A public GitHub Release has wrong or missing files

Do not reuse the version. Make the next patch version `X.Y.(Z+1)`. The installed app looks for a higher version, so a new patch version is the safe fix.

Do not edit `latest-mac.yml` or rename release files by hand. The workflow makes these files with matching sizes and hashes. You can edit the release text on GitHub without changing the files.
