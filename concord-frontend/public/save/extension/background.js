/* Save to Concord. It can only see a page at the moment you press the button
   (activeTab), and it keeps nothing. */
const CONCORD = 'https://concord-os.org';

async function save(tab, link) {
  let to = '';
  if (link) to = `${CONCORD}/lenses/research?save=1#${encodeURIComponent(JSON.stringify({ url: link }))}`;
  else if (tab?.id !== undefined) {
    try {
      await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ['collect.js'] });
      const [answer] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: (origin) => window.concordSave(origin), args: [CONCORD] });
      to = answer?.result || '';
    } catch { /* a PDF or a browser page: only its address can be read */ }
  }
  if (!to && /^https?:/.test(tab?.url || '')) to = `${CONCORD}/lenses/research?save=1#${encodeURIComponent(JSON.stringify({ url: tab.url.split('#')[0], title: tab.title }))}`;
  if (to) await chrome.tabs.create({ url: to, ...(tab?.index === undefined ? {} : { index: tab.index + 1 }) });
}

chrome.action.onClicked.addListener((tab) => save(tab));
chrome.runtime.onInstalled.addListener(() => {
  chrome.contextMenus.create({ id: 'link', title: 'Save this paper to Concord', contexts: ['link'], targetUrlPatterns: ['*://*.doi.org/*', '*://*.arxiv.org/*'] });
});
chrome.contextMenus.onClicked.addListener((info, tab) => save(tab, info.linkUrl));
