import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import "@testing-library/jest-dom";
import MaintenancePage from "@/app/(dashboard)/maintenance/page";
import AuditSessionPage from "@/app/(dashboard)/audits/[id]/page";

const mockUseAssets = jest.fn();
const mockUseAssetNames = jest.fn();

jest.mock("next/navigation", () => ({
  useParams: () => ({ id: "audit-1" }),
  useRouter: () => ({ push: jest.fn() }),
}));

jest.mock("@dnd-kit/core", () => ({
  DndContext: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  DragOverlay: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  PointerSensor: class {},
  useDroppable: () => ({ setNodeRef: jest.fn(), isOver: false }),
  useDraggable: () => ({
    attributes: {},
    listeners: {},
    setNodeRef: jest.fn(),
    transform: null,
    isDragging: false,
  }),
  useSensor: jest.fn(),
  useSensors: jest.fn(),
}));

jest.mock("@/lib/query/hooks/useMaintenance", () => ({
  useMaintenanceRecords: () => ({
    data: [
      {
        id: "mnt-1",
        assetId: "asset-1",
        type: "SCHEDULED",
        status: "SCHEDULED",
        title: "Quarterly service",
        scheduledDate: "2099-01-15",
        cost: 0,
        currency: "USD",
      },
    ],
    isLoading: false,
  }),
  useCreateMaintenanceRecord: () => ({ mutateAsync: jest.fn(), isPending: false }),
  useUpdateMaintenanceStatus: () => ({ mutate: jest.fn(), isPending: false }),
}));

jest.mock("@/lib/query/hooks/useAssets", () => ({
  useAssets: (...args: unknown[]) => mockUseAssets(...args),
  useAssetNames: (...args: unknown[]) => mockUseAssetNames(...args),
  useDepartmentsList: () => ({ data: [] }),
}));

jest.mock("@/lib/query/hooks/useAudits", () => ({
  useAuditSession: () => ({
    isLoading: false,
    data: {
      id: "audit-1",
      name: "Q4 audit",
      status: "IN_PROGRESS",
      totalItems: 1,
      checkedItems: 0,
      progressPercent: 0,
      discrepancyCount: 0,
      items: [
        {
          id: "item-1",
          auditSessionId: "audit-1",
          assetId: "asset-42",
          result: "PENDING",
          createdAt: "2026-12-01T00:00:00Z",
        },
      ],
    },
  }),
  useRecordAuditItem: () => ({ mutate: jest.fn(), isPending: false }),
  useCompleteAuditSession: () => ({ mutate: jest.fn(), mutateAsync: jest.fn(), isPending: false }),
}));

jest.mock("@/lib/query/hooks/useLocations", () => ({
  useLocations: () => ({ data: [] }),
}));

beforeEach(() => {
  jest.clearAllMocks();
  mockUseAssets.mockImplementation(() => ({
    data: { data: [{ id: "asset-1", name: "Laptop" }] },
    isFetching: false,
  }));
  mockUseAssetNames.mockImplementation((ids: string[]) => {
    const names = new Map<string, string>();
    ids.forEach((id) => {
      if (id === "asset-1") names.set(id, "Laptop");
      if (id === "asset-42") names.set(id, "Dell Latitude");
    });
    return names;
  });
});

describe("maintenance page asset data", () => {
  it("never asks the API for more than MAX_PAGE_SIZE assets", () => {
    render(<MaintenancePage />);
    for (const [filters] of mockUseAssets.mock.calls) {
      const limit = (filters as { limit?: number } | undefined)?.limit;
      if (limit !== undefined) expect(limit).toBeLessThanOrEqual(100);
    }
  });

  it("resolves names only for the assets on the visible maintenance records", () => {
    render(<MaintenancePage />);
    expect(mockUseAssetNames).toHaveBeenCalledWith(["asset-1"]);
  });

  it("uses a server-searched combobox in the New Maintenance form", async () => {
    render(<MaintenancePage />);
    fireEvent.click(screen.getByRole("button", { name: "New Maintenance" }));
    const combobox = screen.getByRole("combobox", { name: /asset/i });
    expect(combobox.tagName).toBe("INPUT");
    fireEvent.change(combobox, { target: { value: "  lap  " } });
    await waitFor(
      () => {
        expect(mockUseAssets).toHaveBeenCalledWith(
          expect.objectContaining({ search: "lap", page: 1, limit: 100 }),
        );
      },
      { timeout: 1500 },
    );
    const option = await screen.findByRole("option", { name: "Laptop" });
    fireEvent.click(option);
    await waitFor(() => expect(combobox).toHaveValue("Laptop"));
  });
});

describe("audit session page asset data", () => {
  it("resolves names for the items on screen instead of fetching 500 assets", () => {
    render(<AuditSessionPage />);
    expect(mockUseAssets).not.toHaveBeenCalled();
    expect(mockUseAssetNames).toHaveBeenCalledWith(["asset-42"]);
    expect(screen.getByText("Dell Latitude")).toBeInTheDocument();
  });
});
