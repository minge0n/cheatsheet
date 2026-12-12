# Contributing to cheatsheet

Thank you for contributing to **cheatsheet**!

## License & Mandatory CLA

This project is licensed under the **GNU Affero General Public License v3.0 (AGPL-3.0)** ([LICENSE](./LICENSE)).

All contributors are required to sign our [Contributor License Agreement (CLA)](./CLA.md) before any Pull Request can be merged:

1. Open your Pull Request against `main`.
2. Review [CLA.md](./CLA.md).
3. Comment on your Pull Request with the exact phrase:
   ```text
   I have read the CLA Document and I hereby sign the CLA
   ```
4. The automated `cla/check` workflow will record your signature in `.github/cla/signatures.json` and pass the status check.

## Development Approach

- **Test-Driven Development (TDD)**: Write failing unit/integration tests before implementing production logic (`cargo test` for the Rust backend, `vitest` for the React frontend).
- **Language Policy**:
  - UI supports both English (`en`) and Korean (`ko`), and both Light and Dark themes.
  - All internal AI system prompts, MCP tool definitions, and agent skills (`skills/`) are written strictly in English, passing the exam scope's explicit `output_language` parameter to control user-facing output.
- **Local Claude Runtime**: Development targets the local Claude Code CLI (`claude`) authenticated on the developer's machine (`claude auth status`).
