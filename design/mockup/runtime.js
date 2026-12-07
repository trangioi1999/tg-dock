// A small stand-alone renderer for the canvas's .dc.html files, so the mockup opens without the canvas.
// It understands the subset the design uses: {{path}} holes, <sc-for>, <sc-if>, <dc-import>, <helmet>,
// and a `class Component extends DCLogic` script with renderVals() and setState(). Rendering is done with Preact.
(function () {
  "use strict";
  const { h, render, Component, Fragment } = window.preact;
  const SOURCES = window.TG_MOCKUP.boards;
  const META = window.TG_MOCKUP.meta;
  const compiled = {};
  const injected = new Set();
  const injectedEls = [];

  // ---------- holes ----------
  const HOLE = /\{\{\s*([^}]*?)\s*\}\}/g;
  function lookup(scope, expr) {
    if (expr === "true") return true;
    if (expr === "false") return false;
    if (expr === "null") return null;
    if (/^-?\d+(\.\d+)?$/.test(expr)) return Number(expr);
    if (/^(['"]).*\1$/.test(expr)) return expr.slice(1, -1);
    let v = scope;
    for (const part of expr.split(".")) {
      if (v == null) return undefined;
      v = v[part];
    }
    return v;
  }
  function interpolate(text, scope) {
    return text.replace(HOLE, (_, e) => {
      const v = lookup(scope, e);
      return v == null ? "" : String(v);
    });
  }
  function value(raw, scope) {
    const whole = raw.match(/^\s*\{\{\s*([^}]*?)\s*\}\}\s*$/);
    return whole ? lookup(scope, whole[1]) : interpolate(raw, scope);
  }

  // ---------- parsing ----------
  function compile(name) {
    if (compiled[name]) return compiled[name];
    const src = SOURCES[name];
    if (!src) throw new Error("Không có bảng " + name);
    const doc = new DOMParser().parseFromString(src, "text/html");
    const root = doc.querySelector("x-dc");
    const helmet = root.querySelector("helmet");
    const head = helmet ? Array.from(helmet.children) : [];
    const nodes = Array.from(root.childNodes).filter((n) => n !== helmet);
    const script = doc.querySelector("script[data-dc-script]");
    let propsDecl = {};
    try { propsDecl = JSON.parse(script.getAttribute("data-props") || "{}"); } catch (e) { /* ignore */ }
    const Logic = new Function("DCLogic", script.textContent + "\n;return Component;")(DCLogic);
    Logic.displayName = name;
    Logic.prototype.__nodes = nodes;
    Logic.prototype.__name = name;
    compiled[name] = { Logic, head, preview: propsDecl.$preview || null };
    return compiled[name];
  }

  function injectHead(name) {
    const { head } = compile(name);
    for (const el of head) {
      const key = el.outerHTML;
      if (injected.has(key)) continue;
      injected.add(key);
      const copy = document.createElement(el.tagName.toLowerCase());
      for (const a of el.attributes) copy.setAttribute(a.name, a.value);
      copy.textContent = el.textContent;
      document.head.appendChild(copy);
      injectedEls.push(copy);
    }
  }

  // ---------- rendering ----------
  const SKIP = /^hint-/;
  const camel = (s) => s.replace(/-([a-z])/g, (_, c) => c.toUpperCase());
  function linkTarget(href) {
    const m = href && href.match(/^(?:\.\/)?([A-Za-z0-9_.-]+)\.dc\.html$/);
    return m ? "#/" + m[1] : null;
  }
  function renderNodes(nodes, scope) {
    const out = [];
    for (const n of nodes) {
      const v = renderNode(n, scope);
      if (v == null) continue;
      if (Array.isArray(v)) out.push(...v); else out.push(v);
    }
    return out;
  }
  function renderNode(node, scope) {
    if (node.nodeType === 3) return interpolate(node.nodeValue, scope);
    if (node.nodeType !== 1) return null;
    const tag = node.localName;
    if (tag === "sc-if") return lookup(scope, (node.getAttribute("value") || "").replace(/^\{\{\s*|\s*\}\}$/g, "")) ? renderNodes(node.childNodes, scope) : null;
    if (tag === "sc-for") {
      const list = value(node.getAttribute("list") || "", scope) || [];
      const as = node.getAttribute("as") || "item";
      return list.flatMap((item, i) => {
        const child = Object.create(scope);
        child[as] = item;
        child.$index = i;
        return renderNodes(node.childNodes, child);
      });
    }
    if (tag === "dc-import") {
      const name = node.getAttribute("name");
      const props = {};
      for (const a of node.attributes) if (a.name !== "name" && !SKIP.test(a.name)) props[camel(a.name)] = value(a.value, scope);
      injectHead(name);
      return h(compile(name).Logic, props);
    }
    const props = {};
    for (const a of node.attributes) {
      if (SKIP.test(a.name)) continue;
      let name = a.name, v = value(a.value, scope);
      if (name === "checked" || name === "disabled" || name === "selected") {
        v = a.value === "" || a.value === name ? true : !!v;
        if (name === "checked" && !/\{\{/.test(a.value)) { props.defaultChecked = v; continue; }
      }
      if (name === "href" && typeof v === "string") {
        if (v === "#") { props.onClick = props.onClick || ((e) => e.preventDefault()); }
        else v = linkTarget(v) || v;
      }
      if (name === "value" && tag === "input" && !/\{\{/.test(a.value)) name = "defaultValue";
      props[name] = v;
    }
    if (tag === "textarea") {
      props.defaultValue = interpolate(node.textContent, scope);
      return h(tag, props);
    }
    const children = tag === "template" ? [] : renderNodes(node.childNodes, scope);
    return h(tag, props, ...children);
  }

  class DCLogic extends Component {
    renderVals() { return {}; }
    render() {
      const vals = this.renderVals() || {};
      return h(Fragment, null, ...renderNodes(this.__nodes, vals));
    }
  }

  // ---------- pages ----------
  function Gallery() {
    const sections = META.sections;
    const rows = sections.map((s, i) => {
      const next = sections[i + 1];
      const names = META.order.filter((n) => META.boards[n] && META.boards[n].y > s.y && (!next || META.boards[n].y < next.y));
      names.sort((a, b) => META.boards[a].y - META.boards[b].y || META.boards[a].x - META.boards[b].x);
      return { title: s.text, names };
    }).filter((r) => r.names.length);
    return h("div", { class: "gallery" },
      h("header", null, h("h1", null, META.title || "Mockup"),
        h("p", null, "Bản mockup bấm thử được, mở thẳng từ ổ đĩa. Chọn một màn hình; trong màn hình, thanh điều hướng bên trái và các nút chuyển màn hình vẫn hoạt động.")),
      ...rows.map((r) => h("section", null, h("h2", null, r.title),
        h("ul", null, ...r.names.map((n) => h("li", null,
          h("a", { href: "#/" + n }, h("b", null, META.boards[n].title), h("span", null, n + ".dc.html · " + META.boards[n].w + "×" + META.boards[n].h))))))));
  }

  function Viewer({ name }) {
    const all = META.order;
    const i = all.indexOf(name);
    const info = META.boards[name] || { title: name };
    injectHead(name);
    const { Logic } = compile(name);
    return h("div", { class: "viewer" },
      h("nav", { class: "bar" },
        h("a", { href: "#/" }, "← Tất cả màn hình"),
        h("b", null, info.title),
        h("span", { class: "grow" }),
        i > 0 ? h("a", { href: "#/" + all[i - 1] }, "‹ Trước") : null,
        i < all.length - 1 ? h("a", { href: "#/" + all[i + 1] }, "Sau ›") : null),
      h("div", { class: "stage", style: info.w ? "width:" + info.w + "px" : "" }, h(Logic, { key: name })));
  }

  function route() {
    // each screen brings its own page styles: drop the previous screen's
    injectedEls.splice(0).forEach((el) => el.remove());
    injected.clear();
    const m = location.hash.match(/^#\/([A-Za-z0-9_.-]+)$/);
    const name = m && SOURCES[m[1]] ? m[1] : null;
    document.title = name ? (META.boards[name] || {}).title + " · " + META.title : META.title;
    document.body.className = name ? "is-viewer" : "is-gallery";
    render(name ? h(Viewer, { name }) : h(Gallery), document.getElementById("app"));
    window.scrollTo(0, 0);
  }
  document.getElementById("app").textContent = "";
  window.addEventListener("hashchange", route);
  try { route(); } catch (e) {
    document.getElementById("app").textContent = "Không hiển thị được: " + e.message;
    throw e;
  }
})();
