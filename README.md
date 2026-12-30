# esa-er-efc-probe

用于验证 ESA Pages 中 **边缘函数（ER, `edgeFunctionFirst: true`）→ Region 计算（EFC, Express Node.js）** 转发与运行时能力的最小 Demo。

## 测试端点

部署到 ESA Pages 后，依次访问以下路径即可完成 Phase 0 全部验证项：

1. `GET /edge-only`：边缘函数直接响应，确认 `edgeFunctionFirst: true` 已生效。
2. `GET /probe`：边缘函数注入 `x-opennext-*`、`x-middleware-response-*`、`x-forwarded-host`、`Cookie`、`Authorization` 后，通过同域 `fetch(request)` 转发；
   - 若返回 `runtime: "efc-nodejs"` 且 `receivedOpenNextHeaders` 完整，说明**同域 `fetch` 可直接穿透到 EFC 且自定义头完整透传**；
   - 若返回 `looped: true`，说明同域 `fetch` 递归重入了 ER。
3. `GET /rewrite-test`：边缘函数将路径内部改写为 `/rewritten-target?from=edge&orig=/rewrite-test` 后转发，验证内部 Rewrite 能否正确到达 EFC。
4. `GET /als-test`：验证线上 ER 是否支持 `node:async_hooks`（`AsyncLocalStorage`）。
5. `GET /node-apis-test`：一次性验证 OpenNext 外部中间件依赖的全部 Node/Web API（`node:async_hooks`、`node:buffer`、`node:process`、`node:crypto`、`node:path`、`crypto.subtle`、`URLPattern`、`context.waitUntil`）。
6. `GET /env-test`：打印 `(request, context, env)` 实际参数结构与可用属性（`context.waitUntil`、`env.Assets.fetch`、`request.info`）。
