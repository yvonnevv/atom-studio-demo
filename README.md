# 造物间 Maker Room

一个可直接运行的 BYOK（Bring Your Own Key）AI 网页工坊。用户提交创作简报后，模型会流式生成完整的单文件 HTML；作品可在隔离 iframe 中运行，并支持继续打磨、版本分支、下载和公开分享。

## 已实现能力

- OpenAI、DeepSeek、Kimi、通义千问、智谱、SiliconFlow、OpenRouter 和自定义 OpenAI 兼容服务
- API Key 仅保存在当前浏览器，不写入服务端数据库或日志
- 服务端 SSE 流式代理，避免浏览器 CORS 限制
- 首次生成、基于当前版本迭代、从历史版本分支
- Preview / Code 双视图、复制和下载 HTML
- 匿名项目持久化、不可变分享快照和公开分享页
- `iframe sandbox` + CSP 隔离生成代码
- 为沙箱应用提供兼容 `localStorage` 的持久化桥
- 模型 Base URL 的 HTTPS 校验和内网地址拦截
- 桌面端与移动端响应式界面
- 原创“作品进化链”：独立验收官从功能、体验、移动适配、持久化、可访问性五个维度读取代码证据并评分
- 验收不依赖模型也可完成本地预检；配置模型后由第二 Agent 深度复核，并可将问题一键转为下一版本修复指令

## 本地运行

要求 Node.js 16.17 或更高版本，不需要安装第三方依赖。

```bash
git clone https://github.com/yvonnevv/atom-studio-demo.git
cd atom-studio-demo
npm start
```

打开 <http://127.0.0.1:4189>，进入“模型设置”，填写自己的 API Key、Base URL 和模型名称即可开始生成。

开发模式使用相同入口：

```bash
npm run dev
```

## 测试

```bash
npm test
```

测试覆盖数据原子写入、匿名所有权、项目/版本/分享级联关系、代理地址拼接和内网地址拦截。浏览器验收还覆盖了设置弹窗、配置门禁、历史版本、分享页、沙箱交互、刷新持久化和移动端布局。

## 数据与隐私

- 项目、版本和分享快照默认写入 `data/db.json`。
- API Key 写入浏览器 `localStorage`，请求时经本服务内存转发；应用不会主动持久化或输出 Key。
- 匿名身份令牌也保存在浏览器中，服务端用它隔离不同用户的项目。
- 公开分享保存发布时的 HTML 快照，之后修改项目不会改变旧分享。

生产环境建议把 JSON Store 替换为 PostgreSQL，并把匿名令牌升级为 HttpOnly Session 或完整登录系统。

## 容器部署

```bash
docker build -t maker-room-ai .
docker run --rm -p 4189:4189 -v maker-room-data:/data maker-room-ai
```

可配置环境变量：

| 变量 | 默认值 | 说明 |
| --- | --- | --- |
| `HOST` | `127.0.0.1` | 容器镜像中默认覆盖为 `0.0.0.0` |
| `PORT` | `4189` | HTTP 监听端口 |
| `DATA_FILE` | `./data/db.json` | 持久化文件路径 |

部署到 Railway、Render、Fly.io 等平台时，需要为 `/data` 挂载持久卷。无持久文件系统的平台应先替换 Store 实现。

## 目录结构

```text
atoms-studio/
├── lib/
│   ├── llm-proxy.js       # OpenAI 兼容流式代理和 SSRF 防护
│   └── store.js           # 原子 JSON 数据存储
├── public/
│   ├── app.js             # 主工作台状态与生成链路
│   ├── api.js             # 项目 API 和 SSE 客户端
│   ├── preview.js         # iframe 文档编译与存储桥
│   ├── providers.js       # 模型服务商预设
│   ├── share.js           # 匿名分享页
│   ├── index.html
│   ├── share.html
│   └── styles.css
├── test/run.js
└── server.js
```

## 当前边界

MVP 生成的是单文件 HTML，不支持多文件 React 工程、npm 依赖安装或 WebContainer。这个限制是有意的：它能在不执行服务端任意代码的前提下，快速提供真实可交互、可持久化和可分享的网页应用。

如果继续产品化，推荐下一步加入 PostgreSQL、登录与配额、模型调用审计（不含密钥）、生成结果自动修复，以及独立的 `*.preview.example.com` 预览域名。
