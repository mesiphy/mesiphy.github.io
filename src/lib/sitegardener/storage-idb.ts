import type { ArticleRevision } from './types.ts';

const DB_NAME = 'sg_sitegardener_v1';
const DB_VERSION = 1;
const STORE_NAME = 'kv';
const REVISIONS_KEY = 'revisionsByArticle';

function formatIdbError(err: unknown, fallback: string): string {
  if (err instanceof Error && err.message) return err.message;
  if (typeof err === 'string' && err) return err;
  return fallback;
}

function openDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined' || !indexedDB) {
      reject(new Error('indexedDB unavailable'));
      return;
    }
    let req: IDBOpenDBRequest;
    try {
      req = indexedDB.open(DB_NAME, DB_VERSION);
    } catch (err) {
      reject(err instanceof Error ? err : new Error(formatIdbError(err, 'indexedDB open failed')));
      return;
    }

    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('indexedDB open error'));
    req.onblocked = () => reject(new Error('indexedDB open blocked'));
  });
}

/** 将各文章历史修订记录异步持久化至 IndexedDB，避免挤爆 localStorage 配额 */
export async function saveRevisionsToIdb(
  revisionsByArticle: Record<string, ArticleRevision[]>,
): Promise<{ ok: boolean; error?: string }> {
  if (typeof indexedDB === 'undefined' || !indexedDB) {
    return { ok: false, error: 'indexedDB unavailable' };
  }

  let db: IDBDatabase | null = null;
  try {
    db = await openDatabase();
    await new Promise<void>((resolve, reject) => {
      const tx = db!.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      const req = store.put(revisionsByArticle, REVISIONS_KEY);
      req.onerror = () => reject(req.error ?? new Error('indexedDB put failed'));
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error('indexedDB transaction failed'));
      tx.onabort = () => reject(tx.error ?? new Error('indexedDB transaction aborted'));
    });
    return { ok: true };
  } catch (err) {
    return { ok: false, error: formatIdbError(err, 'indexedDB write error') };
  } finally {
    db?.close();
  }
}

/** 从 IndexedDB 读取各文章历史修订记录；无数据或环境不支持时安全返回 null */
export async function loadRevisionsFromIdb(): Promise<Record<string, ArticleRevision[]> | null> {
  if (typeof indexedDB === 'undefined' || !indexedDB) {
    return null;
  }

  let db: IDBDatabase | null = null;
  try {
    db = await openDatabase();
    const raw = await new Promise<unknown>((resolve, reject) => {
      const tx = db!.transaction(STORE_NAME, 'readonly');
      const store = tx.objectStore(STORE_NAME);
      const req = store.get(REVISIONS_KEY);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error ?? new Error('indexedDB get failed'));
      tx.onerror = () => reject(tx.error ?? new Error('indexedDB transaction failed'));
      tx.onabort = () => reject(tx.error ?? new Error('indexedDB transaction aborted'));
    });
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      return null;
    }
    return raw as Record<string, ArticleRevision[]>;
  } catch {
    return null;
  } finally {
    db?.close();
  }
}

/** 清空 SiteGardener 在 IndexedDB 中的持久化记录 */
export async function clearSiteGardenerIdb(): Promise<void> {
  if (typeof indexedDB === 'undefined' || !indexedDB) {
    return;
  }

  let db: IDBDatabase | null = null;
  try {
    db = await openDatabase();
    await new Promise<void>((resolve, reject) => {
      const tx = db!.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      const req = store.clear();
      req.onerror = () => reject(req.error ?? new Error('indexedDB clear failed'));
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error('indexedDB transaction failed'));
      tx.onabort = () => reject(tx.error ?? new Error('indexedDB transaction aborted'));
    });
  } catch {
    // 非关键清理失败不阻断重置流程
  } finally {
    db?.close();
  }
}
