/**
 * Gemini StreamGenerate incremental parser.
 *
 * Wire format (Google's classic anti-JSON-hijacking batchexecute style):
 *
 *   )]}'
 *
 *   <byteLength>
 *   [["wrb.fr", null, "<escaped JSON string>", ...]]
 *   <byteLength>
 *   [["wrb.fr", null, "<escaped JSON string>", ...]]
 *   ...
 *
 * Each envelope's 3rd element is itself a JSON-encoded string (double
 * encoded) that decodes to an array shaped like:
 *
 *   [ null, [conversationId, responseId], keyedObjOrNull, null, rcArrayOrNull, ... ]
 *
 * Two message shapes appear, interleaved, throughout a single stream:
 *
 *  A) "title" ping  -> keyedObj = { "7": [null,null,null,null,null,["<title>"]], "44": true }
 *     This is the small rotating status line ("Analyzing the Balance
 *     Puzzle") shown before/while the full thought block streams in.
 *     Cheap + arrives first, good for instant UI feedback.
 *
 *  B) "data" update  -> rcArray = [ rcRecord ], where rcRecord is a long
 *     positional array. The fields that matter:
 *       rcRecord[0]     -> response id ("rc_...")
 *       rcRecord[1]     -> [visibleAnswerTextSoFar]  (the actual reply, not the thinking)
 *       rcRecord[37]    -> thoughts container:
 *           rcRecord[37][0] -> [fullConcatenatedThoughtsMarkdown]
 *                              e.g. "**Heading**\n\nBody...\n\n\n**Heading2**\n\nBody2..."
 *                              -> easiest thing to render: just markdown-render this string.
 *           rcRecord[37][1] -> [ block, block, ... ] one per "thought step" so far, where
 *                              block[0]        = [rawMarkdownForThisStepOnly]
 *                              block[4][0][1]  = [null, 0, "<heading text>", [[boldStart,boldEnd,[...]]]]
 *                              block[4][1][1]  = [null, 0, "<body text>", [...formatting spans...]]
 *                              -> use this if you want discrete collapsible steps instead of one blob.
 *
 * IMPORTANT: these are undocumented positional indices in an internal
 * Google RPC format. They are NOT guaranteed stable across Gemini
 * releases. This module has both:
 *   - a fast strict-path extractor (uses the exact indices above)
 *   - a defensive fallback that heuristically finds the thoughts array
 *     if the strict path fails (e.g. after Google reshuffles fields)
 */


class GeminiStreamParser {
    constructor(handlers = {}) {
        this.buffer = "";
        this.strippedPrefix = false;
        this.onTitle = handlers.onTitle || (() => {});
        this.onThoughtsUpdate = handlers.onThoughtsUpdate || (() => {});
        this.onAnswerUpdate = handlers.onAnswerUpdate || (() => {});
        this.onRaw = handlers.onRaw || (() => {});
    }

    feed(textChunk) {
        this.buffer += textChunk;
        if (!this.strippedPrefix) {
            const match = this.buffer.match(/^\s*\)?\s*\]\s*\}\s*'/);
            if (!match) {
                return;
            }
            this.buffer = this.buffer.slice(match[0].length);
            this.strippedPrefix = true;
        }
        this._drainCompleteChunks();
    }
_drainCompleteChunks() {
        while (true) {
            let i = 0;
            while (i < this.buffer.length && /[\r\n \t0-9]/.test(this.buffer[i])) {
                i++;
            }
            if (i >= this.buffer.length) {
                this.buffer = "";
                return;
            }
            const bracketIdx = this.buffer.indexOf("[", i);
            if (bracketIdx === -1) {
                this.buffer = this.buffer.slice(i);
                return;
            }
            const parsed = tryParseJsonArrayAt(this.buffer, bracketIdx);
            if (!parsed) {
                // If parsing fails, do NOT throw away brackets!
                // During live network streaming, this just means we are waiting
                // for the rest of the JSON packet to arrive over the network.
                this.buffer = this.buffer.slice(bracketIdx);
                return;
            }
            const {
                value,
                endIndex
            } = parsed;
            this._handleEnvelope(value);
            this.buffer = this.buffer.slice(endIndex);
        }
    }

    _isBufferCompleteButInvalid(startIndex) {
        // If depth <= 0, all brackets in the buffer are closed/balanced yet parsing failed -> garbage/stray bracket.
        // If depth > 0, the JSON array is still open -> incomplete network chunk, so wait!
        let depth = 0;
        for (let i = startIndex; i < this.buffer.length; i++) {
            if (this.buffer[i] === "[") depth++;
            else if (this.buffer[i] === "]") depth--;
        }
        return depth <= 0;
    }
    _handleEnvelope(envelope) {
        this.onRaw(envelope);
        try {
            const wrbEntry = envelope[0];
            const innerJsonStr = wrbEntry[2];
            if (!innerJsonStr) return;
            const inner = JSON.parse(innerJsonStr);
            this._handleInner(inner);
        } catch (e) {
            // Ignore non-standard envelopes
        }
    }
_handleInner(inner) {
        const ids = inner[1] || [];
        const [
            conversationId,
            responseId
        ] = ids;
        const keyedObj = inner[2];
        if (keyedObj && keyedObj["7"]) {
            const title = keyedObj["7"][5] && keyedObj["7"][5][0];
            if (title) {
                this.onTitle({
                    conversationId,
                    responseId,
                    title
                });
            }
        }
        const rcWrapper = inner[4];
        if (Array.isArray(rcWrapper)) {
            for (const entry of rcWrapper) {
                // Handle both [rcRecord] and direct rcRecord shapes
                const rc = (Array.isArray(entry) && Array.isArray(entry[0])) ? entry[0] : entry;
                if (Array.isArray(rc)) {
                    this._handleRcRecord({
                        conversationId,
                        responseId,
                        rc
                    });
                }
            }
        }
    }
    _handleRcRecord({
        conversationId,
        responseId,
        rc
    }) {
        let thoughtsMarkdown = null;
        let thoughtSteps = null;
        let answerSoFar = null;
        try {
            answerSoFar = rc[1] && rc[1][0];
        } catch {}
        try {
            const thoughtsField = rc[37];
            if (thoughtsField) {
                thoughtsMarkdown = thoughtsField[0] && thoughtsField[0][0];
                thoughtSteps = (thoughtsField[1] || []).map(extractStep).filter(Boolean);
            }
        } catch {}
        if (thoughtsMarkdown != null || (thoughtSteps && thoughtSteps.length)) {
            this.onThoughtsUpdate({
                conversationId,
                responseId,
                responseNodeId: rc[0],
                thoughtsMarkdown,
                thoughtSteps
            });
        }
        if (answerSoFar) {
            this.onAnswerUpdate({
                conversationId,
                responseId,
                responseNodeId: rc[0],
                answerSoFar
            });
        }
    }
}

function extractStep(block) {
  try {
    const rawMarkdown = (block[0] && block[0][0]) || null;
    let heading = null;
    let body = null;

    // 1. Try strict Protobuf indexing first
    try {
      const detail = block[4];
      if (detail && Array.isArray(detail)) {
        heading =
          detail[0]?.[1]?.[2] || detail[0]?.[0]?.[1]?.[2] || null;
        body =
          detail[1]?.[1]?.[2] || detail[1]?.[0]?.[1]?.[2] || null;
      }
    } catch {}

    // 2. Intelligent Markdown Fallback (without whitespace regex traps)
    if ((!heading || !body) && rawMarkdown) {
      const trimmed = rawMarkdown.trim();
      const boldMatch = trimmed.match(/^\*\*([^\*]+)\*\*\s*([\s\S]*)$/);
      const headerMatch = trimmed.match(/^#+\s*([^\n]+)\n+([\s\S]*)$/);

      if (boldMatch) {
        heading = heading || boldMatch[1].trim();
        body = body || boldMatch[2].trim();
      } else if (headerMatch) {
        heading = heading || headerMatch[1].trim();
        body = body || headerMatch[2].trim();
      } else if (!heading && !body) {
        const lines = trimmed.split(/\n+/);
        heading = lines[0]?.replace(/^\*\*|\*\*$/g, "").trim() || "Thought Step";
        body = lines.slice(1).join(" ").trim() || trimmed;
      }
    }

    return {
      heading: heading || "Untitled Step",
      body: body || rawMarkdown || "No content",
      rawMarkdown: rawMarkdown || null
    };
  } catch {
    return null;
  }
}

function tryParseJsonArrayAt(text, startIndex) {
    let depth = 0;
    let inString = false;
    let escapeNext = false;
    let started = false;

    for (let i = startIndex; i < text.length; i++) {
        const ch = text[i];
        if (inString) {
            if (escapeNext) {
                escapeNext = false;
            } else if (ch === "\\") {
                escapeNext = true;
            } else if (ch === '"') {
                inString = false;
            }
            continue;
        }
        if (ch === '"') {
            inString = true;
            continue;
        }
        if (ch === "[") {
            depth++;
            started = true;
        } else if (ch === "]") {
            depth--;
            if (started && depth === 0) {
                const slice = text.slice(startIndex, i + 1);
                try {
                    return {
                        value: JSON.parse(slice),
                        endIndex: i + 1
                    };
                } catch {
                    // Safe catch: If a network chunk splits an unescaped string,
                    // return null so _drainCompleteChunks waits for more bytes.
                    return null;
                }
            }
        }
    }
    return null;
}

// Safe export wrapper for both Node.js test runners and Chrome Browser environment
if (typeof module !== "undefined" && module.exports) {
  module.exports = { GeminiStreamParser };
}
if (typeof window !== "undefined") {
  window.GeminiStreamParser = GeminiStreamParser;
}