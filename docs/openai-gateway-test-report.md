# OpenAI Gateway 测试报告

## 测试范围

- 独立包结构创建
- TypeScript 构建可行性
- 与 `pi-coding-agent` 的会话复用路径
- Chat Completions 兼容接口设计
- tool 调用事件映射

## 测试命令

- `npm install`
- `npm run check`
- `npx tsgo -p packages\openai-gateway\tsconfig.build.json`
- `npx tsx -` 启动源码网关并联调：
  - `GET http://127.0.0.1:19080/health`
  - `GET http://127.0.0.1:19080/v1/models`
  - `POST http://127.0.0.1:19080/v1/chat/completions`

## 结果摘要

- `npm install` 成功完成。
- 安装期间 `husky` 提示 `.git can't be found`，这是因为当时目录来自 GitHub 压缩包展开；后续已补 `git init`。
- `npx tsgo -p packages\openai-gateway\tsconfig.build.json` 通过。
- 补充 tool 映射后再次执行 `npx tsgo -p packages\openai-gateway\tsconfig.build.json`，仍然通过。
- 使用源码方式直接联调本地上游 `http://127.0.0.1:18080` 成功：
  - `/health` 返回 200
  - `/v1/models` 返回 `local-openai/DeepSeek-V3.2`
  - `/v1/chat/completions` 返回 200，说明网关到上游链路已打通
- 本次联调中，上游返回的 assistant `content` 为 `null`，属于上游响应内容问题，不是网关路由失败。
- `npm run check` 未通过，但失败原因不是本次新增网关代码，而是仓库现有文件 `packages/coding-agent/src/core/extensions/types.d.ts` 存在 1 个 biome warning，仓库配置对 warning 也视为失败。

## 风险与阻塞

- 当前仅实现最小兼容集：
  - `GET /v1/models`
  - `POST /v1/chat/completions`
  - 流式 SSE
  - 非流式文本响应
- 已实现内部 tool 调用的 OpenAI 风格透出，但尚未实现外部客户端函数回调闭环。
- 仅支持文本历史消息，复杂多模态 content part 会被忽略。
- 当前本地 git 仓库是重新初始化的工作树，能提交保存，但不带原远端提交历史。
- 联调过程触发了 `packages/ai/src/models.generated.ts` 自动刷新，需要一并纳入当前本地提交或后续回退。
