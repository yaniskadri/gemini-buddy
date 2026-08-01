/**
 * Gemini UNLOCKED
 * Runs in the normal isolated content-script world.
 * Receives parsed thought/title/answer events via postMessage from inject.js.
 * Injects a native-feeling accordion with smart header toggling, foldable sub-steps,
 * and non-disruptive auto-focusing.
 */

function hasActualThoughts(payload) {
  if (!payload) return false;
  if (Array.isArray(payload.thoughtSteps) && payload.thoughtSteps.length > 0) {
    return true;
  }
  const rawText = safeText(
    payload.thoughtsMarkdown || payload.text || payload.content,
    ""
  ).trim();
  return rawText.length > 0;
}

// Renders inline markdown (code, bold, italic, inline math) without block tags (<p>, <pre>)
function renderInlineMarkdown(text) {
  const safe = safeText(text, "").trim();
  if (!safe) return "";

  // 1. Escape HTML characters
  let escaped = safe
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");

  // 2. Flatten newlines so the snippet stays on one continuous line
  escaped = escaped.replace(/\n+/g, " ");

  // 3. Render Inline Code (`...`)
  escaped = escaped.replace(/`([^`]+)`/g, '<code class="gt-inline-code">$1</code>');

  // 4. Render Inline Math ($...$)
  escaped = escaped.replace(/\$(.+?)\$/g, '<span class="gt-math-inline">$1</span>');

  // 5. Render Bold and Italic
  escaped = escaped
    .replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>")
    .replace(/\*(.+?)\*/g, "<em>$1</em>");

  return escaped;
}

function updateHeaderDisplay(el, textSnippet, currentStepTitle) {
  const titleEl = el.querySelector(".gemini-thoughts-title");
  const body = el.querySelector(".gemini-thoughts-body");
  if (!titleEl || !body) return;

  if (textSnippet !== undefined) {
    el.dataset.latestSnippet = textSnippet;
  }
  if (currentStepTitle !== undefined) {
    el.dataset.currentStepTitle = currentStepTitle;
  }

  const snippet = el.dataset.latestSnippet || "Thinking...";
  const stepTitle = el.dataset.currentStepTitle || snippet;
  const isExpanded = !body.classList.contains("collapsed");
  const isDone = el.classList.contains("is-done");

  if (isExpanded) {
    // Show current step title while thinking, "Hide thinking" when done
    titleEl.innerHTML = isDone ? "Hide thinking" : renderInlineMarkdown(stepTitle);
  } else if (isDone) {
    titleEl.innerHTML = "Show thinking";
  } else {
    titleEl.innerHTML = renderInlineMarkdown(snippet);
  }
}


function finalizeThoughtBox(el, { interrupted = false } = {}) {
  if (!el || !el.isConnected) return;

  const body = el.querySelector(".gemini-thoughts-body");
  const hasContent = body && body.innerHTML.trim().length > 0;

  // EDGE CASE 1 & 3: Prune empty or whitespace-only boxes on completion
  if (!hasContent) {
    el.remove();
    return;
  }

  el.classList.remove("is-thinking");
  el.classList.add("is-done");

  // EDGE CASE 2: Stop spinner and visually mark completion/interruption
  const spinner = el.querySelector(".gemini-thoughts-spinner");
  if (spinner && !spinner.classList.contains("done")) {
    spinner.classList.add("done");
    if (interrupted) {
      spinner.classList.add("interrupted");
    }
  }

  const titleEl = el.querySelector(".gemini-thoughts-title");
  if (interrupted && titleEl) {
    titleEl.textContent = "Thinking interrupted";
  } else {
    updateHeaderDisplay(el);
  }

  // Hide the floating "New thoughts" button if it was active
  const newBtn = el.querySelector(".gemini-thoughts-new-btn");
  if (newBtn) newBtn.style.display = "none";

  // Clean observers and event listeners to prevent memory leaks
  if (el._updateSticky) {
    window.removeEventListener("scroll", el._updateSticky, { capture: true });
    window.removeEventListener("resize", el._updateSticky);
    delete el._updateSticky;
  }
  
  // FIX: Do NOT delete el._scrollState here. 
  // It is still required for user interaction (expanding/collapsing) after completion.

  if (el._resizeObserver) {
    el._resizeObserver.disconnect();
    delete el._resizeObserver;
  }
}


function safeText(value, defaultValue = "") {
  if (value === null || value === undefined) {
    return defaultValue;
  }
  return String(value);
}

(function () {
  const activeThoughts = new Map();

  function renderMarkdownLite(md) {
    const safeMarkdown = safeText(md, "");
    if (!safeMarkdown.trim()) return "";

    const escaped = safeMarkdown
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;");

    return escaped
      .split(/\n{2,}/)
      .filter((p) => p.trim().length)
      .map((para) => {
        const bolded = para.replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>");
        return `<p>${bolded.replace(/\n/g, "<br>")}</p>`;
      })
      .join("");
  }

  function renderRichText(md) {
  const safeMarkdown = safeText(md, "");
  if (!safeMarkdown.trim()) return "";

  // 1. Extract and preserve fenced code blocks (```lang ... ```)
  const codeBlocks = [];
  let processedText = safeMarkdown.replace(/```(\w*)\n([\s\S]*?)```/g, (match, lang, code) => {
    const escapedCode = code
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;");
    const placeholder = `___CODE_BLOCK_${codeBlocks.length}___`;
    codeBlocks.push(
      `<pre class="gt-code-block"><div class="gt-code-lang">${safeText(lang, "code")}</div><code>${escapedCode.trim()}</code></pre>`
    );
    return placeholder;
  });

  // 2. Escape HTML tags in general text
  processedText = processedText
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");

  // 3. Render LaTeX Display ($$...$$) and Inline ($...$) Math
  processedText = processedText.replace(/\$\$(.+?)\$\$/gs, (m, equation) => {
    return `<div class="gt-math-display">${equation.trim()}</div>`;
  });
  processedText = processedText.replace(/\$(.+?)\$/g, (m, equation) => {
    return `<span class="gt-math-inline">${equation.trim()}</span>`;
  });

  // 4. Render Inline Code (`...`)
  processedText = processedText.replace(/`([^`]+)`/g, '<code class="gt-inline-code">$1</code>');

  // 5. Render Headers and Basic Formatting
  processedText = processedText
    .replace(/^### (.*$)/gim, '<h4 class="gt-md-h4">$1</h4>')
    .replace(/^## (.*$)/gim, '<h3 class="gt-md-h3">$1</h3>')
    .replace(/^# (.*$)/gim, '<h2 class="gt-md-h2">$1</h2>')
    .replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>")
    .replace(/\*(.+?)\*/g, "<em>$1</em>");

  // 6. Convert paragraphs and line breaks
  const paragraphs = processedText
    .split(/\n{2,}/)
    .filter((p) => p.trim().length)
    .map((para) => {
      if (para.startsWith("___CODE_BLOCK_") || para.startsWith("<h") || para.startsWith("<div class=\"gt-math")) {
        return para;
      }
      return `<p>${para.replace(/\n/g, "<br>")}</p>`;
    });

  let htmlResult = paragraphs.join("");

  // 7. Restore Fenced Code Blocks
  codeBlocks.forEach((blockHtml, index) => {
    htmlResult = htmlResult.replace(`___CODE_BLOCK_${index}___`, blockHtml);
  });

  return htmlResult;
}

  // Highlights and smoothly scrolls to a target element
function focusOnStep(stepEl) {
    if (!stepEl) return;
    stepEl.scrollIntoView({ behavior: "smooth", block: "nearest" });
    stepEl.classList.remove("highlight-pulse");
    // Trigger CSS reflow so the extended 3.2s animation restarts reliably
    void stepEl.offsetWidth;
    stepEl.classList.add("highlight-pulse");
  }

function makeManualSticky(container) {
  const header = container.querySelector(".gemini-thoughts-header");
  const placeholder = document.createElement("div");
  placeholder.style.display = "none";
  header.after(placeholder);

  let stuck = false;

  function update() {
    const rect = container.getBoundingClientRect();
    const headerH = header.offsetHeight || placeholder.offsetHeight;
    const shouldStick = rect.top < 0 && rect.bottom > headerH;

    if (shouldStick && !stuck) {
      placeholder.style.height = headerH + "px";
      placeholder.style.display = "block";
      document.body.appendChild(header);
      header.classList.add("js-stuck");
      header.style.position = "fixed";
      header.style.zIndex = "2147483647";
      stuck = true;
    } else if (!shouldStick && stuck) {
      placeholder.before(header);
      placeholder.style.display = "none";
      header.classList.remove("js-stuck");
      header.style.position = "";
      header.style.top = "";
      header.style.left = "";
      header.style.width = "";
      header.style.zIndex = "";
      stuck = false;
    }

    if (stuck) {
      header.style.top = "0px";
      header.style.left = rect.left + "px";
      header.style.width = rect.width + "px";
    }
  }

  window.addEventListener("scroll", update, { passive: true, capture: true });
  window.addEventListener("resize", update);
  
  // automatically catch collapses, expands, and streaming DOM growth
  const resizeObserver = new ResizeObserver(() => update());
  resizeObserver.observe(container);

  // Expose update so click handlers can call it synchronously
  container._updateSticky = update;
  update();
}

function createInlineThinkingElement() {
  const container = document.createElement("div");
  container.className = "gemini-thoughts-inline is-thinking";
  container.innerHTML = `
    <div class="gemini-thoughts-header">
      <div class="gemini-thoughts-spinner"></div>
      <div class="gemini-thoughts-title-area">
        <div class="gemini-thoughts-title">Thinking...</div>
      </div>
      <div class="gemini-thoughts-chevron">▼</div>
    </div>
    <div class="gemini-thoughts-body collapsed"></div>
    <button class="gemini-thoughts-new-btn" style="display: none;">↓ New thoughts</button>
  `;

  const header = container.querySelector(".gemini-thoughts-header");
  const body = container.querySelector(".gemini-thoughts-body");
  const chevron = container.querySelector(".gemini-thoughts-chevron");
  const newBtn = container.querySelector(".gemini-thoughts-new-btn");

  // State tracking for smart scroll
  container._scrollState = {
    isFollowing: true,
    savedScrollY: null,
    hasUnread: false
  };

  // Scroll to bottom when clicking "↓ New thoughts"
  newBtn.addEventListener("click", () => {
    
    container._scrollState.isFollowing = true;
    container._scrollState.hasUnread = false;
    newBtn.style.display = "none";
    window.scrollTo({
      top: document.documentElement.scrollHeight,
      behavior: "smooth"
    });
  });

  // Track user upward scroll to break auto-follow
  window.addEventListener("scroll", () => {
    if (body.classList.contains("collapsed")) return;
    const isNearBottom =
      window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 140;
    
    if (isNearBottom) {
      container._scrollState.isFollowing = true;
      container._scrollState.hasUnread = false;
      newBtn.style.display = "none";
    } else {
      container._scrollState.isFollowing = false;
    }
  }, { passive: true });

header.addEventListener("click", () => {
    // 1. Check if the top of the container has scrolled above the top of the viewport.
    // getBoundingClientRect().top is viewport-relative and works on ANY scroll container.
    container._scrollState = container._scrollState || {
      isFollowing: true,
      savedScrollY: null,
      hasUnread: false
    };
    const isAboveViewport = container.getBoundingClientRect().top < 0;

    const isCollapsed = body.classList.toggle("collapsed");
    chevron.style.transform = isCollapsed ? "rotate(0deg)" : "rotate(180deg)";
    updateHeaderDisplay(container);

    // 2. Immediately update sticky state so the header returns inside the container
    if (container._updateSticky) container._updateSticky();

    if (isCollapsed) {
      // Save scroll position in case they reopen later
      container._scrollState.savedScrollY = window.scrollY;
      if (newBtn) newBtn.style.display = "none";

      // CRITICAL FIX: If scrolled past the top of the thoughts, snap the 
      // container header to the top of the visible area (block: "start").
      if (isAboveViewport) {
        container.scrollIntoView({ behavior: "instant", block: "start" });
        // Run again after layout reflow to defeat native CSS Scroll Anchoring
        requestAnimationFrame(() => {
          container.scrollIntoView({ behavior: "instant", block: "start" });
        });
      }
    } else {
      // Reopening: Restore previous scroll position if saved, or auto-focus latest step
      if (container._scrollState.savedScrollY !== null) {
        window.scrollTo({
          top: container._scrollState.savedScrollY,
          behavior: "instant"
        });
      } else {
        const latestStep = body.querySelector(".is-latest") || body.lastElementChild;
        focusOnStep(latestStep);
      }

      // Re-evaluate follow state
      const isNearBottom =
        window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 140;
      container._scrollState.isFollowing = isNearBottom;
    }
  });

  return container;
}

  function findAnchorElement(payload) {
    const idsToTry = [payload.responseId, payload.responseNodeId].filter(Boolean);
    for (const id of idsToTry) {
      const el =
        document.getElementById("message-content-id-" + id) ||
        document.querySelector(`[id*="${id}"]`);
      if (el) return el;
    }
    return null;
  }

  function attachInlineThinking(payload, attempt = 0) {
    const key = payload.responseId || payload.responseNodeId;
    if (!key) return null;

    if (activeThoughts.has(key)) {
      const existingEl = activeThoughts.get(key);
      if (existingEl && existingEl.isConnected) return existingEl;
    }

    const targetEl = findAnchorElement(payload);
    if (targetEl && targetEl.parentElement) {
      const el = createInlineThinkingElement();
      targetEl.parentElement.insertBefore(el, targetEl);
      activeThoughts.set(key, el);

      makeManualSticky(el); // Requirement 4: Make the header sticky when scrolling

      return el;
    }

    if (attempt < 30) {
      setTimeout(() => attachInlineThinking(payload, attempt + 1), 150);
    }
    return null;
  }

  // Requirement 5: Creates foldable sub-step DOM elements
 function renderThoughtStepsDOM(bodyEl, steps) {
  bodyEl.innerHTML = "";
  steps.forEach((step, idx) => {
    const isLast = idx === steps.length - 1;
    const heading = safeText(step.heading, `Step ${idx + 1}`);
    const text = safeText(step.body || step.rawMarkdown, "");

    const stepEl = document.createElement("div");
    stepEl.className = "gemini-thought-step" + (isLast ? " is-latest" : "");

    stepEl.innerHTML = `
      <div class="gemini-step-header">
        <span class="gemini-step-title">${safeText(heading)}</span>
        <span class="gemini-step-chevron">▼</span>
      </div>
      <div class="gemini-step-content">${renderRichText(text)}</div>
    `;

    const stepHeader = stepEl.querySelector(".gemini-step-header");
    const stepContent = stepEl.querySelector(".gemini-step-content");
    const stepChevron = stepEl.querySelector(".gemini-step-chevron");

    stepHeader.addEventListener("click", (e) => {
      e.stopPropagation();
      const collapsed = stepContent.classList.toggle("step-collapsed");
      stepChevron.style.transform = collapsed ? "rotate(-90deg)" : "rotate(0deg)";
    });

    bodyEl.appendChild(stepEl);
  });
}

 function handleThoughtUpdate(payload) {
  if (!hasActualThoughts(payload)) return;

  const el = attachInlineThinking(payload);
  if (!el) return;

  const body = el.querySelector(".gemini-thoughts-body");
  if (!body) return;

  let latestThoughtText = "";
  let latestStepHeading = "...";
// In handleThoughtUpdate — Replace your latestThoughtText assignment with this:
if (payload.thoughtSteps && payload.thoughtSteps.length > 0) {
  const latestStep = payload.thoughtSteps[payload.thoughtSteps.length - 1];
  const latestBody = safeText(latestStep.body || latestStep.rawMarkdown, "").trim();
  
  latestStepHeading = safeText(latestStep.heading, `Step ${payload.thoughtSteps.length}`);
  // Keep backticks and formatting so renderInlineMarkdown can parse them:
  latestThoughtText = latestBody.replace(/\n+/g, " ").trim() || latestStepHeading;

  renderThoughtStepsDOM(body, payload.thoughtSteps);
} else {
  const contentToRender = safeText(
    payload.thoughtsMarkdown || payload.text || payload.content,
    ""
  );
  
  const cleanLine = contentToRender
    .split("\n")
    .filter((l) => l.trim().length)[0] || "";
  
  latestThoughtText = cleanLine;
  latestStepHeading = cleanLine || "Thinking...";
  body.innerHTML = renderRichText(contentToRender);
}


  if (!latestThoughtText) return;

  // Pass current step title to updateHeaderDisplay
  updateHeaderDisplay(el, latestThoughtText, latestStepHeading);

  if (!body.classList.contains("collapsed")) {
    el._scrollState = el._scrollState || {
      isFollowing: true,
      savedScrollY: null,
      hasUnread: false
    };
    const newBtn = el.querySelector(".gemini-thoughts-new-btn");

    if (el._scrollState.isFollowing) {
      window.scrollTo({
        top: document.documentElement.scrollHeight,
        behavior: "smooth"
      });
      if (newBtn) newBtn.style.display = "none";
    } else {
      el._scrollState.hasUnread = true;
      if (newBtn && el.classList.contains("is-thinking")) {
        newBtn.style.display = "block";
      }
    }
  }
}

  function handleAnswerUpdate(payload) {
    
    const { responseId, answerSoFar } = payload;
    
    if (!responseId || !answerSoFar) return;

    const el = activeThoughts.get(responseId);
    if (!el) return;


    const isDone = el.classList.contains("is-done");
    const isInterrupted = el.classList.contains("is-interrupted");
    if (isDone || isInterrupted || (answerSoFar && el.classList.contains("is-thinking"))) {
    finalizeThoughtBox(el, { interrupted: Boolean(isInterrupted) });
  }
  }

  window.addEventListener("message", (event) => {
  const data = event.data;
  if (!data || data.source !== "gemini-thoughts-ext") return;

  const payload = data.payload || {};

  switch (data.type) {
    case "thoughts":
      handleThoughtUpdate(payload);
      break;
    case "answer":
      handleAnswerUpdate(payload);
      break;
    case "stop":
    case "abort":
    case "error":
      // Finalize the specific response or fall back to closing all active thinking spinners
      if (payload.responseId && activeThoughts.has(payload.responseId)) {
        finalizeThoughtBox(activeThoughts.get(payload.responseId), { interrupted: true });
      } else {
        document.querySelectorAll(".gemini-thoughts-inline.is-thinking").forEach((el) => {
          finalizeThoughtBox(el, { interrupted: true });
        });
      }
      break;
  }
});


})();