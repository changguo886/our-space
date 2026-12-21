# Our Space Desktop

Each panel is a native Tauri WebView window. The launcher is bundled with the executable. Account and task pages load from the configured Next.js origin. The desktop executable does not include a Node runtime.

## Windows debug build

Use a Windows account with the WebView2 Runtime and the Rust MSVC toolchain. Run from the application directory.

```powershell
npm ci
$env:OUR_SPACE_DESKTOP_DEV = "1"
npm run tauri -- build --debug --no-bundle
node tests/desktop-native-smoke.mjs
```

The smoke test launches the executable against a synthetic server on port 3000. Stop any local Next.js server on that port first. It verifies all four native panels using synthetic routes, including duplicate prevention, IPC isolation and shared profile cookies. The smoke test does not connect to Supabase. To open the real local web frontend, run Next.js with approved development Supabase settings and launch the debug executable while the server is running.

## Release configuration

Clear the debug flag. Set `OUR_SPACE_DESKTOP_ORIGIN` only to the approved exact HTTPS origin. Build with `npm run tauri -- build --bundles nsis`. A build with no origin displays a connection configuration error in the bundled launcher. This is intentional and allows building before an origin has been approved. Production credentials belong to the approved deployment configuration.

Custom IPC capabilities are generated at build time for the specific native labels and exact origin. Rust also checks the live caller route. Changes to a production origin or to an IPC capability require a new installer. The launcher preflights connectivity before creating a remote panel. Normal bounds and pin state are stored per panel and task, with at most 64 entries. Bounds are clamped to a visible monitor work area on reopen. If a panel loses its connection after opening, minimize or close it and retry from the launcher.

## Focus and notes

The native timer uses the existing focus RPCs. For Routine tasks, end the timer and use the existing check-in in the Task List. The Notes composer restores unsaved rich text, color, and section on reopen for the same account and task. A deleted step falls back to the Todo-level unsorted section.

## Release gates

- Run a clean Windows 11 installation and test remote navigation, sign-in, sign-out, sleep and resume, and account switching against the approved staging deployment.
- Test remote CSP and signed installer distribution before enabling production IPC.
- Validate provider login in WebView2. The initial navigation policy permits the application origin only, so in-app Google OAuth is pending a separate authentication flow.
- Reproduce Routine completion from independently opened views before enabling Desktop Routine completion from a running interval. The existing per-request idempotency key does not guarantee deduplication of two independently generated requests for the same interval.
