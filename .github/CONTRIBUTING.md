# Contributing to TabPack

Issues, fixes, documentation improvements and careful feature ideas are welcome.
Please keep changes aligned with TabPack's core promise: local-first tab-group
export, with clear user control over what gets written and where.

## Contributor License Agreement

Before a pull request can be merged, you need to sign the
[TabPack Contributor License Agreement](CLA.md). It's a one-time step:

1. Open your pull request.
2. The CLA bot comments with a link to the agreement.
3. Reply on the pull request with:

   ```text
   I have read the TabPack CLA Document and I hereby sign the CLA
   ```

You keep the copyright in your work. The agreement gives the project owner,
Lex, a broad license to use your contribution, including under licenses other
than MIT in the future. Please read it in full before signing.

Issues and discussion comments don't need a signed CLA. Pull requests do.

## Before you open a pull request

- For anything larger than a small fix, open an issue first so we can agree on
  the approach.
- Follow the [Developer Guide](../docs/dev/development.md) and the
  [Documentation Guide](../docs/dev/documentation.md).
- Run the full check and make sure it passes:

  ```text
  npm install
  npm run check
  ```

- Update the docs and manual checklists that your change affects, as described
  in the [Testing Guide](../docs/dev/testing.md).
- Don't add analytics, telemetry, remote code or network calls beyond what the
  [Privacy Policy](../PRIVACY.md) describes.
- Only submit code, images or other material you have the right to contribute.
  Name the source and license of anything you didn't write yourself.

## License

TabPack is released under the [MIT License](../LICENSE). Copyright (c) 2026 Lex.
