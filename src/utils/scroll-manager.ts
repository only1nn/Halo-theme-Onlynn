// SPDX-FileCopyrightText: 2026 nn在发呆
// SPDX-License-Identifier: MIT

// 滚动 & 窗口调整处理（back-to-top、TOC、导航栏）。
// banner/波浪/is-home 同步逻辑在 banner-sync.ts（含 resize 重算延伸高度）。
import {
  BANNER_HEIGHT,
  MAIN_PANEL_OVERLAPS_BANNER_HEIGHT,
} from "../constants/constants";
import { bannerHomeHeight } from "./banner-sync";

// 语义化常量，替代硬编码魔法数字
// 导航栏高度（4.5rem × 16px），与 CSS 变量 --navbar-height 对应（variables.css）
const NAVBAR_HEIGHT_PX = 72;
const BASE_SPACING_PX = 16; // 基础间距（1rem = 16px）
// 移动/平板（<1024px / lg）共用抽屉菜单，导航栏不随滚动隐藏；
// 桌面端（≥lg）才启用导航栏滚动隐藏
const MOBILE_BREAKPOINT = 1024;
// 滚动方向感知死区（px）：小于该位移不翻转显隐。触控板微动、滚动惯性回弹、
// 移动端橡皮筋都会产生 1~2px 的反向 delta，无死区会让导航栏高频闪烁
const SCROLL_DIRECTION_DEADZONE_PX = 8;

// 缓存 DOM 引用，避免每次 scroll 帧重复 getElementById
// 使用 isConnected 自动检测 Swup 页面切换后的失效引用
let _backToTopBtn: HTMLElement | null = null;
let _toc: HTMLElement | null = null;
let _navbar: HTMLElement | null = null;
let _grid: HTMLElement | null = null;
// 上次滚动位置，用于导航栏滚动方向感知显隐（delta = scrollY - lastScrollY）
let lastScrollY = window.scrollY;
// 导航栏显隐状态缓存：避免每帧回读 DOM。导航栏在 Swup 容器之外，换页不失效
let navbarHidden = false;

/* ── 全屏 Hero 布局的滚动驱动量 ──
   每次滚动只写入「变化过的」值：blur 量化到 2px、透明度量化到 0.05。
   全屏 filter 的每次变化都会让整个视口重新栅格化，逐帧写小数会造成
   移动端明显掉帧（与 fullscreen-wallpaper-utils 的处理思路一致）。 */
const HERO_FADE_RATIO = 0.6; // 标题在滚动到 60% 视口高度时完全淡出
const HERO_BLUR_MAX_PX = 12; // 壁纸最大虚化半径
const HERO_BLUR_STEP = 2;
const HERO_OPACITY_STEP = 0.05;
let lastHeroBlur = -1;
let lastHeroTitleOpacity = -1;

function getBackToTopBtn() {
  if (!_backToTopBtn?.isConnected)
    _backToTopBtn = document.getElementById("back-to-top-btn");
  return _backToTopBtn;
}
function getToc() {
  if (!_toc?.isConnected) _toc = document.getElementById("toc-wrapper");
  return _toc;
}
function getNavbar() {
  if (!_navbar?.isConnected)
    _navbar = document.getElementById("navbar-wrapper");
  return _navbar;
}
function getGrid() {
  if (!_grid?.isConnected) _grid = document.getElementById("main-grid");
  return _grid;
}

/**
 * 全屏 Hero 的滚动效果：壁纸逐步虚化 + 标题渐隐。
 *
 * 只改两个 CSS 变量，布局读取（scrollY）由调用方一次性传入，
 * 本函数不做任何布局查询 —— 滚动路径上读布局会强制重排。
 */
function applyHeroScrollEffects(scrollY: number): void {
  const root = document.documentElement;
  // Hero 是全局模式：只要「全屏 + Hero」两个属性命中就驱动，不再限定首页
  // （原先限定首页会让非首页的壁纸不固定、不虚化）
  const active =
    root.dataset.bannerDisplay === "fullscreen" &&
    root.dataset.fullscreenLayout === "hero";

  if (!active) {
    if (lastHeroBlur !== 0) {
      root.style.removeProperty("--hero-wallpaper-blur");
      lastHeroBlur = 0;
    }
    if (lastHeroTitleOpacity !== 1) {
      root.style.removeProperty("--hero-title-opacity");
      lastHeroTitleOpacity = 1;
    }
    // 非 Hero：摘掉「滤镜已挂」标记（媒体层回到普通图层）
    if (root.dataset.heroBlur === "on") delete root.dataset.heroBlur;
    return;
  }

  const range = window.innerHeight * HERO_FADE_RATIO;
  const progress = range > 0 ? Math.min(1, Math.max(0, scrollY / range)) : 0;

  const blur =
    Math.round((progress * HERO_BLUR_MAX_PX) / HERO_BLUR_STEP) * HERO_BLUR_STEP;
  if (blur !== lastHeroBlur) {
    root.style.setProperty("--hero-wallpaper-blur", blur + "px");
    lastHeroBlur = blur;
    /* 只在 blur > 0 时把 filter/will-change 挂到媒体层（见 components.css 的说明）：
       blur=0 时挂的是一个「非 none」的空滤镜，会让壁纸（视频）永久待在强制滤镜
       图层里 —— 实测表现为视频播几秒后画面冻住、切标签页才恢复。首屏顶部 blur=0，
       此刻彻底摘掉；滚动产生模糊后再挂上（切换发生在 blur 仍为 0 的边界，视觉无差） */
    if (blur > 0) root.dataset.heroBlur = "on";
    else delete root.dataset.heroBlur;
  }

  const opacity =
    Math.round((1 - progress) / HERO_OPACITY_STEP) * HERO_OPACITY_STEP;
  if (opacity !== lastHeroTitleOpacity) {
    root.style.setProperty("--hero-title-opacity", String(opacity));
    lastHeroTitleOpacity = opacity;
  }
}

function scrollFunction() {
  const backToTopBtn = getBackToTopBtn();
  const toc = getToc();
  const navbar = getNavbar();
  const currentBannerHeight = document.body.classList.contains("is-home")
    ? bannerHomeHeight()
    : BANNER_HEIGHT;
  const bannerHeightPx = window.innerHeight * (currentBannerHeight / 100);
  const tocRevealHeightPx = window.innerHeight * (BANNER_HEIGHT / 100);

  // 先读后写分离：所有布局读取（scrollY）在脚本最前一次性完成，之后仅写
  // class/属性——避免每帧「读 scrollTop → 写 class → 再读」的交错强制重排。
  // window.scrollY 在标准滚动容器（html/body）下等价于双 scrollTop 读取
  const scrollY = window.scrollY;

  // Hero 布局的标题渐隐与壁纸虚化：全屏 + Hero 即生效（全局模式，不限首页），
  // 其余情况把两个变量归零，避免切换布局后残留上一次的虚化/透明度
  applyHeroScrollEffects(scrollY);

  if (backToTopBtn) {
    backToTopBtn.classList.toggle("hide", scrollY <= bannerHeightPx);
  }

  // 目录门控仅横幅/全屏模式启用（与 components.css 的
  // html[data-banner-display=...]:not(.toc-revealed) #toc-wrapper 同源）：
  // 视口在顶部横幅区（≤35vh）隐藏，滚动超过后给 <html> 加 .toc-revealed 解除；
  // disabled/transparent 模式目录恒显，清除两处隐藏状态（切回横幅模式时
  // 由 bannerModeChange 监听立即重算）
  if (toc) {
    const bannerDisplay = document.documentElement.dataset.bannerDisplay;
    const tocGated =
      bannerDisplay === "banner" || bannerDisplay === "fullscreen";
    const atTop = scrollY <= tocRevealHeightPx;
    toc.classList.toggle("toc-hide", tocGated && atTop);
    document.documentElement.classList.toggle(
      "toc-revealed",
      tocGated && !atTop,
    );
  }

  // 导航栏滚动显隐：桌面端（≥lg）且非「固定菜单栏」模式才启用。
  // 不再用「页面是否存在 #banner-wrapper」门控：CSS 侧桌面端导航栏已统一 fixed，
  // 若保留门控，「有导航栏但无 banner」的页面会变成常驻且滚不走。当前使用本
  // 布局的页面都带 #banner-wrapper，去掉门控行为不变，只是让 JS 与 CSS 口径一致
  const navDynamic =
    window.innerWidth >= MOBILE_BREAKPOINT &&
    !!navbar &&
    document.documentElement.dataset.navbarFixed !== "true";

  if (navDynamic) {
    // threshold = bannerHeightPx - navbarHeight - panelOverlap(rem→px) - baseSpacing
    const threshold =
      bannerHeightPx -
      NAVBAR_HEIGHT_PX -
      MAIN_PANEL_OVERLAPS_BANNER_HEIGHT * BASE_SPACING_PX -
      BASE_SPACING_PX;
    if (scrollY <= threshold) {
      // 顶部区恒显示（不受死区约束，回顶立即出现）
      navbarHidden = false;
      lastScrollY = scrollY;
    } else {
      const delta = scrollY - lastScrollY;
      // 只有位移超过死区才翻转状态并更新基准，否则保持现状——
      // 不更新基准可让连续的小位移累积到超过死区后才响应
      if (Math.abs(delta) > SCROLL_DIRECTION_DEADZONE_PX) {
        lastScrollY = scrollY;
        // 下滑隐藏、上滑显示（对齐 firefly dynamic 模式）
        navbarHidden = delta > 0;
      }
    }
  } else {
    // 移动端 / 固定模式 / 无导航栏：不隐藏，并清掉可能残留的隐藏态
    navbarHidden = false;
  }

  if (navbar) {
    navbar.classList.toggle("navbar-hidden", navbarHidden);
    // 隐藏态移出可聚焦序列：导航栏只是 translate 出视口，键盘 Tab 仍会聚焦进去
    // （老浏览器不识别 inert 时自动降级为无操作）
    navbar.toggleAttribute("inert", navbarHidden);
  }
  // 导航栏隐藏时给 body 加类，供侧边栏吸顶位置回退（Layout.astro 消费）
  document.body.classList.toggle("dynamic-navbar-hidden", navbarHidden);
}

// 全屏首页向下箭头（#scroll-down-indicator）点击目标：手算平滑滚动到内容区。
// 落点 = 网格顶边 − 首页间距（--banner-home-content-gap）− 固定导航栏高度，
// 使"页面背景顶部边缘"（banner 底边，100vh）对齐视口顶部而非网格顶边。
// Chrome 平滑 scrollIntoView 会忽略 scroll-margin，故必须手算；间距直接读
// CSS 变量（rem）按根字号换算 px，不再借用 scroll-margin-top 传值（语义扭曲）。
// 固定导航栏（html[data-navbar-fixed="true"]）常驻顶部且滚动后不隐藏，落点需
// 再上移导航栏高度使"导航栏底边"对齐页面背景顶部边缘；高度动态测量（移动端
// 强制固定，断点间可能不同），非固定模式为 0——该模式桌面端虽同为 fixed，但
// 向下滚动即自动收起，落点无需为它让位
export function scrollDownToContent(): void {
  const grid = getGrid();
  if (!grid) return;
  const cs = getComputedStyle(document.documentElement);
  const gap =
    (parseFloat(cs.getPropertyValue("--banner-home-content-gap")) || 0) *
    (parseFloat(cs.fontSize) || 16);
  const navbarOffset =
    document.documentElement.dataset.navbarFixed === "true"
      ? getNavbar()?.getBoundingClientRect().height || 0
      : 0;
  window.scrollTo({
    top: window.scrollY + grid.getBoundingClientRect().top - gap - navbarOffset,
    behavior: "smooth",
  });
}

let scrollTicking = false;
window.addEventListener("scroll", function () {
  if (!scrollTicking) {
    requestAnimationFrame(function () {
      scrollFunction();
      scrollTicking = false;
    });
    scrollTicking = true;
  }
});

// 访客切换壁纸模式（setting-utils 的 applyBannerDisplay 派发）后立即重算
// 目录显隐：切到横幅/全屏模式且视口在顶部时需补挂隐藏（toc-hide + 无
// toc-revealed），切到 disabled/transparent 时清除隐藏状态
window.addEventListener("bannerModeChange", scrollFunction);
// 切换全屏布局后立即重算一次：Hero ↔ 经典 会影响虚化/标题透明度是否需要归零
window.addEventListener("fullscreenLayoutChange", scrollFunction);
// 窗口尺寸变化会改变 HERO_FADE_RATIO 的基准（视口高度），需重算
window.addEventListener("resize", scrollFunction);

export { scrollFunction };
