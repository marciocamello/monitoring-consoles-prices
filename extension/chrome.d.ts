declare namespace chrome {
  namespace storage {
    interface StorageArea {
      get<T extends Record<string, unknown>>(keys: string[] | Partial<T>): Promise<T>;
      set(items: Record<string, unknown>): Promise<void>;
    }
    const local: StorageArea;
  }
  namespace tabs {
    interface Tab {
      id?: number;
      windowId?: number;
      url?: string;
      title?: string;
    }
    function query(queryInfo: { active?: boolean; currentWindow?: boolean }): Promise<Tab[]>;
    function create(createProperties: { url: string }): Promise<Tab>;
    const onActivated: {
      addListener(callback: (activeInfo: { tabId: number; windowId: number }) => void): void;
      removeListener(callback: (activeInfo: { tabId: number; windowId: number }) => void): void;
    };
    const onUpdated: {
      addListener(callback: (tabId: number, changeInfo: { url?: string; title?: string; status?: string }, tab: Tab) => void): void;
      removeListener(callback: (tabId: number, changeInfo: { url?: string; title?: string; status?: string }, tab: Tab) => void): void;
    };
  }
  namespace scripting {
    interface InjectionResult<T = unknown> {
      result?: T;
    }
    function executeScript<T>(injection: {
      target: { tabId: number };
      func: () => T;
    }): Promise<InjectionResult<T>[]>;
  }
  namespace action {
    function setBadgeText(details: { text: string }): Promise<void>;
    function setBadgeBackgroundColor(details: { color: string }): Promise<void>;
  }
  namespace sidePanel {
    function open(options: { windowId: number }): Promise<void>;
  }
  namespace alarms {
    function create(name: string, alarmInfo: { periodInMinutes: number }): void;
    const onAlarm: { addListener(callback: (alarm: { name: string }) => void): void };
  }
  namespace runtime {
    const onInstalled: { addListener(callback: () => void): void };
    const onStartup: { addListener(callback: () => void): void };
    const onMessage: { addListener(callback: (message: unknown) => void): void };
    function sendMessage(message: unknown): Promise<unknown>;
  }
}
