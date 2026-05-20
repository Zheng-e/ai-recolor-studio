# AI 改色工具 Agent 失败点分析

> 分析日期：2026-05-20（第四轮全面审计）
> 分析范围：backend/ 全部 8 个模块、frontend/ 全部 3 个页面 + 3 个 HTML、tests/ 全部 4 个测试文件、配置文件、工作流 JSON
> 分析方法：逐文件逐函数代码审计，覆盖全部核心文件及测试

---

## 一、Top 10 最容易导致 Agent 失败的点

### 1. [致命] Windows 下持久化并非真正原子写入

**文件**：`backend/persistence.py:47-53`

**问题**：`tmp_path.replace(path)` 在 Linux/macOS 上是原子操作，但在 Windows 上**不是**。进程崩溃时可能导致目标文件损坏或丢失。本项目运行环境为 Windows。

**失败场景**：服务器在 `save_job_record` 执行期间崩溃 → `.json` 文件处于不完整状态 → 重启后 `list_all_job_records` 解析失败 → 该任务记录永久丢失。

**影响**：所有任务记录的持久化可靠性。一次崩溃可能丢失多个任务的最新状态。

**建议**：在 Windows 上使用 `os.replace()` 配合 `MoveFileExW` 的 `MOVEFILE_REPLACE_EXISTING` 标志，或改为 SQLite 存储。

---

### 2. [致命] `retry()` 中 combo 修改存在数据竞争

**文件**：`backend/tasks.py:158-186`

**问题**：`retry()` 先调用 `store.get()` 获取 job（释放锁后），然后在无锁状态下修改 `job.combos` 列表，再调用 `store.update()`。在 `get` 和 `update` 之间，后台工作线程可能正在更新同一个 combo 的状态。

```python
def retry(self, job_id: str) -> bool:
    job = self.store.get(job_id)          # ← 释放锁
    # ... 在无锁状态下修改 job.combos ...  ← 竞争窗口
    for combo in job.combos:
        if combo.get('status') != 'completed':
            combo.update({...})            # ← 可能覆盖工作线程的更新
    self.store.update(job_id, ..., combos=job.combos)  # ← 写入过期数据
```

**失败场景**：一个 combo 刚完成（写入输出文件、更新状态为 "completed"），同时 `retry()` 正在重置未完成的 combo → 该 combo 的状态被回退为 "queued" → 重复处理浪费资源，或更严重地导致已完成的输出文件被覆盖。

**建议**：在 `store.update()` 的锁内修改 combos，或新增 `reset_uncompleted_combos()` 方法。

---

### 3. [致命] `_run_api_job` 使用过期的 job 快照

**文件**：`backend/tasks.py:289-316`

**问题**：`_run_api_job` 在启动时读取一次 `job`，后续所有 combo 都使用这个快照中的 `garment_name`、`prompt_template`、`api_model`、`image_paths`。如果任务在运行期间被外部修改（如 resume/retry），快照中的数据是过期的。

```python
def _run_api_job(self, job_id, cancel_event):
    job = self.store.get(job_id)  # ← 取一次快照
    # ... 后续所有 combo 都使用 job.garment_name, job.prompt_template 等
    for combo in pending:
        future = self._api_executor.submit(
            self._run_api_combo,
            ...,
            job.garment_name or 'garment',      # ← 过期快照
            job.prompt_template or None,          # ← 过期快照
            job.api_model or DEFAULT_API_MODEL,   # ← 过期快照
            ...
        )
```

**失败场景**：`combo['image_index']` 引用的索引超出 `image_paths` 范围 → `IndexError` 崩溃 → 整个 API 任务线程终止，所有未完成的 combo 被标记为 failed。

**建议**：每个 combo 处理前重新读取最新 job 状态，或将参数固化到 combo 字典中。

---

### 4. [高危] 单 API Key 遇 429 直接崩溃

**文件**：`backend/api_client.py:92-96`

**问题**：收到 429 响应后标记 key 为受限，然后**立即**重试。如果只有一个 key（或所有 key 都受限），`_get_key()` 直接抛出 `RuntimeError`，请求彻底失败。实际上 key 可能在几秒后就恢复可用。

```python
if resp.status_code == 429:
    retry_after = int(resp.headers.get('Retry-After', '60'))
    self._mark_limited(model, key, retry_after)  # ← 标记受限
    continue  # ← 立即重试，但没有 sleep
```

**失败场景**：只配置了一个 API key → 触发限流 → 立即重试 → key 仍受限 → 抛出 "All API keys are rate-limited" → 该 combo 失败。

**建议**：429 后 `sleep(Retry-After)` 再重试，而非立即换 key。

---

### 5. [高危] 全部 API 端点无认证 + CORS 全开

**文件**：`backend/main.py:36-41`

**问题**：所有接口无任何认证，`allow_origins=['*']` 允许任意网站发起请求。任何能访问网络的人都可以创建/删除/取消任务、下载输出文件。

**失败场景**：同局域网的恶意用户扫描到 8000 端口 → 调用 `POST /api/jobs/batch-delete` 删除所有任务。或通过 CSRF 从任意网页发起请求。

**建议**：添加 API Token 认证中间件，限制 CORS 为已知前端域名。

---

### 6. [高危] 取消状态检查存在时间窗口

**文件**：`backend/tasks.py:602-615`

**问题**：`_run_local_job` 中，循环结束后到 `_finish_job()` 之间存在时间窗口。如果用户在这个窗口内点击取消，任务会以 "completed_with_errors" 而非 "cancelled" 结束。

```python
def _run_local_job(self, job_id, cancel_event):
    for combo in list(job.combos):
        # ... 处理每个 combo ...
        if cancel_event.is_set():  # ← 循环内检查
            ...
    # ← 时间窗口：循环结束，但 _finish_job 尚未调用
    self._finish_job(job_id, cancel_event)  # ← 此时 cancel_event 可能已被设置
```

**失败场景**：用户点击取消 → 取消事件恰好在最后一次检查之后、`_finish_job` 之前触发 → 任务显示为 "部分完成" 而非 "已取消"。

**建议**：在 `_finish_job` 开头再次检查 `cancel_event.is_set()`。

---

### 7. [高危] `cancel_event` 内存泄漏

**文件**：`backend/tasks.py:138-139`

**问题**：`submit()` 将 cancel_event 存入 `_cancel_events`，但如果 executor 拒绝任务或已关闭，`_cleanup_cancel_event` 永远不会被调用，dict 无限增长。

```python
cancel_event = threading.Event()
with self._cancel_lock:
    self._cancel_events[job.job_id] = cancel_event  # ← 存入

if engine == 'api':
    self._api_job_executor.submit(...)  # ← 如果 executor 已关闭，这里会抛异常
    # _cleanup_cancel_event 永远不会被调用
```

**失败场景**：长时间运行 + 多次 submit 失败 → `_cancel_events` 字典持续增长 → 内存泄漏。

**建议**：在 submit 的异常处理中清理 cancel_event，或使用弱引用。

---

### 8. [高危] 安全关键词匹配过于宽泛

**文件**：`backend/tasks.py:34`

**问题**：`SAFETY_ERROR_KEYWORDS` 包含 `'content'`、`'policy'` 等通用词。API 返回 "Content-Type header is missing" 之类的技术错误也会触发安全回退。

```python
SAFETY_ERROR_KEYWORDS = ('sexual', 'safety', 'policy', 'moderation', 'content', '风控', '安全')
```

**失败场景**：API 返回 "Content-Type header is missing" → 匹配到 `'content'` → 误判为安全错误 → 回退到 ComfyUI → 浪费本地 GPU 资源，且真正的配置错误被掩盖。

**建议**：移除 `'content'` 和 `'policy'` 等过于宽泛的关键词，改为更精确的匹配模式。

---

### 9. [中危] ComfyUI 取消时未清理队列中的 prompt

**文件**：`backend/comfy_client.py:67-72`

**问题**：取消时只调用 `interrupt()` 停止当前正在运行的 prompt，但不调用 `queue_delete()` 移除队列中等待的 prompt。被取消的 prompt 可能继续执行，浪费 GPU 资源。

**失败场景**：用户取消任务 → `interrupt()` 停止当前图片 → 但队列中下一张图片的 prompt 继续执行 → GPU 资源浪费，用户困惑。

**建议**：取消时同时调用 `interrupt()` 和 `queue_delete(prompt_id)`。

---

### 10. [中危] 前端 3 秒无条件轮询 + 代码大量重复

**文件**：`frontend/app.js:396-399`、`frontend/api.js:299-302`、`frontend/dashboard.js:249-252`

**问题**：
1. 三个页面都以 3 秒间隔轮询，无退避、无可见性感知、无条件判断。多标签页和多用户时请求量倍增。
2. `SERVERS`、`fetchFromServer`、`escapeHtml`、`pickBestServer`、`renderCombo` 等函数在三个文件中重复定义。

**失败场景**：5 个用户各开 3 个标签页 → 每秒 10 次请求 → 任务量大时服务器负载飙升。安全修复漏改一个文件就会留下漏洞（如 `dashboard.js` 的 `escapeHtml` 缺少单引号转义）。

**建议**：抽取公共 JS 模块；添加 `document.visibilitychange` 感知；轮询间隔随空闲时间增长。

---

## 二、Top 10 汇总表

| 排名 | 严重度 | 编号 | 问题 | 影响 | 状态 |
|------|--------|------|------|------|------|
| 1 | 致命 | #1 | Windows 非原子持久化 | 任务记录丢失 | ✅ 已修复 |
| 2 | 致命 | #2 | `retry()` 锁外修改 combos | 数据竞争，状态回退 | ✅ 已修复 |
| 3 | 致命 | #3 | API job 使用过期快照 | IndexError 崩溃 | ✅ 已修复 |
| 4 | 高危 | #4 | 单 key 429 直接崩溃 | API 任务全部失败 | ✅ 已修复 |
| 5 | 高危 | #5 | 无认证 + CORS 全开 | 任意用户可操作 | ❌ 未修复 |
| 6 | 高危 | #6 | 取消状态时间窗口 | 任务状态不准确 | ✅ 已修复 |
| 7 | 高危 | #7 | cancel_event 内存泄漏 | 长时间运行内存增长 | ✅ 已修复 |
| 8 | 高危 | #8 | 安全关键词过于宽泛 | 误触发 ComfyUI 回退 | ✅ 已修复 |
| 9 | 中危 | #9 | ComfyUI 取消未清理队列 | GPU 资源浪费 | ✅ 已修复 |
| 10 | 中危 | #10 | 前端轮询 + 代码重复 | 服务器负载 + 维护风险 | ✅ 部分修复 |

---

## 三、已修复项汇总

| # | 问题 | 修复内容 | 修复日期 |
|---|------|---------|---------|
| ✅ | 持久化非原子写入 | 改为 `.tmp` + `replace()` | 05-20 |
| ✅ | `.tmp` 残留未自动恢复 | 新增 `recover_tmp_files()` 启动时扫描恢复 | 05-20 |
| ✅ | `api.txt` 未被 `.gitignore` 保护 | 已加入 `.gitignore` | 05-20 |
| ✅ | ComfyUI 无健康检查和熔断 | 新增 `check_health()` + 连续 3 次失败熔断 | 05-20 |
| ✅ | ComfyUI 超时过长 | 从 1200 秒降至 600 秒 | 05-20 |
| ✅ | LoRA 开关硬编码为 False | 读取 JobRecord 中的实际值 | 05-20 |
| ✅ | 工作流 Steps 节点值为乱码 | 修正为 8 和 20 | 05-20 |
| ✅ | API 请求走本地代理失败 | 加入 `proxies={'http': None, 'https': None}` | 05-20 |
| ✅ | 两套代码库分裂维护 | 删除 `api_parallel_recolor/`，统一到主项目 | 05-20 |
| ✅ | JobRecord 锁外变异数据竞争 | `_persist()` 移入锁内 | 05-20 |
| ✅ | 线程池无优雅退出 | 新增 `TaskRunner.shutdown()` + `on_event('shutdown')` | 05-20 |
| ✅ | 验证失败时上传文件泄漏 | `submit()` 异常时清理上传目录 | 05-20 |
| ✅ | 测试 fixture 污染生产数据 | 改为只清理测试期间新增的文件 | 05-20 |
| ✅ | `storage/jobs/` 未被 `.gitignore` | 已加入 | 05-20 |
| ✅ | Windows 非原子持久化（Top10 #1） | `os.fsync()` + `os.replace()` 替代 `Path.replace()` | 05-20 |
| ✅ | `retry()` 锁外修改 combos（Top10 #2） | 新增 `store.reset_uncompleted_combos()` 原子方法 | 05-20 |
| ✅ | API job 使用过期快照（Top10 #3） | 每个 combo 提交前重新读取最新 job，增加边界检查 | 05-20 |
| ✅ | 单 key 429 直接崩溃（Top10 #4） | 429 后 `sleep(min(Retry-After, 30))` 再重试 | 05-20 |
| ✅ | 取消状态时间窗口（Top10 #6） | `_finish_job` 开头先检查 `cancel_event.is_set()` | 05-20 |
| ✅ | cancel_event 内存泄漏（Top10 #7） | `submit()` 异常时清理 cancel_event | 05-20 |
| ✅ | 安全关键词过于宽泛（Top10 #8） | 移除 `'content'`、`'policy'`，改为更精确的匹配 | 05-20 |
| ✅ | ComfyUI 取消未清理队列（Top10 #9） | 取消时同时调用 `interrupt()` + `queue_delete()` | 05-20 |
| ✅ | 前端 3 秒无条件轮询（Top10 #10） | 添加 `visibilitychange` 感知，不可见时暂停轮询 | 05-20 |
| ✅ | dashboard.js escapeHtml 缺少单引号转义 | 补充 `.replaceAll("'", '&#39;')` | 05-20 |

---

## 四、其他未修复问题（按严重度排序）

### 高危

| # | 问题 | 文件 | 说明 |
|---|------|------|------|
| 1 | 无认证 + CORS 全开 | `main.py:36-41` | 所有接口无认证，`allow_origins=['*']` 允许任意网站请求 |
| 2 | 路径遍历防御依赖 `Path.name` 副作用 | `main.py:273` | `Path(filename).name` 静默剥离 `..`，防御有效但非设计正确 |
| 3 | API 安全回退前未检查取消状态 | `tasks.py:380-411` | 安全错误后直接回退 ComfyUI，忽略已取消的任务 |

### 中危

| # | 问题 | 文件 | 说明 |
|---|------|------|------|
| 4 | 服务器地址在前端硬编码 | `app.js:1`、`api.js:1`、`dashboard.js:1` | 改 IP 需改三个文件 |
| 5 | 任务删除不清理上传文件 | `main.py:219-229` | 无 TTL、无定时清理，磁盘无限膨胀 |
| 6 | `_local_worker_loop` 关闭时排队任务被静默丢弃 | `tasks.py:191-202` | 进程退出时守护线程被强制终止，队列任务不标记取消 |
| 7 | `queue_prompt` 返回值无校验 | `comfy_client.py:41` | 响应缺 `prompt_id` 时返回 None |

### 低危

| # | 问题 | 文件 | 说明 |
|---|------|------|------|
| 8 | FastAPI 使用废弃的 `on_event` | `main.py` | 应改用 `lifespan` 上下文管理器 |
| 9 | HTML 每次请求都从磁盘读取 | `main.py:63,68,73` | 应在启动时缓存 |
| 10 | `jinja2` 在 requirements 中但未使用 | `requirements.txt` | 多余依赖 |
| 11 | 测试不覆盖核心业务逻辑 | `tests/` | TaskRunner、取消、重试、批量操作、统计等均未测试 |
| 12 | `view_image` 参数名 `type_` 与调用习惯不一致 | `comfy_client.py:74` | 未来开发者可能传 `type=` 报错 |
| 13 | `safe_name` 和 `safe_filename` 功能重复 | `main.py:371` vs `tasks.py:50` | 长度限制不同（160 vs 140） |
| 14 | `DEFAULT_COLORS_TXT` 硬编码特定商品路径 | `config.py:12` | `FS03899` 目录不存在时引用无效 |
| 15 | `stats` 的 `avg_duration` 包含排队和暂停时间 | `main.py:300-304` | 不反映实际处理耗时 |
| 16 | 无 API 端点限流 | `main.py` | 恶意脚本可无限提交任务 |
| 17 | API 重试无指数退避 | `api_client.py:97-99` | 502/503/504 固定等 2 秒 |
| 18 | `zip_job_output` 并发写同一文件可能损坏 | `tasks.py:664-675` | 两人同时下载同一任务的 ZIP |
| 19 | `_make_output_dir` TOCTOU 竞争 | `tasks.py:563-569` | 同 product_id 的并发任务可能共享输出目录 |
| 20 | `upload_image` 未处理同名文件冲突 | `comfy_client.py:28-35` | 两个任务同时上传同名图片可能互相覆盖 |
| 21 | 测试路径遍历用例验证的是 404 而非 403 | `test_main.py:131-136` | 给人虚假安全感 |

---

## 五、剩余问题修复优先级

| 优先级 | 编号 | 问题 | 预估工作量 | 状态 |
|--------|------|------|-----------|------|
| P0 | #1 | Windows 非原子持久化 | 2h | ✅ 已修复 |
| P0 | #2 | `retry()` 锁外修改 combos | 1h | ✅ 已修复 |
| P0 | #3 | API job 使用过期快照 | 1h | ✅ 已修复 |
| P1 | #4 | 单 key 429 直接崩溃 | 1h | ✅ 已修复 |
| P1 | #5 | 无认证 + CORS 全开 | 4h | ❌ 未修复 |
| P1 | #6 | 取消状态时间窗口 | 0.5h | ✅ 已修复 |
| P1 | #7 | cancel_event 内存泄漏 | 0.5h | ✅ 已修复 |
| P1 | #8 | 安全关键词过于宽泛 | 0.5h | ✅ 已修复 |
| P2 | #9 | ComfyUI 取消未清理队列 | 0.5h | ✅ 已修复 |
| P2 | #10 | 前端轮询 + 代码重复 | 2h | ✅ 部分修复 |
| P2 | #14 | dashboard.js escapeHtml 缺单引号 | 0.1h | ✅ 已修复 |
| P1 | #8 | 安全关键词过于宽泛 | 0.5h |
| P2 | #9-12 | 中高危问题 | 各 0.5-2h |
| P3 | #13-31 | 中低危和代码质量问题 | 持续改进 |
