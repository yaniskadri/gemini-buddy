/**
 * Runs in the page's MAIN world (see manifest.json), so it patches the
 * *real* XMLHttpRequest that Gemini's own app code uses - not an isolated
 * copy. This has to load before Gemini's app code does, hence
 * "run_at": "document_start" in the manifest.
 *
 * gemini-thought-parser.js is loaded right before this file (also MAIN
 * world) and exposes `window.GeminiStreamParser`.
 */
(function () {
  if (window.__geminiThoughtsPatched) return; // avoid double-patching on re-injection
  window.__geminiThoughtsPatched = true;

  const OriginalXHR = window.XMLHttpRequest;

  function post(type, payload) {
    window.postMessage({ source: "gemini-thoughts-ext", type, payload }, "*");
  }

  function PatchedXHR() {
    const xhr = new OriginalXHR();
    let isTarget = false;
    let parser = null;
    let lastLength = 0;
    let lastThoughtSignature = ""; // Prevents duplicate UI spam

    const originalOpen = xhr.open.bind(xhr);
    xhr.open = function (method, url, ...rest) {
      isTarget = typeof url === "string" && url.includes("StreamGenerate");
      if (isTarget) {
        lastThoughtSignature = "";
        parser = new window.GeminiStreamParser({
          onTitle: (e) => post("title", e),
          onThoughtsUpdate: (e) => {
            const currentSignature = e.thoughtSteps 
              ? e.thoughtSteps.map(s => `${s.heading}:${String(s.body || "").length}`).join("|")
              : String(e.thoughtsMarkdown || "");

            // Ignore identical repeated thought payloads
            if (currentSignature === lastThoughtSignature && currentSignature !== "") {
              return;
            }
            lastThoughtSignature = currentSignature;
            post("thoughts", e);
          },
          onAnswerUpdate: (e) => post("answer", e),
        });
        lastLength = 0;
      }
      return originalOpen(method, url, ...rest);
    };

    // readyState 3 (LOADING) fires repeatedly as XHR streams in more of the
    // body; responseText holds everything received SO FAR (not just the
    // newest bit), so we track how much we've already fed the parser and
    // only pass the new suffix each time.
    xhr.addEventListener("readystatechange", function () {
      if (!isTarget || !parser) return;
      if (xhr.readyState === 3 || xhr.readyState === 4) {
        const text = xhr.responseText || "";
        if (text.length > lastLength) {
          parser.feed(text.slice(lastLength));
          lastLength = text.length;
        }
      }
      if (xhr.readyState === 4) {
        post("done", {});
      }
    });

    return xhr;
  }

  PatchedXHR.prototype = OriginalXHR.prototype;
  window.XMLHttpRequest = PatchedXHR;
})();