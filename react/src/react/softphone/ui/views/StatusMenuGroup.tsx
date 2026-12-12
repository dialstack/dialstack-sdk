import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';

type MenuId = 'emergency' | 'doNotDisturb';

interface StatusMenuGroupValue {
  openId: MenuId | null;
  setOpen: (id: MenuId, open: boolean) => void;
  setLocked: (id: MenuId, locked: boolean) => void;
}

const StatusMenuGroupContext = createContext<StatusMenuGroupValue | null>(null);

/**
 * Lets the status-row menus (emergency location, Do Not Disturb) share one
 * open slot: their bodies open in the same place, so opening one closes the
 * other. A menu that is locked (saving an address) keeps the slot until it
 * settles, so a refusal is seen.
 */
export const StatusMenuGroup: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [openId, setOpenId] = useState<MenuId | null>(null);
  const locked = useRef(new Set<MenuId>());
  const setOpen = useCallback((id: MenuId, open: boolean) => {
    setOpenId((current) => {
      if (open) return current && current !== id && locked.current.has(current) ? current : id;
      return current === id ? null : current;
    });
  }, []);
  const setLocked = useCallback((id: MenuId, isLocked: boolean) => {
    if (isLocked) locked.current.add(id);
    else locked.current.delete(id);
  }, []);
  const value = useMemo(() => ({ openId, setOpen, setLocked }), [openId, setOpen, setLocked]);
  return (
    <StatusMenuGroupContext.Provider value={value}>{children}</StatusMenuGroupContext.Provider>
  );
};

/**
 * A status-row menu's open state: shared with the other menus inside a
 * `StatusMenuGroup`, local otherwise.
 */
export function useStatusMenuOpen(
  id: MenuId,
  defaultOpen: boolean,
  locked = false
): [boolean, (open: boolean) => void] {
  const group = useContext(StatusMenuGroupContext);
  const [localOpen, setLocalOpen] = useState(defaultOpen);
  // The group's setters are stable; its value object changes on every open,
  // so the effects depend on the setters, not on it.
  const groupSetOpen = group?.setOpen;
  const groupSetLocked = group?.setLocked;
  useEffect(() => {
    if (!groupSetLocked) return;
    groupSetLocked(id, locked);
    return () => groupSetLocked(id, false);
  }, [groupSetLocked, id, locked]);
  // A menu that goes away (a call starts, the connection drops) gives up the
  // slot, so it comes back closed, as a menu with its own state would.
  useEffect(() => {
    if (!groupSetOpen) return;
    return () => groupSetOpen(id, false);
  }, [groupSetOpen, id]);
  const setOpen = useCallback(
    (open: boolean) => (groupSetOpen ? groupSetOpen(id, open) : setLocalOpen(open)),
    [groupSetOpen, id]
  );
  return [group ? group.openId === id : localOpen, setOpen];
}
