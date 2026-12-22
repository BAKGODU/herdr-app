# Herdr unofficial fork changelog

English release notes for the fork. The same entries in Korean are at the top of [CHANGELOG.md](CHANGELOG.md).

## [0.1.21-ko.0.1.11] - 2026-12-22

Built on upstream 0.1.21 plus the three fixes that followed it, up to December 22.

### New
- **Tables you paste into the chat input show as a chip.**
  - Click the chip to preview the table. It is sent to the chat as a Markdown table.

### Changed
- **Your model and effort carry over when a new Claude version comes out.**
  - Chats on the default model move to the new default and keep the effort you picked for the previous version.
- Long cells in CSV and Excel previews show up to Excel's own limit of 32,767 characters. (Power Tools editor patch)
- The main tab row now runs open tabs → tabs moved to their own window (`↗`) → `+`.

### Fixed
- New terminals start at the actual pane size. (upstream)
  - Splitting a pane while another tab was in its own window no longer starts the new terminal two rows short.
- Git branch-drawing glyphs render without gaps in the terminal. (upstream)
- Repeating opacity animations take less work to draw. (upstream)
