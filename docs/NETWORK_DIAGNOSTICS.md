# Telegram network investigation

Original investigation date: 2026-12-15. No commits, pushes, Docker service restarts, Tailscale changes, or webhook re-registration were performed during that investigation.

## Findings and limits

`status 0` was a local application sentinel, not an HTTP status returned by Telegram. The client caught every fetch/JSON exception and replaced it with `TelegramError(0)`, discarding the original cause. The smoke runner then described this as “Telegram API status 0.” The application worker also recorded only `handler_failed`. This is a confirmed diagnostic defect.

The original low-level exception cannot be reconstructed from those old records: the required details were not retained. However, a later fresh IPv4 HTTPS probe reproduced a concrete failure inside the application container: **DNS completed in 14 ms, TCP connected in 119 ms, TLS never reached secure connection, and the request aborted at 10,007 ms (`ABORT_ERR`)**. No HTTP response was received. This isolates the reproduced failure to intermittent TLS-handshake stalling after successful DNS and TCP establishment. The precise failing network hop or remote component was not identified; there is no evidence justifying a certificate bypass, DNS replacement, or webhook replacement.

The production client has the same 10-second overall deadline. Two worker failures observed during investigation took about 10.2 seconds, consistent with this reproduced timeout class, but their historical exceptions were discarded. They remain failed rather than being blindly replayed, because an arbitrary timed-out production send might have been accepted by Telegram before its response was lost.

**Unresolved reliability issue:** intermittent TLS-handshake stalls can still cause requests to reach the existing deadline. These diagnostic improvements do not repair the network path or change timeout/retry policies.

Current host and app-container probes successfully resolved Telegram's IPv4 address, completed certificate-verified TLS 1.3 handshakes, and called `getMe` and `getWebhookInfo` over HTTPS. IPv6 is unavailable in this environment; ordinary lookup selects IPv4 and normal requests succeed. There is no evidence supporting an IPv4-forcing change. No proxy-related environment variables were configured in the tested processes.

Three native-fetch identity calls and an explicit IPv4 HTTPS identity call succeeded in each environment. A subsequent transport trace completed 20/20 API calls from the host and 20/20 from the app container, plus eight additional calls from each. Most calls took roughly 60–500 ms. A host cold connection took 9.7 seconds, with TLS connection establishment consuming about 9.65 seconds. A final probe with separate DNS/TCP/TLS timings completed 6/6 host calls and 5/6 container calls; the remaining container call reproduced the handshake timeout described above. A targeted stale-local-connection test also passed; it did not reproduce a keep-alive defect.

The registered webhook matches the locally configured HTTPS origin and production router path and subscribes to `message` and `callback_query`. Pending Telegram updates were zero when checked. Telegram retained a historical HTTP 502 delivery error at **2026-12-15 08:50:08 UTC**, predating this investigation; `last_error_date` is the time of the last delivery error, not a current health verdict. No webhook replacement or deletion was needed. Unsigned local webhook requests returned 403.

## Minimal source fix

- Preserve only allowlisted diagnostic codes and classify DNS, TLS, connection, timeout, response-JSON and generic transport failures.
- Never attach or log raw exceptions, token-bearing URLs, request headers, or credentials.
- Describe a transport failure accurately in the smoke runner rather than calling it an API HTTP status.
- Include safe Telegram failure class/code in future worker logs while retaining the existing durable failed-update status.
- Keep the 10-second request deadline, bounded 429 handling, routing, clear semantics and no-automatic-retry policy for ambiguous sends unchanged.

These changes update diagnostic source only. They were tested on the host and by importing the updated API module in memory inside the application container. The live server was not replaced; its old worker logging remains in effect until a deliberate app rebuild/deployment. No infrastructure changes are proposed without further evidence.

## Validation

- **21 automated tests passed**, including new assertions for safe nested network-error classification, no secret/cause leakage, and one send attempt on ambiguous failures.
- **2 PostgreSQL/private HTTP integration tests passed**.
- All six workflow definitions validated; configured-secret/personal-information scan passed.
- The full signed `/start` smoke test passed after earlier intermittent failures: real Telegram menu send, duplicate dispatched once, unauthorized update rejected, and only smoke-created bot messages deleted.
- A signed **synthetic** inline callback traversed live n8n and produced a tracked Settings response. This confirms callback routing, but an invented callback query ID cannot prove successful acknowledgment of a real user's button press.
- `clear` and `/clear` were normalized and executed through the production handler against real Telegram, with the store's deletion selection restricted to messages created by that controlled test. Each sent a fresh tracked eight-button menu. Existing message-tracking statuses and saved language were preserved. This did not erase the pre-existing conversation or simulate an actual incoming user message being deleted.
- Human Telegram testing was requested. Desktop automation could not connect to its native helper, so real button-tap acknowledgment and full visible user-command clearing were not independently observed through the client.

Final health inspection should distinguish pending work from retained failed records. Failed records were preserved for review; no automatic resend, progress reset, database cleanup, or confirmation prompt was added.

Reference: [Telegram WebhookInfo](https://core.telegram.org/bots/api#getwebhookinfo) documents pending counts and historical error fields. [Node network documentation](https://nodejs.org/api/net.html) describes address-family selection. Actual installed runtime behavior and measured probes were used for the conclusions above.
