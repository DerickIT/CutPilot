# Kanvis Studio 软件工程质检报告

- 日期：2026-11-04
- 范围：当前工作树、生产依赖、UI、HTTP/MCP 服务、项目存储、预览、渲染和测试
- 方法：只读代码检查、运行态接口探测、`pnpm audit --prod`、既有全仓 typecheck/test/build 结果复核
- 限制：未执行渗透测试、真实大文件上传、真实 HyperFrames/Remotion 全片渲染、跨平台和屏幕阅读器人工测试

## 产品画像与适用性

Kanvis Studio 是本地优先、浏览器界面加本机 Node 服务的视频编辑工作台；同时存在 MCP HTTP 和 Cloudflare Quick Tunnel 远程桥接能力。项目没有账号数据库、支付、订阅、邮件、医疗记录或多租户 SaaS 后端。

本次适用：依赖安全、文件上传、路径权限、令牌与远程桥接、导入执行、数据写入、预览/导出一致性、错误恢复、测试、发布门禁、可访问性和维护性。

本次不适用：登录/密码/MFA/SSO/SAML/SCIM、租户隔离、支付税务/PCI、数据库迁移/索引/连接池/PITR、邮件投递、HIPAA/BAA、SaaS 多区域/自动扩缩容。GDPR、SOC 2、正式值班与灾备只有未来作为托管企业服务时才适用。

## 最值得修复的 10 个问题

### 1. [P0 严重] 生产依赖存在 1 个 critical、14 个 high 漏洞

- 适用性：MCP/HTTP 桥接属于实际网络暴露路径。
- 风险：`proxy-addr` IP 欺骗、MCP SDK/`zod` 请求触发内存耗尽、`fast-uri`/`ip-address` 主机混淆或 SSRF 边界绕过等。远程桥接启用时可导致鉴权边界误判或服务中断。
- 证据：`pnpm-lock.yaml`；`packages/mcp-server/package.json:14`；运行 `pnpm audit --prod` 得到 43 个漏洞：1 critical、14 high、25 moderate、3 low。
- 现状：已确认。审计同时指出 `@modelcontextprotocol/sdk <1.32.0`、旧版 `zod` 及其传递依赖风险。
- 修复方向：先生成依赖路径清单，升级 MCP SDK、Zod 及传递依赖；升级后重跑协议、HTTP、内存上限和远程桥接回归。

### 2. [P1 高] 素材上传接口被自己的 JSON 写入门禁阻断

- 适用性：导入视频、音频和图片是剪辑工作台核心流程。
- 风险：前端上传原始 `File`，其 Content-Type 是 `video/*`、`image/*` 或 `audio/*`；后端先调用只接受 `application/json` 的 `requireLocalWrite`，正常上传确定返回 415。
- 证据：`packages/ui/src/api.ts:202-208`；`packages/server/src/panel-server.ts:94-98`；`packages/server/src/panel-server.ts:287-288`。
- 现状：已确认。左侧素材面板当前也没有上传按钮，见 `packages/ui/src/components/EditorShell.tsx:1024-1037`。
- 修复方向：把同源/Fetch-Site 校验与 JSON Content-Type 校验拆开；为二进制上传建立独立门禁和端到端测试。

### 3. [P1 高] “动效已添加”不等于动效已经渲染

- 适用性：多动效导入是当前升级的核心卖点。
- 风险：UI 能创建 `motion-component` 图层并显示成功提示，但 HyperFrames adapter 和 preview bridge 没有根据 `componentId` 渲染这些组件；用户会得到时间线条目和选择框，却不一定得到真实动效画面或成片。
- 证据：`packages/ui/src/components/EditorShell.tsx:1087-1129`；`packages/server/src/panel-server.ts:406` 只接受 schema；全仓对 `motion-component/componentId` 的运行处理只出现在 UI/校验层，`packages/server/src/preview-bridge.ts` 无组件渲染分支。
- 现状：已确认。54 场景目录接入不能作为逐帧渲染完成证据。
- 修复方向：建立 renderer capability registry；只有预览与导出 adapter 均注册成功的组件才能标记“可用”。

### 4. [P1 高] 文件上传只信任文件名和客户端 MIME，且失败会遗留半文件

- 适用性：工作台接收用户本地媒体文件。
- 风险：任意扩展名都会被保留，`mime` 直接来自 URL 参数；没有魔数检测、扩展名白名单、媒体解码探测或恶意文件扫描。文件直接写最终路径，超过 500MB 或中途失败只销毁流，没有删除目标文件。
- 证据：`packages/server/src/panel-server.ts:289-320`。
- 现状：已确认；是否能进一步形成同源脚本执行取决于资产服务路径，未执行利用验证。
- 修复方向：`.part` 原子写入、失败清理、允许的扩展名与魔数双校验、ffprobe/图片解码验证，再注册资产。

### 5. [P1 高] 远程 MCP 的高权限令牌进入 URL、运行文件和控制台输出

- 适用性：项目提供 Cloudflare Quick Tunnel，把 MCP 暴露到公网。
- 风险：URL 中的 bearer secret 会进入终端日志、复制记录、进程输出和 `.visualhyper` 运行文件；一旦日志或 URL 被分享，持有者可在允许项目目录内调用高权限工具。
- 证据：`scripts/start-app-bridge.mjs:116-159`；`packages/mcp-server/src/http.ts:18-19`、`:93-100`。
- 现状：已确认。令牌本身随机且长度足够，但传递方式扩大泄露面。
- 修复方向：令牌改用 Authorization header，输出脱敏端点；运行文件限制权限并不保存完整 secret；增加短期有效期与撤销。

### 6. [P1 高] 当前运行服务与已构建代码发生版本漂移

- 适用性：用户正在通过 `127.0.0.1:43171` 使用工作台。
- 风险：新 UI 可从磁盘加载，但 Node 进程仍持有旧 server 模块，造成按钮出现、API 返回 405 的前后端错配；用户无法判断升级是否真正生效。
- 证据：源码已定义 `packages/server/src/panel-server.ts:217-223` 的 `/api/remotion/inspect`；运行态同一路径返回 405。`scripts/run-panel.mjs:2` 直接从已构建 `dist` 启动，但没有 build hash/version handshake。
- 现状：已确认（2026-11-04 当前运行态）。
- 修复方向：健康接口返回 UI/server build hash；UI 检测不一致并阻止不兼容操作；升级流程提供受控重启。

### 7. [P1 高] 标准测试没有覆盖赚钱/交付关键链路

- 适用性：视频导入、动效预览和成片导出决定产品是否可交付。
- 风险：119 个 UI 测试多为纯函数/组件逻辑；上传 Content-Type 这种跨层错误没有被发现。`pnpm test` 不运行浏览器端上传→时间线→保存重开→导出的 E2E。
- 证据：根 `package.json:15` 只运行各包 Vitest；`release:e2e` 是独立脚本，未进入标准测试门禁；仓库没有 `.github/workflows`。
- 现状：已确认。已有 server 集成测试和 render manager 测试是优点，但核心用户旅程仍缺失。
- 修复方向：增加 Playwright/浏览器 E2E 与真实二进制上传 fixture；CI 强制 typecheck、test、build、audit 和核心 smoke。

### 8. [P2 中] Remotion 检查接口可以读取任意本机目录的源码元信息

- 适用性：本地网页新增了通过路径检查 Remotion 工程的接口。
- 风险：只要请求来自同源页面，就可让服务递归读取用户指定的绝对目录中的 TS/JS/CSS/JSON，计算 hash、识别依赖和 Composition；没有项目根或用户授权目录 allowlist。若同源 UI 发生 XSS，这会扩大本机信息探测范围。
- 证据：`packages/server/src/panel-server.ts:217-220`；`packages/server/src/remotion-intake.ts:75-97`。
- 现状：已确认。接口不回传源码正文，并有 240 文件/5MB 上限，降低但没有消除风险。
- 修复方向：目录选择通过原生授权句柄或服务端 allowlist；canonicalize 后限定到用户明确授权根目录。

### 9. [P2 中] CORS 使用通配符，远程工具边界依赖单一 secret

- 适用性：MCP HTTP 和外部 MCP 可以暴露到远程来源。
- 风险：任意网页 Origin 都被允许发请求；一旦 URL token/Authorization token 泄露，浏览器来源不再构成第二道限制。服务也没有速率限制和失败认证退避。
- 证据：`packages/mcp-server/src/http.ts:26-30`；`packages/server/src/external-mcp.ts:78-82`。
- 现状：已确认。无 token 时 external MCP 会拒绝，且默认监听回环地址，这是现有缓解措施。
- 修复方向：配置明确 Origin allowlist、认证失败限速、请求并发/超时上限；远程隧道默认最小权限。

### 10. [P2 中] 编辑器核心文件过大且多项界面能力仍是 TODO

- 适用性：时间线、导入、AI 指令和属性修改正在快速迭代。
- 风险：`ArtifactTimeline.tsx` 1729 行、`EditorShell.tsx` 1339 行；静音、取消静音、缩放、颜色、字号、音量和场景导航等指令解析后明确返回“未实现”。继续追加会提高回归和多人冲突概率。
- 证据：`packages/ui/src/components/EditorShell.tsx:700-736`；`packages/ui/src/components/ArtifactTimeline.tsx`；`packages/core/src/motion-scenes.generated.ts` 达 7896 行。
- 现状：已确认。生成文件体积本身不是缺陷，但应与手写核心逻辑分开管理。
- 修复方向：按资源面板、命令执行、时间线交互状态机和 renderer adapter 拆分；为每个 TODO 建能力标记，UI 不展示不可用操作。

## 其他检查结论

- 数据写入：项目、artifact、字幕和布局覆盖多处使用临时文件加 rename，具备较好的原子写入基础。
- 路径边界：`assertPathInside` 已用于多数项目内输出；需要继续覆盖 Remotion 检查等外部目录入口。
- 安全响应头：面板静态资源设置了 CSP、nosniff、referrer policy；这是有效控制。
- 密钥扫描：代码主要从环境变量读取令牌/API Key；本轮未发现硬编码真实凭据。完整 Git 历史密钥扫描未运行，故历史泄露无法确认。
- 可访问性：存在 aria-label 和键盘快捷键，但未运行 axe、NVDA/VoiceOver 或全键盘人工测试，合规程度无法确认。
- 跨平台：Node/Windows 路径均有处理，但未在 macOS/Linux 和低配置机器验证，无法确认。

## 本轮验证

- 全仓 typecheck：此前本轮改动后通过。
- 全仓单元/集成测试：198 项通过。
- 生产构建：通过；主 JS 包约 900KB，存在 Vite 大包警告。
- `pnpm audit --prod`：失败，43 个已知漏洞。
- 当前面板 `/healthz`：200。
- 当前面板 `/api/remotion/inspect`：405，与源码版本不一致。

本报告只审查，没有修复上述产品代码。修复应按编号逐项确认并为每项增加回归证据。
