# CutPilot agent operating protocol

This protocol defines how the integration owner directs Codex, Claude, and any other agent working on CutPilot. It turns the development regulations into an executable command chain. Product decisions still come from accepted ADRs; this file defines assignment, execution, review, and recovery.

The GitHub Project `CutPilotPM` is the external task index. Follow `docs/coordination/PROJECT-MANAGEMENT.md` for Issue, status, PR, and evidence updates. The project board coordinates work; repository documents and merged commits remain authoritative for architecture and completion.

## 1. Command chain

The repository coordinator is the integration owner unless the current handoff names another owner. The integration owner:

1. selects the next checklist item from the roadmap and current risks;
2. creates or assigns one GitHub Issue in `CutPilotPM` and one task record with a unique Task ID;
3. reserves paths and dependencies in `TASK-REGISTER.md`;
4. gives the agent a baseline SHA, acceptance evidence, and rollback plan;
5. reviews the result and either requests changes, records a blocker, or merges it.

The task agent owns implementation inside the reserved paths. It may make local design choices that preserve the accepted contracts, but it must stop and escalate when the task changes a shared interface, crosses an ownership boundary, or invalidates an ADR. An agent may recommend the next task; only the integration owner assigns it.

Only the integration owner merges or publishes `main`. No agent may push `main`, force-push, delete a remote branch, rewrite shared history, or mark a release. A reviewer can approve evidence, but approval does not grant merge authority.

## 2. Task states and commands

Every row in `TASK-REGISTER.md` uses one of these states:

| State | Meaning | Required next action |
| --- | --- | --- |
| `PROPOSED` | Candidate work has a user scenario but no owner or baseline | Integration owner fills the task record |
| `READY` | Definition of Ready is complete and paths are reserved | Owner may start the task |
| `IN_PROGRESS` | Agent is actively implementing on its branch/worktree | Agent reports progress and keeps scope inside owned paths |
| `BLOCKED` | A dependency, contract, security issue, or missing evidence prevents safe progress | Agent records the blocker and waits for an owner decision |
| `READY_FOR_REVIEW` | Commit, tests, checklist row, and handoff evidence are complete | Integration owner reviews the commit and diff |
| `MERGED` | The reviewed commit is reachable from the integration branch | Integration owner updates the checkpoint and clears the reservation |
| `ABANDONED` | The task is deliberately stopped or superseded | Record why and how to recover or discard its worktree |

An agent must not convert `IN_PROGRESS` directly to `MERGED`. A dirty worktree can be `IN_PROGRESS` or `BLOCKED`, never verified. A design-only result is `PROPOSED` or `READY`; it does not satisfy an implementation checklist item.

## 3. Delegation packet

Before an agent starts, the integration owner records all of the following in the task register or task brief:

- Task ID and user scenario or capability unlocked;
- owner, branch, worktree, and baseline commit SHA;
- owned paths and excluded paths;
- applicable ADRs, contracts, and checklist IDs;
- assumptions, dependencies, risks, and interface changes;
- acceptance tests, fixtures, and expected evidence;
- rollback path and the exact next handoff task.

If any field is unknown, the task remains `PROPOSED`. The owner may assign a time-boxed spike with an explicit `PASS`, `FAIL`, or `UNKNOWN` result instead of assigning speculative implementation.

## 4. Execution and reporting

At task start, the agent reads `AGENTS.md`, `docs/DEVELOPMENT.md`, the checklist, current handoff, task register, relevant ADRs, and contracts. It verifies the actual Git status and records the baseline; it does not trust a previous agent's claim about a worktree.

During execution, the agent keeps one task per worktree, updates only owned paths, and reports a material discovery immediately when it changes scope, risk, or acceptance evidence. A path collision, stale baseline, contract ambiguity, failed spike, or security concern changes the state to `BLOCKED` until the integration owner records a decision or RFC.

At handoff, the agent must leave a conventional commit or explicitly explain why the work is still dirty, update the touched checklist rows, update `CURRENT-HANDOFF.md`, and provide exact test output, skipped checks, known risks, and rollback. The handoff names the next Task ID; it does not silently start that task.

## 5. Integration gate

The integration owner reviews the diff against the baseline and checks:

- the commit changes only reserved paths and follows the conventional commit format;
- tests, fixtures, schema checks, and lint required by the task ran with exact results;
- skipped checks have a concrete reason and are represented in the risk register;
- shared contracts have an RFC and compatible tests from each affected layer;
- the checklist status is supported by evidence reachable from the integration branch;
- the current handoff states what remains and how to roll back.

The owner merges only after these checks pass. After merging, the owner reruns the relevant checks on the integration branch, updates the clean checkpoint SHA, marks the task `MERGED`, and clears its path reservation. If review fails, the task returns to `IN_PROGRESS` with concrete requested changes; it is never marked complete to preserve momentum.

The owner updates the linked Project item only after repository evidence is ready: `Todo` becomes `In progress` at task start, and `Done` is allowed only after the reviewed commit is reachable from `main`, the checklist and handoff identify that commit, and the Issue links the PR and validation output.

## 6. Recovery of legacy dirty work

Legacy dirty files are evidence to inspect, not an implicit task assignment. The integration owner first records their paths and provenance, then chooses one action:

1. copy the needed work into a new task worktree based on the latest integration SHA;
2. commit the work on a newly assigned branch after tests and review; or
3. discard it only after verifying the absolute paths and confirming that no accepted work is lost.

Until one of these actions occurs, the files remain unverified and must not be included in a release or used as a baseline for another agent.

## 7. Escalation rules

| Situation | Agent action | Integration-owner action |
| --- | --- | --- |
| Another task owns a path | Stop before editing; set `BLOCKED` | Reassign, split the task, or approve an RFC |
| Shared schema, transport, CI, lockfile, or root config change | Write an RFC request; do not patch the interface | Assign an integration task and require cross-layer tests |
| Spike returns `UNKNOWN` | Keep the dependency out of production architecture | Decide, time-box another spike, or record the risk |
| Test or fixture is unavailable | Report the exact skip and impact | Supply a fixture, narrow the claim, or mark the checklist blocked |
| Security or license concern | Stop the affected slice | Record the risk and obtain a documented decision |

The current handoff and risk register are the source of truth between sessions. A new agent begins from the latest clean integration checkpoint and the next unblocked Task ID, not from an uncommitted directory or an informal message.
