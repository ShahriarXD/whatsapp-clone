export class KeyStorage {
  private static DB_NAME = 'whatsapp-clone-keys';
  private static STORE_NAME = 'keys';
  private static DB_VERSION = 1;

  // Initialize IndexedDB
  private static async getDB(): Promise<IDBDatabase> {
    return new Promise((resolve, reject) => {
      const request = indexedDB.open(this.DB_NAME, this.DB_VERSION);
      
      request.onupgradeneeded = (event) => {
        const db = (event.target as IDBOpenDBRequest).result;
        if (!db.objectStoreNames.contains(this.STORE_NAME)) {
          db.createObjectStore(this.STORE_NAME);
        }
      };
      
      request.onsuccess = (event) => {
        resolve((event.target as IDBOpenDBRequest).result);
      };
      
      request.onerror = (event) => {
        reject(new Error('Failed to open IndexedDB'));
      };
    });
  }

  // Store private key for current user
  static async storePrivateKey(userId: string, privateKey: string): Promise<void> {
    const db = await this.getDB();
    return new Promise((resolve, reject) => {
      const transaction = db.transaction(this.STORE_NAME, 'readwrite');
      const store = transaction.objectStore(this.STORE_NAME);
      const request = store.put(privateKey, `private-key-${userId}`);
      
      request.onsuccess = () => resolve();
      request.onerror = () => reject(new Error('Failed to store private key'));
    });
  }

  // Retrieve private key for current user
  static async getPrivateKey(userId: string): Promise<string | null> {
    const db = await this.getDB();
    return new Promise((resolve, reject) => {
      const transaction = db.transaction(this.STORE_NAME, 'readonly');
      const store = transaction.objectStore(this.STORE_NAME);
      const request = store.get(`private-key-${userId}`);
      
      request.onsuccess = () => resolve(request.result || null);
      request.onerror = () => reject(new Error('Failed to retrieve private key'));
    });
  }

  // Delete private key (on logout)
  static async deletePrivateKey(userId: string): Promise<void> {
    const db = await this.getDB();
    return new Promise((resolve, reject) => {
      const transaction = db.transaction(this.STORE_NAME, 'readwrite');
      const store = transaction.objectStore(this.STORE_NAME);
      const request = store.delete(`private-key-${userId}`);
      
      request.onsuccess = () => resolve();
      request.onerror = () => reject(new Error('Failed to delete private key'));
    });
  }

  // Check if private key exists
  static async hasPrivateKey(userId: string): Promise<boolean> {
    const key = await this.getPrivateKey(userId);
    return key !== null;
  }

  // Store public key for other users (cache)
  static async cachePublicKey(userId: string, publicKey: string): Promise<void> {
    const db = await this.getDB();
    return new Promise((resolve, reject) => {
      const transaction = db.transaction(this.STORE_NAME, 'readwrite');
      const store = transaction.objectStore(this.STORE_NAME);
      const request = store.put(publicKey, `public-key-${userId}`);
      
      request.onsuccess = () => resolve();
      request.onerror = () => reject(new Error('Failed to cache public key'));
    });
  }

  // Get cached public key
  static async getCachedPublicKey(userId: string): Promise<string | null> {
    const db = await this.getDB();
    return new Promise((resolve, reject) => {
      const transaction = db.transaction(this.STORE_NAME, 'readonly');
      const store = transaction.objectStore(this.STORE_NAME);
      const request = store.get(`public-key-${userId}`);
      
      request.onsuccess = () => resolve(request.result || null);
      request.onerror = () => reject(new Error('Failed to retrieve cached public key'));
    });
  }

  // Clear all keys (for testing or account deletion)
  static async clearAllKeys(): Promise<void> {
    const db = await this.getDB();
    return new Promise((resolve, reject) => {
      const transaction = db.transaction(this.STORE_NAME, 'readwrite');
      const store = transaction.objectStore(this.STORE_NAME);
      const request = store.clear();
      
      request.onsuccess = () => resolve();
      request.onerror = () => reject(new Error('Failed to clear keys'));
    });
  }

  // Check if IndexedDB is supported
  static isSupported(): boolean {
    return typeof window !== 'undefined' && 'indexedDB' in window;
  }

  // Get storage statistics
  static async getStorageInfo(): Promise<{
    hasPrivateKey: boolean;
    cachedPublicKeys: number;
  }> {
    if (!this.isSupported()) {
      return { hasPrivateKey: false, cachedPublicKeys: 0 };
    }

    const db = await this.getDB();
    return new Promise((resolve, reject) => {
      const transaction = db.transaction(this.STORE_NAME, 'readonly');
      const store = transaction.objectStore(this.STORE_NAME);
      const request = store.getAllKeys();
      
      request.onsuccess = () => {
        const keys = request.result as string[];
        const privateKeys = keys.filter(k => k.startsWith('private-key-')).length;
        const publicKeys = keys.filter(k => k.startsWith('public-key-')).length;
        
        resolve({
          hasPrivateKey: privateKeys > 0,
          cachedPublicKeys: publicKeys
        });
      };
      
      request.onerror = () => reject(new Error('Failed to get storage info'));
    });
  }
}