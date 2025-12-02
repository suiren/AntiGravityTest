import React from 'react';
import { createRoot } from 'react-dom/client';
import { categorizeBookmark, listAvailableModels } from '../../utils/ai';
import '../../index.css';

// Helper to download image as Base64
const downloadImage = async (url) => {
    try {
        const controller = new AbortController();
        const timeoutId = setTimeout(() => controller.abort(), 5000); // 5s timeout
        const response = await fetch(url, { signal: controller.signal });
        clearTimeout(timeoutId);
        const blob = await response.blob();
        return new Promise((resolve) => {
            const reader = new FileReader();
            reader.onloadend = () => resolve(reader.result);
            reader.onerror = () => resolve(null);
            reader.readAsDataURL(blob);
        });
    } catch (e) {
        console.error('Failed to download image', url, e);
        return null;
    }
};

// Messaging Helpers
const saveBookmarkMsg = (bookmark) => chrome.runtime.sendMessage({ action: "SAVE_BOOKMARK", bookmark });
const checkIdMsg = (id) => chrome.runtime.sendMessage({ action: "CHECK_ID", id });
const getCountMsg = () => chrome.runtime.sendMessage({ action: "GET_COUNT" });

const ScraperUI = () => {
    const [isSyncing, setIsSyncing] = React.useState(false);
    const [count, setCount] = React.useState(0);
    const [scannedCount, setScannedCount] = React.useState(0);
    const [errorCount, setErrorCount] = React.useState(0);
    const [lastError, setLastError] = React.useState(null);
    const [articleCount, setArticleCount] = React.useState(0);
    const [probeResult, setProbeResult] = React.useState(null);
    const [isVisible, setIsVisible] = React.useState(false);
    const [debugLog, setDebugLog] = React.useState('');
    const [totalSaved, setTotalSaved] = React.useState(0);
    const [aiStatus, setAiStatus] = React.useState(null);
    const [processingId, setProcessingId] = React.useState(null);
    const isSyncingRef = React.useRef(false);

    React.useEffect(() => {
        const checkVisibility = () => {
            const isBookmarks = window.location.href.includes('/bookmarks');
            setIsVisible(isBookmarks);
            if (isBookmarks) {
                getCountMsg().then(setTotalSaved);
            }
        };

        checkVisibility();

        // Listen for URL changes (SPA navigation)
        const observer = new MutationObserver(() => {
            checkVisibility();
        });
        observer.observe(document.body, { childList: true, subtree: true });

        // Also listen for popstate
        window.addEventListener('popstate', checkVisibility);

        // Message listener
        const messageListener = (request, sender, sendResponse) => {
            if (request.action === "PING") {
                sendResponse({ status: "OK" });
            } else if (request.action === "GET_COUNT") {
                sendResponse({ count: totalSaved });
            }
        };
        chrome.runtime.onMessage.addListener(messageListener);

        return () => {
            observer.disconnect();
            window.removeEventListener('popstate', checkVisibility);
            chrome.runtime.onMessage.removeListener(messageListener);
        };
    }, []);

    const scrapeVisibleTweets = async () => {
        let articles = Array.from(document.querySelectorAll('article'));
        if (articles.length === 0) {
            const cells = Array.from(document.querySelectorAll('div[data-testid="cellInnerDiv"]'));
            articles = cells.filter(c => c.querySelector('div[data-testid="tweetText"]'));
        }

        setArticleCount(articles.length);
        let newCount = 0;
        let currentScanned = 0;

        for (const article of articles) {
            if (!isSyncingRef.current) break;

            currentScanned++;
            try {
                let id = null;
                let timestamp = new Date().toISOString();

                // Strategy 1: Time element
                const timeEl = article.querySelector('time');
                if (timeEl) {
                    timestamp = timeEl.getAttribute('datetime');
                    const timeParent = timeEl.closest('a');
                    if (timeParent && timeParent.href.includes('/status/')) {
                        const match = timeParent.href.match(/\/status\/(\d+)/);
                        if (match) id = match[1];
                    }
                }

                // Strategy 2: Any link with status
                if (!id) {
                    const links = article.querySelectorAll('a');
                    for (const link of links) {
                        if (link.href.includes('/status/')) {
                            const match = link.href.match(/\/status\/(\d+)/);
                            if (match) {
                                id = match[1];
                                break;
                            }
                        }
                    }
                }

                if (!id) continue;

                setProcessingId(id.slice(-4));

                let checkResult;
                try {
                    checkResult = await checkIdMsg(id);
                } catch (e) {
                    console.error('Check ID failed', e);
                }

                if (!checkResult) {
                    setDebugLog(`Err: Check ID failed ${id.slice(-4)}`);
                    continue; // Skip if we can't check existence
                }

                const { exists, bookmark: existingBookmark } = checkResult;
                const result = await chrome.storage.local.get(['geminiApiKey', 'geminiModel']);
                const apiKey = result.geminiApiKey;
                const modelName = result.geminiModel || 'gemini-1.5-flash';

                if (exists) {
                    if (!existingBookmark.ai_analysis && apiKey) {
                        setDebugLog(`Upd AI: ${id.slice(-4)}`);
                    } else {
                        continue;
                    }
                }

                const textEl = article.querySelector('div[data-testid="tweetText"]');
                const text = textEl ? textEl.innerText : '';

                const userEl = article.querySelector('div[data-testid="User-Name"]');
                const author = userEl ? userEl.innerText.split('\n')[0] : 'Unknown';

                const imgEls = article.querySelectorAll('div[data-testid="tweetPhoto"] img');
                const media = [];
                for (const img of imgEls) {
                    const src = img.src;
                    const blob = await downloadImage(src);
                    if (blob) media.push(blob);
                }

                let aiData = existingBookmark?.ai_analysis || null;
                if (apiKey && text && !aiData) {
                    let retry = true;
                    while (retry && isSyncingRef.current) {
                        setAiStatus(`Analyzing ${id.slice(-4)}...`);
                        const aiRes = await categorizeBookmark(text, apiKey, modelName, (status) => {
                            setAiStatus(status);
                        });

                        if (aiRes.status === 'SUCCESS') {
                            aiData = aiRes.data;
                            retry = false;
                        } else if (aiRes.status === 'RATE_LIMIT') {
                            const waitSec = Math.round(aiRes.waitTime / 1000);
                            setAiStatus(`Rate Limit: Waiting ${waitSec}s...`);
                            console.warn(aiRes.error);
                            await new Promise(r => setTimeout(r, aiRes.waitTime));
                        } else if (aiRes.status === 'FATAL') {
                            setAiStatus(`Error: ${aiRes.error}`);
                            alert(`Sync Aborted: ${aiRes.error}`);
                            return { count: newCount, scanned: currentScanned, status: 'ABORT' };
                        } else if (aiRes.status === 'SKIP') {
                            setAiStatus(`Skip: ${aiRes.error}`);
                            setDebugLog(`Skip AI: ${aiRes.error}`);
                            retry = false;
                        }
                    }
                    setAiStatus(null);
                }

                const bookmark = {
                    id,
                    text,
                    author,
                    timestamp: existingBookmark?.timestamp || timestamp,
                    media: media.length > 0 ? media : (existingBookmark?.media || []),
                    ai_analysis: aiData,
                    scrapedAt: new Date().toISOString()
                };

                await saveBookmarkMsg(bookmark);
                if (exists) {
                    setDebugLog(`Updated: ${id.slice(-4)}`);
                } else {
                    setDebugLog(`Saved: ${id.slice(-4)}`);
                    newCount++;
                }

                getCountMsg().then(setTotalSaved);

            } catch (e) {
                console.error('Error scraping tweet', e);
                setErrorCount(prev => prev + 1);
                setLastError(e.message);
                setDebugLog(`Err: ${e.message.slice(0, 10)}`);
            }
        }
        setProcessingId(null);
        setAiStatus(null);
        setScannedCount(prev => prev + currentScanned);
        return { count: newCount, scanned: currentScanned, status: 'CONTINUE' };
    };

    const runDiagnostics = async () => {
        setDebugLog('Running diagnostics...');
        try {
            const { count } = await chrome.storage.local.get('bookmarks');
            const articles = document.querySelectorAll('article');
            const apiKey = (await chrome.storage.local.get('geminiApiKey')).geminiApiKey;

            setProbeResult(
                `Storage: ${count || 0} items\n` +
                `DOM: ${articles.length} articles\n` +
                `API Key: ${apiKey ? 'Present' : 'Missing'}\n` +
                `URL: ${window.location.href}`
            );
            setDebugLog('Diagnostics complete');
        } catch (e) {
            setLastError(e.message);
        }
    };

    const startSync = async () => {
        if (isSyncingRef.current) return;
        setIsSyncing(true);
        isSyncingRef.current = true;
        setDebugLog('Sync started...');

        let emptyScanCount = 0;
        let duplicateScanCount = 0;

        while (isSyncingRef.current) {
            const { count: newCount, scanned, status } = await scrapeVisibleTweets();

            if (status === 'ABORT') {
                setIsSyncing(false);
                isSyncingRef.current = false;
                break;
            }

            if (scanned === 0) {
                emptyScanCount++;
                setDebugLog(`Scanning... (${emptyScanCount}/50)`);
                if (emptyScanCount > 50) {
                    setDebugLog('Done: No more tweets found');
                    setIsSyncing(false);
                    isSyncingRef.current = false;
                    break;
                }
            } else {
                emptyScanCount = 0;
            }

            if (newCount === 0 && scanned > 0) {
                duplicateScanCount++;
                setDebugLog(`Skipping duplicates... (${duplicateScanCount}/200)`);
                if (duplicateScanCount > 200) {
                    setDebugLog('Done: Too many duplicates');
                    setIsSyncing(false);
                    isSyncingRef.current = false;
                    break;
                }
            } else if (newCount > 0) {
                duplicateScanCount = 0;
            }

            window.scrollBy(0, 1500);
            await new Promise(r => setTimeout(r, 1000));
        }
        setIsSyncing(false);
        isSyncingRef.current = false;
    };

    if (!isVisible) {
        return (
            <div className="bg-gray-900 text-white p-2 rounded text-xs fixed bottom-20 right-5 z-[999999] opacity-75 hover:opacity-100">
                <div className="font-bold text-yellow-400">X Manager (Standby)</div>
                <div>Not on Bookmarks Page</div>
                <div className="text-[10px] text-gray-400 max-w-[150px] truncate">{window.location.href}</div>
                <button onClick={runDiagnostics} className="mt-1 bg-gray-700 px-2 py-1 rounded text-[10px]">Check System</button>
            </div>
        );
    }

    return (
        <div className="bg-black text-white p-4 rounded-lg shadow-lg border border-gray-700 font-sans flex flex-col gap-2">
            <h3 className="font-bold text-lg">X Manager</h3>
            <div className="text-xs text-gray-400 flex flex-col">
                <span>Found: {articleCount} | Scanned: {scannedCount}</span>
                <span>Errors: {errorCount}</span>
                {processingId && <span className="text-green-400 animate-pulse">Processing: {processingId}</span>}
                {debugLog && <span className="text-blue-400 font-mono">{debugLog}</span>}
                {probeResult && <pre className="text-yellow-400 text-[10px] whitespace-pre-wrap bg-gray-900 p-1 rounded mt-1">{probeResult}</pre>}
                <span className="text-[10px] text-gray-600">URL: {window.location.href}</span>
            </div>
            {aiStatus && <div className="text-xs text-blue-300 max-w-[200px] truncate animate-pulse">{aiStatus}</div>}
            {lastError && <div className="text-xs text-red-400 max-w-[200px] truncate" title={lastError}>Err: {lastError}</div>}
            <div className="flex items-center gap-2">
                <div className="flex flex-col mr-2">
                    <span className="text-sm font-bold">New: {count}</span>
                    <span className="text-xs text-gray-400">Total: {totalSaved}</span>
                </div>
                <button
                    onClick={(e) => { e.stopPropagation(); runDiagnostics(); }}
                    className="px-2 py-2 rounded font-bold cursor-pointer bg-gray-700 hover:bg-gray-600 text-xs"
                    style={{ pointerEvents: 'auto' }}
                >
                    Diagnose
                </button>
                <button
                    onClick={(e) => { e.stopPropagation(); scrapeVisibleTweets(); }}
                    className="px-2 py-2 rounded font-bold cursor-pointer bg-green-700 hover:bg-green-600 text-xs"
                    style={{ pointerEvents: 'auto' }}
                >
                    Scrape Now
                </button>
                <button
                    onClick={(e) => { e.stopPropagation(); isSyncing ? setIsSyncing(false) : startSync(); }}
                    className={`px-4 py-2 rounded font-bold cursor-pointer ${isSyncing ? 'bg-red-500' : 'bg-blue-500'} hover:opacity-90 transition-opacity`}
                    style={{ pointerEvents: 'auto' }}
                >
                    {isSyncing ? 'Stop' : 'Sync'}
                </button>
            </div>
        </div>
    );
};

const mount = () => {
    const id = 'x-bookmark-manager-root';
    if (document.getElementById(id)) return;

    const container = document.createElement('div');
    container.id = id;
    Object.assign(container.style, {
        position: 'fixed',
        bottom: '120px',
        right: '20px',
        width: '300px',
        height: 'auto',
        zIndex: '2147483647',
        pointerEvents: 'auto',
        display: 'block',
        backgroundColor: 'transparent',
    });

    container.innerHTML = '<div style="font-size:12px;font-family:sans-serif;color:white;background:black;padding:5px;">X Manager: Initializing...</div>';

    try {
        const target = document.body || document.documentElement;
        if (target) {
            target.appendChild(container);
            const root = createRoot(container);
            root.render(<ScraperUI />);
            console.log('X Manager mounted successfully');
        } else {
            console.error('No target to mount X Manager');
        }
    } catch (e) {
        console.error('X Manager mount failed:', e);
        container.innerHTML = `<div style="color:red">Error: ${e.message}</div>`;
    }
};

if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', mount);
} else {
    mount();
}

setInterval(mount, 1000);
