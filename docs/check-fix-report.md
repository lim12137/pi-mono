# npm run check 修复报告

日期：2026-05-03

## 执行命令

```bash
npm run check
```

## 失败点确认

第一次失败点是：

- `packages/coding-agent/src/core/extensions/types.d.ts`
- 规则：`lint/suspicious/noConfusingVoidType`

修掉这个 warning 后，后续真实失败点转移到：

- `packages/web-ui/example`
- 类型检查无法解析 `@mariozechner/pi-web-ui`
- 并连带触发若干隐式 `any` 报错

## 最小修复

1. 将 `ExtensionHandler` 返回类型中的 `void` 联合改为 `undefined`，消除 `biome` 告警。
2. 调整 `packages/web-ui/example/tsconfig.json`：
   - 增加 `baseUrl: "."`
   - 将 `@mariozechner/pi-web-ui` 的路径从 `../dist/index.d.ts` 改为 `../src/index.ts`
   - 这样在未预先构建 `dist` 的情况下也能完成示例工程类型检查。
3. 修正 `packages/web-ui/example/src/main.ts` 中与当前 `AgentMessage` 联合类型不匹配的 `"user-with-attachments"` 判断，改为仅判断 `"user"`。

## 结果

再次执行：

```bash
npm run check
```

目标结果：通过。
