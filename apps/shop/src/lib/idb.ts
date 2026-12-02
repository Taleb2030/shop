// تخزين محلي في الجهاز (IndexedDB) للعمل عند انقطاع الإنترنت (القسم 2.18):
// - cache: آخر نسخة من البيانات (المخزون، والزبائن، وطرق الدفع…).
// - outbox: العمليات التي لم تُرسل بعد.
// إن لم يكن IndexedDB متاحاً (وضع التصفح الخاص مثلاً) تفشل الدوال بخطأ، ويعمل التطبيق متصلاً فقط.

type Store = "cache" | "outbox";
let dbPromise: Promise<IDBDatabase> | null = null;

function open(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    if (typeof indexedDB === "undefined") return reject(new Error("idb_unavailable"));
    const req = indexedDB.open("skolka", 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains("cache")) db.createObjectStore("cache");
      if (!db.objectStoreNames.contains("outbox")) db.createObjectStore("outbox", { keyPath: "id" });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => {
      dbPromise = null;
      reject(req.error ?? new Error("idb_unavailable"));
    };
  });
  return dbPromise;
}

function run<T>(store: Store, mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return open().then(
    (db) =>
      new Promise<T>((resolve, reject) => {
        const tx = db.transaction(store, mode);
        const req = fn(tx.objectStore(store));
        tx.oncomplete = () => resolve(req.result);
        tx.onerror = () => reject(tx.error ?? req.error);
        tx.onabort = () => reject(tx.error ?? req.error);
      }),
  );
}

export function idbGet<T>(store: Store, key: string): Promise<T | undefined> {
  return run(store, "readonly", (s) => s.get(key) as IDBRequest<T | undefined>);
}

export function idbPut(store: Store, value: unknown, key?: string): Promise<IDBValidKey> {
  return run(store, "readwrite", (s) => (key === undefined ? s.put(value) : s.put(value, key)));
}

export function idbDelete(store: Store, key: string): Promise<undefined> {
  return run(store, "readwrite", (s) => s.delete(key));
}

export function idbAll<T>(store: Store): Promise<T[]> {
  return run(store, "readonly", (s) => s.getAll() as IDBRequest<T[]>);
}

/** يحذف كل مفاتيح store التي تبدأ بـ prefix (نسخة مستخدم واحد من البيانات). */
export function idbDeletePrefix(store: Store, prefix: string): Promise<undefined> {
  return run(store, "readwrite", (s) => s.delete(IDBKeyRange.bound(prefix, prefix + "￿")));
}
