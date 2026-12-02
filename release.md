## Onlynn v1.3.3

从 1.3.2 起的小版本：为「朝暮记」（Dawn-to-Dusk，原「记得」）插件的前台页
`/important-dates` 补上三栏布局模板，与 `/moments`、`/wishes` 共用同一套导航、
左右侧栏与页脚。不安装该插件时升级后没有任何变化；设置分组与既有页面均无变化，
升级方式同往常（上传 zip 覆盖）。

### 新增

- **「朝暮记」插件页三栏适配** —— 插件路由会优先使用主题同名模板，因此新增的
  `templates/important-dates.html` 直接复用 `MainGridLayout` 的三栏外壳：导航、左侧栏、
  正文、右侧栏、页脚与 `/moments`、`/wishes` 完全一致，正文沿用 `card-base` 卡片与
  页面进入动画，不再落在插件内置的单栏模板里
- **插件交互完整保留** —— 生活 / 爱车视图切换（URL 用 `?view=car` 记忆）、提醒逐条忽略
  （沿用 `important-dates:hidden-reminders`，后台关闭「允许访客忽略」时自动隐藏关闭按钮）、
  座驾相册只读浮层（Esc / 点遮罩关闭）、封面图失败降级为车型图标、头像失败降级为首字、
  无照片封面提示到后台操作；座驾皮肤（`cool` / `cute`）继续生效
- **兼容性** —— 模板名仍是 `important-dates`，旧「记得」插件同样适用；主题未提供该模板时
  自动回退插件内置模板，其他主题不受影响

### 使用「朝暮记」插件

- 插件仓库：[liu_houlin/plugin-Dawn-to-Dusk](https://gitee.com/liu_houlin/plugin-Dawn-to-Dusk)
- 安装 `plugin-dawn-to-dusk-2.0.0.jar` 后启用，访问 `/important-dates` 即可看到三栏页面
- 插件 ID 已由 `plugin-important-dates` 改为 `plugin-dawn-to-dusk`：从旧「记得」升级需先
  导出 JSON 备份、卸载旧插件，再安装新 jar；主题侧模板名未变，无需额外配置
- 插件需要 Halo >= 2.26.0

### 安装与升级

1. 下载下方的 `onlynn-1.3.3.zip`
2. 全新安装：Halo 后台 →「外观」→「主题」→ 安装 → 上传 zip
3. 从旧版升级：主题列表 → 目标主题 → 升级 → 上传 zip。主题配置与页面数据不受影响

> 需要 Halo >= 2.25.0。推荐一并安装 Feed（RSS）、Sitemap、Shiki（代码高亮）插件；
> 评论弹幕需要评论插件（实现 `CommentWidget` 扩展点的那个）。
>
> **图片建议用 JPEG**（需要透明再 PNG）：Halo 的缩略图管线只支持 jpg/jpeg/png/bmp/wbmp，
> WebP 不会被缩放，会绕过主题「按槽位取尺寸」的优化。

更细的逐条变更见 [CHANGELOG.md](./CHANGELOG.md)。
