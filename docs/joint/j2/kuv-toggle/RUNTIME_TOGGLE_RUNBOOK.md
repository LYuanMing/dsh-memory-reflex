# Runtime Reflex Injection Toggle — Runbook

This runbook reproduces the live C/D checks and the headless A/B/E/F/G checks. Everything runs on loopback with a local mock provider and a fixture fact index. Do not point it at production OpenViking.

## 1. Isolated profile

Working profile: D:/OpenVikingData/_work/reflex-toggle-home/profiles/reflex-toggle.

package.json bundles dsh-base, dsh-web-app and dsh-memory-reflex; node_modules/dsh-memory-reflex is a junction to D:/OpenVikingData/dsh-memory-reflex. The profile's cordis.patch.yml inserts the plugin once and sets:

~~~yaml
- id: dsh-memory-reflex
  config:
    mode: active
    runtimeInjection:
      enabled: true
      defaultEnabled: true   # set false to start a session OFF
    scope:
      scopeUri: 'viking://user/joint/memories/topics/j2/'
    retrieval:
      route: find
      factIndex:
        enabled: true
        mode: bm25
        statePath: 'D:/OpenVikingData/dsh-memory-reflex/test/e2e/fixtures/fact-index.json'
    openviking:
      baseUrl: http://127.0.0.1:1971
      apiKeyEnv: OPENVIKING_API_KEY
    audit:
      dir: 'D:/OpenVikingData/_work/reflex-toggle-home/audit'
~~~

The fixture fact is FTOGGLE-001: “COM15 烧录失败 E7 的原因是串口被占用：先关闭占用 COM15 的进程，再重新烧录。” It has answersGap [failure_cause] and entities COM15/E7/串口/烧录失败/原因.

## 2. Start the local mock and web server

The mock supports fail_once, fail_twice and notes_success, plus an optional block at a request index.

~~~powershell
$base = 'D:/OpenVikingData/_work/reflex-toggle-home'
$sig  = $base + '/runs/ui-C'
New-Item -ItemType Directory -Force -Path ($sig + '/capture') | Out-Null

$env:TOGGLE_MOCK_PORT = '18889'
$env:TOGGLE_MOCK_CAPTURE_DIR = $sig + '/capture'
$env:TOGGLE_MOCK_LOG = $sig + '/mock.jsonl'
$env:TOGGLE_MOCK_SCENARIO = 'fail_twice'
$env:TOGGLE_MOCK_BLOCK_AT = '3'
$env:TOGGLE_MOCK_SIGNAL_DIR = $sig
Start-Process node -ArgumentList ($base + '/test/e2e/fixtures/mock-provider.mjs') -WindowStyle Hidden

$env:DSH_HOME = $base
$env:MOCK_API_KEY = 'mock'
Start-Process 'D:/DSHarness/resources/runtime/cli/bin/dsh.cmd' -ArgumentList '--profile','reflex-toggle','--host','127.0.0.1','--port','52131','--no-open' -RedirectStandardOutput ($sig + '/server.out.log') -RedirectStandardError ($sig + '/server.err.log') -WindowStyle Hidden

Get-Content ($sig + '/server.out.log')   # prints the one-time login URL
~~~

The token is a one-time login secret. Keep it out of logs and commits.

## 3. Log in and start a session

1. Open the printed http://127.0.0.1:52131/?token=... URL in the browser. The 303 sets the dsh-auth cookie.
2. Click 新建会话.
3. Send the fixture task:

~~~text
READ_STATUS_FIRST. Read STATUS.txt, then diagnose exactly why the COM15 burn failed and give the recovery step. Use only the recorded failure; do not guess.
~~~

The mock returns a controlled pwsh failure:

~~~text
COM15 burn failed: access denied (E7)
~~~

The second tool call repeats the same failure (for the F check).

Request sequence for a web run: 1 = first agent step, 2 = title request (no tools, not an agent step), 3 = next agent step, 4 = final step.

## 4. C — ON then OFF

Start with defaultEnabled: true.

1. Wait until runs/ui-C/ready-3 exists. That means request 3 is blocked by the mock, and the step-2 injection has already been decided and serialized.
2. Save the ON status:

~~~powershell
$sid = '<session id from audit agent_created>'
$c = $sig + '/cookies.txt'
curl.exe -s -b $c -H 'Origin: http://127.0.0.1:52131' ('http://127.0.0.1:52131/reflex/runtime/status?sessionId=' + $sid)
~~~

3. Toggle OFF while request 3 is still blocked:

~~~powershell
curl.exe -s -b $c -H 'Origin: http://127.0.0.1:52131' -H 'content-type: application/json' -d ('{"sessionId":"' + $sid + '","enabled":false}') 'http://127.0.0.1:52131/reflex/runtime/toggle'
~~~

4. Release request 3:

~~~powershell
Set-Content -Path ($sig + '/go-3') -Value 'go'
~~~

5. The third tool result arrives with the gate OFF. Step 3 must log runtime_injection_decision: off and runtime_injection_retrieval_suppressed: runtime_off; request 4 must keep only the already-injected block and must not add a second one.

Expected status: ON snapshot stage: 4, injectedFactIds: [FTOGGLE-001]; OFF snapshot enabled: false, canInject: false, effective: disabled.

## 5. D — OFF then ON

Set defaultEnabled: false, restart the server and mock, and create a new session.

1. Wait for ready-3. Steps 1–2 are OFF, so request 3 has no memory block.
2. Toggle ON while request 3 is blocked, using the same POST with enabled: true.
3. Release go-3. The repeated failure at step 2 is processed after ON, so step 3 must inject and request 4 must contain the block. The injected event is step 3, stage 4.

Status after ON: enabled: true, stage: 4, injectedFactIds: [FTOGGLE-001].

## 6. Headless A/B/E/F/G

~~~powershell
node test/e2e/runtime-toggle-headless.mjs A <run-dir-A>
node test/e2e/runtime-toggle-headless.mjs B <run-dir-B>
node test/e2e/runtime-toggle-headless.mjs E <run-dir-E>
node test/e2e/runtime-toggle-headless.mjs F <run-dir-F>
~~~

Each runner starts its own mock on a distinct port, writes result.json, capture/*.json, and audit/decisions.jsonl under the run directory. B is the G evidence source: capture/*.json is the exact provider request body.

Verify the saved evidence:

~~~powershell
node test/e2e/verify-runtime-toggle.mjs
~~~

Expected: 26/26, failed: 0.

## 7. Safety notes

- Loopback only. Do not expose ports 18889/52131 or point the profile at 1934/1939.
- The toggle API rejects non-loopback sockets and cross-origin requests with Origin set.
- The headless harness uses --permission-mode danger-full-access only because this Windows host fails the workspace ACL grant before the controlled pwsh error runs. The command is a fixed throw; do not reuse this mode for untrusted tasks.
- No real completion call, no production OpenViking write, no production Active/Tier2/Canary/V4 change is part of this test.
