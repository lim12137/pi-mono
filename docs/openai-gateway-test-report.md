# OpenAI Gateway 测试报告

## 测试范围

- 网关最小接口可用性
- 本地上游 `DeepSeek-V3.2` 联调
- `pi` 会话到 OpenAI Chat Completions 的映射
- 根因修复后的真实请求链路

## 测试命令

- `npm run check`
- `npx tsx -` 启动源码网关并发送 `POST /v1/chat/completions`
- `npx tsx -` 直连上游 `http://127.0.0.1:18080/v1/chat/completions`

## 结果摘要

- 直连上游 `http://127.0.0.1:18080/v1/chat/completions` 返回 `200`，确认本地兼容接口可用
- 修复默认 `baseUrl` 为 `http://127.0.0.1:18080/v1` 后，通过源码启动的网关再请求 `POST /v1/chat/completions` 返回 `200`
- 网关返回体中的 `choices[0].message.content` 可拿到真实文本内容，说明从网关到本地上游的主链路已打通
- 已额外落盘一份真实网关调用产物到 `docs/openai-gateway-live-task-output.json`
- 已额外落盘一份由该次调用生成的使用说明到 `docs/openai-gateway-live-usage.md`

## 根因确认

错误根因不是响应解析，而是上游地址少了 `/v1`。

`pi` 的 `openai-completions` provider 会把 `baseUrl` 与 `/chat/completions` 拼接。如果 `baseUrl` 是 `http://127.0.0.1:18080`，最终就会请求到不存在的：

`POST /chat/completions`

此前联调时已经观察到最终错误为：

`404 Route not found: POST /chat/completions`

因此本次把默认上游地址修复为：

`http://127.0.0.1:18080/v1`

## 检查命令结论

`npm run check` 仍未通过，但失败原因不是本次网关改动，而是仓库已有告警：

- `packages/coding-agent/src/core/extensions/types.d.ts`
- `lint/suspicious/noConfusingVoidType`

同时需要注意，这个检查脚本会执行 `biome check --write`，会自动改写大量无关 `.d.ts` 文件；本次已将这些无关副作用回退，只保留目标文件改动。
