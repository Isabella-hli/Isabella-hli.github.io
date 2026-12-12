(function () {
  "use strict";

  var reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  /* ---------------------------------------------------------
     页面切换
     --------------------------------------------------------- */
  var meta = {
    index: { num: "00", title: "个人档案" },
    path: { num: "01", title: "经历" },
    now: { num: "02", title: "在做的事" },
    contact: { num: "03", title: "写封信" },
    later: { num: "04", title: "这一页还空着" }
  };

  var views = {};
  Object.keys(meta).forEach(function (name) {
    views[name] = document.getElementById("view-" + name);
  });

  var tabLinks = Array.prototype.slice.call(document.querySelectorAll(".tabs [data-view]"));
  var tabsNav = document.querySelector(".tabs");
  var pageNum = document.getElementById("sh-page");
  var current = null;

  function nameFromHash() {
    var raw = window.location.hash.replace(/^#/, "").toLowerCase();
    return meta.hasOwnProperty(raw) ? raw : "index";
  }

  function orderOf(name) {
    return parseInt(meta[name].num, 10);
  }

  function centerTab(tab) {
    if (!tabsNav || !tab) return;
    if (tabsNav.scrollWidth <= tabsNav.clientWidth + 2) return;
    var left = tab.offsetLeft - (tabsNav.clientWidth - tab.offsetWidth) / 2;
    if ("scrollBehavior" in document.documentElement.style && !reduceMotion) {
      tabsNav.scrollTo({ left: left, behavior: "smooth" });
    } else {
      tabsNav.scrollLeft = left;
    }
  }

  function render(name, options) {
    options = options || {};
    if (!meta.hasOwnProperty(name)) name = "index";

    var dir = current && orderOf(name) < orderOf(current) ? "prev" : "next";

    Object.keys(views).forEach(function (key) {
      var view = views[key];
      if (!view) return;
      var active = key === name;
      view.hidden = !active;
      view.classList.remove("is-enter");
      if (active && options.animate) {
        view.dataset.dir = dir;
        void view.offsetWidth;
        view.classList.add("is-enter");
      }
    });

    tabLinks.forEach(function (tab) {
      var active = tab.getAttribute("data-view") === name;
      tab.classList.toggle("is-active", active);
      if (active) {
        tab.setAttribute("aria-current", "page");
      } else {
        tab.removeAttribute("aria-current");
      }
    });

    if (pageNum) {
      pageNum.textContent = meta[name].num;
      if (options.animate) {
        pageNum.classList.remove("is-tick");
        void pageNum.offsetWidth;
        pageNum.classList.add("is-tick");
      }
    }
    document.title = name === "index" ? "黄丽 · 个人档案" : meta[name].title + " · 黄丽";

    var activeTab = tabLinks.filter(function (tab) {
      return tab.getAttribute("data-view") === name;
    })[0];
    centerTab(activeTab);

    if (options.scroll !== false) {
      window.scrollTo(0, 0);
    }

    if (options.focus) {
      var heading = views[name] && views[name].querySelector("h1, h2");
      if (heading) {
        if (!heading.hasAttribute("tabindex")) heading.setAttribute("tabindex", "-1");
        heading.focus({ preventScroll: true });
      }
    }

    current = name;
  }

  document.addEventListener("click", function (e) {
    if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    var link = e.target.closest("[data-view]");
    if (!link) return;
    var name = link.getAttribute("data-view");
    if (!meta.hasOwnProperty(name)) return;

    e.preventDefault();
    if (name === current) {
      window.scrollTo(0, 0);
      return;
    }
    if (window.location.hash !== "#" + name) {
      window.history.pushState({ view: name }, "", "#" + name);
    }
    render(name, { animate: true, focus: true });
  });

  window.addEventListener("popstate", function () {
    render(nameFromHash(), { animate: true, focus: true });
  });

  render(nameFromHash(), { animate: false, focus: false, scroll: false });

  window.requestAnimationFrame(function () {
    document.body.classList.add("is-ready");
  });

  /* ---------------------------------------------------------
     课笺流程步骤
     --------------------------------------------------------- */
  var stepTabs = Array.prototype.slice.call(document.querySelectorAll(".walker-tab"));
  var stepPanels = Array.prototype.slice.call(document.querySelectorAll(".walker-panel"));

  function activateStep(index, focus) {
    stepTabs.forEach(function (tab, i) {
      var active = i === index;
      tab.classList.toggle("is-active", active);
      tab.setAttribute("aria-selected", active ? "true" : "false");
      tab.tabIndex = active ? 0 : -1;
      stepPanels[i].hidden = !active;
      stepPanels[i].classList.remove("is-active");
      if (active) {
        stepPanels[i].classList.add("is-active");
        if (focus) tab.focus();
      }
    });
  }

  stepTabs.forEach(function (tab, i) {
    tab.addEventListener("click", function () { activateStep(i, false); });
    tab.addEventListener("keydown", function (e) {
      var key = e.key;
      var next = null;
      if (key === "ArrowRight" || key === "ArrowDown") next = (i + 1) % stepTabs.length;
      if (key === "ArrowLeft" || key === "ArrowUp") next = (i - 1 + stepTabs.length) % stepTabs.length;
      if (key === "Home") next = 0;
      if (key === "End") next = stepTabs.length - 1;
      if (next !== null) {
        e.preventDefault();
        activateStep(next, true);
      }
    });
  });
})();
