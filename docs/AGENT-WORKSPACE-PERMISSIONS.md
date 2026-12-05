# Agent workspaces and connector permissions

## Trust model

The diagram is not itself a security boundary. A native CLI child running as the same Windows account can potentially use anything that account can use, even if a connector is absent from the canvas. Until a worker runs in a suitably isolated account/container/VM, the UI must not describe a missing link as a denial. Existing sessions and local GUIs retain their existing account permissions.

## Graph model

- An agent node has a role, a vendor client, an explicit execution host, and a workspace. A directed agent edge transports task input or reviewed task output, not raw credentials or implicit filesystem access.
- An SSH connector represents a reference to an approved host identity and key held by a separate broker. A browser connector represents a dedicated browser session/profile, not the owner's everyday session. Connector-to-agent links are grants requested by the user; token text, private keys, passwords, cookies and command strings are never graph fields.
- A saved graph does not execute. Clicking Run presents the execution host, workspace, agent list, and data recipients. It shows which grants will be enforced. Unavailable or unenforceable grants fail closed. No auto approval of agent permissions.
- Activity needs real start, transfer, finish and failure events, not timers that portray decoration as execution.

## Enforcement target

An isolated worker receives an expiring run/node identity. Direct access to the owner's credential directories, browser debugging endpoints and network tools is denied by its execution environment. The broker, not the worker, holds authentication material. It authorizes each operation against the grants for that run/node and emits redacted audit events. SSH endpoints use a pinned host identity and an explicitly authorized destination and account. A separate browser context can be closed per run. Revoking a grant invalidates the run credential and closes broker-owned connections where safe.

Required negative tests include: unconnected worker cannot use the broker, cannot read the underlying credential store, cannot directly reach a prohibited endpoint, cannot reuse another node's run identity, and cannot use a revoked grant. Until those tests pass on the target environment, a connector binding is a requested grant, not an available tool.

## Interaction and shared state

The inspector is tied to a specific agent profile, not to the vendor name alone. It distinguishes a desired permission, a capability reported by the selected profile, and a grant that the current execution host can actually enforce. Connector types include folders, GitHub resources, cloud access, SSH destinations, browser sessions, and individual MCP capabilities. Desktop hover/focus and phone info controls explain what each action will do in the language selected in the app.

As in [ComfyUI's typed inputs and outputs](https://docs.comfy.org/development/core-concepts/nodes), types and compatibility are visible before making a link. A known mismatch prevents the link; an undiscovered capability is not presented as supported. Graph changes are saved on the authenticated launcher with a revision precondition, not silently merged into a separate copy on each client.
