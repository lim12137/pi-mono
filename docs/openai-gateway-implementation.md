# OpenAI Gateway 实现说明

## 目标

为 `pi` 增加一个最小可运行的 OpenAI Chat Completions 兼容网关，同时保留 `pi` 自身的 agent 执行能力。

## 本次实现

- 新增独立包 `packages/openai-gateway`
- 新增 HTTP 服务入口 `pi-openai-gateway`
- 默认上游已接入：
  - `baseUrl: http://127.0.0.1:18080`
  - `model: DeepSeek-V3.2`
  - `apiKey: 任意占位值即可`
- 支持接口：
  - `GET /health`
  - `GET /v1/models`
  - `POST /v1/chat/completions`
- 支持模式：
  - 非流式 `stream: false`
  - 流式 `stream: true`，SSE 输出
- 新增 tool 相关透出：
  - `message_update.toolcall_*` 转成 OpenAI 风格 `choices[].delta.tool_calls[]`
  - `tool_execution_*` 额外透出为 `pi.tool_execution_start`、`pi.tool_execution_update`、`pi.tool_execution_end`
  - 非流式响应附带 `message.tool_calls`
  - 非流式响应附带 `pi_tool_calls` 与 `pi_tool_execution_summary`

## 设计要点

- 网关层只做协议转换与鉴权，不承担 agent 核心逻辑。
- 实际执行复用 `@mariozechner/pi-coding-agent` 的 `createAgentSession()`。
- 历史 `messages` 会映射回 `AgentSession` 上下文，而不是只取最后一句。
- 当前 tool 兼容属于“响应兼容”与“观测兼容”：
  - 外部能看到 OpenAI 风格 `tool_calls`
  - 实际工具执行仍由 `pi` 内部完成
  - 外部客户端函数执行回调闭环暂未接入
- `pi` 内部工具能力仍可在 agent 运行中使用。

## 当前限制

- 仅支持文本消息内容；非文本 content part 会被忽略。
- 最后一条非 system 消息必须是 `user`。
- `tool` 角色消息暂按普通文本上下文回灌。
- OpenAI 请求侧 `tools` / `tool_choice` 尚未映射到 `pi` 的工具注册与调度。
- tool 结果目前通过 `pi_tool_execution_summary` / `pi_tool_calls` 透出，不是 OpenAI `role=tool` 回放消息链。
- usage token 统计当前返回 0，占位为后续增强点。
- 当前本地仓库是重新 `git init` 的工作树，不是恢复原远端提交历史。
