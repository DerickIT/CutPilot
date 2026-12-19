# 05 · 持久化工作流与故障恢复

## 固定流程
`probe → transcribe → plan → render → compose → verify`。这不是通用 DAG 引擎。Render 阶段每个 scene 有独立 Artifact 状态。

## Run 与 Step 状态机
Run：`created, running, awaiting_confirmation, failed, completed, cancelled, interrupted`。
Step：`pending, running, succeeded, failed, interrupted, invalidated`。
- startup：原 `running` 但当前没有持有者 → 标记 `interrupted`；按输入指纹扫描已成功产物。
- 手动点击 Resume：只从首个非成功阶段继续；如果已经 `running`，返回同一 run_id 或 `E_CONFLICT`，绝不重复收费。
- Cancel：设置 cancel_requested，取消 context，等待/强制终止子进程树，标记 `cancelled`；成功缓存保留。
- Retry：对 retryable 失败指数退避（最多 2 次自动），用户可以手动继续；未授权的重复 API 调用不得静默触发。

## plan 审阅与恢复（ADR-011）

| 触发 | Go 短事务与下一步 |
|---|---|
| 首次合法提交 | `runs.revision` 从 0 开始，每次新候选递增；写不可变候选、输入指纹、幂等回执和 `plan.proposed`。plan 尚未成功，不派发渲染。 |
| 同一 attempt 已提交且成功 settled | 持久化完成标记，Run → `awaiting_confirmation`，plan Step → `pending`，记录 `plan.review_ready`；释放执行租约和 Pi Session。等待不占事务、进程或模型超时。 |
| 选择或撤选 | 保留原候选，保存新选择、派生计划、哈希及递增版本；仍待确认。用户只改选择不调用 LLM。 |
| 重新建议 | 仅用户主动发起；检查授权和租约，记录新需求、旧版本失效和新 attempt，回到 running/plan。复用仍有效的 transcript；失败不恢复旧确认。 |
| 确认当前版本 | 在事务外复核实际素材与资源，在事务内比较当前输入指纹、revision、派生计划哈希与待确认状态；只允许一次条件更新。原子写批准记录、最终计划、plan succeeded、Run running、执行租约、回执、`plan.confirmed` 与 `stage.completed`。提交后才调度 render。 |
| 待确认时重开或 Resume | 直接读取原选择和版本，Resume 不得批准；不标 interrupted、不重跑 ASR/LLM、不渲染。Cancel 终止该 Run，旧确认不得复活它。 |
| 已确认后崩溃 | 失去持有者时标 interrupted。手动 Resume 重核批准与指纹，继续首个未成功步骤，不重复计费。过期或缺批准则阻断；可复核的候选回待确认，不再适用的候选要求用户主动重新建议。 |

- 提交后、成功 settled 落库前崩溃：保留候选，标 interrupted，不猜测成功。先核对同 attempt 的持久化完成证据；无法证明时展示未完成、可能计费，允许明确放弃该尝试并发起新一轮分析，不静默重试或直接确认。已取消/被替代 attempt 的迟到事件不能推进状态。
- 每次进入 render 或 compose（包括纯字幕、命中缓存和 Resume）均要求批准记录与当前 Run、revision、计划和输入一致；不接受 UI/Worker 布尔值。批准后不原地改计划，再创作走新 Run，保留历史 exports。`edit-plan.json` 由已批准的数据库快照导出；写文件中断可重建，不以文件作为批准凭证。
- 以下 DDL 为基础示意而非完整迁移。实施时补齐 events/artifacts 到 runs 的外键、`(run_id,seq)` 索引、请求回执唯一键、单执行租约、attempt 和不可变审阅版本；至少保存 `(run_id,revision)` 唯一、候选 `(run_id,proposal_id)` 唯一及 payload hash、选择、输入/有效计划哈希、批准版本与时间。不得用候选文件或进度事件替代这些记录。

## I4 已接入的恢复边界

- Windows 新租约保存宿主进程 ID、创建时间和随机实例标识。打开任务读快照时，只有已退出或 PID 已复用才允许对**同一个旧租约**做条件更新，并写 `run.interrupted`。未知格式、访问被拒、仍存活时不接管。不对数据库中的 PID 执行终止。中断的转写和未 settled 的规划不能自动重发。
- 新任务在转写提交后进入内部 `analysis_ready`，继续持有同一执行租约。只有这个宿主可以提交首次 `plan` 尝试，且仍须单独校验模型授权。若宿主在交接时退出，重开后只中断 Run，保留已成功的 `transcribe` 和已登记的转写，不补发请求。`analysis_ready` 不是第七阶段。
- `Resume` 只派发已批准且资源与输入复核通过的本地制作。在进入合成前按场景检查 `render:<scene_id>` 和 `kind=overlay` 登记；键覆盖 run、批准版本、源指纹、计划、模板/字体/渲染器资源与输出参数。缓存是工程 `.overlay-cache/` 下的独占随机 MOV，SQLite 提交前不可命中。复制到本次私有工作目录后核对大小和 SHA256，再以 ffprobe 与透明度检测验证；无登记、丢失或内容变化均不能跳过渲染。已验证的场景检查点在显式取消后保留，取消不等于暂停。
- `compose` 或 `verify` 中断时保留原阶段供 UI 说明。手动恢复事务重新取得租约并进入 `render` 一次，保留 `render:<scene_id>`，复核后跳过有效片段，再合成和验证；不重复推进 `render → render`。制作中的正常关闭保留中断状态；主动取消则进入 `cancelled`，不能再恢复。
- 此实现不复用未登记的 compose 临时文件。旧格式租约、旧版本留下的无租约 `analysis_ready`、发布后尚未登记的孤立成片、强杀与跨机器迁移仍需单独验收。下列故障矩阵是目标，不是测试结果。

## 必须使用 SQLite 的最小表
```sql
CREATE TABLE projects (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, source_path TEXT NOT NULL,
  source_hash TEXT NOT NULL, duration_ms INTEGER NOT NULL, created_at TEXT NOT NULL
);
CREATE TABLE runs (
  id TEXT PRIMARY KEY, project_id TEXT NOT NULL, instruction TEXT NOT NULL,
  status TEXT NOT NULL, revision INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
  FOREIGN KEY(project_id) REFERENCES projects(id)
);
CREATE TABLE steps (
  run_id TEXT NOT NULL, step_key TEXT NOT NULL, status TEXT NOT NULL,
  input_hash TEXT, artifact_id TEXT, attempts INTEGER NOT NULL DEFAULT 0,
  last_error TEXT, updated_at TEXT NOT NULL,
  PRIMARY KEY(run_id, step_key), FOREIGN KEY(run_id) REFERENCES runs(id)
);
CREATE TABLE artifacts (
  id TEXT PRIMARY KEY, run_id TEXT NOT NULL, kind TEXT NOT NULL,
  cache_key TEXT NOT NULL, file_path TEXT NOT NULL, sha256 TEXT NOT NULL,
  size_bytes INTEGER NOT NULL, meta_json TEXT NOT NULL
);
CREATE TABLE events (
  seq INTEGER PRIMARY KEY AUTOINCREMENT, run_id TEXT NOT NULL,
  type TEXT NOT NULL, stage TEXT, payload TEXT NOT NULL, created_at TEXT NOT NULL
);
CREATE UNIQUE INDEX idx_artifact_cache ON artifacts(run_id, kind, cache_key);
```
Note：`steps` 的 Render 分项建议用 `step_key=render:scene_01`；主渲染阶段 `render` 可作为聚合状态，避免额外 jobs 表。

## 完成事件原子化
1. 读取输入哈希与缓存（含模板版本、分辨率、FPS、Plan revision）。
2. 创建 attempt/status running（短 SQLite 事务）。
3. 运行外部 API 或子进程，写 `<cache>.partial.<id>`；绝不在长事务中等待。
4. 校验产物 `ffprobe`/大小/帧数/哈希；同卷原子发布，不得覆盖。纯字幕导出在工程 `exports` 下使用独占临时目录，验证后以硬链接创建最终文件名，再解除临时名（同卷、不替换已存在目标）。不支持硬链接时返回错误，不退回直接写最终路径。
5. 短事务写 Artifact、Step succeeded、events stage.completed。
6. Commit 后通过 Wails 推送事件。

崩溃窗口：rename 已成功、SQLite 未提交时出现孤儿产物；重启可验证重新登记，或者安全重新运行。严禁用“文件存在”作为唯一成功条件。

## 输入哈希设计
- Probe：源文件内容 SHA256 或可靠样本指纹（Alpha 倾向全文件 SHA256）。
- Transcribe：音频 SHA256 + ASR provider/model/language/参数。
- Plan：源内容和 transcript hash + instruction + 已验证模板及资源版本 + 模型配置标识（无密钥）+ prompt/内置 Skill 版本 + 输出预设。缓存命中复用候选，不继承其他 Run 的批准。
- Render(scene)：template code hash + props canonical hash + fps/resolution/duration_frames + renderer version + fonts hash。
- Compose：源视频 hash + edit-plan hash + overlay hashes + 字幕文件 hash + FFmpeg version + 音频配置。
- Verify：output video sha256 + validation profile version。

## 外部调用语义
- API 超时后是否收费不可知。Pi Agent 原因重试可能产生重复 LLM 消耗；如果 `plan.submit` 已成功则禁止恢复路径自动重新规划；ASR 仅在没有可校验 transcript 缓存时重试。
- 计划提交幂等：`proposal_id` + `run_id` 唯一；同 ID 不同 payload 返回 E_CONFLICT；同一事务先保存候选 revision 和回执；只有用户确认事务能写 plan succeeded。
- `events` 中成功关键事件与 Step 状态同事务；纯 progress 可节流（例如每 250ms 一次）并允许丢弃，不影响恢复。

## 故障注入验收
1. ASR 完成后杀 Go：重启无需重新调用 ASR，读取 transcript 和数据库状态。
2. 完成第一个 Overlay 后强杀 Node：恢复只做剩余 Overlay。
3. Compose 写了 partial 文件强杀：不将 partial 当最终 export，重新合成。
4. API Key 错误：显示 E_AUTH，不把密钥落盘；修正后 Resume。
5. 同一 Run 重复点击恢复：只允许一个执行租约，第二个请求无重复执行。
6. 删除成功缓存：重新校验后使相关节点 invalidated 并补算。
