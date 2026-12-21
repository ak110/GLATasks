/* global chrome */

chrome.runtime.onInstalled.addListener(() => {
  chrome.contextMenus.create({
    id: "saveToGLATasks",
    title: "GLATasksに保存する",
    contexts: ["page", "selection", "link"],
  });
});

chrome.contextMenus.onClicked.addListener((info, tab) => {
  if (info.menuItemId === "saveToGLATasks") {
    const title = encodeURIComponent(
      info.linkUrl ? info.selectionText || info.linkUrl : tab.title || "",
    );
    const url = encodeURIComponent(info.linkUrl || tab.url || "");
    const targetUrl = `https://glatasks.tqzh.tk/share/ingest?title=${title}&url=${url}`;

    chrome.tabs.create({
      url: targetUrl,
    });
  }
});
