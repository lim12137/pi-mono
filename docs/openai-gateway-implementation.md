# OpenAI Gateway 实现说明

## 目标

为 `pi` 增加一个最小可运行的 OpenAI Chat Completions 兼容网关，同时保留 `pi` 的 agent 执行与工具调用能力。

## 本次实现

- 新增独立包 `packages/openai-gateway`
- 新增启动入口 `pi-openai-gateway`
- 当前默认上游配置：
  - `baseUrl: http://127.0.0.1:18080/v1`
  - `model: DeepSeek-V3.2`
  - `apiKey: sk-local-placeholder`
- 当前支持接口：
  - `GET /health`
  - `GET /v1/models`
  - `POST /v1/chat/completions`
- 当前支持模式：
  - 非流式 `stream: false`
  - 流式 `stream: true`，以 SSE 输出

## 兼容策略

- 外部请求使用 OpenAI Chat Completions 结构进入网关
- 网关内部复用 `createAgentSession()` 驱动 `pi` 的 agent 会话
- 历史 `messages` 会映射为 `pi` 会话上下文，不只取最后一条消息
- `toolcall_start`、`toolcall_delta`、`toolcall_end` 会映射成 OpenAI 风格的 `tool_calls`
- `tool_execution_start`、`tool_execution_update`、`tool_execution_end` 会额外透出为 `pi.*` 事件，便于外部观察真实执行过程
- 非流式响应会额外返回 `pi_tool_calls` 与 `pi_tool_execution_summary`

## 关键根因与修复

本地上游兼容接口实际要求请求路径落到 `/v1/chat/completions`。而 `pi` 使用的 `openai-completions` provider 会在 `baseUrl` 后自行拼接 `/chat/completions`。

因此如果上游 `baseUrl` 配成 `http://127.0.0.1:18080`，最终会错误请求到：

`http://127.0.0.1:18080/chat/completions`

实际返回为：

`404 Route not found: POST /chat/completions`

本次修复是把默认上游地址改为：

`http://127.0.0.1:18080/v1`

这样 provider 最终请求的就是正确地址：

`http://127.0.0.1:18080/v1/chat/completions`

## 当前限制

- 目前只处理文本内容，复杂多模态 content part 还未映射
- OpenAI 请求里的 `tools`、`tool_choice` 尚未映射为外部可控的工具调度闭环
- token usage 目前仍返回占位值 `0`
- 当前本地仓库是后续重新初始化过的 git 工作树，不带原远端提交历史
