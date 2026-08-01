document.addEventListener("DOMContentLoaded", () => {
  const reportBugBtn = document.getElementById("reportBugBtn");
  const contactBtn = document.getElementById("contactBtn");
  const rateBtn = document.getElementById("rateBtn");
  const githubBtn = document.getElementById("githubBtn");

  // Replace these URLs with your actual links
  const BUG_REPORT_URL = "https://github.com/yaniskadri/gemini-unlocked/issues";
  const CONTACT_EMAIL_URL = "mailto:presencystudio@gmail.com?subject=Gemini%20UNLOCKED%20Extension";
  const STORE_REVIEW_URL = "https://chromewebstore.google.com/detail/YOUR_EXTENSION_ID/reviews";
  const GITHUB_URL = "https://github.com/yaniskadri/gemini-unlocked";

  // Safely open new tabs or mailto links in MV3
  function openTab(url) {
    chrome.tabs.create({ url });
  }

  reportBugBtn.addEventListener("click", () => openTab(BUG_REPORT_URL));
  contactBtn.addEventListener("click", (e) => {
    e.preventDefault();
    openTab(CONTACT_EMAIL_URL);
  });
  rateBtn.addEventListener("click", (e) => {
    e.preventDefault();
    openTab(STORE_REVIEW_URL);
  });
  githubBtn.addEventListener("click", (e) => {
    e.preventDefault();
    openTab(GITHUB_URL);
  });
});