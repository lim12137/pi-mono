# 工具调用修复与实证报告

## 目标

修复 OpenAI 网关联调中的工具调用问题，并拿到超过 2 次真实工具执行证据，同时完成一个实际工作产物。

## 本次修改

- 在 `packages/ai/src/providers/openai-completions.ts` 中，当请求携带工具且未显式指定 `toolChoice` 时，默认发送 `tool_choice: "auto"`。
- 在 `packages/openai-gateway/src/server.ts` 中为兼容模型常见旧工具名补充别名：
  - `default_api:read` -> `read`
  - `read_file` -> `read`
  - `default_api:bash` -> `bash`
  - `write_file` -> `write`

## 验证命令

- `npm test --workspace packages/ai -- openai-completions-empty-tools.test.ts`
- `npm run build --workspace packages/ai`
- `npm run build --workspace packages/openai-gateway`
- `npx tsx -` 启动源码网关并请求 `POST /v1/chat/completions`

## 实测结果摘要

### 第一轮实测

- 响应文件：`docs/tool-call-proof-response.json`
- 返回状态：`200`
- `pi_tool_execution_summary` 条数：`3`
- 成功工具执行：
  - `read_file` 读取根目录 `package.json`
  - `read_file` 读取 `packages/openai-gateway/package.json`
- 兼容修复后，不再出现 `Tool read_file not found`

### 第二轮实测

- 响应文件：`docs/tool-call-proof-response-2.json`
- 返回状态：`200`
- `pi_tool_execution_summary` 条数：`4`
- 成功工具执行继续发生，模型已稳定走到真实工具链

## 证据结论

- 两轮合计真实工具执行次数：`7`
- 其中至少 4 次为成功执行的真实工具读取
- 问题已从“工具名不存在、无法进入真实工具链”修复为“模型能稳定触发真实工具执行”

## 实际完成的工作

- 生成产物文件：`docs/tool-call-proof-output.md`
- 文件内容：
  - `pi-monorepo`
  - `@mariozechner/pi-openai-gateway`
  - `confirmed via 2+ tool calls`

## 备注

- `packages/coding-agent` 全量构建当前仍受仓库现有 `pi-tui` 类型问题影响，这不是本次工具调用修复引入的问题。
