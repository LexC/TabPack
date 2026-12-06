# Store Regression

## Documentation

- [ ] Confirm README permissions describe optional HTTP/HTTPS host access.
- [ ] Confirm PRIVACY.md still says exports stay local and mentions asset fetches only for referenced assets.
- [ ] Confirm PRIVACY.md, the user guide and both listing drafts say asset requests send cookies only to the page's own site, public pages can't reach private-network addresses, and form values are saved except passwords, payment fields and one-time codes.
- [ ] Confirm Edge and Chrome listing drafts mention runtime page access.
- [ ] Confirm Edge and Chrome listing drafts include the GitHub support and homepage URLs.
- [ ] Confirm CHANGELOG.md includes the v1.2 changes and its latest heading matches the manifest version.
- [ ] Confirm generated screenshots and promotional images are current after UI or listing changes.

## Packaging

- [ ] Confirm `extension/manifest.json` has `optional_host_permissions`, not broad HTTP/HTTPS `host_permissions`.
- [ ] Confirm `pageCapture` and `downloads` are optional permissions, while `scripting` remains required.
- [ ] Confirm `storage` is included in permissions.
- [ ] Confirm no remote scripts, inline scripts, or inline styles were added.
- [ ] Confirm icons are present and PNG signatures validate.
- [ ] Confirm `extension/manifest.json` includes `homepage_url`.
- [ ] Confirm `extension/manifest.json` has no `background` key and declares `minimum_chrome_version`, and the release ZIPs contain no `background/` folder.

## Repository Review

- [ ] Confirm unrelated pre-existing changes, especially `LICENSE`, were not edited for this release.
- [ ] Confirm `tests/` contains manual, unit, and e2e coverage.
- [ ] Confirm CI runs tests, validation, and build.

## Notes

```text

```
