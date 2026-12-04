// Scam Studio Assistant: floating chat button + chat window. The conversation lives in memory: kept while the chat is minimized, cleared on reload.
// Answers come from Gemini via POST /api/chat (key stays on the server).
(() => {
  const MAX_SEND = 24; // turns of history sent to the server
  const SUGGESTIONS = [
    "How do I generate scam awareness content?",
    "What is the Scam Database?",
    "How do I report a scam?",
    "What languages does Scam Studio support?",
    "How does scam detection work?",
  ];
  const WELCOME = "Hi! I'm the **Scam Studio Assistant**. I can help you make warning content, use the Scam Database, and understand any step or message on this website. What would you like to know?";

  const I = {
    bot: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3v2M8 9h.01M16 9h.01"/><rect x="4" y="5" width="16" height="12" rx="3"/><path d="M9 13c.8.7 1.8 1 3 1s2.2-.3 3-1M8 17v4l4-4"/></svg>',
    spark:
      '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3l1.8 4.9L19 9.7l-5.2 1.8L12 16.4l-1.8-4.9L5 9.7l5.2-1.8z"/><path d="M19 15l.7 1.8 1.8.7-1.8.7L19 20l-.7-1.8-1.8-.7 1.8-.7z"/></svg>',
    send: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12h14M13 6l6 6-6 6"/></svg>',
    min: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 9l6 6 6-6"/></svg>',
    reset: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 3v5h5"/></svg>',
    close: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>',
  };

  // ---------- state: in memory only, so every page load starts a fresh conversation ----------
  const state = { open: false, messages: [] }; // messages: {role:"user"|"model", text, error?}
  let pending = false;

  // ---------- DOM ----------
  const root = document.createElement("div");
  root.className = "asst";
  root.innerHTML = `
    <button type="button" class="asst-fab" aria-expanded="false" aria-controls="asst-panel" aria-label="Open Scam Studio Assistant">
      ${I.spark}<span class="asst-fab-label">Ask Assistant</span>
    </button>
    <section class="asst-panel" id="asst-panel" role="dialog" aria-label="Scam Studio Assistant" aria-hidden="true">
      <header class="asst-head">
        <span class="asst-logo" aria-hidden="true">${I.spark}</span>
        <div class="asst-title"><strong>Scam Studio Assistant</strong><span><i></i>AI · powered by Gemini</span></div>
        <button type="button" class="asst-ib" data-act="reset" title="New conversation" aria-label="Start a new conversation">${I.reset}</button>
        <button type="button" class="asst-ib" data-act="min" title="Minimize" aria-label="Minimize assistant">${I.min}</button>
      </header>
      <div class="asst-log" role="log" aria-live="polite" aria-relevant="additions"></div>
      <form class="asst-form">
        <label class="asst-sr" for="asst-input">Ask a question about Scam Studio</label>
        <textarea id="asst-input" rows="1" maxlength="2000" placeholder="Ask about Scam Studio..." autocomplete="off"></textarea>
        <button type="submit" class="asst-send" aria-label="Send message" disabled>${I.send}</button>
      </form>
      <p class="asst-foot">Enter to send · Shift + Enter for a new line · AI answers can be wrong. Lost money? Call <b>1930</b>.</p>
    </section>`;
  document.body.appendChild(root);
  document.body.classList.add("has-asst");

  const $ = (s) => root.querySelector(s);
  const fab = $(".asst-fab"),
    panel = $(".asst-panel"),
    log = $(".asst-log"),
    form = $(".asst-form"),
    input = $("#asst-input"),
    sendBtn = $(".asst-send");

  // ---------- tiny, safe Markdown: escape first, then **bold**, numbered and bullet lists ----------
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  const inline = (s) =>
    esc(s)
      .replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>")
      .replace(/(^|[^*])\*(?!\s)(.+?)\*(?!\*)/g, "$1<em>$2</em>");
  function md(text) {
    const out = [];
    let list = null;
    const close = () => {
      if (list) {
        out.push(`</${list}>`);
        list = null;
      }
    };
    for (const raw of String(text).replace(/\r/g, "").split("\n")) {
      const line = raw.trim();
      const ol = line.match(/^(\d+)[.)]\s+(.*)$/),
        ul = line.match(/^[-*•]\s+(.*)$/);
      if (ol) {
        if (list !== "ol") {
          close();
          out.push("<ol>");
          list = "ol";
        }
        out.push(`<li>${inline(ol[2])}</li>`);
      } else if (ul) {
        if (list !== "ul") {
          close();
          out.push("<ul>");
          list = "ul";
        }
        out.push(`<li>${inline(ul[1])}</li>`);
      } else if (!line) close();
      else {
        close();
        out.push(`<p>${inline(line.replace(/^#+\s*/, ""))}</p>`);
      }
    }
    close();
    return out.join("");
  }

  function bubble(m, animate) {
    const el = document.createElement("div");
    el.className = `asst-msg ${m.role === "user" ? "me" : "ai"}${m.error ? " err" : ""}${animate ? " in" : ""}`;
    el.innerHTML = m.role === "user" ? `<p>${esc(m.text).replace(/\n/g, "<br>")}</p>` : md(m.text);
    if (m.error) {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "asst-retry";
      b.innerHTML = `${I.reset}Try again`;
      b.onclick = () => {
        state.messages = state.messages.filter((x) => x !== m);
        render();
        ask();
      };
      el.appendChild(b);
    }
    return el;
  }

  function render() {
    log.innerHTML = "";
    log.appendChild(bubble({ role: "model", text: WELCOME }, false));
    if (!state.messages.length) {
      const sug = document.createElement("div");
      sug.className = "asst-sug";
      sug.innerHTML = `<span>Suggested questions</span>` + SUGGESTIONS.map((q) => `<button type="button">${esc(q)}</button>`).join("");
      sug.querySelectorAll("button").forEach((b) => (b.onclick = () => send(b.textContent)));
      log.appendChild(sug);
    }
    state.messages.forEach((m) => log.appendChild(bubble(m, false)));
    if (pending) log.appendChild(typing());
    scrollDown();
  }

  function typing() {
    const t = document.createElement("div");
    t.className = "asst-msg ai asst-typing in";
    t.setAttribute("aria-label", "Assistant is typing");
    t.innerHTML = "<span></span><span></span><span></span>";
    return t;
  }
  const scrollDown = () =>
    requestAnimationFrame(() => {
      log.scrollTop = log.scrollHeight;
    });

  // ---------- talking to the server ----------
  async function ask() {
    pending = true;
    updateSend();
    const t = typing();
    log.appendChild(t);
    scrollDown();
    const history = state.messages
      .filter((m) => !m.error)
      .slice(-MAX_SEND)
      .map(({ role, text }) => ({ role, text }));
    let reply;
    try {
      const res = await fetch("/api/chat", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ messages: history }) });
      const data = await res.json().catch(() => ({}));
      reply = res.ok && data.reply ? { role: "model", text: data.reply } : { role: "model", error: true, text: data.error || "The assistant couldn't answer right now. Try again in a moment." };
    } catch {
      reply = { role: "model", error: true, text: "Couldn't reach the assistant. Check your connection and try again." };
    }
    pending = false;
    t.remove();
    state.messages.push(reply);
    log.appendChild(bubble(reply, true));
    scrollDown();
    updateSend();
    if (state.open && !matchMedia("(pointer:coarse)").matches) input.focus({ preventScroll: true });
  }

  function send(text) {
    text = String(text || "").trim();
    if (!text || pending) return;
    // drop a failed answer before asking again, so it isn't sent as history
    state.messages = state.messages.filter((m) => !m.error);
    const first = !state.messages.length;
    const m = { role: "user", text: text.slice(0, 2000) };
    state.messages.push(m);
    if (first) render();
    else log.appendChild(bubble(m, true));
    input.value = "";
    autosize();
    scrollDown();
    ask();
  }

  // ---------- open / minimize ----------
  function setOpen(open, { focus = true } = {}) {
    state.open = open;
    root.classList.toggle("open", open);
    fab.setAttribute("aria-expanded", String(open));
    fab.setAttribute("aria-label", open ? "Close Scam Studio Assistant" : "Open Scam Studio Assistant");
    $(".asst-fab-label").textContent = open ? "Close" : "Ask Assistant";
    panel.setAttribute("aria-hidden", String(!open));
    panel.inert = !open;
    if (open) {
      scrollDown();
      if (focus) setTimeout(() => input.focus({ preventScroll: true }), 180);
    } else if (focus) fab.focus({ preventScroll: true });
  }

  const autosize = () => {
    input.style.height = "auto";
    input.style.height = Math.min(input.scrollHeight, 130) + "px";
    updateSend();
  };
  const updateSend = () => {
    sendBtn.disabled = pending || !input.value.trim();
  };

  fab.onclick = () => setOpen(!state.open);
  $('[data-act="min"]').onclick = () => setOpen(false);
  $('[data-act="reset"]').onclick = () => {
    if (pending) return;
    state.messages = [];
    render();
    input.focus();
  };
  form.onsubmit = (e) => {
    e.preventDefault();
    send(input.value);
  };
  input.addEventListener("input", autosize);
  input.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.shiftKey && !e.isComposing) {
      e.preventDefault();
      send(input.value);
    }
  });
  // Escape minimizes the chat wherever focus is, unless one of the page's own modal dialogs is open (Escape belongs to it).
  document.addEventListener("keydown", (e) => {
    if (e.key !== "Escape" || !state.open || document.querySelector("dialog[open]")) return;
    setOpen(false, { focus: panel.contains(document.activeElement) || document.activeElement === fab });
  });

  render();
  panel.inert = true;
})();
