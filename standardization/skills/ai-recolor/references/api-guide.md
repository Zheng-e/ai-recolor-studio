# AI 改色 MCP 使用说明

## MCP 服务

“商品图片生成任务 MCP”统一封装 AI 改色任务的提交、查询、下载、取消和重试。它通过现有 AI 改色服务执行任务，不直接修改项目代码。

## 工具清单

### `submit_recolor_job`

提交商品图片和颜色文件。

主要参数：

| 参数 | 说明 |
|---|---|
| `image_paths` | 一张或多张商品图片的绝对路径 |
| `colors_file_path` | 颜色 TXT 文件的绝对路径 |
| `product_id` | 可选，SKU 或项目名称 |
| `garment_name` | 可选，人工指定商品名称 |
| `engine` | 默认 `comfyui`；云端模型使用 `api` |
| `api_model` | 使用云端模型时填写 |
| `moderation` | 可选，云端模型审核级别 |

返回任务编号 `job_id`。

### `get_recolor_job`

根据 `job_id` 查询任务状态、进度、结果文件和失败原因。

常见状态：

| 状态 | 含义 |
|---|---|
| `queued` | 等待处理 |
| `running` | 正在生成 |
| `completed` | 全部完成 |
| `completed_with_errors` | 部分完成 |
| `failed` | 任务失败 |
| `cancelled` | 已取消 |

### `download_recolor_result`

将结果打包下载到指定绝对路径。

主要参数：

| 参数 | 说明 |
|---|---|
| `job_id` | 任务编号 |
| `output_path` | ZIP 文件保存路径，必须为绝对路径 |
| `overwrite` | 是否覆盖已有文件，默认 `false` |

### `cancel_recolor_job`

取消排队中或运行中的任务。

### `retry_recolor_job`

重新执行失败、暂停或已取消的任务。

## 颜色文件格式

```text
GARMENT: 商品名称
COLORS
黑色: #000000
红色: #ff0000
```

颜色值必须是六位 HEX 色号。

## 启动方式

本机 AI 客户端使用：

```powershell
.\standardization\mcp-server\start_stdio.ps1
```

本机客户端配置可参考：

```text
standardization/mcp-server/client-config.example.json
```

公司内其他系统使用 Streamable HTTP：

```powershell
.\standardization\mcp-server\start_http.ps1
```

默认地址：

```text
http://127.0.0.1:8765/mcp
```

如需局域网访问，显式设置：

```powershell
$env:RECOLOR_MCP_HOST = "0.0.0.0"
```
