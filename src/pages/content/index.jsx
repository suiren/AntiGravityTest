import React from 'react';
import { createRoot } from 'react-dom/client';
import { categorizeBookmark, listAvailableModels } from '../../utils/ai';
import '../../index.css';

// Helper to download image as Base64
const downloadImage = async (url) => {
    try {
        const response = await fetch(url);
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
const saveBookmarkMsg = (data) => new Promise((resolve, reject) => {
    chrome.runtime.sendMessage({ type: 'SAVE_BOOKMARK', data }, (response) => {
        if (chrome.runtime.lastError) return reject(chrome.runtime.lastError);
        if (response?.error) return reject(new Error(response.error));
        resolve(response);
    });
});

const checkIdMsg = (id) => new Promise((resolve, reject) => {
    chrome.runtime.sendMessage({ type: 'CHECK_ID', id }, (response) => {
        if (chrome.runtime.lastError) return resolve({ exists: false }); // Fail safe
        if (response?.error) return reject(new Error(response.error));
        resolve(response);
    });
});

const getCountMsg = () => new Promise((resolve) => {
    chrome.runtime.sendMessage({ type: 'GET_COUNT' }, (response) => {
        if (chrome.runtime.lastError) return resolve(0);
        resolve(response?.count || 0);
    });
});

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
    const isSyncingRef = React.useRef(false);

    React.useEffect(() => {
        isSyncingRef.current = isSyncing;
    }, [isSyncing]);

    React.useEffect(() => {
        const checkUrl = () => {
            setIsVisible(window.location.href.includes('/bookmarks'));
        };
        checkUrl();
        const interval = setInterval(checkUrl, 1000);

        // Initial count
        getCountMsg().then(setTotalSaved);

        return () => clearInterval(interval);
    }, []);

    const runDiagnostics = async () => {
        let log = [];

        // 1. Check specific tweets
        const s1 = Array.from(document.querySelectorAll('article[data-testid="tweet"]'));
        log.push(`S1(Tweet): ${s1.length}`);

        // 2. Check generic articles
        const s2 = Array.from(document.querySelectorAll('article'));
        log.push(`S2(Art): ${s2.length}`);

        // 3. Check cells
        const s3 = Array.from(document.querySelectorAll('div[data-testid="cellInnerDiv"]'));
        log.push(`S3(Cell): ${s3.length}`);

        // 4. ID Extraction Test (on S2 first item)
        if (s2.length > 0) {
            const el = s2[0];
            let id = null;
            const timeEl = el.querySelector('time');
            if (timeEl) {
                const p = timeEl.closest('a');
                if (p) id = p.href;
            }
            if (!id) {
                const links = el.querySelectorAll('a');
                for (const l of links) {
                    if (l.href.includes('/status/')) {
                        id = l.href;
                        break;
                    }
                }
            }
            log.push(`ID Test: ${id ? 'Found' : 'Missing'}`);
            if (id) log.push(`Ex: ${id ? id.slice(-10) : 'N/A'}`);
        } else {
            log.push('ID Test: No Arts');
        }

        // 5. Check AI Models
        const result = await chrome.storage.local.get(['geminiApiKey']);
        if (result.geminiApiKey) {
            const models = await listAvailableModels(result.geminiApiKey);
            log.push(`Models: ${models.slice(0, 50)}...`); // Truncate for display
            console.log("Available Models:", models);
        } else {
            log.push("No API Key");
        }

        setProbeResult(log.join(' | '));
    };

    const scrapeVisibleTweets = async () => {
        // Use the broad selector that worked in diagnostics
        let articles = Array.from(document.querySelectorAll('article'));
        if (articles.length === 0) {
            const cells = Array.from(document.querySelectorAll('div[data-testid="cellInnerDiv"]'));
            articles = cells.filter(c => c.querySelector('div[data-testid="tweetText"]'));
        }

        setArticleCount(articles.length);
        let newCount = 0;
        let currentScanned = 0;

        for (const article of articles) {
            // Check if we should still be running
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

                // Strategy 2: Any link with status (using absolute href)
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

                if (!id) {
                    setDebugLog('Skip: No ID');
                    continue;
                }

                // Check if already exists
                const { exists, bookmark: existingBookmark } = await checkIdMsg(id);

                // Get API Key and Model
                const result = await chrome.storage.local.get(['geminiApiKey', 'geminiModel']);
                const apiKey = result.geminiApiKey;
                const modelName = result.geminiModel || 'gemini-1.5-flash';

                if (exists) {
                    // If it exists but has no AI analysis, and we have a key, update it
                    if (!existingBookmark.ai_analysis && apiKey) {
                        setDebugLog(`Upd AI: ${id.slice(-4)}`);
                        // Fall through to scrape and update
                    } else {
                        setDebugLog(`Skip: Dup ${id.slice(-4)}`);
                        continue;
                    }
                }

                // Extract Text
                const textEl = article.querySelector('div[data-testid="tweetText"]');
                const text = textEl ? textEl.innerText : '';

                // Extract Author
                const userEl = article.querySelector('div[data-testid="User-Name"]');
                const author = userEl ? userEl.innerText.split('\n')[0] : 'Unknown';

                // Extract Images
                const imgEls = article.querySelectorAll('div[data-testid="tweetPhoto"] img');
                const media = [];
                for (const img of imgEls) {
                    const src = img.src;
                    const blob = await downloadImage(src);
                    if (blob) media.push(blob);
                }

                // AI Analysis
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
                            // Wait and retry loop
                            await new Promise(r => setTimeout(r, aiRes.waitTime));
                        } else if (aiRes.status === 'FATAL') {
                            setAiStatus(`Error: ${aiRes.error}`);
                            alert(`Sync Aborted: ${aiRes.error}`);
                            return { count: newCount, status: 'ABORT' };
                        } else if (aiRes.status === 'SKIP') {
                            setAiStatus(`Skip: ${aiRes.error}`);
                            setDebugLog(`Skip AI: ${aiRes.error}`);
                            retry = false; // Give up on this one, move to next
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

                // Update total count
                getCountMsg().then(setTotalSaved);

            } catch (e) {
                console.error('Error scraping tweet', e);
                setErrorCount(prev => prev + 1);
                setLastError(e.message);
                setDebugLog(`Err: ${e.message.slice(0, 10)}`);
            }
        }
        setAiStatus(null);
        setScannedCount(prev => prev + currentScanned);
        return { count: newCount, status: 'CONTINUE' };
    };

    const startSync = async () => {
        if (isSyncingRef.current) return; // Already syncing

        setIsSyncing(true);
        isSyncingRef.current = true;

        let totalNew = 0;
        let noNewCount = 0;

        try {
            while (isSyncingRef.current) {
                const { count: n, status } = await scrapeVisibleTweets();

                if (status === 'ABORT') {
                    setIsSyncing(false);
                    isSyncingRef.current = false;
                    break;
                }

                totalNew += n;
                setCount(prev => prev + n);

                if (n === 0) {
                    noNewCount++;
                } else {
                    noNewCount = 0;
                }

                // Stop after 50 consecutive empty scans (approx 3-4 mins of scrolling empty)
                if (noNewCount > 50) {
                    setIsSyncing(false);
                    isSyncingRef.current = false;
                    alert(`Sync complete! Added ${totalNew} new bookmarks.`);
                    break;
                }

                if (!isSyncingRef.current) break;

                // Scroll and Wait
                window.scrollBy(0, 600);
                await new Promise(r => setTimeout(r, 2000)); // Wait for load
            }
        } catch (e) {
            console.error("Sync Loop Error:", e);
            setLastError("Sync Loop Error");
            setIsSyncing(false);
        }
    };

    if (!isVisible) return null;

    return (
        <div className="bg-black text-white p-4 rounded-lg shadow-lg border border-gray-700 font-sans flex flex-col gap-2">
            <h3 className="font-bold text-lg">X Manager</h3>
            <div className="text-xs text-gray-400 flex flex-col">
                <span>Found: {articleCount} | Scanned: {scannedCount}</span>
                <span>Errors: {errorCount}</span>
                {debugLog && <span className="text-blue-400 font-mono">{debugLog}</span>}
                {probeResult && <span className="text-yellow-400 text-[10px] break-all">{probeResult}</span>}
            </div>
            {aiStatus && <div className="text-xs text-blue-300 max-w-[200px] truncate animate-pulse">{aiStatus}</div>}
            {lastError && <div className="text-xs text-red-400 max-w-[200px] truncate" title={lastError}>Err: {lastError}</div>}
            <div className="flex items-center gap-2">
                <div className="flex flex-col mr-2">
                    <span className="text-sm font-bold">New: {count}</span>
                    <span className="text-xs text-gray-400">Total: {totalSaved}</span>
                </div>
                <button
                    onClick={(e) => {
                        e.stopPropagation();
                        runDiagnostics();
                    }}
                    className="px-2 py-2 rounded font-bold cursor-pointer bg-gray-700 hover:bg-gray-600 text-xs"
                    style={{ pointerEvents: 'auto' }}
                >
                    Diagnose
                </button>
                <button
                    onClick={(e) => {
                        e.stopPropagation();
                        scrapeVisibleTweets();
                    }}
                    className="px-2 py-2 rounded font-bold cursor-pointer bg-green-700 hover:bg-green-600 text-xs"
                    style={{ pointerEvents: 'auto' }}
                >
                    Scrape Now
                </button>
                <button
                    onClick={(e) => {
                        e.stopPropagation();
                        isSyncing ? setIsSyncing(false) : startSync();
                    }}
                    className={`px-4 py-2 rounded font-bold cursor-pointer ${isSyncing ? 'bg-red-500' : 'bg-blue-500'} hover:opacity-90 transition-opacity`}
                    style={{ pointerEvents: 'auto' }}
                >
                    {isSyncing ? 'Stop' : 'Sync'}
                </button>
            </div>
        </div>
    );
};

// Inject UI
const container = document.createElement('div');
container.id = 'x-bookmark-manager-root';
Object.assign(container.style, {
    position: 'fixed',
    bottom: '20px',
    right: '20px',
    zIndex: '2147483647', // Max safe integer
    pointerEvents: 'auto',
    display: 'block'
});
document.body.appendChild(container);

const root = createRoot(container);
root.render(<ScraperUI />);
