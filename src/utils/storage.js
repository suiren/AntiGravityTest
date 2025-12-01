import { openDB } from 'idb';

const DB_NAME = 'x-bookmark-manager';
const DB_VERSION = 1;
const STORE_NAME = 'bookmarks';

export const initDB = async () => {
    return openDB(DB_NAME, DB_VERSION, {
        upgrade(db) {
            if (!db.objectStoreNames.contains(STORE_NAME)) {
                const store = db.createObjectStore(STORE_NAME, { keyPath: 'id' });
                store.createIndex('timestamp', 'timestamp');
                store.createIndex('category', 'category');
            }
        },
    });
};

export const saveBookmark = async (bookmark) => {
    const db = await initDB();
    return db.put(STORE_NAME, bookmark);
};

export const getBookmark = async (id) => {
    const db = await initDB();
    return db.get(STORE_NAME, id);
};

export const getAllBookmarks = async () => {
    const db = await initDB();
    return db.getAll(STORE_NAME);
};

export const deleteBookmark = async (id) => {
    const db = await initDB();
    return db.delete(STORE_NAME, id);
};

export const countBookmarks = async () => {
    const db = await initDB();
    return db.count(STORE_NAME);
};
