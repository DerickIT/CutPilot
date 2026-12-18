# 05 · 持久化工作流与故障恢复

## 固定流程
`probe → transcribe → plan → render → compose → verify`。这不是通用 DAG 引擎。Render 阶段每个 scene 有独立 Artifact 状态。

## Run 与 Step 状态机
Run：`created, running, failed, completed, cancelled, interrupted`。
Step：`pending, running, succeeded, failed, interrupted, invalidated`。
- startup：原 `running` 但当前没有持有者 → 标记 `interrupted`；按输入指纹扫描已成功产物。
- 手动点击 Resume：只从首个非成功阶段继续；如果已经 `running`，返回同一 run_id 或 `E_CONFLICT`，绝不重复收费。
- Cancel：设置 cancel_requested，取消 context，等待/强制终止子进程树，标记 `cancelled`；成功缓存保留。
- Retry：对 retryable 失败指数退避（最多 2 次自动），用户可以手动继续；未授权的重复 API 调用不得静默触发。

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
4. 校验产物 `ffprobe`/大小/帧数/哈希；原子 rename 至最终位置（同卷）。
5. 短事务写 Artifact、Step succeeded、events stage.completed。
6. Commit 后通过 Wails 推送事件。

崩溃窗口：rename 已成功、SQLite 未提交时出现孤儿产物；重启可验证重新登记，或者安全重新运行。严禁用“文件存在”作为唯一成功条件。

## 输入哈希设计
- Probe：源文件内容 SHA256 或可靠样本指纹（Alpha 倾向全文件 SHA256）。
- Transcribe：音频 SHA256 + ASR provider/model/language/参数。
- Plan：transcript hash + instruction + templates catalog version + model id + prompt version。
- Render(scene)：template code hash + props canonical hash + fps/resolution/duration_frames + renderer version + fonts hash。
- Compose：源视频 hash + edit-plan hash + overlay hashes + 字幕文件 hash + FFmpeg version + 音频配置。
- Verify：output video sha256 + validation profile version。

## 外部调用语义
- API 超时后是否收费不可知。Pi Agent 原因重试可能产生重复 LLM 消耗；如果 `plan.submit` 已成功则禁止重新规划；ASR 仅在没有可校验 transcript 缓存时重试。
- 计划提交幂等：`proposal_id` + `run_id` 唯一；同 ID 不同 payload 返回 E_CONFLICT；在同一事务中保存 EditPlan revision 与 stage succeeded。
- `events` 中成功关键事件与 Step 状态同事务；纯 progress 可节流（例如每 250ms 一次）并允许丢弃，不影响恢复。

## 故障注入验收
1. ASR 完成后杀 Go：重启无需重新调用 ASR，读取 transcript 和数据库状态。
2. 完成第一个 Overlay 后强杀 Node：恢复只做剩余 Overlay。
3. Compose 写了 partial 文件强杀：不将 partial 当最终 export，重新合成。
4. API Key 错误：显示 E_AUTH，不把密钥落盘；修正后 Resume。
5. 同一 Run 重复点击恢复：只允许一个执行租约，第二个请求无重复执行。
6. 删除成功缓存：重新校验后使相关节点 invalidated 并补算。
