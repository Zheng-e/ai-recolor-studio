# AI 改色旁路 MCP 与 Skill 封装设计

## 目标

在不修改、不重启现有 AI 改色服务的前提下，新增一套独立旁路封装：

- 提供标准 MCP 服务，供本机 AI 客户端和公司内其他系统调用。
- 提供标准 Skill，供 Agent 理解 AI 改色业务流程并正确调用 MCP。
- 保持 MCP 只负责稳定的任务接口，业务经验归纳到 Skill。

现有服务继续运行在 `http://127.0.0.1:8000`。旁路封装仅通过现有 HTTP API 调用服务。

## 范围

### 新增内容

```text
standardization/
  mcp-server/
    server.py
    recolor_api.py
    requirements.txt
    start_stdio.ps1
    start_http.ps1
    .env.example
  skills/
    ai-recolor/
      SKILL.md
      references/
        api-guide.md
  tests/
    test_recolor_api.py
```

### 不修改内容

- `backend/`
- `frontend/`
- `app.py`
- 现有环境配置
- 当前正在运行的 FastAPI 和 ComfyUI 进程

## MCP 设计

### 服务定位

对外统一提供一个“商品图片生成任务 MCP”。上传、提交、查询、取消、重试和下载属于同一类任务能力，不拆成多个 MCP 服务。

### 两种入口

`server.py` 提供两种启动方式，共用相同工具定义和 `RecolorApiClient`：

| 启动方式 | 用途 | 默认行为 |
|---|---|---|
| `stdio` | 本机 Codex、Claude Desktop 等 AI 客户端 | 通过标准输入输出通信 |
| `http` | 公司内其他系统或远程 Agent | 使用 Streamable HTTP，默认仅监听 `127.0.0.1` |

HTTP 入口只有在显式设置监听地址为 `0.0.0.0` 后才允许局域网访问。

### MCP 工具

| 工具 | 说明 |
|---|---|
| `submit_recolor_job` | 提交商品图片、颜色文件和生成配置，返回任务编号 |
| `get_recolor_job` | 查询任务进度、状态、成功结果和失败原因 |
| `download_recolor_result` | 下载指定任务的 ZIP 结果包 |
| `cancel_recolor_job` | 取消排队中或运行中的任务 |
| `retry_recolor_job` | 重新执行失败、暂停或已取消的任务 |

### 文件输入

第一版使用本机文件路径：

- 商品图片使用一个或多个绝对路径。
- 颜色文件使用绝对路径。
- 下载结果使用本机目标路径。

公司内系统通过 HTTP MCP 调用时，应将可访问的共享文件路径传入 MCP。后续如果需要跨机器上传，再新增 URL 下载或文件上传能力，不在本次范围内。

### 调用映射

| MCP 工具 | 现有服务 API |
|---|---|
| `submit_recolor_job` | `POST /api/jobs` |
| `get_recolor_job` | `GET /api/jobs/{job_id}` |
| `download_recolor_result` | `GET /api/jobs/{job_id}/download` |
| `cancel_recolor_job` | `POST /api/jobs/{job_id}/cancel` |
| `retry_recolor_job` | `POST /api/jobs/{job_id}/retry` |

`recolor_api.py` 只负责参数校验、文件读取、HTTP 调用和错误转换，不复制现有后端业务逻辑。

## Skill 设计

### Skill 定位

新增一个标准 `ai-recolor` Skill。它描述完整的 AI 改色工作方式，并指导 Agent 调用 MCP。

Skill 内部按业务步骤表达以下能力：

| 业务能力 | 说明 |
|---|---|
| 颜色识别 | 使用颜色 TXT 文件识别商品名称、颜色名称和 HEX 色号 |
| 服装判断和保护 | 根据商品名称判断上衣、下装或连衣裙，并保护领口、腰头、裙摆、缝线和版型等结构 |
| 改色要求生成 | 明确只改变目标服装颜色，不修改模特、背景、材质和版型 |
| 生图改色 | 调用 MCP 提交任务、查询进度、处理失败和下载结果 |

Skill 不直接执行模型调用，不复制提示词模板，不绕过现有服务。

## 数据流

```text
Agent 或公司内系统
  -> ai-recolor Skill
  -> 商品图片生成任务 MCP
  -> RecolorApiClient
  -> 现有 FastAPI API
  -> TaskRunner
  -> 本地 ComfyUI 或云端图片模型
```

## 错误处理

- MCP 启动时不主动修改现有服务状态。
- 提交任务前检查本机图片和颜色文件是否存在。
- 现有服务不可访问时，返回清晰错误信息，不尝试启动或重启服务。
- 现有 API 返回错误时，将状态码和业务错误信息转换为 MCP 工具错误。
- 下载结果时，如目标目录不存在则创建目录；如文件已存在则由调用方显式决定是否覆盖。

## 配置

旁路 MCP 使用独立环境变量：

| 环境变量 | 默认值 | 用途 |
|---|---|---|
| `RECOLOR_API_BASE_URL` | `http://127.0.0.1:8000` | 现有 AI 改色服务地址 |
| `RECOLOR_MCP_HOST` | `127.0.0.1` | HTTP MCP 监听地址 |
| `RECOLOR_MCP_PORT` | `8765` | HTTP MCP 监听端口 |

## 验证

实施后执行以下验证：

1. 运行单元测试，使用模拟 HTTP 响应验证五个 MCP 工具对应的 API 调用。
2. 启动 `stdio` MCP，确认服务能正常初始化并列出工具。
3. 启动 HTTP MCP，确认 Streamable HTTP 端点可访问。
4. 调用现有 `/api/health`，确认现有服务仍然可用。
5. 检查 Git diff，确认未修改现有业务代码。

## 后续扩展

以下能力暂不纳入本次封装：

- 跨机器直接上传文件。
- 权限认证和租户隔离。
- 将本地 ComfyUI 与云端模型拆成不同 MCP。
- 修改现有 API 或重构现有后端代码。
