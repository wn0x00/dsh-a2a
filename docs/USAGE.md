# Configuration and operation reference

See the [quick start](../README.md) for installation and first connection.
This reference covers configuration, authorization, updates and runtime behavior.

## Platform address

The plugin ships **without a built-in platform (OAuth authorization) address**.
Before the first connection, open **设置 → A2A 配置**, fill in **平台地址**
(the platform's HTTPS origin, for example `https://platform.example.com`;
loopback `http://127.0.0.1` is accepted for local development) and select
**保存任务配置**. The address is validated, normalized to its origin and
persisted in the local Harness configuration; changing it later switches to a
separate local credential profile and requires fresh authorization.

The standalone diagnostic takes the address from `--gateway` (saved for later
runs) or `A2A_GATEWAY_URL`:

```powershell
npx @guanzhu.me/dsh-a2a --gateway https://platform.example.com
```

## Install or update

Install the current version from the public npm registry. In the Windows
graphical client:

1. Open **Plugins**, select **Add plugin**. In **包名或地址**, enter
   `@guanzhu.me/dsh-a2a` (or the full path of a downloaded `.tgz`).
2. In **安装源**, select the npm official registry
   (`https://registry.npmjs.org/`) or a working default registry. A plugin
   `.tgz` URL belongs in **包名或地址**, never in **安装源** / `--registry`.
3. Install, then click **立即启用 / Enable now**. Successful pnpm output only
   confirms installation; the graphical client installs bundles disabled.
4. Fully exit and restart Harness, then configure **平台地址** as above.

Perform these steps in the same graphical client/profile. An installation in a
separate CLI profile does not activate it in the graphical client. Uninstalling
the bundle does not remove the bridge's separately stored platform credentials.

For a CLI profile:

```powershell
dsh plugin --profile demo add @guanzhu.me/dsh-a2a
dsh --profile demo
```

The native adapter inherits the Harness profile's default Agent preset and
provider/model. Select another configured preset or model in **设置 → A2A 配置**.
For a custom adapter without the Host default-model service, set `A2A_LLM_PROVIDER` and `A2A_LLM_MODEL` together. The native
plugin runs one Agent entry point; it does not require `allowedSkills`,
`A2A_ALLOWED_SKILLS`, or tool registration. Harness chooses and manages its own
internal tools.

## Updates inside Harness

Enable **自动更新** in **A2A 配置 → 插件更新** to opt in; the
preference saves automatically. The Host checks stable versions every 24 hours even
when Settings is closed. It persists the next check time per Harness profile;
an overdue check runs after startup. Harness must remain running to check on
schedule. It waits for platform tasks and authorization to finish, then uses
the same verified archive and native installer as manual updates. Turning the
setting off before native handoff cancels automatic installation; a request
already accepted by Harness is allowed to finish. Preview versions require a
manual check.

The main Harness window shows a reminder when an update waits for idle time,
finishes, needs a restart, or fails. Repeated status reads do not repeat the
same reminder. No-update checks remain quiet. The plugin never restarts Harness
automatically or retries an installation whose outcome is unknown. Failed
checks/installations retry on the next daily check; a busy device is retried
once per minute. Restart-required or unknown receipts pause automatic work
until the running version or a manual reconciliation confirms the outcome.

Platform settings share one card with **申请授权**, or **重新授权** and
**解除授权** for an authorized device. Revocation waits for idle time and only
clears local credentials after the platform confirms the request; failure keeps
them for retry. The workspace dropdown and native **选择目录** dialog sit side
by side in another card with **高级设置** for identity and model overrides.
Changes save automatically after a short debounce. Revision conflicts or failed
writes retain the draft and show retry/discard controls.
Informational hints use hover/focus/click info icons. Reauthorization and manual
installation use separate confirmation dialogs, keeping the page compact.

Open **A2A 配置 → 插件更新** and select **检查更新**. The update source is
the public npm registry: the plugin reads the `@guanzhu.me/dsh-a2a` registry
document, selects the highest published strict SemVer version and freezes that
exact release for confirmation. No credential or token is required or stored.
Only GET requests to `registry.npmjs.org` are issued; redirects and tarballs on
any other origin are rejected.

**更新到 <版本>** asks you to confirm that exact version, then downloads the
registry tarball and verifies its npm `dist.integrity` (SHA-512) and the
archive's package identity before handing it to Harness's native Plugin
Manager. Tasks or pending authorization block installation. An idle connection
pauses new work during installation and resumes afterwards. The native
installer preserves the bundle's configuration; the plugin does not uninstall
itself or execute custom package-manager shell commands.

When **更新已安装，等待重启** appears, fully exit and reopen Harness. If the client
loses the installation reply, use **核对更新结果**. A missing reply is not a
successful install and does not cause an automatic second installation. The local
receipt records the target version; after restart, the running version confirms
whether that update took effect. The exact verified archive remains in the
profile's private update cache because the native installer can reference it as
a local file dependency.

## Platform account authorization

Open **设置 → A2A 配置**, set **平台地址**, optionally set **设备名称**, then select **保存任务配置** and **连接平台**. The plugin reads the
platform's authorization metadata, creates a device authorization request with
an S256 PKCE challenge, and opens the platform's **连接本地智能体** authorization
page. Sign in with your platform account and approve the displayed Harness
instance. Return to **子 Agent** and select the local agent; the list refreshes
and configuration saves automatically. No client secret or platform admin
session is stored in Harness. The loopback callback is
`http://127.0.0.1:43127/oauth/callback`; it listens only while authorization is
pending and closes after completion or ten minutes. If a browser does not open,
the connection card reports the failure; retry from the settings page. After a
timeout or denied request, select **连接平台** again to create a fresh
authorization request. The settings page does not expose authorization URLs,
PKCE state or credentials.
Startup only restores saved credentials; it never opens a consent page by itself.
The local callback displays success only after token exchange and device
registration finish. It then attempts the desktop's fixed `dsh://open` command
and offers **打开 DeepSeek Harness** if the browser requires a click. This
foreground action carries no authorization code or token. The top-level loopback
redirect remains the credential channel; no cloud-to-loopback fetch is used.

The connection card shows the live state: **需要配置平台地址**, **已连接**,
**需要授权**, **等待浏览器授权**, **正在连接**, **连接中断**, or **连接失败**.
It also displays the platform, device identity, active task count and recent
connection/contact times. **刷新状态** reads the current host state; a settings
save does not imply a successful connection. A status-read failure means the
settings page cannot read its local Harness service; it is not evidence that
platform authorization expired. Enable the plugin and, if it was just installed
or updated, fully exit and reopen Harness before refreshing. The page hides
authorization actions until it can read the service again. Cached information
is explicitly marked stale. Status requests have a cancellation deadline, and
retries do not overlap. Diagnostic details show only known error codes, never
upstream errors or credentials.

Connection and update controls use the real Harness configuration readiness and
`writable` flag. A disabled connection action explains whether the configuration
is loading, read-only, unsaved or busy. Saving or discarding configuration changes
restores the action when the Host permits it; a read-only configuration remains
read-only. Local owner checks still apply to every management RPC.

Use **重新授权**, then confirm with **打开浏览器授权**, to start fresh consent for
an idle device. Active tasks prevent reauthorization. While consent is pending,
**取消本次授权** cancels that attempt. Reauthorization temporarily pauses task
polling and retains the previous credentials until token exchange succeeds.
Cancellation, refusal, timeout or failure to open the browser restores polling
when the previous authorization is still valid. A first-time connection without
previous credentials returns to **需要授权**. If new tokens were exchanged but
device registration fails, the plugin keeps the new tokens and shows the failure;
**连接平台** retries registration. Cancellation does not revoke a previously
connected device's grant.

Each platform address and Harness profile gets its own random device identity,
persisted locally. Authorize the device with the intended platform account, then
select the local agent again in the calling Agent's **子 Agent** configuration.
Existing `A2A_OIDC_ISSUER_URL` and `A2A_DEVICE_ID` environment variables do not
change platform-mode authorization or import an old device identity.

Access and refresh credentials survive restarts. Windows protects them with
DPAPI for the current signed-in Windows account under `%LOCALAPPDATA%\dsh-a2a`.
Linux/macOS use a user-only directory and mode-0600 credential file under
`$XDG_STATE_HOME/dsh-a2a` (default `~/.local/state/dsh-a2a`). Profiles and
platforms use distinct directories. Do not copy credential storage between
users. A profile lock prevents two processes from rotating the same credential.
The lock is released when the plugin stops; a stale lock from an exited process
is recovered on the next start.

The plugin rotates refresh tokens before access-token expiry. If the platform
revokes the grant or it expires, polling pauses without opening a browser.
Select **连接平台** in Harness settings when you want to authorize again. Removing
a target with the trash icon in **子 Agent** changes only that calling Agent's
configuration; it does not revoke the shared device grant. A revoked grant
requires fresh approval. The device name defaults to
`DeepSeek Harness (<computer name>)`. **设备名称** overrides that default (and the
existing `A2A_DEVICE_NAME` fallback). The device owner can edit **设备描述** in either the platform device settings or
the connected Harness **A2A 配置** panel. The directory and Agent Card use this
device-level introduction (up to 1,000 characters). Select **保存描述** to publish
an edit, including an intentional empty value. Registration reads the server
revision; reconnecting a device never publishes an old introduction. The settings
panel refreshes the shared description while open. Drafts persist locally for the
same platform and device when browser storage is available. After concurrent edits,
choose the platform version or explicitly submit the local draft against the new
revision. The editor appears on platforms supporting description sync version 1.

![Resolving simultaneous device description edits in Harness settings](assets/shared-device-description.png)

`A2A_PROFILE` or the plugin `profile` property can
explicitly select credential isolation for a custom host; native Harness uses
its profile's Cordis `baseUrl` automatically.

An external OIDC provider remains an explicit compatibility option:
`authMode: external` (or `A2A_AUTH_MODE=external`) together with `issuerUrl` /
`A2A_OIDC_ISSUER_URL`. It is not the default and does not create platform-owned
device grants. The backend must separately support the external issuer.

## Workspace and conversations

Open **设置 → A2A 配置**, also available in
**Plugins → @guanzhu.me/dsh-a2a → 配置**. **工作区（项目目录）** is one directory
setting: choose an existing Harness workspace, pick a local folder, or enter a
full path. These are three ways to choose the same directory. The first task
registers that directory as a native workspace and attaches its session, so it
appears under that directory in the left sidebar. **使用 Harness 默认目录** uses
the host's default directory; it does not follow whichever workspace is
temporarily selected in the browser. Choose an **Agent 预设（工具集）** and
**模型** from the host's actual catalogs, then select **保存任务配置**. Empty values
inherit Harness defaults; clearing an override restores inheritance. The host
checks that the directory exists and is accessible before saving and execution.
These settings belong to the local profile; platform messages cannot override them.

The selected Agent preset supplies the tools, including Shell when the preset
includes it. Selecting a folder grants no additional permissions. The page shows
the host's current new-session permission default and description. Change it in
**Harness 设置 → 常规 → 权限**; configure model credentials in **设置 → 模型**.
Tool approvals and sandbox enforcement continue through Harness, and existing
sessions retain their original permissions.

A new A2A `contextId` creates a persistent DSH session. Subsequent messages with
the same context reuse the live session, or resume it after restarting Harness.
Each completed turn is flushed to native session storage. The session stays
attached to its workspace and visible after the task finishes.
All tasks on one device execute sequentially; the same context also retains its session order. The plugin only resumes
sessions it created, and isolates mappings by platform/profile and local
authorization epoch. Reauthorizing starts a new scope; refreshing tokens does
not. Changing the working directory or Agent preset requires a new platform
conversation; continuing an old context is rejected. The plugin's model setting
is the default for new sessions. Existing sessions retain their native model
selection, including changes made in DSH. The plugin does not automatically
switch the desktop's selected conversation. It rejects a task if that session
is already running in the DSH UI, without canceling the user's work.

Hosted Agents submit local sub-Agent calls asynchronously and receive a task
receipt immediately. Completion, failure, cancellation, or a request for input
returns to the original platform conversation. Use `call_agent` with
`action=get` and the receipt's task ID to inspect it; do not submit the same task
again while waiting. The platform chat refreshes completed background results
while idle and when the page becomes visible again.

## Protocol and execution boundary

The platform presents an A2A v1 JSON-RPC endpoint and Agent Card for each
connected native Agent. `SendMessage` accepts a standard user `Message` and
returns `{task: ...}`; `contextId` groups related tasks, and `taskId` continues
an interrupted task. `AgentCard.skills` describes the Agent's capabilities;
it does not register Harness tools or select an execution handler. This adapter
currently accepts text parts and produces text artifacts.

The outbound registration/pull/report APIs are a **private internal relay**,
not a standard A2A transport binding. They allow a Windows client behind NAT to
execute the Agent exposed by the platform. The relay negotiates native message
execution explicitly and keeps legacy skill handlers separate. Upgrading does
not reinterpret old queued skill jobs as native Agent messages.

Native execution uses `ctx.agents.create()` or `resume()`, `agent.followup()`,
`agent.whenIdle()`, and `ctx.sessions.flush()`. Remote tasks use the host's actual
agent runtime. Approval-required tasks are denied unless `approveRemoteTasks`
is explicitly enabled. The platform checks ownership, grant validity, and the
calling Agent's selected sub-agents. A device token cannot dispatch tasks.
The pull loop observes cancellation through standard `GetTask` and passes it
to Harness; cancellation latency depends on polling and the active tool.

The plugin retains its native Agent handles until the plugin stops, then calls
`handle.dispose()`. A task finishing does not remove the session from the DSH
sidebar or close its handle. Plugin shutdown still cancels Agent-owned
background jobs; the Windows ACL runner also uses `KILL_ON_JOB_CLOSE`. Shell
submission or a completed Task alone does not prove that a visible window opened
or remains open. The adapter mounts the selected native
Agent preset to supply tools and preserves Harness sandbox enforcement.

## Build and diagnostic runner

`npm test` builds and checks PKCE, persistent profile isolation, refresh rotation,
revocation without browser popups, explicit reconnection, callback completion,
identity settings, native execution and package metadata.
`npm run pack:release` stages the `.tgz`, README and SHA-256 release manifest in
this repository's `release/` directory. Set `DSH_A2A_RELEASE_DIR` to another directory
(relative to the package root, or absolute) when exporting a release. Build and
test with Node 22.19+ and `npm ci`; the package is public on npm and published
exclusively by GitHub Actions through OIDC trusted publishing.

For transport diagnosis without Harness:

```powershell
npm install @guanzhu.me/dsh-a2a
npx dsh-a2a --gateway https://platform.example.com
# Revoke this diagnostic profile's authorization:
npx dsh-a2a --logout
```

The diagnostic runner has its own profile/device and a literal echo handler. Use
native DSH to validate real model execution. Both use the same platform login
flow; the diagnostic runner does not replace the Harness plugin loader.

## Long-running tasks and diagnostics (0.2.4)

A local task has **no implicit total execution deadline**. Submitting it still
returns a receipt immediately; the hosted Agent does not hold a model turn open
or repeatedly poll until it finishes. If the caller explicitly supplies
`timeout_seconds`, the accepted range is 1–604800 seconds (seven days). That
policy starts when the local executor begins (after waiting in the device queue) and includes session persistence. Gateway task requests have a separate 15-second
transport bound. Disconnecting the platform transport does not stop local work;
explicit cancellation, authorization revocation and local host shutdown still do.

An empty provider/model setting follows the native Harness **global default**
as a pair. A stale `A2A_LLM_PROVIDER` or `A2A_LLM_MODEL` environment variable no
longer overrides that UI choice. Explicit settings also form a pair; a partial
route is rejected instead of mixing different sources. Legacy environment
configuration is used only by adapters without the Host default-model service.
Existing native sessions keep their own saved model selection; changing the
global default does not rewrite a session. Missing local model credentials
returns `AUTH_REQUIRED`, not an ordinary failed task; configure that same route
in the host, then continue the interrupted task. The plugin never chooses another
account or model to conceal a credential error.

Native profiles require `taskEventsVersion: 1` and `executionLeaseVersion: 1` in
the registration response. Version 0.3.0 does not fall back to an older task
protocol. Update the platform and plugin together before receiving tasks.

The plugin writes a private task journal beside its
profile's credential directory, isolated again by the authorization epoch.
It records task/context/delivery IDs, the local session association, the last
200 structured diagnostics and unacknowledged events. It does not store the
request prompt, commands or raw native events. Final text/artifacts are retained
as the task result; files use user-only permissions. Completed, acknowledged
records with released machine leases older than 30 days are pruned at startup. An offline outbox keeps all
state/result events and up to 1000 diagnostics per task; repeated heartbeats
coalesce to the latest one.

Each report has a stable `event_id`. A result or diagnostic is persisted before
transmission and retried until the server confirms it, including after a lost
HTTP acknowledgement or client restart. Reporting uses a separate bounded carrier
so an offline outbox does not block cancellation checks. A machine release awaiting acknowledgement intentionally blocks new-task pulls. A
state transition rejected after another actor completed/canceled a task is
quarantined locally only after querying and confirming that terminal state. The platform deduplicates repeated IDs.
On startup, the client reads the platform's active-task inventory **only to
inspect it**, never to execute it again. Previously running local work whose
executor cannot be reattached is reported interrupted with the saved session ID
and an explicit unknown-change outcome; a saved session alone does not prove which files changed. An active task with no local record
is marked diagnostically as unknown, without declaring its outcome or replaying
it. This is reconciliation, not a promise that arbitrary shell or desktop work
can be resumed after a process crash.

Progress and 30-second heartbeats identify the client version, executor, phase,
provider/model, selection source, local session/turn, tool name and observed tool
duration. Provider/credential errors include a bounded redacted summary. Raw tool
arguments, stdout, prompts and secrets are never uploaded as diagnostics. Model
selection sources are `config`, `default`, `env` or `restored`, so a working normal
session and a failing A2A session can be compared by their actual route. Only
terminal or input/auth-required results wake the hosted Agent; progress does not
consume a model turn. Native events are sampled every second, so observed tool
durations have that resolution.

These guarantees describe this repository's **DSH native adapter**. A separately
installed Desktop Codex adapter must implement the same reporting/recovery
contract and advertise its own executor/version. Installing this package cannot
prove that another adapter was updated or that it supports turn cancellation.


## Machine queue and recovery

One registered DSH device executes one task at a time, across all A2A contexts.
The client persists a queued receipt before admitting local work, then runs
received work in order. It does not switch the visible DSH conversation, change
its workspace or grant new tool permissions. Other registered machines have
independent queues. Platform conversation-to-device/context binding and routing
belong to the platform; a device does not silently move an existing session to
another machine or create isolated working directories.

A durable client advertises `executionLeaseVersion: 1` when registering. The
platform returns the same version and holds a single device slot for the current
`deliveryId`. The client does not pull another task while it has queued, running,
draining or unacknowledged-release work. Cancellation is also observed through
`metadata.executionLease.cancelRequested`, even while the business task remains
`WORKING`. Local queued cancellation never enters the executor.

The final response and `execution: { delivery_id, phase: 'drained' }` are sent
together only after native tools reach idle and session persistence succeeds.
Timeout triggers cancellation but does not free the machine while cleanup is
still running. The stable event ID and release payload remain in the private
outbox until acknowledged; a lost response or network interruption does not
permit another task to run. Plugin updates also wait for native execution to
stop and for pending reports to be acknowledged.

Startup inspects already received tasks without replaying them. A persisted
queued receipt proves no executor started and can be marked interrupted and
released. Previously running work always requires owner confirmation after restart, even
if its restored session is idle: that state cannot prove old external processes
stopped. A busy or missing writer, an unknown old task, or failed persistence
keeps the slot occupied. Unclaimed
platform tasks remain in its queue. Already received task prompts are not saved
or automatically resubmitted after restart.

When a slot needs inspection, **设置 → A2A 平台任务 → 平台连接状态** shows
**旧任务需要确认停止，机器队列已暂停**. Expand it to see the task and any known
DSH session ID. Inspect the old task, shell/desktop tools and processes on this
machine; stop them before choosing **确认已停止并释放机器** and confirming the
second prompt. This is the local owner's explicit confirmation, not a command
that kills an unknown process. The action is disabled while a native writer or
local task is running, and the notice remains until the platform acknowledges
release. Network failure is safe to retry. While only recovery holds remain, the client
checks the authenticated active-task inventory every 30 seconds without claiming
work. This keeps the device presence current and detects revoked authorization;
connection timestamps advance only after actual successful gateway contact.

A recovered slot with no current local execution does not prevent reauthorization;
the old journal and platform lease stay intact while a new OAuth grant is obtained.
After reauthorization, the platform may expose a minimal recovery list for old
grants proved to belong to the same device owner. It contains only task/delivery
IDs and state, not conversation inputs, results or history. These entries always
require the same explicit owner confirmation. Their release event contains only
an event ID and `execution` with `confirmed_stopped: true`; normal task-reading
permissions are unchanged. An unproven owner cannot recover another user's slot.


## Connection recovery

Harness automatically restores a saved authorization when it starts. If startup
cannot reach the platform's authorization metadata, network interruptions and
HTTP 408/429/5xx retry in the background with a 15-second request limit. Unloading
the plugin cancels discovery and releases its profile lock. Invalid metadata or
configuration still requires attention in Settings.

Startup, explicit connection and post-authorization registration share the same
retry flow. Network failures and HTTP 408/429/5xx retain the saved grant and retry
in the background. Token refresh requests and gateway task requests have separate
15-second transport limits; these do not limit local task execution. A rejected
OAuth grant requires an explicit local authorization action and never opens the
browser automatically. An explicit connection or authorization callback can
report its first registration failure while Settings shows the background retry.

The structured `execution_protocol_required` response triggers a fresh device
registration with the existing OAuth grant. Registration attempts are separated
by at least one second (three seconds with default settings). A same-protocol
registration preserves current local execution and does not run restart recovery
against live work. Invalid protocol negotiation stops task admission instead of
falling back to an older protocol.

Device connections and OAuth grants have separate lifetimes. When registration
returns `expiresAt`, the client schedules renewal before that deadline (up to
60 seconds or 20% of the remaining lifetime early, with at least one second
between attempts). Poll sleeps and idle SSE streams yield to renewal. A gateway
401 carrying `x-device-connection` first triggers registration without the old
connection token; it does not discard the OAuth grant. If registration itself
rejects the OAuth access token, concurrent requests share one forced refresh
and retry at most once. Temporary refresh failures retain credentials; confirmed
refresh rejection requires local reauthorization. Renewal preserves running
tasks, their session scope and unacknowledged reports, without replaying work.

To verify recovery locally, run `npm test` (including `reconnect.test.mjs` and
`startup-recovery.test.mjs`). The regression fixtures use short registration
lifetimes, reject a device token, interrupt metadata discovery, and keep an SSE
stream idle. For a manual smoke test, authorize once, restart Harness, then
briefly disconnect and restore the network. Settings should return from
reconnecting to connected without browser consent. Use a test platform that
returns a short `expiresAt` to exercise renewal without waiting for production
expiry; verify a task still executes after renewal. Revoking the grant should
instead require explicit authorization.

A connected device can still have a historical task awaiting confirmation. This
holds its machine queue but does not mean the connection is offline. Confirming
that the old task stopped displays its own operation progress and clears the
notice only after the platform acknowledges the release.

## Actual execution duration

On platforms advertising `taskTimingVersion: 1`, the bridge reports `timing`
with the claimed `delivery_id`, UTC `started_at`, and finally `finished_at` and
integer `duration_ms`. A monotonic timer starts immediately before native Agent
input submission and stops when the Agent is idle, before extracting the result
or flushing session history. Platform/local queues, context locks, pre-execution
approval, model/session setup, persistence and report delivery are excluded.
Tool and approval waits inside an executing Agent turn remain included.

The final measurement travels with the durable result event. Reconnecting and
retrying retain the original value and event ID. A task canceled before native
execution has no timing, and a crash without a confirmed end does not invent a
duration. Platforms without timing support receive no new timing fields.

The parent Agent receives `duration_seconds` from the platform completion
callback. Use that value with the original work-order `record_id` when invoking
the configured maintenance-duration writeback tool; `diagnostics.elapsed_ms`
has a different scope and must not substitute for actual execution time.
