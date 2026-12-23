(function () {
  "use strict";

  var reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  if ("scrollRestoration" in window.history) window.history.scrollRestoration = "manual";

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
  var projectLinks = Array.prototype.slice.call(document.querySelectorAll("[data-project-jump]"));
  var projectSections = Array.prototype.slice.call(document.querySelectorAll(".project"));
  var projectJump = document.querySelector(".project-jump");
  var current = null;

  function projectFromHash() {
    var parts = window.location.hash.replace(/^#/, "").toLowerCase().split("/");
    return parts[0] === "now" && projectSections.some(function (section) {
      return section.id === parts[1];
    }) ? parts[1] : null;
  }

  function nameFromHash() {
    var raw = window.location.hash.replace(/^#/, "").toLowerCase().split("/")[0];
    return meta.hasOwnProperty(raw) ? raw : "index";
  }

  function orderOf(name) {
    return parseInt(meta[name].num, 10);
  }

  function offsetInDocument(element) {
    var top = 0;
    while (element) {
      top += element.offsetTop;
      element = element.offsetParent;
    }
    return top;
  }

  function scrollToProject(id, smooth) {
    var target = document.getElementById(id);
    if (!target || !projectJump || views.now.hidden) return;
    var jumpTop = parseFloat(window.getComputedStyle(projectJump).top) || 0;
    var offset = jumpTop + projectJump.offsetHeight + 18;
    var top = offsetInDocument(target) - offset;
    window.scrollTo({
      top: Math.max(0, top),
      behavior: smooth && !reduceMotion ? "smooth" : "auto"
    });
  }

  function setActiveProject(id) {
    projectLinks.forEach(function (link) {
      var active = link.getAttribute("data-project-jump") === id;
      link.classList.toggle("is-active", active);
      if (active) {
        link.setAttribute("aria-current", "location");
      } else {
        link.removeAttribute("aria-current");
      }
    });
  }

  function updateActiveProject() {
    if (current !== "now" || !projectJump || !projectSections.length) return;
    var marker = projectJump.getBoundingClientRect().bottom + 32;
    var active = projectSections[0].id;
    projectSections.forEach(function (section) {
      if (section.getBoundingClientRect().top <= marker) active = section.id;
    });
    setActiveProject(active);
  }

  function focusProject(id) {
    var target = document.getElementById(id);
    var heading = target && target.querySelector("h3");
    if (!heading) return;
    if (!heading.hasAttribute("tabindex")) heading.setAttribute("tabindex", "-1");
    heading.focus({ preventScroll: true });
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

    if (options.project) {
      window.requestAnimationFrame(function () {
        scrollToProject(options.project, Boolean(options.smoothProject));
      });
    } else if (options.scroll !== false) {
      window.scrollTo(0, 0);
    }

    if (options.focus) {
      var heading = options.project && views[name].querySelector("#" + options.project + " h3") || views[name].querySelector("h1, h2");
      if (heading) {
        if (!heading.hasAttribute("tabindex")) heading.setAttribute("tabindex", "-1");
        heading.focus({ preventScroll: true });
      }
    }

    current = name;
    updateActiveProject();
  }

  document.addEventListener("click", function (e) {
    if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;

    var projectLink = e.target.closest("[data-project-jump]");
    if (projectLink) {
      e.preventDefault();
      var project = projectLink.getAttribute("data-project-jump");
      var projectHash = "#now/" + project;
      if (window.location.hash !== projectHash) {
        window.history.pushState({ view: "now", project: project }, "", projectHash);
      }
      if (current !== "now") {
        render("now", { animate: true, focus: true, project: project, smoothProject: true });
      } else {
        scrollToProject(project, true);
        focusProject(project);
        setActiveProject(project);
      }
      return;
    }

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
    render(nameFromHash(), {
      animate: true,
      focus: true,
      project: projectFromHash(),
      smoothProject: true
    });
  });

  render(nameFromHash(), {
    animate: false,
    focus: false,
    scroll: false,
    project: projectFromHash()
  });

  var scrollQueued = false;
  window.addEventListener("scroll", function () {
    if (scrollQueued) return;
    scrollQueued = true;
    window.requestAnimationFrame(function () {
      updateActiveProject();
      scrollQueued = false;
    });
  }, { passive: true });
  window.addEventListener("resize", updateActiveProject);
  window.addEventListener("load", function () {
    var project = projectFromHash();
    if (project && current === "now") scrollToProject(project, false);
  });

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
