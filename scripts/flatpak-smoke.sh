#!/usr/bin/env bash
set -euo pipefail

APP_ID="io.github.luiz_fll.QuickFileServer"
RUNTIME_ID="org.gnome.Platform"
SDK_ID="org.gnome.Sdk"
RUNTIME_VERSION="51"
EXPECTED_VERSION="0.1.1"
REPO_ROOT="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)"
MANIFEST="$REPO_ROOT/packaging/flatpak/$APP_ID.yml"
HELPER_SOURCE="$REPO_ROOT/build/quick-file-server-helper"
WEB_DIST_SOURCE="$REPO_ROOT/helper/web/dist"

log() {
  printf 'flatpak-smoke: %s\n' "$*"
}

fail() {
  printf 'flatpak-smoke: error: %s\n' "$*" >&2
  exit 1
}

for command in flatpak flatpak-builder bun curl sha256sum; do
  if ! command -v "$command" >/dev/null 2>&1; then
    fail "required command '$command' is not installed"
  fi
done

if [ ! -f "$MANIFEST" ]; then
  fail "Flatpak manifest not found: $MANIFEST"
fi

STATE_DIR=""
INSTALL_ARGS=()
RUNTIME_INFO_ARGS=()
INSTALLED_APP=0
HELPER_PID=""
HELPER_STDIN_FD_OPEN=0
GUI_PID=""

cleanup() {
  local status=$?
  set +e
  trap - EXIT INT TERM

  if [ "$HELPER_STDIN_FD_OPEN" = "1" ]; then
    exec 9>&- 2>/dev/null
  fi
  if [ -n "$HELPER_PID" ] && kill -0 "$HELPER_PID" 2>/dev/null; then
    kill "$HELPER_PID" 2>/dev/null
    sleep 0.2
    if kill -0 "$HELPER_PID" 2>/dev/null; then
      kill -9 "$HELPER_PID" 2>/dev/null
    fi
    wait "$HELPER_PID" 2>/dev/null
  fi
  if [ -n "$GUI_PID" ] && kill -0 "$GUI_PID" 2>/dev/null; then
    kill "$GUI_PID" 2>/dev/null
    wait "$GUI_PID" 2>/dev/null
  fi
  if [ "$INSTALLED_APP" = "1" ]; then
    flatpak "${INSTALL_ARGS[@]}" uninstall --noninteractive "$APP_ID" >/dev/null 2>&1
  fi
  if [ -n "$STATE_DIR" ] && [ -d "$STATE_DIR" ]; then
    if [ "${QFS_SMOKE_KEEP_STATE:-0}" = "1" ]; then
      log "kept smoke state in $STATE_DIR"
    else
      rm -rf "$STATE_DIR"
    fi
  fi
  exit "$status"
}

trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

# Verify the manifest finish arguments before building.
grep -Fq -- '--share=network' "$MANIFEST" ||
  fail "manifest must include --share=network"
grep -Fq -- '--system-talk-name=org.freedesktop.Avahi' "$MANIFEST" ||
  fail "manifest must include --system-talk-name=org.freedesktop.Avahi"
if grep -Eq -- '--filesystem(=|[[:space:]])' "$MANIFEST"; then
  fail "manifest must not request --filesystem permissions"
fi

STATE_DIR="$(mktemp -d "${TMPDIR:-/tmp}/qfs-flatpak-smoke.XXXXXX")"

if flatpak --system info "$RUNTIME_ID//$RUNTIME_VERSION" >/dev/null 2>&1 &&
  flatpak --system info "$SDK_ID//$RUNTIME_VERSION" >/dev/null 2>&1; then
  RUNTIME_INFO_ARGS=(--system)
  INSTALL_ARGS=(--user)
  export FLATPAK_USER_DIR="$STATE_DIR/user"
  mkdir -p "$FLATPAK_USER_DIR"
  log "using temporary user installation with system runtime and SDK $RUNTIME_VERSION"
elif flatpak --user info "$RUNTIME_ID//$RUNTIME_VERSION" >/dev/null 2>&1 &&
  flatpak --user info "$SDK_ID//$RUNTIME_VERSION" >/dev/null 2>&1; then
  RUNTIME_INFO_ARGS=(--user)
  INSTALL_ARGS=(--user)
  log "using user installation with runtime and SDK $RUNTIME_VERSION"
else
  fail "required Flatpak runtime $RUNTIME_ID//$RUNTIME_VERSION and SDK $SDK_ID//$RUNTIME_VERSION are not installed. Install them from Flathub first, for example: flatpak install flathub $RUNTIME_ID//$RUNTIME_VERSION $SDK_ID//$RUNTIME_VERSION"
fi

if flatpak "${INSTALL_ARGS[@]}" info "$APP_ID" >/dev/null 2>&1; then
  fail "$APP_ID is already installed in the selected Flatpak installation. Remove it with 'flatpak ${INSTALL_ARGS[*]} uninstall $APP_ID' before running the smoke test."
fi

if [ "${QFS_SMOKE_SKIP_BUILD:-0}" != "1" ]; then
  log "building browser UI and trimmed helper"
  if ! (
    cd "$REPO_ROOT"
    bun run build:web
    bun run build:helper
  ) >"$STATE_DIR/build.log" 2>&1; then
    tail -n 80 "$STATE_DIR/build.log" >&2
    fail "building the browser UI or helper failed"
  fi
fi

if [ ! -x "$HELPER_SOURCE" ]; then
  fail "missing executable helper: $HELPER_SOURCE (run 'bun run build:helper')"
fi
if [ ! -f "$WEB_DIST_SOURCE/index.html" ]; then
  fail "missing browser UI build: $WEB_DIST_SOURCE/index.html (run 'bun run build:web')"
fi

HELPER_SIZE="$(stat -c %s "$HELPER_SOURCE")"
MAX_TRIMMED_HELPER_SIZE=$((120 * 1024 * 1024))
if [ "$HELPER_SIZE" -gt "$MAX_TRIMMED_HELPER_SIZE" ]; then
  fail "helper is $HELPER_SIZE bytes, expected a trimmed Bun 1.5.0 build (<= $MAX_TRIMMED_HELPER_SIZE bytes); run 'bun run build:helper'"
fi

log "building Flatpak bundle"
BUILD_ARGS=(
  --force-clean
  --disable-rofiles-fuse
  --state-dir="$STATE_DIR/builder-state"
  --repo="$STATE_DIR/repo"
)
if [ "${RUNTIME_INFO_ARGS[0]:-}" = "--user" ]; then
  BUILD_ARGS+=(--user)
fi
if ! flatpak-builder "${BUILD_ARGS[@]}" "$STATE_DIR/build" "$MANIFEST" \
  >"$STATE_DIR/flatpak-builder.log" 2>&1; then
  tail -n 120 "$STATE_DIR/flatpak-builder.log" >&2
  fail "flatpak-builder failed"
fi

BUNDLE="$STATE_DIR/$APP_ID.flatpak"
if ! flatpak build-bundle "$STATE_DIR/repo" "$BUNDLE" "$APP_ID" >"$STATE_DIR/bundle.log" 2>&1; then
  cat "$STATE_DIR/bundle.log" >&2
  fail "flatpak build-bundle failed"
fi

log "installing bundle into user installation"
if ! flatpak "${INSTALL_ARGS[@]}" install --noninteractive --or-update "$BUNDLE" \
  >"$STATE_DIR/install.log" 2>&1; then
  cat "$STATE_DIR/install.log" >&2
  fail "installing the Flatpak bundle failed"
fi
INSTALLED_APP=1

METADATA="$(flatpak "${INSTALL_ARGS[@]}" info --show-metadata "$APP_ID")"
PERMISSIONS="$(flatpak "${INSTALL_ARGS[@]}" info --show-permissions "$APP_ID")"

printf '%s\n' "$METADATA" | grep -Fxq "name=$APP_ID" ||
  fail "installed app metadata does not use application ID $APP_ID"
printf '%s\n' "$METADATA" | grep -Eq "^runtime=$RUNTIME_ID/[^/]+/$RUNTIME_VERSION$" ||
  fail "installed app metadata does not use $RUNTIME_ID//$RUNTIME_VERSION"
printf '%s\n' "$METADATA" | grep -Fxq "command=quick-file-server" ||
  fail "installed app metadata does not launch quick-file-server"

printf '%s\n' "$PERMISSIONS" | grep -Eq '\b(shared=.*\bnetwork\b|share=.*\bnetwork\b)' ||
  fail "installed permissions do not include network access"
if ! printf '%s\n' "$PERMISSIONS" |
  grep -Eq '(system-talk-name=org\.freedesktop\.Avahi|^org\.freedesktop\.Avahi=talk$)'; then
  fail "installed permissions do not include system Avahi D-Bus access"
fi
if printf '%s\n' "$PERMISSIONS" | grep -Eqi '\bfilesystems=.*(home|host|/mnt|/media)'; then
  fail "installed permissions request broad host filesystem access"
fi
if printf '%s\n' "$PERMISSIONS" | grep -Eqi 'filesystems=([^;\n]*;)?(home|host|/mnt|/media)'; then
  fail "installed permissions request broad host filesystem access"
fi

APP_LOCATION="$(flatpak "${INSTALL_ARGS[@]}" info --show-location "$APP_ID")"
APP_FILES="$APP_LOCATION"
if [ ! -f "$APP_FILES/bin/quick-file-server" ] && [ -d "$APP_FILES/files" ]; then
  APP_FILES="$APP_FILES/files"
fi

[ -f "$APP_FILES/bin/quick-file-server" ] || fail "packaged launcher is missing"
[ -x "$APP_FILES/bin/quick-file-server" ] || fail "packaged launcher is not executable"
[ -f "$APP_FILES/share/licenses/$APP_ID/LICENSE" ] || fail "packaged license is missing"
[ -f "$APP_FILES/share/applications/$APP_ID.desktop" ] ||
  fail "packaged desktop entry is missing"
[ -f "$APP_FILES/share/metainfo/$APP_ID.metainfo.xml" ] ||
  fail "packaged AppStream metadata is missing"
grep -Fq "<id>$APP_ID</id>" "$APP_FILES/share/metainfo/$APP_ID.metainfo.xml" ||
  fail "AppStream metadata ID does not match $APP_ID"
grep -Fq "<release version=\"$EXPECTED_VERSION\"" "$APP_FILES/share/metainfo/$APP_ID.metainfo.xml" ||
  fail "AppStream metadata does not declare release $EXPECTED_VERSION"
for size in 16 32 48 64 128 256 512; do
  [ -f "$APP_FILES/share/icons/hicolor/${size}x${size}/apps/$APP_ID.png" ] ||
    fail "packaged ${size}x${size} PNG icon is missing"
done
[ -f "$APP_FILES/share/icons/hicolor/scalable/apps/$APP_ID.svg" ] ||
  fail "packaged scalable SVG icon is missing"

for source_file in main.js window.js alias.js network.js qr.js helper-client.js application-paths.js folder-path.js; do
  [ -f "$APP_FILES/share/quick-file-server/src/$source_file" ] ||
    fail "packaged source file is missing: src/$source_file"
done
[ -f "$APP_FILES/share/quick-file-server/helper/web/dist/index.html" ] ||
  fail "packaged browser UI index is missing"
if ! find "$APP_FILES/share/quick-file-server/helper/web/dist/assets" -type f -print -quit | grep -q .; then
  fail "packaged browser UI assets are missing"
fi

PACKAGED_HELPER="$APP_FILES/share/quick-file-server/build/quick-file-server-helper"
[ -f "$PACKAGED_HELPER" ] || fail "packaged helper is missing"
[ -x "$PACKAGED_HELPER" ] || fail "packaged helper is not executable"
PACKAGED_HELPER_SHA="$(sha256sum "$PACKAGED_HELPER" | cut -d' ' -f1)"
SOURCE_HELPER_SHA="$(sha256sum "$HELPER_SOURCE" | cut -d' ' -f1)"
if [ "$PACKAGED_HELPER_SHA" != "$SOURCE_HELPER_SHA" ]; then
  fail "packaged helper does not match the trimmed build output ($SOURCE_HELPER_SHA)"
fi

RUNTIME_LOCATION="$(flatpak "${RUNTIME_INFO_ARGS[@]}" info --show-location "$RUNTIME_ID//$RUNTIME_VERSION")"
RUNTIME_FILES="$RUNTIME_LOCATION"
if [ ! -d "$RUNTIME_FILES/bin" ] && [ -d "$RUNTIME_FILES/files" ]; then
  RUNTIME_FILES="$RUNTIME_FILES/files"
fi
find_typelib() {
  local name="$1"
  find "$APP_FILES" "$RUNTIME_FILES" -type f -path "*/girepository-1.0/$name" -print -quit 2>/dev/null
}
[ -n "$(find_typelib GnomeQR-4.0.typelib)" ] ||
  fail "GnomeQR-4.0 typelib is missing from the installed app and runtime"
[ -n "$(find_typelib GnomeQRGtk-4.0.typelib)" ] ||
  fail "GnomeQRGtk-4.0 typelib is missing from the installed app and runtime"

log "checking QR generation inside the installed Flatpak"
QR_OUTPUT="$(
  flatpak "${INSTALL_ARGS[@]}" run --command=gjs "$APP_ID" -c '
    const gi = imports.gi;
    gi.versions.GnomeQR = "4.0";
    gi.versions.GnomeQRGtk = "4.0";
    const GnomeQR = gi.GnomeQR;
    const GnomeQRGtk = gi.GnomeQRGtk;
    if (typeof GnomeQR.generate_qr_code_sync !== "function") {
      throw new Error("GnomeQR.generate_qr_code_sync is unavailable");
    }
    if (typeof GnomeQRGtk.Widget !== "function") {
      throw new Error("GnomeQRGtk.Widget is unavailable");
    }
    const result = GnomeQR.generate_qr_code_sync(
      "http://192.0.2.1:8080/",
      0,
      null,
      null,
      GnomeQR.PixelFormat.G_8,
      GnomeQR.EccLevel.MEDIUM,
      null,
    );
    const bytes = Array.isArray(result) ? result[0] : result;
    const size = Array.isArray(result) ? result[1] : 0;
    const data = bytes.get_data();
    if (!(size > 0) || !data || data.length !== size * size) {
      throw new Error("QR code generation returned invalid image data");
    }
    print("QR_OK " + size);
  '
)" 2>"$STATE_DIR/qr.stderr" || {
  cat "$STATE_DIR/qr.stderr" >&2
  fail "QR generation failed inside the installed Flatpak"
}
printf '%s\n' "$QR_OUTPUT" | grep -Eq '^QR_OK [1-9][0-9]*$' ||
  fail "QR generation inside the Flatpak did not produce a valid result"

log "running packaged helper inside the sandbox"
PORT="$(bun -e '
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch: () => new Response("reserved"),
  });
  console.log(server.port);
  await server.stop(true);
')"
if ! [[ "$PORT" =~ ^[0-9]+$ ]] || [ "$PORT" -lt 1 ] || [ "$PORT" -gt 65535 ]; then
  fail "could not allocate a local test port"
fi

HELPER_FIFO="$STATE_DIR/helper.stdin"
HELPER_STDOUT="$STATE_DIR/helper.stdout"
HELPER_STDERR="$STATE_DIR/helper.stderr"
mkfifo "$HELPER_FIFO"
: >"$HELPER_STDOUT"
: >"$HELPER_STDERR"

HELPER_SCRIPT='
set -eu
port="$1"
root="$(mktemp -d /tmp/qfs-flatpak-smoke.XXXXXX)"
printf "hello from flatpak smoke\n" > "$root/hello.txt"
exec /app/share/quick-file-server/build/quick-file-server-helper \
  --root "$root" --port "$port" \
  --web-dir /app/share/quick-file-server/helper/web/dist
'

flatpak "${INSTALL_ARGS[@]}" run --command=sh "$APP_ID" \
  -c "$HELPER_SCRIPT" sh "$PORT" \
  <"$HELPER_FIFO" >"$HELPER_STDOUT" 2>"$HELPER_STDERR" &
HELPER_PID=$!
exec 9>"$HELPER_FIFO"
HELPER_STDIN_FD_OPEN=1

READY=0
for _ in $(seq 1 200); do
  if grep -Fq '"type":"ready"' "$HELPER_STDOUT" 2>/dev/null; then
    READY=1
    break
  fi
  if ! kill -0 "$HELPER_PID" 2>/dev/null; then
    break
  fi
  sleep 0.05
done
if [ "$READY" != "1" ]; then
  cat "$HELPER_STDERR" >&2
  fail "packaged helper did not report readiness inside the sandbox"
fi

BASE_URL="http://127.0.0.1:$PORT"
if ! curl --fail --silent --show-error --max-time 10 "$BASE_URL/" -o "$STATE_DIR/index.html"; then
  cat "$HELPER_STDERR" >&2
  fail "GET / from the sandboxed helper failed"
fi
grep -Fq '<div id="root"></div>' "$STATE_DIR/index.html" ||
  fail "sandboxed helper did not serve the browser UI shell"

ASSET_PATH="$(grep -oE 'src="/[^"]+"' "$STATE_DIR/index.html" | head -n 1 | sed -e 's/^src="//' -e 's/"$//' || true)"
[ -n "$ASSET_PATH" ] || fail "browser UI shell does not reference a JS asset"
if ! curl --fail --silent --show-error --max-time 10 "$BASE_URL$ASSET_PATH" -o "$STATE_DIR/app.js"; then
  fail "sandboxed helper did not serve the browser UI asset $ASSET_PATH"
fi
[ -s "$STATE_DIR/app.js" ] || fail "served browser UI asset is empty"

if ! curl --fail --silent --show-error --max-time 10 -H 'Accept: application/json' \
  "$BASE_URL/" -o "$STATE_DIR/listing.json"; then
  fail "sandboxed helper did not serve the directory listing"
fi
grep -Fq '"name":"hello.txt"' "$STATE_DIR/listing.json" ||
  fail "sandboxed helper directory listing does not include the sandbox-local test file"

if ! curl --fail --silent --show-error --max-time 10 "$BASE_URL/hello.txt" -o "$STATE_DIR/hello.txt"; then
  fail "sandboxed helper did not serve the sandbox-local test file"
fi
grep -Fxq 'hello from flatpak smoke' "$STATE_DIR/hello.txt" ||
  fail "sandboxed helper returned unexpected test file contents"

exec 9>&-
HELPER_STDIN_FD_OPEN=0
(
  sleep 5
  kill "$HELPER_PID" 2>/dev/null
) &
SHUTDOWN_WATCHDOG=$!
set +e
wait "$HELPER_PID"
HELPER_STATUS=$?
set -e
kill "$SHUTDOWN_WATCHDOG" 2>/dev/null
wait "$SHUTDOWN_WATCHDOG" 2>/dev/null || true
if [ "$HELPER_STATUS" -ne 0 ]; then
  cat "$HELPER_STDERR" >&2
  fail "packaged helper did not shut down cleanly when stdin closed (status $HELPER_STATUS)"
fi
HELPER_PID=""

if command -v xvfb-run >/dev/null 2>&1; then
  log "checking GUI startup under Xvfb"
  set +e
  timeout --kill-after=2 8 xvfb-run -a flatpak "${INSTALL_ARGS[@]}" run \
    --env=GDK_BACKEND=x11 "$APP_ID" >"$STATE_DIR/gui.log" 2>&1
  GUI_STATUS=$?
  set -e
  if [ "$GUI_STATUS" -eq 124 ] || [ "$GUI_STATUS" -eq 137 ]; then
    log "GUI stayed running until the Xvfb timeout"
  elif [ "$GUI_STATUS" -ne 0 ]; then
    cat "$STATE_DIR/gui.log" >&2
    fail "GUI launch under Xvfb failed with status $GUI_STATUS"
  else
    log "GUI exited cleanly under Xvfb"
  fi
else
  log "xvfb-run not available; skipping optional GUI startup check"
fi

log "Flatpak smoke test passed"
