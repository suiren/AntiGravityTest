import React, { useState, useEffect } from 'react';
import { AnimatePresence } from 'framer-motion';
import BookmarkCard from './components/BookmarkCard';
import { Search, Settings, RefreshCw, Filter, Bookmark, RotateCcw } from 'lucide-react';
import { listAvailableModels, translateTags } from './utils/ai';

// Messaging Helpers
const getAllBookmarksMsg = () => new Promise((resolve, reject) => {
  chrome.runtime.sendMessage({ type: 'GET_ALL_BOOKMARKS' }, (response) => {
    if (chrome.runtime.lastError) return reject(chrome.runtime.lastError);
    if (response?.error) return reject(new Error(response.error));
    resolve(response?.bookmarks || []);
  });
});

const deleteBookmarkMsg = (id) => new Promise((resolve, reject) => {
  chrome.runtime.sendMessage({ type: 'DELETE_BOOKMARK', id }, (response) => {
    if (chrome.runtime.lastError) return reject(chrome.runtime.lastError);
    if (response?.error) return reject(new Error(response.error));
    resolve(response);
  });
});

const saveBookmarkMsg = (data) => new Promise((resolve, reject) => {
  chrome.runtime.sendMessage({ type: 'SAVE_BOOKMARK', data }, (response) => {
    if (chrome.runtime.lastError) return reject(chrome.runtime.lastError);
    if (response?.error) return reject(new Error(response.error));
    resolve(response);
  });
});

function App() {
  const [bookmarks, setBookmarks] = useState([]);
  const [filteredBookmarks, setFilteredBookmarks] = useState([]);
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedCategory, setSelectedCategory] = useState('All');
  const [categories, setCategories] = useState(['All']);
  const [showSettings, setShowSettings] = useState(false);
  const [apiKey, setApiKey] = useState('');
  const [selectedModel, setSelectedModel] = useState('gemini-1.5-flash');
  const [availableModels, setAvailableModels] = useState(['gemini-1.5-flash']);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [sortOrder, setSortOrder] = useState('newest'); // newest, oldest, scraped_newest, scraped_oldest
  const [isMigrating, setIsMigrating] = useState(false);
  const [migrationProgress, setMigrationProgress] = useState({ current: 0, total: 0 });

  useEffect(() => {
    loadBookmarks();
    loadSettings();

    // Check initial migration status
    chrome.runtime.sendMessage({ type: 'GET_MIGRATION_STATUS' }, (response) => {
      if (response && response.isMigrating) {
        setIsMigrating(true);
        setMigrationProgress({
          current: response.current,
          total: response.total,
          statusText: response.statusText
        });
      }
    });

    // Listen for progress updates
    const listener = (message) => {
      if (message.type === 'MIGRATION_PROGRESS') {
        setIsMigrating(message.isMigrating);
        setMigrationProgress({
          current: message.current,
          total: message.total,
          statusText: message.statusText
        });
        if (!message.isMigrating && message.total > 0 && message.current === 0) {
          // Finished
          loadBookmarks();
        }
      }
    };
    chrome.runtime.onMessage.addListener(listener);
    return () => chrome.runtime.onMessage.removeListener(listener);
  }, []);

  useEffect(() => {
    if (apiKey) {
      fetchModels();
    }
  }, [apiKey]);

  useEffect(() => {
    filterBookmarks();
  }, [bookmarks, searchQuery, selectedCategory, sortOrder]);

  const loadBookmarks = async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await getAllBookmarksMsg();
      console.log('Loaded bookmarks:', data);
      setBookmarks(data);

      // Extract unique categories
      const cats = new Set(['All']);
      data.forEach(b => {
        if (b.ai_analysis?.category) cats.add(b.ai_analysis.category);
      });
      setCategories(Array.from(cats));
    } catch (err) {
      console.error('Failed to load bookmarks:', err);
      setError(err.message || 'Failed to load bookmarks');
    } finally {
      setLoading(false);
    }
  };

  const loadSettings = async () => {
    const result = await chrome.storage.local.get(['geminiApiKey', 'geminiModel']);
    if (result.geminiApiKey) setApiKey(result.geminiApiKey);
    if (result.geminiModel) setSelectedModel(result.geminiModel);
  };

  const fetchModels = async () => {
    try {
      const modelsStr = await listAvailableModels(apiKey);
      if (modelsStr && !modelsStr.includes('Error')) {
        const models = modelsStr.split(', ').filter(m => m);
        setAvailableModels(models);
      }
    } catch (e) {
      console.error("Failed to fetch models", e);
    }
  };

  const saveSettings = async () => {
    await chrome.storage.local.set({
      geminiApiKey: apiKey,
      geminiModel: selectedModel
    });
    setShowSettings(false);
    alert('設定を保存しました！');
  };

  const handleDelete = async (id) => {
    if (confirm('Are you sure you want to delete this bookmark?')) {
      try {
        await deleteBookmarkMsg(id);
        loadBookmarks();
      } catch (err) {
        alert('Failed to delete: ' + err.message);
      }
    }
  };

  const handleUpdateBookmark = async (id, updatedBookmark) => {
    try {
      await saveBookmarkMsg(updatedBookmark);
      loadBookmarks();
    } catch (err) {
      alert('Failed to update bookmark: ' + err.message);
    }
  };

  const handleReset = () => {
    setSearchQuery('');
    setSelectedCategory('All');
    setSortOrder('newest');
  };

  const [showMigrationConfirm, setShowMigrationConfirm] = useState(false);

  const handleMigrate = () => {
    setShowMigrationConfirm(true);
  };

  const confirmMigrate = () => {
    setShowMigrationConfirm(false);
    // Send message to background script
    chrome.runtime.sendMessage({
      type: 'MIGRATE_DATA',
      apiKey,
      modelName: selectedModel
    }, (response) => {
      if (chrome.runtime.lastError) {
        alert('エラー: ' + chrome.runtime.lastError.message);
      }
    });
  };

  const filterBookmarks = () => {
    let filtered = [...bookmarks];

    if (searchQuery) {
      const q = searchQuery.toLowerCase();
      filtered = filtered.filter(b =>
        b.text.toLowerCase().includes(q) ||
        b.author.toLowerCase().includes(q) ||
        b.ai_analysis?.tags?.some(t => t.toLowerCase().includes(q))
      );
    }

    if (selectedCategory !== 'All') {
      filtered = filtered.filter(b => b.ai_analysis?.category === selectedCategory);
    }

    // Sort
    filtered.sort((a, b) => {
      const dateA = new Date(a.timestamp);
      const dateB = new Date(b.timestamp);

      // Fallback to timestamp if scrapedAt is missing (for older items)
      const savedA = a.scrapedAt ? new Date(a.scrapedAt) : dateA;
      const savedB = b.scrapedAt ? new Date(b.scrapedAt) : dateB;

      if (sortOrder === 'newest') return dateB - dateA;
      if (sortOrder === 'oldest') return dateA - dateB;
      if (sortOrder === 'saved_newest') return savedB - savedA;
      if (sortOrder === 'saved_oldest') return savedA - savedB;
      return 0;
    });

    setFilteredBookmarks(filtered);
  };

  if (error) {
    return (
      <div className="min-h-screen bg-gray-950 text-white flex items-center justify-center p-4">
        <div className="bg-red-900/20 border border-red-500/50 p-6 rounded-lg max-w-md text-center">
          <h2 className="text-xl font-bold text-red-400 mb-2">Error Loading Bookmarks</h2>
          <p className="text-gray-300 mb-4">{error}</p>
          <button
            onClick={loadBookmarks}
            className="px-4 py-2 bg-red-600 hover:bg-red-500 rounded font-bold"
          >
            Retry
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-gray-950 text-white p-6">
      <div className="max-w-6xl mx-auto">
        {/* Header */}
        <header className="flex justify-between items-center mb-8">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 bg-blue-600 rounded-lg flex items-center justify-center shadow-lg shadow-blue-900/20">
              <span className="text-xl font-bold">A</span>
            </div>
            <h1 className="text-2xl font-bold bg-clip-text text-transparent bg-gradient-to-r from-blue-400 to-purple-400">
              AntiGravity
            </h1>
          </div>
          <div className="flex items-center gap-4">
            <div className="text-sm text-gray-400">
              {bookmarks.length} bookmarks
            </div>
            <button
              onClick={() => setShowSettings(true)}
              className="p-2 hover:bg-gray-800 rounded-full transition-colors"
            >
              <Settings size={20} />
            </button>
          </div>
        </header>

        {/* Controls */}
        <div className="grid grid-cols-1 md:grid-cols-12 gap-4 mb-8">
          <div className="md:col-span-5 relative">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-500" size={18} />
            <input
              type="text"
              placeholder="Search bookmarks..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="w-full bg-gray-900 border border-gray-800 rounded-lg pl-10 pr-4 py-3 focus:outline-none focus:border-blue-500 focus:ring-1 focus:ring-blue-500 transition-all"
            />
          </div>

          <div className="md:col-span-3">
            <div className="relative">
              <Filter className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-500" size={18} />
              <select
                value={selectedCategory}
                onChange={(e) => setSelectedCategory(e.target.value)}
                className="w-full bg-gray-900 border border-gray-800 rounded-lg pl-10 pr-4 py-3 appearance-none focus:outline-none focus:border-blue-500 focus:ring-1 focus:ring-blue-500 cursor-pointer"
              >
                {categories.map(cat => (
                  <option key={cat} value={cat}>{cat}</option>
                ))}
              </select>
            </div>
          </div>

          <div className="md:col-span-2">
            <select
              value={sortOrder}
              onChange={(e) => setSortOrder(e.target.value)}
              className="w-full bg-gray-900 border border-gray-800 rounded-lg px-4 py-3 appearance-none focus:outline-none focus:border-blue-500 focus:ring-1 focus:ring-blue-500 cursor-pointer"
            >
              <option value="newest">Tweet Date (Newest)</option>
              <option value="oldest">Tweet Date (Oldest)</option>
              <option value="saved_newest">Saved Date (Newest)</option>
              <option value="saved_oldest">Saved Date (Oldest)</option>
            </select>
          </div>

          <div className="md:col-span-2">
            <button
              onClick={handleReset}
              className="w-full h-full bg-gray-800 hover:bg-gray-700 text-gray-300 rounded-lg font-medium transition-colors flex items-center justify-center gap-2"
            >
              <RotateCcw size={16} /> Reset
            </button>
          </div>
        </div>

        {/* Grid */}
        {loading ? (
          <div className="flex justify-center py-20">
            <div className="animate-spin rounded-full h-12 w-12 border-t-2 border-b-2 border-blue-500"></div>
          </div>
        ) : filteredBookmarks.length === 0 ? (
          <div className="text-center py-20 text-gray-500">
            <p className="text-xl mb-2">No bookmarks found</p>
            <p className="text-sm">Go to X Bookmarks page and click "Sync" to get started.</p>
            <p className="text-xs mt-4 text-gray-600">Debug: Loaded {bookmarks.length} items</p>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
            <AnimatePresence>
              {filteredBookmarks.map(bookmark => (
                <BookmarkCard
                  key={bookmark.id}
                  bookmark={bookmark}
                  onDelete={handleDelete}
                  onUpdate={handleUpdateBookmark}
                  onTagClick={(tag) => setSearchQuery(tag)}
                  onCategoryClick={(cat) => setSelectedCategory(cat)}
                />
              ))}
            </AnimatePresence>
          </div>
        )}

        {/* Settings Modal */}
        {showSettings && (
          <div className="fixed inset-0 bg-black/80 backdrop-blur-sm flex items-center justify-center z-50 p-4">
            <div className="bg-gray-900 border border-gray-800 rounded-xl p-6 max-w-md w-full shadow-2xl">
              <h2 className="text-xl font-bold mb-4">設定</h2>

              <div className="space-y-4">
                <div>
                  <label className="block text-sm text-gray-400 mb-1">Gemini APIキー</label>
                  <input
                    type="password"
                    value={apiKey}
                    onChange={(e) => setApiKey(e.target.value)}
                    className="w-full bg-gray-950 border border-gray-800 rounded p-2 focus:border-blue-500 outline-none"
                    placeholder="APIキーを入力してください"
                  />
                  <div className="flex justify-between mt-1">
                    <a href="https://aistudio.google.com/app/apikey" target="_blank" rel="noreferrer" className="text-xs text-blue-400 hover:underline">APIキーを取得</a>
                    <a href="https://aistudio.google.com/app/usage" target="_blank" rel="noreferrer" className="text-xs text-green-400 hover:underline">利用状況を確認</a>
                  </div>
                </div>

                <div>
                  <label className="block text-sm text-gray-400 mb-1">AIモデル</label>
                  <select
                    value={selectedModel}
                    onChange={(e) => setSelectedModel(e.target.value)}
                    className="w-full bg-gray-950 border border-gray-800 rounded p-2 focus:border-blue-500 outline-none"
                  >
                    {availableModels.map(m => (
                      <option key={m} value={m}>{m}</option>
                    ))}
                  </select>
                </div>

                <div className="pt-4 border-t border-gray-800">
                  <h3 className="text-sm font-bold text-gray-300 mb-2">データ管理</h3>
                  <button
                    onClick={handleMigrate}
                    disabled={isMigrating}
                    className="w-full bg-purple-900/50 hover:bg-purple-800 text-purple-200 py-2 rounded border border-purple-700 transition-colors flex items-center justify-center gap-2 relative overflow-hidden"
                  >
                    {isMigrating ? (
                      <>
                        <div
                          className="absolute left-0 top-0 bottom-0 bg-purple-600/30 transition-all duration-300"
                          style={{ width: `${(migrationProgress.current / Math.max(migrationProgress.total, 1)) * 100}%` }}
                        ></div>
                        <div className="relative z-10 flex flex-col items-center w-full">
                          <div className="w-full bg-gray-700 rounded-full h-2.5 mb-2">
                            <div
                              className="bg-blue-600 h-2.5 rounded-full transition-all duration-300"
                              style={{ width: `${(migrationProgress.current / migrationProgress.total) * 100}%` }}
                            ></div>
                          </div>
                          <span className="text-sm text-gray-300">
                            {migrationProgress.statusText || '処理中...'} {migrationProgress.current} / {migrationProgress.total}
                          </span>
                        </div>
                      </>
                    ) : (
                      '既存データを日本語化する'
                    )}
                  </button>
                  <p className="text-xs text-gray-500 mt-1">
                    既存のカテゴリーとタグを日本語に変換します（固有名詞は維持）。
                  </p>
                </div>

                <div className="flex justify-end gap-2 mt-6">
                  <button
                    onClick={() => setShowSettings(false)}
                    className="px-4 py-2 text-gray-400 hover:text-white"
                  >
                    キャンセル
                  </button>
                  <button
                    onClick={saveSettings}
                    className="px-4 py-2 bg-blue-600 hover:bg-blue-500 rounded font-bold"
                  >
                    保存
                  </button>
                </div>
              </div>
            </div>
          </div>
        )}
        {/* Migration Confirmation Modal */}
        {showMigrationConfirm && (
          <div className="fixed inset-0 bg-black/80 backdrop-blur-sm flex items-center justify-center z-[60] p-4">
            <div className="bg-gray-900 border border-gray-800 rounded-xl p-6 max-w-sm w-full shadow-2xl">
              <h3 className="text-lg font-bold text-white mb-4">日本語化を実行しますか？</h3>
              <p className="text-gray-300 text-sm mb-6">
                既存のカテゴリーとタグをすべて日本語に変換します（固有名詞は維持されます）。
                <br /><br />
                処理はバックグラウンドで実行されるため、このウィンドウを閉じても構いません。
                完了すると通知でお知らせします。
              </p>
              <div className="flex justify-end gap-3">
                <button
                  onClick={() => setShowMigrationConfirm(false)}
                  className="px-4 py-2 text-gray-400 hover:text-white text-sm"
                >
                  キャンセル
                </button>
                <button
                  onClick={confirmMigrate}
                  className="px-4 py-2 bg-purple-600 hover:bg-purple-500 text-white rounded font-bold text-sm"
                >
                  実行する
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

export default App;
