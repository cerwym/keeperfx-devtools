# Releasing

VS Code updates the extension from the Visual Studio Marketplace. Pushing a version tag publishes there.

## Each release

1. On a branch, set the new version: `npm version 0.2.0 --no-git-tag-version` (this updates `package.json` and `package-lock.json`).
2. Add a section for that version to `CHANGELOG.md`.
3. Merge to `master` and wait for CI to pass.
4. Tag the merge commit and push the tag: `git tag v0.2.0 origin/master`, then `git push origin v0.2.0`.

The Release workflow runs the CI checks, attaches the `.vsix` to a GitHub release and publishes it to the Marketplace.
The tag must be `v` followed by the version in `package.json`. The Marketplace does not accept suffixes such as `-beta`.

## One-time setup: trusted publishing

The workflow signs in without a stored token. On <https://marketplace.visualstudio.com/manage>, open the publisher
`PeterLockett`, choose **Trusted Publishing**, then **Create**:

| Field | Value |
| --- | --- |
| Repository owner | `cerwym` |
| Repository | `keeperfx-devtools` |
| Workflow | `release.yml` |
| Environment | leave empty |

If a release fails at the publish step, fix the setup and re-run the failed job.
