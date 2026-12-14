(() => {
  if (globalThis.bmLauncher) return;

  // Static markup. Bookmark and tab content is added only via textContent.
  const markup = `
    <main class="palette">
      <div class="search">
        <button type="button" class="mode-switch" aria-keyshortcuts="Tab">
          <span class="mode-deck" aria-hidden="true">
            <span class="mode-card" data-mode="bookmarks">
              <svg class="mode-folder" viewBox="0 0 20 20"><path d="M2 5a1.5 1.5 0 0 1 1.5-1.5H8l2 2h6.5A1.5 1.5 0 0 1 18 7v8a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 2 15Z"/></svg>
              <svg class="mode-bookmark" viewBox="0 0 20 20"><path d="M6 2.75h8A1.75 1.75 0 0 1 15.75 4.5v12a.75.75 0 0 1-1.17.62L10 14l-4.58 3.12a.75.75 0 0 1-1.17-.62v-12A1.75 1.75 0 0 1 6 2.75Z"/></svg>
            </span>
            <span class="mode-card" data-mode="tabs"><svg viewBox="0 0 20 20"><path d="M6 3h10a2 2 0 0 1 2 2v8h-1.5V5a.5.5 0 0 0-.5-.5H6zM2 8a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v.5H2zm0 2h13v5a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2z"/></svg></span>
          </span>
          <svg class="mode-chevron" viewBox="0 0 16 16" aria-hidden="true"><path d="m5 6 3-3 3 3m-6 4 3 3 3-3"/></svg>
        </button>
        <div class="query-field">
          <label class="sr-only" for="bm-query">Search bookmarks</label>
          <input id="bm-query" name="query" type="text" role="combobox" aria-autocomplete="list" aria-expanded="false" aria-controls="bm-results" autocomplete="off" spellcheck="false" autofocus>
        </div>
        <button type="button" class="dismiss" aria-label="Close BookMark Launcher"><kbd>Esc</kbd></button>
      </div>
      <section class="results">
        <div id="bm-results" role="listbox" aria-label="Search results"></div>
        <p class="empty" hidden></p>
        <p class="sr-only status" role="status"></p>
      </section>
      <div class="selection-details" id="bm-selection-details"></div>
      <nav class="folder-path" aria-label="Bookmark path" hidden></nav>
      <footer>
        <span><kbd><span aria-hidden="true">⇥</span><span class="sr-only">Tab</span></kbd> Mode</span>
        <span class="move"><kbd>↑</kbd><kbd>↓</kbd> Move</span>
        <span><kbd>↵</kbd> <span class="verb">Open</span></span>
        <span class="new-tab"><kbd class="modifier">⌘</kbd><kbd>↵</kbd> New tab</span>
        <button type="button" class="actions-trigger" hidden><kbd class="actions-key">⌘K</kbd> Actions</button>
        <div class="footer-settings">
          <button type="button" class="settings" aria-label="BookMark Launcher settings">
            <svg viewBox="0 0 20 20" aria-hidden="true"><path d="M3 5h14M3 10h14M3 15h14"/><path d="M7 3v4m6 1v4m-4 1v4"/></svg>
          </button>
          <span class="settings-tip" aria-hidden="true">Settings</span>
        </div>
      </footer>
      <p class="action-feedback" role="status" hidden></p>
      <dialog class="actions" aria-labelledby="bm-actions-title" aria-describedby="bm-action-target">
        <form>
          <h2 id="bm-actions-title" class="sr-only">Actions</h2>
          <p class="action-target sr-only" id="bm-action-target"></p>
          <div class="action-list"></div>
          <div class="action-confirm" hidden>
            <label for="bm-action-tag" hidden>Tag</label>
            <input id="bm-action-tag" type="text" autocomplete="off" spellcheck="false" hidden>
            <p class="action-error" role="alert"></p>
            <div class="action-buttons"><button type="button" class="action-back">Back</button><button type="submit" class="action-submit"></button></div>
          </div>
        </form>
      </dialog>
    </main>`;
  let session;

  function appendMatchText(element, parts) {
    parts.forEach((part, index) => {
      if (index % 2 === 0) {
        element.append(part);
      } else {
        const match = document.createElement("b");
        match.className = "query-match";
        match.textContent = part;
        element.append(match);
      }
    });
  }

  function metadataLabel({ kind, parts }) {
    const label = document.createElement("span");
    label.className = `metadata-label ${kind}`;
    label.title = kind === "tag" ? `Tag: #${parts.join("")}` : `Alias: ${parts.join("")}`;
    appendMatchText(label, parts);
    return label;
  }

  async function request(message) {
    const reply = await chrome.runtime.sendMessage(message);
    if (reply?.error) throw new Error(reply.error);
    return reply?.data;
  }

  function mount(root, initialMode, close, reveal = () => {}) {
    const container = document.createElement("div");
    container.hidden = true;
    container.innerHTML = markup;
    root.append(container);
    const panel = container.querySelector("main");
    const input = panel.querySelector("input");
    const list = panel.querySelector("[role=listbox]");
    const resultsArea = list.parentElement;
    const empty = panel.querySelector(".empty");
    const status = panel.querySelector(".status");
    const modeSwitch = panel.querySelector(".mode-switch");
    const folderBreadcrumb = panel.querySelector(".folder-path");
    const details = panel.querySelector(".selection-details");
    const settings = panel.querySelector(".settings");
    const actions = panel.querySelector(".actions");
    const actionsTrigger = panel.querySelector(".actions-trigger");
    const actionList = actions.querySelector(".action-list");
    const actionConfirm = actions.querySelector(".action-confirm");
    const actionTitle = actions.querySelector("h2");
    const actionTarget = actions.querySelector(".action-target");
    const actionTag = actions.querySelector("input");
    const actionError = actions.querySelector(".action-error");
    const actionBack = actions.querySelector(".action-back");
    const actionSubmit = actions.querySelector(".action-submit");
    const feedback = panel.querySelector(".action-feedback");
    const isMac = /Mac/i.test(navigator.platform);
    let mode;
    let folderPath = null;
    let quickQuery = "";
    let items = [];
    let renderedRows = new Map();
    let breadcrumbSignature = "";
    let selected = 0;
    let revision = 0;
    let scopeChanging = true;
    let opening = false;
    let actionItem;
    let actionType;
    let actionPending = false;
    let bookmarkDetails = {};
    const startupSettings = request({ type: "bm-settings" }).then(({ theme, size, showToolbar, ...settings }) => {
      bookmarkDetails = settings;
      panel.dataset.theme = theme;
      panel.dataset.size = size;
      panel.querySelector("footer").hidden = !showToolbar;
    }).catch(() => {});
    const favicons = new Map();
    const folderKey = isMac ? "⌥F" : "Ctrl+Shift+F";
    panel.querySelector(".modifier").textContent = isMac ? "⌘" : "Ctrl";
    settings.setAttribute("aria-keyshortcuts", isMac ? "Meta+," : "Control+,");
    actionsTrigger.querySelector("kbd").textContent = isMac ? "⌘K" : "Ctrl+K";
    actionsTrigger.setAttribute("aria-keyshortcuts", isMac ? "Meta+K" : "Control+K");

    let feedbackTimer;

    function showFeedback(message, temporary = true) {
      clearTimeout(feedbackTimer);
      feedback.textContent = message;
      feedback.hidden = !message;
      if (message && temporary) feedbackTimer = setTimeout(() => showFeedback(""), 2400);
    }

    function showActionsList() {
      actionType = undefined;
      actionTitle.textContent = "Actions";
      actionTitle.classList.add("sr-only");
      actionTarget.classList.add("sr-only");
      actionConfirm.hidden = true;
      actionList.hidden = false;
      actionList.firstElementChild.focus();
    }

    function showConfirmation(type) {
      actionType = type;
      const addTag = type === "bm-add-tag";
      actionTitle.textContent = addTag ? "Add tag" : "Delete bookmark?";
      actionTitle.classList.remove("sr-only");
      actionTarget.classList.toggle("sr-only", addTag);
      actionList.hidden = true;
      actionConfirm.hidden = false;
      actionTag.hidden = !addTag;
      actionTag.previousElementSibling.hidden = !addTag;
      actionTag.value = "";
      actionError.textContent = "";
      actionSubmit.textContent = addTag ? "Add tag" : "Delete bookmark";
      actionSubmit.classList.toggle("destructive", !addTag);
      (addTag ? actionTag : actionBack).focus();
    }

    async function copyUrl(url) {
      if (navigator.clipboard) {
        try {
          await navigator.clipboard.writeText(url);
          return;
        } catch {
          // A host page can block the Clipboard API for the overlay.
        }
      }
      // Clipboard API is unavailable in overlays on plain HTTP pages.
      const field = document.createElement("textarea");
      field.className = "sr-only";
      field.value = url;
      actions.append(field);
      field.select();
      try {
        if (!document.execCommand("copy")) throw new Error("Couldn’t copy URL.");
      } finally {
        field.remove();
      }
    }

    function positionActions() {
      const bounds = panel.getBoundingClientRect();
      const right = Math.max(0, window.innerWidth - bounds.right);
      const bottom = Math.max(0, window.innerHeight - bounds.bottom);
      actions.style.setProperty("--actions-right", `${right + 12}px`);
      actions.style.setProperty("--actions-bottom", `${bottom + 12}px`);
      actions.style.setProperty("--actions-height", `${Math.min(bounds.bottom, window.innerHeight) - Math.max(0, bounds.top) - 24}px`);
    }

    const actionsResize = new ResizeObserver(positionActions);

    function openActions() {
      const item = items[selected];
      if (actions.open || opening || !item?.url || list.getAttribute("aria-busy") === "true") return;
      actionItem = item;
      actionTarget.textContent = `${mode === "bookmarks" ? "Bookmark" : "Tab"}: ${item.title.join("")}`;
      actionList.replaceChildren();
      const addAction = (key, label, glyph, run) => {
        const button = document.createElement("button");
        button.type = "button";
        button.dataset.actionKey = key;
        button.setAttribute("aria-keyshortcuts", key.toUpperCase());
        const icon = document.createElementNS("http://www.w3.org/2000/svg", "svg");
        icon.setAttribute("viewBox", "0 0 24 24");
        icon.setAttribute("aria-hidden", "true");
        const path = document.createElementNS(icon.namespaceURI, "path");
        path.setAttribute("d", glyph);
        icon.append(path);
        const name = document.createElement("span");
        name.textContent = label;
        const hint = document.createElement("kbd");
        hint.textContent = key.toUpperCase();
        hint.setAttribute("aria-hidden", "true");
        button.append(icon, name, hint);
        button.addEventListener("click", run);
        actionList.append(button);
      };
      addAction("c", "Copy URL", "M7 16H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v2m-5 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2h-8a2 2 0 0 1-2-2v-8a2 2 0 0 1 2-2Z", async () => {
        try {
          await copyUrl(item.url);
          actions.close();
          showFeedback("URL copied");
        } catch {
          actions.close();
          showFeedback("Couldn’t copy URL.", false);
        }
      });
      if (mode === "bookmarks") {
        addAction("t", "Add tag…", "M3 3h7l10 10a2 2 0 0 1 0 3l-4 4a2 2 0 0 1-3 0L3 10Zm4 4h.01", () => showConfirmation("bm-add-tag"));
        addAction("d", "Delete bookmark…", "M3 6h18m-11 0V3h4v3m5 0-1 14H6L5 6m5 4v6m4-6v6", () => showConfirmation("bm-delete-bookmark"));
      }
      positionActions();
      actions.showModal();
      actionsResize.observe(panel);
      window.addEventListener("resize", positionActions);
      showActionsList();
    }

    actionsTrigger.addEventListener("click", openActions);
    actionBack.addEventListener("click", showActionsList);
    actions.addEventListener("cancel", (event) => { if (actionPending) event.preventDefault(); });
    actions.addEventListener("close", () => {
      actionsResize.disconnect();
      window.removeEventListener("resize", positionActions);
      input.focus({ preventScroll: true });
    });
    actions.addEventListener("keydown", (event) => {
      if (event.isComposing) return;
      if (event.key === "Escape") {
        event.preventDefault();
        if (!actionPending) actions.close();
      } else if (event.key === "Enter" && event.target === actionTag) {
        event.preventDefault();
        if (!event.repeat) actionTag.form.requestSubmit();
      } else if (!actionList.hidden && ["ArrowDown", "ArrowUp"].includes(event.key)) {
        event.preventDefault();
        const buttons = [...actionList.children];
        const index = buttons.indexOf(event.target);
        buttons[(index + (event.key === "ArrowDown" ? 1 : -1) + buttons.length) % buttons.length].focus();
      } else if (!actionList.hidden && actionList.contains(event.target) && !event.repeat
        && !event.metaKey && !event.ctrlKey && !event.altKey && !event.shiftKey) {
        const action = [...actionList.children].find((button) => button.dataset.actionKey === event.key);
        if (action) {
          event.preventDefault();
          action.click();
        }
      }
    });
    actions.querySelector("form").addEventListener("submit", async (event) => {
      event.preventDefault();
      if (!actionType || actionPending) return;
      actionPending = true;
      actionSubmit.disabled = actionBack.disabled = true;
      actionError.textContent = "";
      try {
        await request({ type: actionType, id: actionItem.id, tag: actionTag.value });
        actions.close();
        await search();
        showFeedback(actionType === "bm-add-tag" ? "Tag saved" : "Bookmark deleted");
      } catch (error) {
        actionError.textContent = error.message;
        if (!actionTag.hidden) actionTag.focus();
      } finally {
        actionPending = false;
        actionSubmit.disabled = actionBack.disabled = false;
      }
    });

    function updateListFade() {
      resultsArea.toggleAttribute("data-more-below", list.scrollHeight - list.scrollTop - list.clientHeight > 1);
    }

    function updateUrlFade(url) {
      url.toggleAttribute("data-more-right", url.scrollWidth - url.scrollLeft - url.clientWidth > 1);
    }

    const urlResize = new ResizeObserver((entries) => {
      for (const { target } of entries) updateUrlFade(target);
    });
    list.addEventListener("scroll", ({ target }) => {
      if (target.matches(".result-url-path")) updateUrlFade(target);
    }, { capture: true, passive: true });

    const listResize = new ResizeObserver(updateListFade);
    listResize.observe(list);
    list.addEventListener("scroll", () => {
      updateListFade();
      list.setAttribute("data-scrolling", "");
    }, { passive: true });
    list.addEventListener("scrollend", () => list.removeAttribute("data-scrolling"));

    function dismiss(restoreFocus) {
      clearTimeout(feedbackTimer);
      listResize.disconnect();
      urlResize.disconnect();
      actionsResize.disconnect();
      window.removeEventListener("resize", positionActions);
      close(restoreFocus);
    }

    function showMessage(message) {
      if (empty.textContent !== message) empty.textContent = message;
      empty.hidden = !message;
    }

    function select(index, scroll = false) {
      details.replaceChildren();
      actionsTrigger.hidden = !items.length || !items[(index + items.length) % items.length]?.url;
      if (!items.length) {
        input.removeAttribute("aria-activedescendant");
        return;
      }
      const previous = list.children[selected];
      previous?.setAttribute("aria-selected", "false");
      previous?.removeAttribute("aria-describedby");
      selected = (index + items.length) % items.length;
      const row = list.children[selected];
      row.setAttribute("aria-selected", "true");
      input.setAttribute("aria-activedescendant", row.id);
      if (folderPath === null && bookmarkDetails.showBookmarkTags !== false) details.append(...(items[selected].metadata ?? []).map(metadataLabel));
      if (details.childElementCount) row.setAttribute("aria-describedby", details.id);
      if (scroll) row.scrollIntoView({ block: "nearest" });
    }

    function render(results, reset = false) {
      const sameOrder = !reset && results.length === items.length && results.every((item, index) =>
        item.id === items[index].id && item.parent === items[index].parent);
      const scrollTop = list.scrollTop;
      items = results;
      const nextRows = new Map();
      let changed = !sameOrder;
      items.forEach((item) => {
        const key = item.parent ? "parent" : item.id;
        // Match markup is part of the result, even when the bookmark ID and rank are unchanged.
        const signature = JSON.stringify(item);
        const previous = reset ? undefined : renderedRows.get(key);
        if (previous?.signature === signature) {
          nextRows.set(key, previous);
          return;
        }
        changed = true;
        const row = document.createElement("div");
        row.className = "result";
        row.setAttribute("role", "option");
        row.setAttribute("aria-selected", "false");
        const icon = document.createElement(item.folder || item.parent ? "span" : "img");
        icon.className = "result-favicon";
        if (item.folder) {
          icon.className = "result-folder-icon";
          icon.setAttribute("aria-hidden", "true");
          row.setAttribute("aria-label", `${item.title.join("")}, folder`);
        } else if (item.parent) {
          icon.className = "result-parent-icon";
          icon.setAttribute("aria-hidden", "true");
          icon.textContent = "↑";
          row.setAttribute("aria-label", "Parent folder");
        } else icon.alt = "";
        const showFavicon = mode !== "bookmarks" || bookmarkDetails.showBookmarkFavicon !== false;
        if (showFavicon && item.url && /^https?:\/\//i.test(item.url)) {
          if (!favicons.has(item.url)) {
            if (favicons.size >= 100) favicons.delete(favicons.keys().next().value);
            favicons.set(item.url, request({ type: "bm-favicon", url: item.url }).catch(() => null));
          }
          void favicons.get(item.url).then((source) => {
            if (source && icon.isConnected) icon.src = source;
          });
        }
        const text = document.createElement("span");
        text.className = "result-text";
        const title = document.createElement("strong");
        appendMatchText(title, item.title);
        const detail = document.createElement("span");
        detail.className = "result-detail";
        const appendPath = (parts, kind) => {
          if (!parts?.join("")) return;
          const path = document.createElement("span");
          path.className = kind ? `result-path result-${kind}-path` : "result-path";
          path.title = parts.join("");
          if (kind && (kind !== "url" || mode === "bookmarks")) {
            const icon = document.createElementNS("http://www.w3.org/2000/svg", "svg");
            icon.setAttribute("viewBox", "0 0 20 20");
            icon.setAttribute("aria-hidden", "true");
            const outline = document.createElementNS(icon.namespaceURI, "path");
            outline.setAttribute("d", kind === "folder"
              ? "M2.5 6a1.5 1.5 0 0 1 1.5-1.5h4l2 2h6A1.5 1.5 0 0 1 17.5 8v6A1.5 1.5 0 0 1 16 15.5H4A1.5 1.5 0 0 1 2.5 14Z"
              : "m8.5 11.5 3-3m-4.8.3L5 10.5a3.2 3.2 0 1 0 4.5 4.5l1.7-1.7m-2.4-6.6L10.5 5a3.2 3.2 0 1 1 4.5 4.5l-1.7 1.7");
            icon.append(outline);
            path.append(icon);
          }
          appendMatchText(path, parts);
          detail.append(path);
          if (kind === "url") urlResize.observe(path);
        };
        if (item.urlDetail) {
          if (bookmarkDetails.showBookmarkFolder !== false) appendPath(item.folderDetail, "folder");
          if (bookmarkDetails.showBookmarkUrl) appendPath(item.urlDetail, "url");
        } else appendPath(item.detail, mode === "tabs" && item.url ? "url" : undefined);
        const labels = (item.metadata ?? [])
          .filter(({ kind, parts }) => kind === "tag" ? bookmarkDetails.showBookmarkTags !== false : parts.length > 1);
        if (labels.length) {
          const group = document.createElement("span");
          group.className = "result-labels";
          group.title = labels.map(({ parts }) => parts.join("")).join(", ");
          group.append(...labels.map(metadataLabel));
          detail.append(group);
        }
        text.append(title);
        if (detail.childElementCount) text.append(detail);
        if (showFavicon || item.folder || item.parent) row.append(icon);
        row.append(text);
        if (item.folder) {
          const arrow = document.createElement("span");
          arrow.className = "folder-arrow";
          arrow.setAttribute("aria-hidden", "true");
          arrow.textContent = "›";
          row.append(arrow);
        }
        nextRows.set(key, { signature, row });
      });
      if (!changed) return;
      const previousSelection = list.children[selected];
      previousSelection?.setAttribute("aria-selected", "false");
      previousSelection?.removeAttribute("aria-describedby");
      for (const [key, entry] of renderedRows) {
        if (nextRows.get(key) !== entry) {
          const url = entry.row.querySelector(".result-url-path");
          if (url) urlResize.unobserve(url);
          entry.row.remove();
        }
      }
      let index = 0;
      for (const { row } of nextRows.values()) {
        row.id = `bm-result-${index}`;
        row.dataset.index = index;
        if (row !== list.children[index]) list.insertBefore(row, list.children[index] ?? null);
        index++;
      }
      renderedRows = nextRows;
      list.scrollTop = sameOrder ? scrollTop : 0;
      updateListFade();
      input.setAttribute("aria-expanded", String(items.length > 0));
      select(sameOrder ? selected : items[0]?.parent && items.length > 1 ? 1 : 0);
    }

    async function search() {
      const current = ++revision;
      const query = input.value.trim();
      list.setAttribute("aria-busy", "true");
      try {
        const browsing = folderPath !== null;
        const [response] = await Promise.all([
          request(browsing ? { type: "bm-folder", path: folderPath, query } : { type: "bm-search", mode, query }),
          startupSettings,
        ]);
        if (current !== revision || !panel.isConnected) return;
        if (browsing) {
          folderPath = response.path.slice(1).map(({ id }) => id);
          renderBreadcrumb(response.path);
        }
        const results = browsing && query === ".." ? [] : browsing ? response.results : response;
        if (browsing && folderPath.length && (!query || query === "..")) {
          results.unshift({ parent: true, title: [".."], detail: ["Parent folder"] });
        }
        commitResults(results);
        const message = items.length ? "" : browsing && !response.path.length ? "Bookmarks are unavailable."
          : query ? "No matches. Try a different search." : browsing ? "This folder is empty." : `No ${mode} yet.`;
        showMessage(message);
        const announcement = message || `${items.length} results`;
        if (status.textContent !== announcement) status.textContent = announcement;
      } catch {
        await startupSettings;
        if (current !== revision || !panel.isConnected) return;
        if (scopeChanging) renderBreadcrumb([]);
        commitResults([]);
        showMessage("Couldn’t load results. Try again.");
        status.textContent = empty.textContent;
      } finally {
        if (current === revision && panel.isConnected) {
          list.setAttribute("aria-busy", "false");
          if (container.hidden) {
            container.hidden = false;
            reveal();
            updateListFade();
            input.focus({ preventScroll: true });
          }
        }
      }
    }

    function commitResults(results) {
      if (scopeChanging) {
        const browsing = folderPath !== null;
        panel.dataset.mode = mode;
        folderBreadcrumb.hidden = !browsing;
        details.hidden = browsing;
        panel.querySelector(".verb").textContent = mode === "tabs" ? "Switch" : "Open here";
        panel.querySelector(".new-tab").hidden = mode === "tabs";
        updateModeIndicator();
      }
      render(results, scopeChanging);
      scopeChanging = false;
    }

    function searchNewScope() {
      scopeChanging = true;
      input.focus({ preventScroll: true });
      void search();
    }

    function renderBreadcrumb(path) {
      const signature = JSON.stringify(path);
      if (signature === breadcrumbSignature) return;
      breadcrumbSignature = signature;
      folderBreadcrumb.replaceChildren();
      path.forEach(({ title }, index) => {
        const current = index === path.length - 1;
        const crumb = document.createElement(current ? "span" : "button");
        crumb.textContent = title;
        crumb.title = title;
        if (current) crumb.setAttribute("aria-current", "location");
        else {
          crumb.type = "button";
          crumb.addEventListener("click", () => {
            if (!scopeChanging) goToFolder(folderPath.slice(0, index));
          });
        }
        folderBreadcrumb.append(crumb);
      });
      folderBreadcrumb.scrollLeft = folderBreadcrumb.scrollWidth;
    }

    function goToFolder(path) {
      folderPath = path;
      input.value = "";
      searchNewScope();
    }

    function toggleFolders() {
      if (mode !== "bookmarks") return;
      const browsing = folderPath === null;
      if (browsing) quickQuery = input.value;
      folderPath = browsing ? undefined : null;
      input.value = browsing ? "" : quickQuery;
      panel.querySelector("label").textContent = browsing ? "Search this bookmark folder" : "Search bookmarks";
      searchNewScope();
    }

    function setMode(nextMode, clear = false) {
      if (folderPath !== null) input.value = quickQuery;
      folderPath = null;
      mode = nextMode;
      if (clear) input.value = "";
      panel.querySelector("label").textContent = mode === "tabs" ? "Search open tabs" : "Search bookmarks";
      searchNewScope();
    }

    function updateModeIndicator() {
      const browsing = folderPath !== null;
      modeSwitch.dataset.activeMode = mode;
      // Keep the outgoing bookmark icon intact while it fades into Tabs.
      if (mode === "bookmarks") modeSwitch.toggleAttribute("data-folder-icon", browsing);
      const label = browsing ? "Bookmark folders" : mode === "tabs" ? "Tabs" : "Bookmarks";
      modeSwitch.title = mode === "tabs" ? `${label} · Switch mode (Tab)`
        : `${label} · ${browsing ? "Exit" : "Browse"} folders (${folderKey})`;
      modeSwitch.setAttribute("aria-label", `${label} mode. Switch to ${mode === "tabs" ? "Bookmarks" : "Tabs"}`);
    }

    async function activate(index, modified) {
      const item = items[index];
      if (!item || opening || list.getAttribute("aria-busy") === "true") return;
      if (item.parent) {
        goToFolder(folderPath.slice(0, -1));
        return;
      }
      if (item.folder) {
        goToFolder([...folderPath, item.id]);
        return;
      }
      opening = true;
      try {
        await request({ type: "bm-activate", mode, id: item.id, newTab: modified });
        dismiss(!(mode === "bookmarks" && modified));
      } catch {
        showMessage("Couldn’t open that result. Search again to refresh.");
        status.textContent = empty.textContent;
      } finally {
        opening = false;
      }
    }

    function switchMode() {
      setMode(mode === "bookmarks" ? "tabs" : "bookmarks");
    }
    modeSwitch.addEventListener("click", switchMode);
    panel.querySelector(".dismiss").addEventListener("click", () => dismiss(true));
    async function openSettings() {
      try { await request({ type: "bm-options" }); dismiss(false); }
      catch { status.textContent = "Couldn’t open BookMark Launcher settings."; }
    }
    settings.addEventListener("click", openSettings);
    input.addEventListener("input", () => { showFeedback(""); void search(); });
    panel.addEventListener("keydown", (event) => {
      if (event.isComposing || actions.open || actions.contains(event.target)) return;
      const modified = isMac ? event.metaKey : event.ctrlKey;
      const folderShortcut = event.code === "KeyF" && !event.metaKey && (isMac
        ? event.altKey && !event.ctrlKey && !event.shiftKey
        : event.ctrlKey && event.shiftKey && !event.altKey);
      if (event.key === "Escape") {
        event.preventDefault();
        dismiss(true);
      } else if (modified && event.key === ",") {
        event.preventDefault();
        void openSettings();
      } else if (modified && !event.altKey && !event.shiftKey && event.key.toLowerCase() === "k") {
        event.preventDefault();
        if (!event.repeat) openActions();
      } else if (mode === "bookmarks" && folderShortcut) {
        event.preventDefault();
        if (!event.repeat) toggleFolders();
      } else if (event.target === input && !input.value && folderPath?.length && !modified && !event.altKey && event.key === "Backspace") {
        event.preventDefault();
        if (!event.repeat) goToFolder(folderPath.slice(0, -1));
      } else if (event.target === input && event.key === "Tab" && !event.shiftKey && !event.metaKey && !event.ctrlKey && !event.altKey) {
        event.preventDefault();
        switchMode();
      } else if (event.target === input && ["ArrowDown", "ArrowUp", "Enter"].includes(event.key)) {
        event.preventDefault();
        if (event.key === "Enter") {
          if (!modified || mode === "bookmarks") void activate(selected, modified);
        } else {
          if (!scopeChanging) select(selected + (event.key === "ArrowDown" ? 1 : -1), true);
        }
      }
    });
    list.addEventListener("mousedown", (event) => event.preventDefault());
    list.addEventListener("click", (event) => {
      const row = event.target.closest("[data-index]");
      if (row) void activate(Number(row.dataset.index), isMac ? event.metaKey : event.ctrlKey);
    });
    setMode(initialMode, true);
    return dismiss;
  }

  function open(mode, css) {
    if (session?.host.isConnected) {
      session.dismiss(true);
      return;
    }
    const previousFocus = document.activeElement;
    const host = document.createElement("div");
    const shadow = host.attachShadow({ mode: "closed" });
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(css);
    shadow.adoptedStyleSheets = [sheet];
    const dialog = document.createElement("dialog");
    dialog.setAttribute("aria-label", "BookMark Launcher");
    shadow.append(dialog);
    document.documentElement.append(host);
    const lifecycle = new AbortController();
    function close(restoreFocus) {
      if (lifecycle.signal.aborted) return;
      lifecycle.abort();
      dialog.close();
      host.remove();
      session = undefined;
      if (restoreFocus && previousFocus?.isConnected) previousFocus.focus({ preventScroll: true });
    }
    const dismiss = mount(dialog, mode, close, () => dialog.showModal());
    // A shadow root retargets keyboard events, but still lets them bubble to the page.
    // Stop them after BM's handlers run, without cancelling native input or IME behavior.
    for (const type of ["keydown", "keypress", "keyup", "beforeinput", "input", "compositionstart", "compositionupdate", "compositionend"]) {
      dialog.addEventListener(type, (event) => event.stopPropagation());
    }
    const leavePage = () => dismiss(false);
    window.addEventListener("pagehide", leavePage, { signal: lifecycle.signal });
    window.navigation?.addEventListener("currententrychange", (event) => {
      // Updating the current history entry in place doesn't leave the page.
      if (event.from.url !== window.navigation.currentEntry?.url) leavePage();
    }, { signal: lifecycle.signal });
    document.addEventListener("visibilitychange", () => {
      if (document.hidden) leavePage();
    }, { signal: lifecycle.signal });
    dialog.addEventListener("cancel", (event) => { event.preventDefault(); dismiss(true); });
    dialog.addEventListener("click", (event) => { if (event.target === dialog) dismiss(true); });
    session = { host, dismiss };
  }

  globalThis.bmLauncher = { open };
  if (location.protocol === "chrome-extension:" && location.pathname === "/launcher.html") {
    const mode = new URLSearchParams(location.search).get("mode") === "tabs" ? "tabs" : "bookmarks";
    const dismiss = mount(document.body, mode, () => window.close());
    window.addEventListener("blur", () => dismiss(false), { once: true });
    const currentTab = chrome.tabs.getCurrent();
    chrome.runtime.onMessage.addListener((message) => {
      if (message?.type === "bm-dismiss") void currentTab.then((tab) => {
        if (tab?.id === message.tabId) dismiss(false);
      });
    });
  }
})();
