"use client";

import { useState } from "react";
import { Package, AlertTriangle, ArrowRightLeft, Bell } from "lucide-react";
import { Button } from "@/components/ui/button";
import { StatusBadge } from "@/components/assets/status-badge";
import { ConditionBadge } from "@/components/assets/condition-badge";
import { useMyAssets, useMyRequests } from "@/lib/query/hooks/useMyAssets";
import { useAuthStore } from "@/store/auth.store";

interface AssetItem {
  id: string;
  assetId: string;
  name: string;
  status: string;
  condition: string;
  imageUrls?: string[] | null;
}

interface RequestItem {
  id: string;
  title: string;
  type: string;
  status: string;
  createdAt: string;
}

function formatDate(value: string): string {
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) {
    return "Unknown date";
  }
  return parsed.toLocaleDateString();
}

function getRequestStatusClasses(status: string): string {
  switch (status) {
    case "PENDING":
      return "bg-yellow-100 text-yellow-800";
    case "APPROVED":
      return "bg-green-100 text-green-800";
    case "REJECTED":
      return "bg-red-100 text-red-800";
    default:
      return "bg-gray-100 text-gray-700";
  }
}

export default function MyAssetsPage() {
  const [tab, setTab] = useState<"assets" | "requests">("assets");
  const [brokenImages, setBrokenImages] = useState<Set<string>>(() => new Set());
  const user = useAuthStore((s) => s.user);

  // The server filters by assignee (`assignedToId=me`), so this is exactly the
  // user's assets however many assets the organisation has.
  const {
    data: assets = [],
    isLoading,
    isError: assetsError,
    refetch: refetchAssets,
  } = useMyAssets(user?.id) as {
    data?: AssetItem[];
    isLoading: boolean;
    isError?: boolean;
    refetch?: () => void;
  };

  const {
    data: requests = [],
    isLoading: requestsLoading,
    isError: requestsError,
    refetch: refetchRequests,
  } = useMyRequests(user?.id) as {
    data?: RequestItem[];
    isLoading: boolean;
    isError?: boolean;
    refetch?: () => void;
  };

  const handleReportIssue = (asset: AssetItem) => {
    // Wire to your issue-reporting modal or route, e.g. `/requests/new?type=issue&assetId=${asset.id}`
    void asset;
  };

  const handleRequestTransfer = (asset: AssetItem) => {
    // Wire to your transfer-request modal or route, e.g. `/requests/new?type=transfer&assetId=${asset.id}`
    void asset;
  };

  const markImageBroken = (id: string) => {
    setBrokenImages((prev) => {
      if (prev.has(id)) return prev;
      const next = new Set(prev);
      next.add(id);
      return next;
    });
  };

  return (
    <div>
      <div className="mb-6">
        <h1 className="text-2xl font-bold text-gray-900">My Assets</h1>
        <p className="text-sm text-gray-500 mt-1">
          Assets assigned to you and your requests
        </p>
      </div>

      {/* Tabs */}
      <div
        role="tablist"
        aria-label="My assets sections"
        className="flex gap-1 mb-6 bg-gray-100 p-1 rounded-lg w-fit"
      >
        <button
          type="button"
          role="tab"
          id="tab-assets"
          aria-controls="panel-assets"
          aria-selected={tab === "assets"}
          onClick={() => setTab("assets")}
          className={`px-4 py-2 rounded-md text-sm font-medium transition-colors ${
            tab === "assets"
              ? "bg-white shadow text-gray-900"
              : "text-gray-600 hover:text-gray-900"
          }`}
        >
          My Assets ({assets.length})
        </button>
        <button
          type="button"
          role="tab"
          id="tab-requests"
          aria-controls="panel-requests"
          aria-selected={tab === "requests"}
          onClick={() => setTab("requests")}
          className={`px-4 py-2 rounded-md text-sm font-medium transition-colors ${
            tab === "requests"
              ? "bg-white shadow text-gray-900"
              : "text-gray-600 hover:text-gray-900"
          }`}
        >
          My Requests ({requests.length})
        </button>
      </div>

      {tab === "assets" && (
        <div
          id="panel-assets"
          role="tabpanel"
          aria-labelledby="tab-assets"
          className="space-y-3"
        >
          {isLoading ? (
            <div className="bg-white border border-gray-200 rounded-xl p-12 text-center text-gray-400">
              Loading your assets...
            </div>
          ) : assetsError ? (
            <div
              role="alert"
              className="bg-white border border-red-200 rounded-xl p-8 text-center"
            >
              <p className="text-sm font-medium text-red-700">
                Could not load your assigned assets.
              </p>
              {refetchAssets && (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="mt-3"
                  onClick={() => void refetchAssets()}
                >
                  Retry
                </Button>
              )}
            </div>
          ) : assets.length === 0 ? (
            <div className="bg-white border border-gray-200 rounded-xl p-12 text-center">
              <Package className="w-12 h-12 text-gray-300 mx-auto mb-3" />
              <p className="text-gray-500">No assets assigned to you yet</p>
            </div>
          ) : (
            assets.map((asset) => {
              const primaryImage = asset.imageUrls?.[0];
              const showImage = Boolean(primaryImage) && !brokenImages.has(asset.id);

              return (
                <div
                  key={asset.id}
                  className="bg-white border border-gray-200 rounded-xl p-4 flex flex-col sm:flex-row sm:items-center gap-4"
                >
                  {showImage ? (
                    <img
                      src={primaryImage}
                      alt={asset.name}
                      onError={() => markImageBroken(asset.id)}
                      className="w-12 h-12 rounded-lg object-cover flex-shrink-0"
                    />
                  ) : (
                    <div className="w-12 h-12 rounded-lg bg-gray-100 flex items-center justify-center flex-shrink-0">
                      <Package className="w-6 h-6 text-gray-400" />
                    </div>
                  )}

                  <div className="flex-1 min-w-0">
                    <p className="font-medium text-gray-900 truncate">{asset.name}</p>
                    <p className="text-xs text-gray-500 font-mono">{asset.assetId}</p>
                  </div>

                  <div className="flex items-center gap-2 flex-wrap">
                    <StatusBadge status={asset.status} />
                    <ConditionBadge condition={asset.condition} />
                  </div>

                  <div className="flex gap-2 flex-wrap">
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => handleReportIssue(asset)}
                    >
                      <AlertTriangle className="w-3.5 h-3.5 mr-1" />
                      Report Issue
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => handleRequestTransfer(asset)}
                    >
                      <ArrowRightLeft className="w-3.5 h-3.5 mr-1" />
                      Request Transfer
                    </Button>
                  </div>
                </div>
              );
            })
          )}
        </div>
      )}

      {tab === "requests" && (
        <div
          id="panel-requests"
          role="tabpanel"
          aria-labelledby="tab-requests"
          className="space-y-3"
        >
          {requestsLoading ? (
            <div className="bg-white border border-gray-200 rounded-xl p-12 text-center text-gray-400">
              Loading your requests...
            </div>
          ) : requestsError ? (
            <div
              role="alert"
              className="bg-white border border-red-200 rounded-xl p-8 text-center"
            >
              <p className="text-sm font-medium text-red-700">
                Could not load your requests.
              </p>
              {refetchRequests && (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="mt-3"
                  onClick={() => void refetchRequests()}
                >
                  Retry
                </Button>
              )}
            </div>
          ) : requests.length === 0 ? (
            <div className="bg-white border border-gray-200 rounded-xl p-12 text-center">
              <Bell className="w-12 h-12 text-gray-300 mx-auto mb-3" />
              <p className="text-gray-500">No requests yet</p>
            </div>
          ) : (
            requests.map((req) => (
              <div
                key={req.id}
                className="bg-white border border-gray-200 rounded-xl p-4 flex items-center justify-between gap-4"
              >
                <div className="min-w-0">
                  <p className="font-medium text-gray-900 truncate">{req.title}</p>
                  <p className="text-xs text-gray-500 capitalize">
                    {req.type} · {formatDate(req.createdAt)}
                  </p>
                </div>
                <span
                  className={`px-2.5 py-0.5 rounded-full text-xs font-medium flex-shrink-0 ${getRequestStatusClasses(req.status)}`}
                >
                  {req.status}
                </span>
              </div>
            ))
          )}
        </div>
      )}
    </div>
  );
}