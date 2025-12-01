// Polyfill window for libraries that expect it
self.window = self;

import { saveBookmark, countBookmarks, getBookmark } from '../../utils/storage';

let migrationState = { isMigrating: false, current: 0, total: 0 };

// Restore state from storage on startup
chrome.storage.local.get(['migrationState']).then((result) => {
    if (result.migrationState) {
        migrationState = result.migrationState;
    }
});

const updateMigrationState = async (newState) => {
    migrationState = newState;
    await chrome.storage.local.set({ migrationState });
    chrome.runtime.sendMessage({ type: 'MIGRATION_PROGRESS', ...migrationState }).catch(() => { });
};

chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
    if (request.type === 'SAVE_BOOKMARK') {
        saveBookmark(request.data)
            .then(() => sendResponse({ success: true }))
            .catch((error) => sendResponse({ success: false, error: error.message }));
        return true; // Keep channel open for async response
    }

    if (request.type === 'GET_COUNT') {
        countBookmarks()
            .then((count) => sendResponse({ count }))
            .catch((error) => sendResponse({ error: error.message }));
        return true;
    }

    if (request.type === 'CHECK_ID') {
        getBookmark(request.id)
            .then((bookmark) => sendResponse({ exists: !!bookmark, bookmark }))
            .catch((error) => sendResponse({ error: error.message }));
        return true;
    }

    if (request.type === 'GET_ALL_BOOKMARKS') {
        // Dynamic import to avoid top-level await issues if any, though imports are fine
        import('../../utils/storage').then(({ getAllBookmarks }) => {
            getAllBookmarks()
                .then((bookmarks) => sendResponse({ bookmarks }))
                .catch((error) => sendResponse({ error: error.message }));
        });
        return true;
    }

    if (request.type === 'DELETE_BOOKMARK') {
        import('../../utils/storage').then(({ deleteBookmark }) => {
            deleteBookmark(request.id)
                .then(() => sendResponse({ success: true }))
                .catch((error) => sendResponse({ error: error.message }));
        });
        return true;
    }

    if (request.type === 'GET_MIGRATION_STATUS') {
        sendResponse(migrationState);
        return true;
    }

    if (request.type === 'MIGRATE_DATA') {
        if (migrationState.isMigrating) {
            sendResponse({ success: false, error: 'Already migrating' });
            return true;
        }

        (async () => {
            try {
                const { apiKey, modelName } = request;
                const { getAllBookmarks, saveBookmark } = await import('../../utils/storage');
                const { translateTags } = await import('../../utils/ai');

                const bookmarks = await getAllBookmarks();

                await updateMigrationState({ isMigrating: true, current: 0, total: bookmarks.length });

                // 1. Migrate Categories (Static Map)
                const catMap = {
                    'Technology': 'テクノロジー',
                    'Art': 'アート',
                    'News': 'ニュース',
                    'Humor': 'ユーモア',
                    'Life': '生活',
                    'Other': 'その他'
                };

                // 2. Collect unique tags
                const allTags = new Set();
                bookmarks.forEach(b => {
                    b.ai_analysis?.tags?.forEach(t => allTags.add(t));
                });

                // 3. Translate Tags (AI)
                const tagsArray = Array.from(allTags);
                const tagMap = await translateTags(tagsArray, apiKey, modelName);

                // 4. Update Bookmarks
                let updatedCount = 0;
                let processed = 0;

                for (const b of bookmarks) {
                    processed++;
                    // Update progress every 5 items or at the end
                    if (processed % 5 === 0 || processed === bookmarks.length) {
                        await updateMigrationState({ ...migrationState, current: processed });
                    }

                    if (!b.ai_analysis) continue;

                    let changed = false;
                    let newCat = b.ai_analysis.category;
                    let newTags = [...(b.ai_analysis.tags || [])];

                    // Update Category
                    if (catMap[newCat]) {
                        newCat = catMap[newCat];
                        changed = true;
                    }

                    // Update Tags
                    newTags = newTags.map(t => {
                        if (tagMap[t]) {
                            changed = true;
                            return tagMap[t];
                        }
                        return t;
                    });

                    if (changed) {
                        const updated = {
                            ...b,
                            ai_analysis: {
                                ...b.ai_analysis,
                                category: newCat,
                                tags: newTags
                            }
                        };
                        await saveBookmark(updated);
                        updatedCount++;
                    }
                }

                chrome.notifications.create({
                    type: 'basic',
                    iconUrl: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', // Transparent 1x1 pixel
                    title: '日本語化完了',
                    message: `${updatedCount} 件のブックマークを更新しました。`
                });

                await updateMigrationState({ isMigrating: false, current: 0, total: 0 });
                sendResponse({ success: true, count: updatedCount });

            } catch (e) {
                console.error("Migration failed:", e);
                chrome.notifications.create({
                    type: 'basic',
                    iconUrl: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
                    title: '日本語化失敗',
                    message: `エラー: ${e.message}`
                });
                await updateMigrationState({ isMigrating: false, current: 0, total: 0 });
                sendResponse({ success: false, error: e.message });
            }
        })();
        return true;
    }
});

console.log('Background script loaded');
