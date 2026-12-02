/* eslint-disable react-refresh/only-export-components */
import {
  createContext,
  useContext,
  useState,
  useEffect,
  useCallback,
  useRef,
} from "react";
import API from "../services/api";
import { useAuth } from "./AuthContext";

/** Poll every 5 minutes (only while tab is visible) to stay well within free-plan limits. */
const BADGE_POLL_MS = 300_000;
const VISIBILITY_THROTTLE_MS = 60_000;

const BadgeContext = createContext(null);

export const BadgeProvider = ({ children }) => {
  const { isAuthenticated, user } = useAuth();
  const [unreadNotifications, setUnreadNotifications] = useState(0);
  const [activeTasks, setActiveTasks] = useState(0);
  const [pendingRegistrations, setPendingRegistrations] = useState(0);
  const lastFetchedAtRef = useRef(0);

  const fetchBadges = useCallback(async () => {
    if (!isAuthenticated) {
      setUnreadNotifications(0);
      setActiveTasks(0);
      setPendingRegistrations(0);
      return;
    }

    lastFetchedAtRef.current = Date.now();

    try {
      const requests = [
        API.get("/notifications/unread-count").catch(() => ({
          data: { data: { unreadCount: 0 } },
        })),
        API.get("/tasks/active-count").catch(() => ({
          data: { activeCount: 0 },
        })),
      ];

      if (user?.role === "Admin") {
        requests.push(
          API.get("/auth/registrations/pending-count").catch(() => ({
            data: { pendingCount: 0 },
          }))
        );
      }

      const [notifRes, taskRes, regRes] = await Promise.all(requests);

      setUnreadNotifications(notifRes.data?.data?.unreadCount ?? 0);
      setActiveTasks(taskRes.data?.activeCount ?? 0);
      setPendingRegistrations(
        user?.role === "Admin" ? (regRes?.data?.pendingCount ?? 0) : 0
      );
    } catch (err) {
      console.error("Failed to fetch badge counts:", err);
    }
  }, [isAuthenticated, user]);

  useEffect(() => {
    const initialTimer = setTimeout(() => {
      fetchBadges();
    }, 0);

    const interval = setInterval(() => {
      if (!document.hidden) {
        fetchBadges();
      }
    }, BADGE_POLL_MS);

    const handleVisibility = () => {
      if (
        !document.hidden &&
        Date.now() - lastFetchedAtRef.current >= VISIBILITY_THROTTLE_MS
      ) {
        fetchBadges();
      }
    };
    document.addEventListener("visibilitychange", handleVisibility);

    return () => {
      clearTimeout(initialTimer);
      clearInterval(interval);
      document.removeEventListener("visibilitychange", handleVisibility);
    };
  }, [fetchBadges]);

  return (
    <BadgeContext.Provider
      value={{
        unreadNotifications,
        activeTasks,
        pendingRegistrations,
        refreshBadges: fetchBadges,
      }}
    >
      {children}
    </BadgeContext.Provider>
  );
};

export const useBadges = () => {
  const context = useContext(BadgeContext);
  if (!context) {
    throw new Error("useBadges must be used within a BadgeProvider");
  }
  return context;
};
