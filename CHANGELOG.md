# Changelog

Only changes to the published package are listed here.

## 0.4.1

### Fixed

- The npm page shows `README.md`. The Chinese translation is named
  `README-zh.md` and stays out of the npm tarball, so npm cannot select it as
  the package README.

## 0.4.0

### Changed

- Requires DeepSeek Harness `0.4.0-rc.1` in the `0.4.x` line:
  `engines.dsh` is now `>=0.4.0-rc.1 <0.5.0-0`; releases outside that range
  are refused.
- Follows the DSH workspace environment model. The binding resolves the
  project root from the workspace's default environment main directory,
  requires the session to be accounted for by that workspace, and records
  the bound directory and project root so the root stays fixed until the
  pair is bound again.

## 0.3.0

### Changed

- Requires DeepSeek Harness `0.3.0-rc.1` in the `0.3.x` line: `engines.dsh`
  is now `>=0.3.0-rc.1 <0.4.0-0`, so earlier releases and every `0.4.0`
  prerelease are refused instead of loaded untested.
- The bundle no longer injects the `connection` service. DSH removed
  `ctx.connection.requestRejection`, and its WebServer routes default to
  `auth: 'required'`, so admission is the WebServer's job.

### Fixed

- Binding, the engine switch, the interrupt setting, the tick interval and the
  source switches work again. The route helper called the removed
  `requestRejection` method, so the Host answered every
  `POST /perception/request` with `403 untrusted-request` while `GET
  /perception/state` kept working.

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
