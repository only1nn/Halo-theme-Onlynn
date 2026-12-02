// SPDX-FileCopyrightText: 2026 nn在发呆
// SPDX-License-Identifier: MIT

// src/scripts/app.ts — 应用入口：协调所有初始化逻辑

// ── 全局样式 ──
import "../styles/global.css";
import "../styles/utilities.css";
import "../styles/variables.css";
import "../styles/comment-widget.css";
import "../styles/base.css";
import "../styles/theme-transition.css";
import "../styles/components.css";
import "../styles/markdown.css";
import "../styles/transition.css";
import "../styles/speed.css";
import "../styles/scrollbar.css";
import "../styles/external-link-modal.css";
import "../styles/link-apply-modal.css";
import "../styles/profile-status.css";
import "../styles/code-block.css";
import "../styles/danmaku.css";
import "../styles/loading.css";
// 音乐播放器组件样式：原先按「页面里有播放器才动态 import」懒加载，但 Vite 会把
// 这份 CSS 合并进主样式表，动态导入在产物里只剩一条指向不存在 chunk 的引用
// （真机表现：music-player.<hash>.css 404 + "Unable to preload CSS" 报错）。
// 只有几十行，直接静态引入，顺带保证换页 / 缓存场景下样式一定在。
import "../styles/music-player.css";
import "../styles/plugin-vars.css";

// ── 第三方 ──
import "overlayscrollbars/styles/overlayscrollbars.css";

// ── 工具模块 ──
import { SWUP_VISIT_END_DELAY } from "../constants/constants";
import {
  setTheme,
  getStoredTheme,
  getHue,
  setHue,
} from "../utils/setting-utils";
import { scrollDownToContent, scrollFunction } from "../utils/scroll-manager";
import { syncHomeClass, isHomePath } from "../utils/banner-sync";
import { initLegacyAdmonitions } from "../utils/legacy-admonitions";
import { initExternalLinkRedirect } from "../utils/external-link-redirect";
import { initProfileStatus } from "../utils/profile-status";
import {
  initContentLightbox,
  initPhotosGallery,
  destroyAll,
} from "../utils/content-media";

// ── 自定义滚动条（懒加载，等入场动画结束后初始化） ──
let scrollbarInitialized = false;
function initCustomScrollbar() {
  if (scrollbarInitialized) return;
  scrollbarInitialized = true;
  const bodyElement = document.querySelector("body");
  if (!bodyElement) return;
  import("overlayscrollbars").then(({ OverlayScrollbars }) => {
    let mounted = false;
    const mount = () => {
      if (mounted) return; // 防重入：Promise.all 与 setTimeout 兜底可能双调
      mounted = true;
      OverlayScrollbars(
        { target: bodyElement, cancel: { nativeScrollbarsOverlaid: true } },
        {
          scrollbars: {
            theme: "scrollbar-base scrollbar-auto py-1",
            autoHide: "scroll",
            autoHideDelay: 500,
            autoHideSuspend: false,
          },
          // 降低滚动/事件驱动的同步测量频率（默认 event: [33, 99]：滚动中 33ms
          // 内即触发 update，OS 内部对 target 读尺寸 → 每帧强制重排）。放大首
          // 延迟与间隔后，滚动时测量节流到 100ms/250ms 档，显著减少 layout
          // thrash；其余字段保持库默认值
          update: {
            debounce: {
              mutation: [0, 33],
              resize: null,
              event: [100, 250],
              env: [222, 666, true],
            },
          },
        },
      );
    };
    // OverlayScrollbars 初始化会把 body 内容包裹进滚动容器（appendChild 移动全部
    // 元素），Chrome 对被移动且动画未结束的元素会重建 CSS 动画对象，导致入场动画
    // "播放完成后再重放一次"（复现时间点即 overlayscrollbars 下载完成瞬间）。
    // 等 fade-in-up 全部结束再初始化——此时动画已被下方的一次性保护清理，
    // 移动不再触发重放；2s 兜底防动画异常卡住。等待期间原生滚动条正常工作。
    // 挂载本身会触发一次全量重排（移动全部 body 子元素 + 尺寸测量，数百 ms），
    // 用 requestIdleCallback 错峰到主线程空闲时执行；空闲回调不可用（Safari）
    // 时退化为立即执行，行为与旧版一致
    const runWhenIdle = (task: () => void): void => {
      if ("requestIdleCallback" in window) {
        window.requestIdleCallback(task, { timeout: 1500 });
      } else {
        task();
      }
    };
    const running = document
      .getAnimations()
      .filter(
        (a) =>
          a instanceof CSSAnimation &&
          (a.animationName === "fade-in-up" ||
            a.animationName === "slide-in-up"),
      );
    if (running.length > 0) {
      void Promise.all(
        running.map((a) => a.finished.catch(() => undefined)),
      ).then(() => runWhenIdle(mount));
      setTimeout(() => runWhenIdle(mount), 2000);
    } else {
      runWhenIdle(mount);
    }
  });
}

// ── 入场动画一次性保护 ──
// 浏览器会因元素移动（滚动容器包裹等）/样式重算重建 CSS 动画对象，使入场动画
// 从头重放。用 document 级事件委托在动画结束/取消后清理：
//  - .onload-animation 类元素：移除类（回到静态可见状态，重放无动画可播）
//  - banner 标题/副标题（动画由 CSS 选择器定义，无类可移除）：内联固化终态
//    （opacity: 1 + animation: none）
function removeOnloadAnimation(e: AnimationEvent) {
  const el = e.target as Element | null;
  if (!el) return;
  if (el.classList.contains("onload-animation")) {
    el.classList.remove("onload-animation");
  }
  if (el.id === "banner-title" || el.id === "banner-subtitle-wrapper") {
    const style = (el as HTMLElement).style;
    style.opacity = "1";
    style.animation = "none";
  }
}
document.addEventListener("animationend", removeOnloadAnimation);
document.addEventListener("animationcancel", removeOnloadAnimation);

/*
  入场动画兜底清扫：入场动画是「opacity: 0 + 动画补间到 1」，一旦动画没能正常跑完，
  元素就停在透明状态。实测会发生的两种情形：
   - 动画被浏览器**冻结/挂起**：标签页在后台、主线程长时间被占时，动画的 currentTime
     不再推进（但 playState 仍可能报 running、startTime 也可能非 null，只看状态会误判）；
   - 动画被**重建后重放**：JS 包裹滚动容器、重排布局会让浏览器重建动画对象，
     若重建发生在首轮结束前，就会一直循环「重放 → 还没结束又重建」。
  两者都表现为侧栏/正文「过一会儿才显示出来」，而摘类只靠 animationend —— 等不到就永远隐形。

  所以判据用**进度**而不是状态：隔一段时间两次读 currentTime，没推进（或压根没有动画）就是卡住，
  摘掉 onload-animation 类回到静态可见；最后再无条件兜底一次，保证内容不可能一直不可见。
*/
function onloadAnimProgress(el: Element): number | null {
  const node = el as HTMLElement;
  const anims = node.getAnimations ? node.getAnimations() : [];
  if (!anims.length) return null; // 没有动画对象：不是被冻结，是压根没跑
  let max = 0;
  anims.forEach((a) => {
    const t = Number(a.currentTime);
    if (isFinite(t) && t > max) max = t;
  });
  return max;
}

const onloadProgress = new Map<Element, number | null>();

function snapshotOnloadProgress() {
  onloadProgress.clear();
  document.querySelectorAll(".onload-animation").forEach((el) => {
    onloadProgress.set(el, onloadAnimProgress(el));
  });
}

/** @param force true 时无条件摘类（最后兜底） */
function rescueStuckOnload(force: boolean) {
  const finish = (el: Element) => {
    el.classList.remove("onload-animation");
  };
  document.querySelectorAll(".onload-animation").forEach((el) => {
    const prev = onloadProgress.get(el);
    const now = onloadAnimProgress(el);
    const frozen = now === null || (prev !== undefined && prev === now);
    if (force || frozen) finish(el);
  });
  ["banner-title", "banner-subtitle-wrapper"].forEach((id) => {
    const el = document.getElementById(id) as HTMLElement | null;
    if (!el) return;
    const prev = onloadProgress.get(el);
    const now = onloadAnimProgress(el);
    const frozen = now === null || (prev !== undefined && prev === now);
    if (!force && !frozen) return;
    el.style.opacity = "1";
    el.style.animation = "none";
  });
}

/* 时序：600ms 采样 → 1000ms 比对（冻结的当场救回）→ 1800ms 再比一次 →
   2500ms 无条件兜底（最慢的舒缓档 500ms 延迟 + 400ms 时长 = 900ms 跑完，留足余量） */
window.setTimeout(snapshotOnloadProgress, 600);
window.setTimeout(() => rescueStuckOnload(false), 1000);
window.setTimeout(snapshotOnloadProgress, 1400);
window.setTimeout(() => rescueStuckOnload(false), 1800);
window.setTimeout(() => rescueStuckOnload(true), 2500);

// ── Banner 显示 ──
// 揭示逻辑（媒体就绪判定 + 首帧门槛 + 摘 opacity-0/scale-105）统一放在
// MainGridLayout 的内联脚本里，经 window.__onlynnRevealBanners 暴露：首屏由它
// 在解析期直接调用（不等本模块，避免主 bundle 拖慢 LCP），Swup 换页后重建的 banner
// 由这里再调一次。保持单一实现——双容器/多媒体的就绪判定不再各写一份。
function showBanner() {
  const revealBanners = (window as any).__onlynnRevealBanners;
  if (typeof revealBanners === "function") {
    revealBanners();
    return;
  }
  // 内联脚本缺失（异常构建）时的兜底：直接显示，宁可丢动画也不能让 banner 永久隐藏
  document.querySelectorAll(".banner-reveal").forEach((banner) => {
    banner.classList.remove("opacity-0", "scale-105");
  });
}

// ── Banner overlay 显隐同步 ──
// SSR 在非首页给 #banner-overlay 设置 display:none 内联样式，
// 该元素在 Swup 容器外，跨页切换时不被替换，需手动同步。
// 首次加载由 banner-responsive.ts initOverlay() 处理，
// 此处仅覆盖 Swup 导航场景（banner-responsive.ts 不会重新执行）
function syncBannerOverlay() {
  const overlay = document.getElementById("banner-overlay");
  if (!overlay) return;
  if (overlay.style.display === "none") {
    overlay.style.display = "";
  }
  const wasHidden = overlay.classList.contains("banner-text-hidden");
  overlay.classList.toggle("banner-text-hidden", !isHomePath());
  if (isHomePath() && wasHidden) {
    document.dispatchEvent(new CustomEvent("banner:visible"));
  }
}

// ── 点击外部关闭面板 ──
function setClickOutsideToClose(panel: string, ignores: string[]) {
  document.addEventListener("click", (event) => {
    const panelDom = document.getElementById(panel);
    const target = event.target;
    if (!panelDom || !(target instanceof Node)) return;
    for (const ignored of ignores) {
      const ignoredEl = document.getElementById(ignored);
      if (ignoredEl === target || ignoredEl?.contains(target)) return;
    }
    panelDom.classList.add("float-panel-closed");
  });
}

// ── 恢复 history 原始方法 ──
function restoreOriginalHistoryStateHandlers() {
  const originalHistory = (window as any).__onlynnOriginalHistory;
  if (!originalHistory) return;
  if (originalHistory.pushState)
    window.history.pushState = originalHistory.pushState;
  if (originalHistory.replaceState)
    window.history.replaceState = originalHistory.replaceState;
}

// ── widget-layout 自定义元素（小组件折叠"更多"按钮）──
// 必须在全局无条件注册，不能依赖任何具体小组件的渲染位置，
// 否则公告等组件被 th:if 隐藏时，分类/标签等按钮会全部失效。
class WidgetLayoutElement extends HTMLElement {
  connectedCallback() {
    if (this.dataset.isCollapsed !== "true") return;
    const id = this.dataset.id;
    const box = this.querySelector(".expand-btn");
    const wrapper = this.querySelector(`#${id}`);
    if (!box || !wrapper) return;
    // 防重复绑定：OverlayScrollbars 初始化会把整个页面内容搬进滚动容器
    // （节点 disconnect → reconnect），自定义元素搬回文档时 connectedCallback
    // 会再跑一次；旧实现是幂等的 remove/add，绑两次看不出问题，而「更多 / 收起」
    // 是 toggle，绑两次会互相抵消（点击无反应）。用 dataset 守卫（与天气组件同款）
    if (box.dataset.bound === "true") return;
    box.dataset.bound = "true";
    const button = box.querySelector("button");
    box.addEventListener("click", () => {
      // 「更多 / 收起」双向切换：折叠类回到容器上，两份服务端渲染的文案 / 图标
      // （[data-toggle-when]）按当前状态互斥显示，与天气小组件的切换同款
      const collapsed = wrapper.classList.toggle("collapsed");
      box.querySelectorAll<HTMLElement>("[data-toggle-when]").forEach((el) => {
        el.classList.toggle(
          "hidden",
          el.dataset.toggleWhen !== (collapsed ? "collapsed" : "expanded"),
        );
      });
      button?.setAttribute("aria-expanded", String(!collapsed));
    });
  }
}

if (!customElements.get("widget-layout")) {
  customElements.define("widget-layout", WidgetLayoutElement);
}

// ── Swup hooks ──
function setupSwup() {
  if ((window as any).__onlynnSwupHandlersBound) return;
  (window as any).__onlynnSwupHandlersBound = true;

  // 注：曾在此把 --content-delay 改为 0ms（让换页后内容立即浮现），但该变量被全部
  // 入场动画的 animation-delay: calc(var(--content-delay) + Xms) 消费，点击时修改
  // 会重算已完成动画的 delay（方向依赖的重启风险，且单向永不恢复）——已移除，
  // 保持 150ms 默认错落延迟。
  window.swup.hooks.on("content:replace", initCustomScrollbar);
  window.swup.hooks.on("content:replace", destroyAll, { before: true });
  // 首页↔其他页换页（is-home 变化时）挂 home-switch：仅全屏模式启用——
  // 让新内容淡入与横幅/网格 700ms 位移同速，换入即最终布局，消除"内容先显示、
  // 再位移"的闪烁（全屏下位移大 100vh↔35vh，且波浪下移出视口、缝隙不可见）。
  // 横幅模式回归 1.1.0 行为：不在 content:replace 提前切 is-home，换入后内容
  // 与波浪/横幅同速滑动（page:view 同步），避免"波浪滑过内容顶边露 1px 背景缝"
  // （Edge 75% 缩放可复现）。URL 在 animation:out:start 前已由 Swup pushState
  // 更新，可预判新页。
  // 当前是否全屏模式：运行时读取 <html data-banner-display>（访客可在面板切换
  // 壁纸模式，默认非全屏时手动切到全屏也应生效），不能按初始化时的值缓存
  function isFullscreenMode(): boolean {
    return document.documentElement.dataset.bannerDisplay === "fullscreen";
  }
  window.swup.hooks.on("animation:out:start", () => {
    if (
      !document.body.classList.contains("enable-banner") ||
      !isFullscreenMode()
    ) {
      document.documentElement.classList.remove("home-switch");
      return;
    }
    const nextIsHome = isHomePath();
    const currentIsHome = document.body.classList.contains("is-home");
    document.documentElement.classList.toggle(
      "home-switch",
      nextIsHome !== currentIsHome,
    );
  });
  // 旧内容已淡出、新内容未换入的空档切换 is-home（仅全屏模式：横幅/网格/波浪
  // 的 700ms 位移发生在不可见阶段，跳过动画的换页维持原 page:view 同步）。
  // 横幅模式不提前切换——新内容以旧 is-home 定位换入，page:view 后再整体滑动，
  // 内容与波浪/横幅同速联动，不产生波浪越过内容顶边时的 1px 缝隙
  window.swup.hooks.on(
    "content:replace",
    () => {
      if (
        document.documentElement.classList.contains("is-changing") &&
        isFullscreenMode()
      ) {
        syncHomeClass();
      }
    },
    { before: true },
  );
  // 换入动画结束（含被 home-switch 拉长的 700ms 淡入）后移除，两侧组件淡回
  window.swup.hooks.on("animation:in:end", () => {
    document.documentElement.classList.remove("home-switch");
  });
  // 换页保留右栏音乐播放器：#right-sidebar 是 Swup 容器，换页会整块替换内容，
  // 播放器随之重建（重新拉取歌单 + loading 转圈）；左栏 #sidebar 不是容器，故
  // 无此现象。这里在替换前把播放器节点暂存到 <body>（仍留在文档内，音频不中断），
  // 替换后再放回新容器对应位置；新页面右栏没有该小组件时（如文章页只显示前 2 个）
  // 直接丢弃，行为与"该页不显示音乐"一致。
  const MUSIC_WIDGET_SELECTOR = '#right-sidebar [data-widget="music"]';
  let parkedMusicWidget: HTMLElement | null = null;
  // 暂存期间保持元素"被渲染但不可见"：display:none 会停掉动画，visibility:hidden
  // 不会——元素仍在渲染管线中，封面旋转（WAAPI）与音频都不中断。
  const restoreMusicWidget = () => {
    const widget = parkedMusicWidget;
    parkedMusicWidget = null;
    if (!widget) return;
    const slot = document.querySelector(MUSIC_WIDGET_SELECTOR);
    if (slot) {
      slot.replaceWith(widget);
      widget.style.removeProperty("visibility");
      widget.style.removeProperty("position");
      widget.style.removeProperty("top");
    } else {
      widget.remove();
    }
  };
  window.swup.hooks.before("content:replace", () => {
    // 上一次暂存尚未归还（如连续快速导航）时先归还，避免节点滞留在 <body>
    // 上既不可见又继续播放
    restoreMusicWidget();
    const widget = document.querySelector<HTMLElement>(MUSIC_WIDGET_SELECTOR);
    if (!widget) return;
    widget.style.visibility = "hidden"; // 不可见但仍在渲染，动画不中断
    widget.style.position = "absolute";
    widget.style.top = "-9999px"; // 移出视口且不在文档流中占位
    document.body.appendChild(widget); // 脱离待替换容器但仍在文档内
    parkedMusicWidget = widget;
  });
  // 放回时机必须是 page:view（新内容已就位并派发）而不是 content:replace ——
  // Swup 的钩子链里 replaceContent 是 content:replace 的默认处理器，注册的
  // handler 在它**之前**执行：那时 DOM 还是旧的，放回去会随旧容器被整体替换丢弃
  // （页脚组件实测就这么丢的）。暂存节点挂在 <body> 下仍在文档内，动画/音频不断
  window.swup.hooks.on("page:view", restoreMusicWidget);
  // 导航中止时 content:replace 不触发，兜底还原，避免播放器卡在隐藏的游离状态
  window.swup.hooks.on("visit:end", restoreMusicWidget);
  // 换页保留页脚的「自定义链接」整块（后台配置的自定义 HTML，Footer.astro 里
  // data-footer-custom 标记的容器，按 desktop / mobile 配对）。背景：这类配置里
  // 常见第三方徽章脚本（如三年之约证书预览），脚本顶层是 const 声明 —— 同一个
  // 全局作用域里被 SwupScriptsPlugin 重跑必然抛 SyntaxError（解析期即死，脚本
  // 自己的 ID 守卫都跑不到），换页后徽章随之消失（站长真机控制台实录）；即便
  // 不炸，重跑还会重复请求它的 JSONP 接口、往 body 叠加同 ID 预览层。三重防护：
  //  1. 渲染时给用户 HTML 里的 <script> 注入 data-swup-ignore-script，Swup 换页
  //     彻底跳过它们（重跑路径整个不存在）；
  //  2. 换页前把非空整块搬出容器暂存到 <body>，page:view（新内容就位后）原位放回
  //     —— 徽章与预览层跨换页存活，脚本整个会话只真正执行一次；
  //  3. 放回必须在 page:view：content:replace 阶段 DOM 还是旧的，放回会随旧容器
  //     被 replaceContent 整体丢弃（页脚组件实测就这么丢的）。
  const FOOTER_CUSTOM_SELECTOR = "[data-footer-custom]";
  let parkedFooterCustoms: HTMLElement[] = [];
  const restoreFooterCustoms = () => {
    const blocks = parkedFooterCustoms;
    parkedFooterCustoms = [];
    blocks.forEach((block) => {
      const variant = block.dataset.footerCustom;
      const slot = document.querySelector(
        `${FOOTER_CUSTOM_SELECTOR}[data-footer-custom="${variant}"]`,
      );
      if (slot) {
        slot.replaceWith(block);
        block.style.removeProperty("visibility");
        block.style.removeProperty("position");
        block.style.removeProperty("top");
      } else {
        block.remove();
      }
    });
  };
  window.swup.hooks.before("content:replace", () => {
    restoreFooterCustoms(); // 上一次暂存未归还时先归还（连续快速导航）
    document
      .querySelectorAll<HTMLElement>(FOOTER_CUSTOM_SELECTOR)
      .forEach((block) => {
        // 空块不搬：某些状态下块里只剩被忽略的脚本壳，换入新页面后不会重跑
        if (!block.innerHTML.trim()) return;
        block.style.visibility = "hidden"; // 不可见但仍在渲染
        block.style.position = "absolute";
        block.style.top = "-9999px";
        document.body.appendChild(block);
        parkedFooterCustoms.push(block);
      });
  });
  window.swup.hooks.on("page:view", restoreFooterCustoms);
  window.swup.hooks.on("visit:end", restoreFooterCustoms);
  window.swup.hooks.on("content:replace", () => {
    const rightToc = document.querySelector(
      "#right-sidebar table-of-contents",
    ) as (HTMLElement & { refresh?: () => void }) | null;
    rightToc?.refresh?.();
    // 换页兜底：弹窗是 swup 容器已整容器替换（自动关闭），但目录按钮在 Swup
    // 容器外不刷新，需复位「目录」图标与 aria 状态，避免残留 X 态。
    // （下方 updateTocBtnVisibility 的 close 只在按钮隐藏时收弹窗，两者分工不同）
    window.__onlynnTocPopup?.close?.();
    updateTocBtnVisibility();
  });
  window.swup.hooks.on("page:view", () => {
    syncHomeClass();
    syncBannerOverlay();
    void initContentLightbox();
    void initPhotosGallery();
    showBanner();
    scrollFunction();
    initLegacyAdmonitions();
    initExternalLinkRedirect();
  });
  // 跨页回顶滚动统一走浏览器原生平滑（behavior:"smooth"，合成器驱动不占
  // 主线程，无 scrl 引擎的每帧 JS 测量卡顿）。同页锚点（目录点击）平滑由
  // samePageWithHash 独立控制，不受影响。
  // TOC 恢复显示绑定「滚动真正结束」：长文从底部回顶的原生平滑可持续数百
  // ms，晚于 visit:end + 200ms——若按 visit:end 移除 toc-not-ready，后半段
  // 滚动中目录就已显示。滚动结束信号双通道：原生平滑派发 scrollend 事件、
  // scrl 引擎派发 swup scroll:end（两者都监听，幂等 release）。
  // needsScrollWait 仅对「从非顶部换页回顶」的场景置真；从顶部换页（零距离
  // 短路无滚动结束信号）与 popstate 由 visit:end 直接移除
  let needsScrollWait = false;
  const releaseTocNotReady = () => {
    document.documentElement.classList.remove("toc-not-ready");
  };
  window.swup.hooks.on("scroll:end", () => {
    if (needsScrollWait) releaseTocNotReady();
  });
  window.addEventListener("scrollend", () => {
    if (needsScrollWait) releaseTocNotReady();
  });

  window.swup.hooks.on(
    "visit:start",
    (visit: {
      scroll?: { animate?: boolean };
      to?: { hash?: string };
      history?: { popstate?: boolean };
    }) => {
      restoreOriginalHistoryStateHandlers();
      // 标记会话内已发生换页（<html> 不被 Swup 替换，标记永久有效）：
      // #right-sidebar 是 swup 容器，换页会换入带静态 onload-animation 类的新
      // aside，transition.css 据此标记永久抑制其入场动画（首刷动画不受影响）。
      document.documentElement.classList.add("swup-visited");
      // 换页进行中：目录隐藏（CSS 门控 html.toc-not-ready，覆盖两栏/三栏）。
      // 挂在 <html> 上而非容器类：Swup 换页会替换 #toc-container /
      // #right-sidebar 容器，旧节点上的类随销毁，新节点无类会导致目录提前显示
      document.documentElement.classList.add("toc-not-ready");
      needsScrollWait =
        !visit?.history?.popstate && !visit?.to?.hash && window.scrollY > 0;
      // SwupScrollPlugin 在 before("visit:start")（priority -1）设置
      // visit.scroll.animate，此处（默认 priority 0）在接管回顶滚动时覆盖为
      // false，早于其 content:scroll 的 doScrollingBetweenPages 消费点。
      // popstate / 带 hash 场景仍交由插件默认处理，不覆盖
      if (!visit?.history?.popstate && !visit?.to?.hash && visit?.scroll) {
        visit.scroll.animate = false;
        // 原生滚动目标恒为 0，300vh 撑高防跳动无意义；且 visit:end
        // 隐藏撑高时文档高度骤降 300vh 会触发整页大重排（换页完成后卡顿
        // 来源）。跳过显示，visit:end 的隐藏随之变为无害 no-op
        document.getElementById("page-height-extend")?.classList.add("hidden");
      } else {
        document
          .getElementById("page-height-extend")
          ?.classList.remove("hidden");
      }
    },
  );
  // 跨页回顶滚动接管 content:scroll，统一改用浏览器原生平滑滚动（behavior:
  // "smooth"，合成器驱动不占主线程，无 scrl 引擎的每帧 JS 测量卡顿）：
  // content:replace 换入新内容后布局仍 dirty，立即滚动会派发 scroll 事件
  // → OverlayScrollbars 同步测量 → 强制整页重排（实测单帧 900ms）。延迟
  // 双 rAF 让浏览器先完成新内容首次布局，滚动时测量命中缓存不触发重排。
  // popstate / 带 hash 场景走插件默认逻辑（默认锚点滚动）。后注册的
  // replace 生效（Swup 按注册顺序取最后者）
  window.swup.hooks.replace(
    "content:scroll",
    (
      visit: {
        scroll?: { animate?: boolean };
        to?: { hash?: string };
        history?: { popstate?: boolean };
      },
      _args: unknown,
      defaultHandler?: (visit: unknown, args: unknown) => void,
    ) => {
      if (!visit?.history?.popstate && !visit?.to?.hash) {
        requestAnimationFrame(() =>
          requestAnimationFrame(() => {
            window.scrollTo({ top: 0, behavior: "smooth" });
          }),
        );
        return;
      }
      defaultHandler?.(visit, _args);
    },
  );
  window.swup.hooks.on("visit:end", () => {
    setTimeout(() => {
      document.getElementById("page-height-extend")?.classList.add("hidden");
      // 未接管回顶滚动（hash/popstate/从顶部换页）直接移除；
      // 原生平滑长文回顶由 scrollend 驱动（见上），此处跳过
      if (!needsScrollWait) releaseTocNotReady();
    }, SWUP_VISIT_END_DELAY);
    // 兜底：滚动结束信号异常缺失（极端场景）时 2s 后强制恢复目录，
    // 避免永久隐藏（幂等，正常路径 scrollend/scroll:end 已先行移除）
    if (needsScrollWait) {
      setTimeout(releaseTocNotReady, 2000);
    }
  });

  // 站内换页的加载动画（设置关掉时组件不渲染，这里取到 null 直接跳过）
  const loadingOverlay = document.getElementById("loading-overlay");
  if (loadingOverlay) setupLoadingOverlay(loadingOverlay);
}

// ── 站内换页的加载动画：只管「什么时候显示」 ──
// 风格 / 图片 / 文案都是服务端渲染好的（见 components/LoadingOverlay.astro），
// 这里只开关。四条纪律：
//  1. 隐藏路径必须齐全 —— 正常换页 content:replace、取页失败或中断 visit:abort、
//     收尾 visit:end 各挂一道，**再加最大显示时长兜底**：一言那次踩过「加载态卡住
//     不消失」，任何加载态都不许留一个永不退场的遮罩；
//  2. 不抢戏 —— 同页锚点与浏览器前进/后退不显示（内容本来就在眼前）；
//  3. 延迟严格按后台设置走，**0 = 同步立刻显示**（不走 setTimeout：微任务里完成的
//     换页可能在定时器回调前就 content:replace，0 延迟反而永远不显示）；
//  4. 配置活同步 —— 动画节点在 Swup 容器外，data-* 是**最初整页加载**时渲染的，
//     后台改设置后站内换页永远读到旧值（「后台改了没反应」的又一形态）。每次换页
//     从取回的新页面 HTML 里把延迟 / 风格 / 文案 / 图 / 开关同步过来，下一次换页
//     即生效，无需 F5。
const LOADING_MAX_MS = 8000;

function setupLoadingOverlay(overlay: HTMLElement) {
  let current = overlay;
  // 后台把开关关了再开：以「最近一次取回的页面里有没有动画节点」为准
  let available = true;
  let showTimer = 0;
  let capTimer = 0;

  const hide = () => {
    window.clearTimeout(showTimer);
    window.clearTimeout(capTimer);
    current.classList.remove("is-visible");
    current.hidden = true;
  };

  const show = () => {
    current.hidden = false;
    // 读一次布局再上类：保证透明度过渡从初始态开始。
    // 不用 rAF —— 标签页在后台等场景它不推进，会让动画停在透明态
    void current.offsetWidth;
    current.classList.add("is-visible");
    capTimer = window.setTimeout(hide, LOADING_MAX_MS);
  };

  const readDelay = () => {
    const n = Number(current.dataset.delay);
    return Number.isFinite(n) ? Math.max(0, n) : 120;
  };

  // Thymeleaf th:text 的转义是 & < > " ' 五种，反向解码足够
  const decodeEntities = (s: string) =>
    s
      .replace(/&amp;/g, "&")
      .replace(/&lt;/g, "<")
      .replace(/&gt;/g, ">")
      .replace(/&quot;/g, '"')
      .replace(/&#39;/g, "'");

  // 从取回的新页面 HTML 里同步配置（与 LoadingOverlay.astro 的渲染形态对应）。
  // 只在值变化时写回：img.src 变更会触发重新下载，别每次换页都折腾它
  const syncFromHtml = (html?: string) => {
    if (!html) return;
    const openTag = html.match(/<div id="loading-overlay"([^>]*)>/);
    if (!openTag) {
      available = false;
      return;
    }
    available = true;
    const attrs = openTag[1];
    const delay = attrs.match(/data-delay="(\d+)"/)?.[1];
    const style = attrs.match(/data-style="([a-z-]+)"/)?.[1];
    if (delay !== undefined && delay !== current.dataset.delay)
      current.dataset.delay = delay;
    if (style !== undefined && style !== current.dataset.style)
      current.dataset.style = style;
    const src = html
      .match(/<img[^>]*class="ld-img"[^>]*>/)?.[0]
      ?.match(/src="([^"]*)"/)?.[1];
    if (src) {
      const img = current.querySelector(".ld-img");
      if (img && img.getAttribute("src") !== src) img.setAttribute("src", src);
    }
    const text = html.match(/class="ld-text"[^>]*>([\s\S]*?)<\/p>/)?.[1];
    if (text !== undefined) {
      const el = current.querySelector(".ld-text");
      const decoded = decodeEntities(text);
      if (el && el.textContent !== decoded) el.textContent = decoded;
    }
  };

  window.swup.hooks.on(
    "visit:start",
    (visit: { to?: { hash?: string }; history?: { popstate?: boolean } }) => {
      hide();
      if (visit?.history?.popstate || visit?.to?.hash || !available) return;
      const delay = readDelay();
      if (delay === 0) {
        show();
      } else {
        showTimer = window.setTimeout(show, delay);
      }
    },
  );
  // 新内容换入即隐藏：换入动画自己会淡入，遮罩多留只会挡住内容。
  // 同时从取回的页面同步配置（args.page.html 由 Swup 传入，缓存命中同样有）
  window.swup.hooks.on(
    "content:replace",
    (visit: unknown, args: { page?: { html?: string } }) => {
      hide();
      syncFromHtml(args?.page?.html);
    },
  );
  window.swup.hooks.on("visit:abort", hide);
  window.swup.hooks.on("visit:end", hide);
}

// 目录悬浮按钮显隐（I29）：只要页面没有可见目录（两栏悬浮目录 #toc-wrapper /
// 三栏右侧栏目录 #right-sidebar table-of-contents），就显示目录悬浮按钮——
// 面向移动端/平板端无目录场景；空目录文章仍显示按钮，点开弹窗展示"此文章无目录"
// 占位（与目录小组件一致）。.floating-controls 位于 Swup 容器外、换页不刷新，
// 故换页（content:replace）与窗口 resize 都要重算：offsetParent 对 display:none
// 祖先返回 null，可准确反映两栏/三栏 TOC 在各断点下的实际可见性。
function updateTocBtnVisibility() {
  const btn = document.getElementById("back-to-toc-btn");
  if (!btn) return;
  const hasTocWidget = !!document.querySelector("#toc-popup table-of-contents");
  const floatingToc = document.getElementById("toc-wrapper");
  const rightToc = document.querySelector(
    "#right-sidebar table-of-contents",
  ) as HTMLElement | null;
  const hasVisibleToc = !!(
    (floatingToc && floatingToc.offsetParent) ||
    (rightToc && rightToc.offsetParent)
  );
  const show = hasTocWidget && !hasVisibleToc;
  btn.classList.toggle("hide", !show);
  if (!show) {
    // 按钮隐藏（换页到无目录页 / 拉宽到有目录的断点）时同步收起弹窗
    window.__onlynnTocPopup?.close?.();
  }
  // 目录按钮参与自定义按钮的位置计数，显隐变化后重新计算
  window.__onlynnFloatingControlsReposition?.();
}

// ── 初始化 ──
function init() {
  syncHomeClass();
  // 首次同步完成：恢复 wave 平滑过渡（加载早期被 html:not(.page-ready) 抑制，
  // 避免 syncHomeClass 首次设置 transform 时产生 700ms 条带位移）。必须双 rAF
  // 延迟：同帧加 page-ready 会让渲染时过渡仍生效（transform 与 class 同帧提交）。
  requestAnimationFrame(() => {
    requestAnimationFrame(() => {
      document.documentElement.classList.add("page-ready");
    });
  });
  setTheme(getStoredTheme());
  setHue(getHue());
  initCustomScrollbar();
  showBanner();
  initLegacyAdmonitions();
  updateTocBtnVisibility();
}

setClickOutsideToClose("display-setting", [
  "display-setting",
  "display-settings-switch",
]);
// 注：nav-menu-panel 已改为右侧抽屉（body.nav-menu-open 驱动），关闭逻辑由
// navbar.js 统一处理（遮罩点击/关闭按钮/链接点击/ESC），不再作为 float-panel 处理
setClickOutsideToClose("search-panel", [
  "search-panel",
  "search-bar",
  "search-switch",
  // 移动端底部导航的「搜索」按钮：不列入白名单时，点击会先开再被外部点击关闭
  "mobile-bar-search",
]);

// 向下箭头滚动目标：暴露给 MainGridLayout 内联事件委托脚本调用（按钮与委托
// 位于 Swup 容器外，模块本体仅执行一次，无需额外防重绑定守卫）
if (!(window as any).__onlynnScrollDown) {
  (window as any).__onlynnScrollDown = scrollDownToContent;
}

init();
void initContentLightbox();
void initPhotosGallery();

// @swup/astro 的实例是「load 之后空闲时」才创建的，本模块执行时它往往还不存在；
// 而它只派发 astro:before-swap / astro:after-swap / astro:page-load 三个事件，
// **并不派发 swup:enable** —— 原先挂 `document.addEventListener("swup:enable", …)`
// 是一段死代码，结果是：实例建得晚的加载里，主题所有 Swup 钩子都绑不上
// （换页保留音乐播放器、目录门控、撑高块回收、加载动画等一起失效）。
// 改成短轮询等实例就绪；拿到后就绑一次（setupSwup 内部有重入守卫）。
(function setupSwupWhenReady() {
  if (window?.swup?.hooks) {
    setupSwup();
    return;
  }
  let tries = 0;
  const timer = window.setInterval(() => {
    if (window?.swup?.hooks) {
      window.clearInterval(timer);
      setupSwup();
    } else if (++tries > 200) {
      // 约 10s 仍未就绪（脚本被拦等）：放弃，页面照常可用，只是没有换页钩子
      window.clearInterval(timer);
    }
  }, 50);
})();

scrollFunction();
initExternalLinkRedirect();
initProfileStatus();
// 窗口尺寸变化（横竖屏切换/拉宽拉窄）后重算目录按钮显隐与弹窗锚定
window.addEventListener("resize", updateTocBtnVisibility);
