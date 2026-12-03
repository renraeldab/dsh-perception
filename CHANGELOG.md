# Changelog

Only changes to the published package are listed here.

## 0.2.3

### Fixed

- The panel routes now require the Host's Connection admission; a request
  without a valid browser session can no longer read the engine state or send
  it a command.
- Closing the Host no longer turns the engine switch off: `state.json` keeps
  the user's choice, so an engine that was on resumes on the next start.

### Documentation

- Both READMEs now show the project icon in the header and document the
  `zhihu-question` example.

## 0.2.2

### Fixed

- The READMEs now link the screenshots from `docs/images/` after the
  `docs/screenshots` rename, and label the project as unofficial.

## 0.2.1

### Fixed

- `mirrorTree` now replaces a file with a directory, a directory with a file,
  or a link with a file instead of failing with `EEXIST` or `ENOTDIR` during a
  deploy or archive.
- A cross-root rebind deploys the new folder before removing the old root's
  folder, so a failed deploy leaves the old binding intact.

## 0.2.0

Initial npm release: the perception Host plugin, its page, the generated skill,
the planner source, snapshots, and the system-event stream.
