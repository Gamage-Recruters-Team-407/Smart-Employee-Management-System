import { useState, useEffect, useCallback } from "react";
import { Navigate } from "react-router-dom";
import toast from "react-hot-toast";
import {
  UserCheck,
  UserX,
  Clock,
  CheckCircle2,
  XCircle,
  Search,
  RefreshCw,
  ShieldCheck,
  Mail,
  Loader2,
  ChevronLeft,
  ChevronRight,
} from "lucide-react";
import { useAuth } from "../context/AuthContext";
import { useBadges } from "../context/BadgeContext";
import { authService } from "../services/authService";

const PAGE_SIZE = 10;

const STATUS_TABS = [
  { key: "pending", label: "Pending" },
  { key: "approved", label: "Approved" },
  { key: "rejected", label: "Rejected" },
  { key: "all", label: "All" },
];

const STATUS_BADGE = {
  pending: "bg-amber-50 text-amber-700 border-amber-200",
  approved: "bg-emerald-50 text-emerald-700 border-emerald-200",
  rejected: "bg-red-50 text-red-700 border-red-200",
};

const Registrations = () => {
  const { user } = useAuth();
  const { refreshBadges } = useBadges();

  const [statusFilter, setStatusFilter] = useState("pending");
  const [registrations, setRegistrations] = useState([]);
  const [counts, setCounts] = useState({ pending: 0, approved: 0, rejected: 0 });
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [pagination, setPagination] = useState({
    page: 1,
    limit: PAGE_SIZE,
    totalCount: 0,
    totalPages: 1,
  });
  const [loading, setLoading] = useState(true);
  const [actionId, setActionId] = useState(null);

  const loadRegistrations = useCallback(async (status, targetPage, query) => {
    try {
      const res = await authService.getRegistrations({
        status,
        page: targetPage,
        limit: PAGE_SIZE,
        search: query,
      });
      setRegistrations(Array.isArray(res?.data) ? res.data : []);
      if (res?.counts) {
        setCounts(res.counts);
      }
      if (res?.pagination) {
        setPagination(res.pagination);
      }
    } catch (err) {
      toast.error(err?.response?.data?.message || "Failed to load registrations.");
    } finally {
      setLoading(false);
    }
  }, []);

  const fetchRegistrations = useCallback(async () => {
    setLoading(true);
    await loadRegistrations(statusFilter, page, search);
  }, [loadRegistrations, statusFilter, page, search]);

  useEffect(() => {
    if (user?.role === "Admin") {
      loadRegistrations(statusFilter, page, search);
    }
  }, [user?.role, statusFilter, page, search, loadRegistrations]);

  const handleStatusChange = (nextStatus) => {
    setStatusFilter(nextStatus);
    setPage(1);
  };

  const handleSearchChange = (value) => {
    setSearch(value);
    setPage(1);
  };

  if (user?.role !== "Admin") {
    return <Navigate to="/" replace />;
  }

  const handleApprove = async (item) => {
    setActionId(item._id);
    try {
      const res = await authService.approveRegistration(item._id);
      toast.success(res?.message || `${item.name} approved.`);
      await fetchRegistrations();
      refreshBadges();
    } catch (err) {
      toast.error(err?.response?.data?.message || "Failed to approve user.");
    } finally {
      setActionId(null);
    }
  };

  const handleReject = async (item) => {
    setActionId(item._id);
    try {
      const res = await authService.rejectRegistration(item._id);
      toast.success(res?.message || `${item.name} rejected.`);
      await fetchRegistrations();
      refreshBadges();
    } catch (err) {
      toast.error(err?.response?.data?.message || "Failed to reject user.");
    } finally {
      setActionId(null);
    }
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-gray-900 flex items-center gap-2.5">
            <ShieldCheck className="text-indigo-600" size={26} />
            Registration Approvals
          </h1>
          <p className="text-sm text-gray-500 mt-1">
            Review and approve new user registrations before they can access the system.
          </p>
        </div>
        <button
          type="button"
          onClick={fetchRegistrations}
          disabled={loading}
          className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl border border-gray-200 bg-white text-sm font-semibold text-gray-700 hover:bg-gray-50 transition disabled:opacity-50"
        >
          <RefreshCw size={16} className={loading ? "animate-spin" : ""} />
          Refresh
        </button>
      </div>

      {/* Summary Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="bg-white rounded-xl border border-gray-100 shadow-sm p-4 flex items-center gap-3">
          <div className="w-10 h-10 bg-amber-500 rounded-xl flex items-center justify-center">
            <Clock size={18} className="text-white" />
          </div>
          <div>
            <p className="text-xs text-gray-500 font-medium">Pending Approval</p>
            <p className="text-xl font-bold text-gray-900">{counts.pending}</p>
          </div>
        </div>
        <div className="bg-white rounded-xl border border-gray-100 shadow-sm p-4 flex items-center gap-3">
          <div className="w-10 h-10 bg-emerald-500 rounded-xl flex items-center justify-center">
            <CheckCircle2 size={18} className="text-white" />
          </div>
          <div>
            <p className="text-xs text-gray-500 font-medium">Approved Users</p>
            <p className="text-xl font-bold text-gray-900">{counts.approved}</p>
          </div>
        </div>
        <div className="bg-white rounded-xl border border-gray-100 shadow-sm p-4 flex items-center gap-3">
          <div className="w-10 h-10 bg-red-500 rounded-xl flex items-center justify-center">
            <XCircle size={18} className="text-white" />
          </div>
          <div>
            <p className="text-xs text-gray-500 font-medium">Rejected</p>
            <p className="text-xl font-bold text-gray-900">{counts.rejected}</p>
          </div>
        </div>
      </div>

      {/* Filters & Search */}
      <div className="bg-white rounded-2xl border border-gray-100 shadow-sm p-4 flex flex-col md:flex-row md:items-center md:justify-between gap-4">
        <div className="flex flex-wrap gap-2">
          {STATUS_TABS.map((tab) => {
            const active = statusFilter === tab.key;
            const count =
              tab.key === "all"
                ? counts.pending + counts.approved + counts.rejected
                : counts[tab.key];

            return (
              <button
                key={tab.key}
                type="button"
                onClick={() => handleStatusChange(tab.key)}
                className={`px-3.5 py-2 rounded-xl text-xs font-semibold transition flex items-center gap-2 ${
                  active
                    ? "bg-indigo-600 text-white shadow-sm"
                    : "bg-gray-100 text-gray-600 hover:bg-gray-200"
                }`}
              >
                <span>{tab.label}</span>
                <span
                  className={`px-1.5 py-0.5 rounded-full text-[11px] ${
                    active ? "bg-white/20 text-white" : "bg-white text-gray-700"
                  }`}
                >
                  {count}
                </span>
              </button>
            );
          })}
        </div>

        <div className="relative w-full md:w-72">
          <Search
            size={16}
            className="absolute left-3.5 top-1/2 -translate-y-1/2 text-gray-400"
          />
          <input
            type="text"
            value={search}
            onChange={(e) => handleSearchChange(e.target.value)}
            placeholder="Search by name or email..."
            className="w-full pl-10 pr-4 py-2 rounded-xl border border-gray-200 text-sm outline-none focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500"
          />
        </div>
      </div>

      {/* Table */}
      <div className="bg-white rounded-2xl border border-gray-100 shadow-sm overflow-hidden">
        {loading ? (
          <div className="flex items-center justify-center py-16 text-gray-500 gap-2">
            <Loader2 size={20} className="animate-spin text-indigo-600" />
            <span className="text-sm font-medium">Loading registrations...</span>
          </div>
        ) : registrations.length === 0 ? (
          <div className="text-center py-16 px-4">
            <UserCheck size={36} className="mx-auto text-gray-300 mb-3" />
            <p className="text-sm font-semibold text-gray-700">
              No {statusFilter === "all" ? "" : statusFilter} registrations found
            </p>
            <p className="text-xs text-gray-500 mt-1">
              New user sign-ups requiring approval will appear here.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-gray-100 bg-gray-50/70 text-[11px] font-bold text-gray-500 uppercase tracking-wider">
                  <th className="py-3.5 px-5">User</th>
                  <th className="py-3.5 px-5">Role</th>
                  <th className="py-3.5 px-5">Registered</th>
                  <th className="py-3.5 px-5">Status</th>
                  <th className="py-3.5 px-5 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100 text-sm">
                {registrations.map((item) => {
                  const status = item.approvalStatus || "approved";
                  const isBusy = actionId === item._id;

                  return (
                    <tr key={item._id} className="hover:bg-gray-50/60 transition">
                      <td className="py-3.5 px-5">
                        <div className="font-semibold text-gray-900">{item.name}</div>
                        <div className="text-xs text-gray-500 flex items-center gap-1 mt-0.5">
                          <Mail size={12} />
                          {item.email}
                        </div>
                      </td>
                      <td className="py-3.5 px-5 text-gray-700 font-medium">
                        {item.role || "Employee"}
                      </td>
                      <td className="py-3.5 px-5 text-gray-500 text-xs">
                        {item.createdAt
                          ? new Date(item.createdAt).toLocaleString()
                          : "—"}
                      </td>
                      <td className="py-3.5 px-5">
                        <span
                          className={`inline-flex items-center px-2.5 py-1 rounded-full text-xs font-semibold border capitalize ${
                            STATUS_BADGE[status] || STATUS_BADGE.approved
                          }`}
                        >
                          {status}
                        </span>
                      </td>
                      <td className="py-3.5 px-5 text-right">
                        <div className="inline-flex items-center gap-2">
                          {status !== "approved" && (
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => handleApprove(item)}
                              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold transition disabled:opacity-50"
                            >
                              {isBusy ? (
                                <Loader2 size={14} className="animate-spin" />
                              ) : (
                                <UserCheck size={14} />
                              )}
                              Approve
                            </button>
                          )}
                          {status !== "rejected" && item._id !== user?._id && (
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => handleReject(item)}
                              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-red-50 hover:bg-red-100 text-red-700 border border-red-200 text-xs font-semibold transition disabled:opacity-50"
                            >
                              <UserX size={14} />
                              Reject
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        {/* Pagination */}
        {!loading && pagination.totalCount > 0 && (
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 px-5 py-3.5 border-t border-gray-100 bg-gray-50/50 text-xs text-gray-600">
            <div>
              Showing{" "}
              <span className="font-semibold text-gray-900">
                {(pagination.page - 1) * pagination.limit + 1}
              </span>
              –
              <span className="font-semibold text-gray-900">
                {Math.min(pagination.page * pagination.limit, pagination.totalCount)}
              </span>{" "}
              of{" "}
              <span className="font-semibold text-gray-900">
                {pagination.totalCount}
              </span>
            </div>

            <div className="flex items-center gap-1.5">
              <button
                type="button"
                disabled={pagination.page <= 1}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-gray-200 bg-white text-gray-700 font-medium hover:bg-gray-100 transition disabled:opacity-40 disabled:cursor-not-allowed"
              >
                <ChevronLeft size={14} />
                Prev
              </button>

              {Array.from({ length: pagination.totalPages }, (_, i) => i + 1)
                .filter(
                  (p) =>
                    p === 1 ||
                    p === pagination.totalPages ||
                    Math.abs(p - pagination.page) <= 1
                )
                .reduce((acc, p, idx, arr) => {
                  if (idx > 0 && p - arr[idx - 1] > 1) {
                    acc.push("...");
                  }
                  acc.push(p);
                  return acc;
                }, [])
                .map((item, idx) =>
                  item === "..." ? (
                    <span key={`ellipsis-${idx}`} className="px-1.5 text-gray-400">
                      ...
                    </span>
                  ) : (
                    <button
                      key={item}
                      type="button"
                      onClick={() => setPage(item)}
                      className={`min-w-[30px] h-[30px] px-2 rounded-lg font-semibold transition ${
                        item === pagination.page
                          ? "bg-indigo-600 text-white shadow-sm"
                          : "border border-gray-200 bg-white text-gray-700 hover:bg-gray-100"
                      }`}
                    >
                      {item}
                    </button>
                  )
                )}

              <button
                type="button"
                disabled={pagination.page >= pagination.totalPages}
                onClick={() =>
                  setPage((p) => Math.min(pagination.totalPages, p + 1))
                }
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-gray-200 bg-white text-gray-700 font-medium hover:bg-gray-100 transition disabled:opacity-40 disabled:cursor-not-allowed"
              >
                Next
                <ChevronRight size={14} />
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};

export default Registrations;
