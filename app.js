const documents = {
  source: {
    title: "Phân tích source code VMS",
    path: "docs/PHAN_TICH_SOURCE_CODE_VMS.md",
    description: "Kiến trúc hệ thống, backend, frontend, adapter, data model và rủi ro bảo trì."
  },
  ais: {
    title: "AIS message",
    path: "docs/AIS_MESSAGE_NGUYEN_LY_CAU_TRUC_CHUAN_KET_NOI.md",
    description: "Nguyên lý AIS, AIVDM/AIVDO, payload 6-bit, message type và flow decode."
  }
};

const state = {
  currentDoc: "source",
  markdown: "",
  headings: [],
  sections: [],
  searchIndex: []
};

const els = {
  article: document.getElementById("document"),
  toc: document.getElementById("toc"),
  status: document.getElementById("doc-status"),
  search: document.getElementById("search-input"),
  results: document.getElementById("search-results"),
  tabs: [...document.querySelectorAll("[data-doc]")],
  menu: document.querySelector(".menu-button"),
  top: document.getElementById("back-to-top")
};

marked.setOptions({
  gfm: true,
  breaks: false,
  headerIds: false,
  mangle: false
});

mermaid.initialize({
  startOnLoad: false,
  theme: "base",
  securityLevel: "loose",
  themeVariables: {
    primaryColor: "#f5f9ff",
    primaryTextColor: "#1d1d1f",
    primaryBorderColor: "#9bc6ff",
    lineColor: "#6e6e73",
    secondaryColor: "#ffffff",
    tertiaryColor: "#f5f5f7",
    fontFamily: "-apple-system, BlinkMacSystemFont, Segoe UI, sans-serif"
  }
});

function slugify(text) {
  return text
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/đ/g, "d")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 80);
}

function escapeHtml(value) {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function addHeadingIds() {
  const used = new Map();
  state.headings = [...els.article.querySelectorAll("h1, h2, h3")].map((heading) => {
    const base = slugify(heading.textContent) || "section";
    const count = used.get(base) || 0;
    used.set(base, count + 1);
    const id = count ? `${base}-${count + 1}` : base;
    heading.id = id;
    return {
      id,
      text: heading.textContent.trim(),
      level: Number(heading.tagName.slice(1))
    };
  });
}

function transformMermaidBlocks() {
  const blocks = [...els.article.querySelectorAll("pre code.language-mermaid")];
  blocks.forEach((block) => {
    const wrapper = document.createElement("div");
    wrapper.className = "mermaid";
    wrapper.textContent = block.textContent.trim();
    block.closest("pre").replaceWith(wrapper);
  });
}

function buildToc() {
  const tocItems = state.headings
    .filter((item) => item.level <= 3)
    .map((item) => `<a class="h${item.level}" href="#${item.id}">${item.text}</a>`)
    .join("");
  els.toc.innerHTML = tocItems || `<span class="empty">Chưa có mục lục</span>`;
}

function buildSearchIndex() {
  const sections = [];
  const headings = [...els.article.querySelectorAll("h1, h2, h3")];
  headings.forEach((heading, index) => {
    const content = [];
    let node = heading.nextElementSibling;
    while (node && !/^H[123]$/.test(node.tagName)) {
      content.push(node.textContent.trim());
      node = node.nextElementSibling;
    }
    sections.push({
      id: heading.id,
      title: heading.textContent.trim(),
      doc: state.currentDoc,
      text: content.join(" ").replace(/\s+/g, " ").slice(0, 900),
      order: index
    });
  });
  state.sections = sections;
  state.searchIndex = sections;
}

function renderSearch() {
  const query = els.search.value.trim().toLowerCase();
  if (!query) {
    els.results.innerHTML = "";
    return;
  }
  const tokens = query.split(/\s+/).filter(Boolean);
  const matches = state.searchIndex
    .map((section) => {
      const haystack = `${section.title} ${section.text}`.toLowerCase();
      const score = tokens.reduce((sum, token) => sum + (haystack.includes(token) ? 1 : 0), 0);
      return { section, score };
    })
    .filter((item) => item.score > 0)
    .sort((a, b) => b.score - a.score || a.section.order - b.section.order)
    .slice(0, 8);

  if (!matches.length) {
    els.results.innerHTML = `<div class="search-result"><strong>Không tìm thấy</strong><span>Thử từ khóa khác ngắn hơn.</span></div>`;
    return;
  }

  els.results.innerHTML = matches.map(({ section }) => {
    const snippet = section.text || documents[section.doc].description;
    return `<a class="search-result" href="#${section.id}">
      <strong>${section.title}</strong>
      <span>${snippet.slice(0, 96)}${snippet.length > 96 ? "..." : ""}</span>
    </a>`;
  }).join("");
}

function setActiveDoc(docKey) {
  state.currentDoc = docKey;
  els.tabs.forEach((tab) => {
    tab.classList.toggle("active", tab.dataset.doc === docKey);
  });
}

async function loadDoc(docKey) {
  const doc = documents[docKey] || documents.source;
  setActiveDoc(docKey);
  els.status.textContent = `Đang tải: ${doc.title}`;
  els.article.innerHTML = `<p class="doc-loading">Đang chuẩn bị nội dung...</p>`;
  els.search.value = "";
  els.results.innerHTML = "";

  try {
    const response = await fetch(doc.path, { cache: "no-store" });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    state.markdown = await response.text();
    const html = marked.parse(state.markdown);
    els.article.innerHTML = DOMPurify.sanitize(html, {
      ADD_TAGS: ["svg", "path", "g", "marker", "defs", "foreignObject"],
      ADD_ATTR: ["target", "viewBox", "d", "marker-end", "marker-start"]
    });
    transformMermaidBlocks();
    addHeadingIds();
    buildToc();
    buildSearchIndex();
    try {
      await mermaid.run({ nodes: els.article.querySelectorAll(".mermaid") });
    } catch (error) {
      console.warn("Mermaid render warning:", error);
    }
    els.status.textContent = `Đang xem: ${doc.title}`;
    window.scrollTo({ top: 0, behavior: "smooth" });
  } catch (error) {
    els.status.textContent = "Không tải được tài liệu";
    els.article.innerHTML = `<h1>Không tải được tài liệu</h1>
      <p>Trình duyệt không thể đọc file Markdown. Hãy mở site qua HTTP server hoặc GitHub Pages.</p>
      <pre><code>${escapeHtml(String(error.message || error))}</code></pre>`;
  }
}

function syncFromHash() {
  const hash = window.location.hash.replace("#", "");
  if (hash === "ais" || hash === "source") {
    loadDoc(hash);
  }
}

function updateActiveToc() {
  const links = [...els.toc.querySelectorAll("a")];
  if (!links.length) return;
  let active = links[0];
  for (const link of links) {
    const target = document.getElementById(link.getAttribute("href").slice(1));
    if (target && target.getBoundingClientRect().top < 120) active = link;
  }
  links.forEach((link) => link.classList.toggle("active", link === active));
}

els.tabs.forEach((tab) => {
  tab.addEventListener("click", () => {
    const docKey = tab.dataset.doc;
    if (documents[docKey]) {
      history.replaceState(null, "", `#${docKey}`);
      loadDoc(docKey);
    }
  });
});

els.search.addEventListener("input", renderSearch);
els.results.addEventListener("click", () => document.body.classList.remove("sidebar-open"));
els.toc.addEventListener("click", () => document.body.classList.remove("sidebar-open"));
els.menu.addEventListener("click", () => {
  const open = document.body.classList.toggle("sidebar-open");
  els.menu.setAttribute("aria-expanded", String(open));
});
els.top.addEventListener("click", () => window.scrollTo({ top: 0, behavior: "smooth" }));
window.addEventListener("scroll", updateActiveToc, { passive: true });
window.addEventListener("hashchange", syncFromHash);

if (location.hash === "#ais") {
  loadDoc("ais");
} else {
  loadDoc("source");
}
