# 筛岸课堂·粒径筛分复核

筛岸课堂的三名助教带学生做河滩干土样的量筛实习。称量员把每层的空盘与装样毛重记在同一张表上，复核员检查撒漏后重算累计通过比例，再把可用的粒径结果交给带班老师。

## 业务模块

1. 样品交接台
2. 筛层称量簿
3. 筛分曲线复核
4. 实习记录签发

核心数据包括 投料样品、筛层称量、累计通过曲线。

## 浏览器计算

留存量等于毛重减空盘。低于某孔径的累计质量按回收干料总量归一化，闭合偏差独立与投料质量比较。D10、D30、D60 用相邻实筛点在对数粒径尺度内插，筛底质量计入通过率，筛底的零孔径不参与内插。

预置方案和演示资料由 `src/domain/` 提供。记录、演算快照和交接凭证存入当前站点的浏览器存储。每次演算保存输入名称、参数和结果，已有签发记录可随结果导出 JSON。首次打开时装载样例，刷新时保留浏览器状态。

## 使用方式

```sh
docker compose up -d --build --wait
```

访问 http://localhost:18863。可在命令前添加 `FRONTEND_PORT=其他端口`。容器运行生产版静态页面，NGINX 对前端路由做回落。结束使用后执行 `docker compose down`。

本地开发使用 Node.js 22.23.4。执行 `npm ci` 和 `npm run dev`，生产构建执行 `npm run build`。

| 演示身份 | 录入记录 | 运行演算 | 签发 | 导出签发凭证 |
|---|---|---|---|---|
| 录入员 | 是 | 是 | 否 | 是 |
| 复核员 | 否 | 是 | 是 | 是 |
| 访客 | 否 | 否 | 否 | 否 |

这些身份用于离线演示流程和页面权限。同一浏览器站点上的人可通过页面切换身份，生产部署需要另行引入身份验证才能强制实施访问控制。

## 业务演练

1. 10:20 为 A-07 河滩样称出 500 g 初始干质量。
2. 核对 4.75 mm 筛到 0.15 mm 筛的空重和毛重。
3. 在称量簿确认集料底盘的孔径字段为 0。
4. 用课堂复核档计算累计通过和 D10、D30、D60。
5. 切到精称演示查看质量闭合告警。
6. 将合计回收量、闭合偏差和粒径留档给带班老师。

## 留样复核工作台（甲乙组平行筛分场景）

顶部导航第 5 个入口「留样复核台」（路由 `/retention`）承载本次场景：甲、乙两组用同批河砂做平行筛分，质量闭合均超差（甲组 −1.96%、乙组 +1.02%，允差 ±0.5%），共用的密封留样只有 1 份，只够一组复称，课后两组都无法补称。

**裁定：唯一留样分配给乙组。** 工作台内置可审计的加权评分卡（`src/domain/retention.ts`）：补救时间窗口两组同等刚性（权重 25%，各 5 分）；结论用途与后果不可逆度（40%，甲组 3 / 乙组 5）；复称对交付的解锁程度（35%，甲组 3 / 乙组 5），总分甲组 3.50、乙组 5.00。理由是乙组粒径计入正式成绩，超差原曲线不能可靠计分；甲组的下课前交接义务仍可履行——交付其原称曲线，但强制挂「原称曲线 · 闭合超差 · 未获留样复称 · 暂定交接，不得作为定论粒径」标签。乙组复称曲线作为同批河砂的复核参照，不覆盖、不并入甲组原数据。

工作台把以下要求做成了可验证的状态机与审计流水：

- **并发领料只出一份**：台账以 `localStorage` 为唯一持久化，所有写操作经 `src/core/retentionStore.ts` 的临界区（Web Locks 同源排他锁 + 同步“读最新→纯归约→写回”）串行化；两个标签页同时提交，只有一张单 `issued`、库存只扣一次，其余登记为 `rejected/out-of-stock`。跨标签页通过 `storage` 事件与 `BroadcastChannel` 实时同步。
- **幂等重试不重复扣料**：每次申请意图持有 `requestKey`（表单挂载生成；更换申请组别或点「新申请」才换键）。同一键的任何重试（双击、重试按钮、标签页重放）都命中同一申请单并返回 `deduplicated`，不再产生单据或扣料；撤领后用旧键重试同样返回已归还的原单。
- **归还 / 耗用状态机**：`issued（未拆封）→ cancel → cancelled` 时留样回库（库存 +1）；`issued → open → consumed`（拆封）即计耗用，此后撤领被拒绝；重复撤领、重复拆封均幂等报错/返回。
- **曲线来源与溯源**：拆封后解锁乙组复称录入（默认载入课堂复称读数，闭合 −0.30%），保存后用同一套 `evaluate` 演算生成带 `provenance: 'reweigh'`、快照号 `RW-*` 的复称曲线；两组原称曲线（`ORIG-JIA` / `ORIG-YI`，`provenance: 'original'`）与空盘/毛重底表永不被覆盖，页面始终可查。
- **签发凭证**：切换到「复核员」身份后填写说明并签发，凭证 JSON 内嵌裁定、领料/幂等键/拆封链、甲乙两组原称与乙组复称的完整曲线结果和原始称量，可一键下载；凭证卡片与导出文件中复称/原称徽章分明。

纯内核自检（不依赖浏览器，覆盖并发、幂等、状态机、溯源与凭证）：

```sh
npm run selftest   # 等价于 tsx scripts/retention-selftest.ts
```

## 技术栈

Vue 3.5.47, Vue Router 5.6.1, Pinia 4.1.0, Element Plus 2.14.9, Vite 8.4.1, TypeScript 6.0.3, Node.js 22.23.4, Web Storage, NGINX, Docker Compose

## 目录结构

```text
src/                         浏览器端应用
  main.ts                    挂载 Vue、Pinia、路由和 Element Plus 组件
  Shell.vue                  全局导航与演示身份切换
  router.ts                  业务页面路由与默认跳转（含 /retention 留样复核台）
  store.ts                   Pinia 工作区状态与更新订阅
  library.ts                 Element Plus 按钮与状态标签封装
  library-components.d.ts    全局组件的模板类型声明
  domain/                    本项目的业务数据和计算
    records.ts               「筛层称量簿」的录入字段与初始样例
    controls.ts              「筛分曲线复核」的参数与对比方案
    analysis.ts              按筛层留存量构造累计通过曲线、插值特征粒径与质量闭合
    retention.ts             甲乙组留样裁定、领料台账状态机、幂等归约与签发凭证纯内核
  pages/                     路由页面
    Overview.vue             「样品交接台」的示例图与当前进度
    Records.vue              「筛层称量簿」的维护、检索和分组筛选
    Workbench.vue            「筛分曲线复核」的参数调整、选样与复核结果
    Handoff.vue              「实习记录签发」的历史、签发与凭证下载
    Retention.vue            「留样复核台」：分配裁定、并发领料、复称与溯源签发
  components/                跨页面的界面组件
    FieldInput.vue           按字段类型显示数值、文本或选项输入
    MetricsStrip.vue         显示关键指标及读数口径
    PlotPanel.vue            把计算结果绘制成条形图或几何图
    RecordEditor.vue         编辑记录与确认删除
    RecordTable.vue          显示业务明细并进入编辑
    ResultPanel.vue          组织计算结论、指标、图表与逐项发现
    ScenarioPicker.vue       切换业务预设
    SectionHead.vue          统一页面标题与操作区
    retention/               裁定卡、领料台、曲线溯源、签发凭证与审计流水组件
  core/                      共享数据模型与本地工作流
    types.ts                 录入记录、计算结果、快照和身份类型
    workspace.ts             项目信息、路由路径、角色权限与数字显示
    state.ts                 协调记录更新、演算与交接签发
    storage.ts               站点隔离存储、样例装载与读写保护
    validation.ts            字段范围、选项和输入转换规则
    records.ts               记录查找、分组与选样
    exports.ts               创建和下载交接 JSON
    retentionStore.ts        留样台账跨标签页 Web Lock、存储同步与幂等调度
    retentionExport.ts       留样复核签发凭证 JSON 导出
  scripts/
    retention-selftest.ts     留样内核并发/幂等/状态机/溯源自检（npm run selftest）
  styles/                    界面样式
    base.css                 配色、字体、表单元素与通用样式
    layout.css               导航、页面栅格和响应式布局
    results.css              指标、分析图和复核结果的样式
    retention.css            留样复核台专用样式
brief.json                   场景信息、页面标题、主题色与演示流程
index.html                   Vite 应用入口文档
package.json                 运行脚本与锁定的直接依赖
package-lock.json            npm ci 使用的完整依赖锁
vite.config.ts               Vue 插件及生产构建配置
tsconfig.json                TypeScript 和 Vue 模板类型检查配置
Dockerfile                   Node.js 构建与 NGINX 静态发布
compose.yaml                 前端服务、监听端口与健康检查
nginx.conf                   静态资源缓存、健康检查和前端路由回落
.env.example                 前端端口 FRONTEND_PORT 的配置样例
.dockerignore                排除依赖、日志和本地构建目录
.gitignore                   排除本地开发产物与环境文件
```
