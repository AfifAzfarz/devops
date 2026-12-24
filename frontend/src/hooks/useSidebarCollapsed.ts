import { useCallback, useSyncExternalStore } from 'react';

/**
 * Whether the desktop sidebar starts collapsed.
 *
 * This lives outside React, next to `localStorage`, for the same reason the
 * theme does: the preference is written by Digital Me → Appearance and read by
 * `AppLayout`, which are different branches of the tree. A shared module-level
 * value keeps the two in step immediately, and the `storage` event carries a
 * change made in another tab.
 *
 * The value is the *state* of the sidebar, not only its default — pressing the
 * toggle in the top bar writes here too, so the sidebar reopens or folds the
 * same way on the next visit.
 */
const STORAGE_KEY = 'sidebar-collapsed';

type Listener = () => void;

const listeners = new Set<Listener>();
let storageListenerAttached = false;

function read(): boolean {
  try {
    return localStorage.getItem(STORAGE_KEY) === 'true';
  } catch {
    // Private mode / blocked storage: fall back to the expanded sidebar.
    return false;
  }
}

let collapsed = read();

function emit() {
  listeners.forEach((listener) => listener());
}

function attachStorageListener() {
  if (storageListenerAttached) return;
  storageListenerAttached = true;
  window.addEventListener('storage', (event) => {
    if (event.key !== STORAGE_KEY) return;
    collapsed = read();
    emit();
  });
}

/** Same-tab chain: keep every mounted subscriber in sync. */
function subscribe(listener: Listener) {
  attachStorageListener();
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function getSnapshot() {
  return collapsed;
}

export function setSidebarCollapsed(next: boolean) {
  if (next === collapsed) return;
  collapsed = next;
  try {
    localStorage.setItem(STORAGE_KEY, String(next));
  } catch {
    // Preference still applies for this session even if it cannot be persisted.
  }
  emit();
}

export function useSidebarCollapsed() {
  const isCollapsed = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);

  const setCollapsed = useCallback((next: boolean) => {
    setSidebarCollapsed(next);
  }, []);

  const toggle = useCallback(() => {
    setSidebarCollapsed(!collapsed);
  }, []);

  return { isCollapsed, setCollapsed, toggle };
}
