# Gemini Buddy

Minimal Chrome extension scaffold.

## Load it in Chrome

1. Open chrome://extensions/
2. Enable "Developer mode"
3. Click "Load unpacked"
4. Select this folder


Ideas for name : mindreader, geminibuddy, Gemini Toolbox
https://gemini-toolbox.com/
https://www.reddit.com/r/ClaudeAI/comments/1ssh7w3/finally_even_free_users_can_track_their_claude/

https://chromewebstore.google.com/detail/claude-toolbox-chat-histo/camddjjmcemmmlndbciaodchkodhgibh?hl=en 
TODO : ensure stability across releases

BUGS : 
    - Dark mode top is transparent
    - Shows the modal for 'analysis' when thinking is empty or response interrupted ? Make sure to sanitize    function handleAnswerUpdate(payload) {
      const { responseId, answerSoFar } = payload;
    
      if (!responseId || !answerSoFar) return;
    
      const isDone = el.classList.contains("is-done");
      const isInterrupted = el.classList.contains("is-interrupted");
    
      const el = activeThoughts.get(responseId);
      if (!el) return;
      if (isDone || isInterrupted || (answerSoFar && el.classList.contains("is-thinking"))) {
        finalizeThoughtBox(el, { interrupted: Boolean(isInterrupted) });
      }
    }
    - format code (done) check for math ??
    - thinking process should show the current process title not thinking process
    - maybe dip some thoughts that are not in the titles ? 


explore further ? 
save buffer of convos to restore them (keep generator alive a few seconds)
UI : Adapt to dark mode 
feature : force thinking and other stuff as can be seen in answer
feature : thought for ... S

https://chromewebstore.google.com/detail/gemini-power-kit-your-ess/ihakfpnmefdkllhkecanagmienfnmojn
feature : chat outline 
feature : smart tab names

feature : disable citations in notebooklm 