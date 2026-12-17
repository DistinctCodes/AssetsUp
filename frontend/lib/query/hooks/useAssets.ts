// frontend/lib/query/hooks/useAssets.ts
import {
  useQueries,
  useQuery,
  useMutation,
  useQueryClient,
  UseQueryOptions,
} from "@tanstack/react-query";
import {
  assetApiClient,
  AssetListFilters,
  AssetListResponse,
  CreateAssetInput,
  DepartmentWithCount,
  CategoryWithCount,
} from "@/lib/api/assets";
import type { PageParams, Paginated } from "@/lib/api/paginated";
import { queryKeys } from "../keys";
import { Asset, AssetUser, UpdateAssetStatusInput, TransferAssetInput } from "../types/asset";
import { ApiError } from "../types";

export function useAssets(
  filters?: AssetListFilters,
  options?: Omit<
    UseQueryOptions<AssetListResponse, ApiError>,
    "queryKey" | "queryFn"
  >,
) {
  return useQuery<AssetListResponse, ApiError>({
    queryKey: queryKeys.assets.list((filters as Record<string, unknown>) ?? {}),
    queryFn: () => assetApiClient.getAssets(filters),
    ...options,
  });
}

/**
 * Resolve the names of just the assets on screen by id. GET /assets caps
 * `limit` at MAX_PAGE_SIZE (100), so pages must not ask for 500 at once.
 */
export function useAssetNames(ids: string[]): Map<string, string> {
  const uniqueIds = Array.from(new Set(ids.filter(Boolean))).sort();
  const results = useQueries({
    queries: uniqueIds.map((id) => ({
      queryKey: queryKeys.assets.detail(id),
      queryFn: () => assetApiClient.getAsset(id),
      staleTime: 60_000,
    })),
  });
  const names = new Map<string, string>();
  uniqueIds.forEach((id, index) => {
    const name = results[index]?.data?.name;
    if (name) names.set(id, name);
  });
  return names;
}

// ── Departments ──────────────────────────────────────────────

/** Up to 100 departments as an array, for select boxes. */
export function useDepartmentsList() {
  return useQuery<DepartmentWithCount[], ApiError>({
    queryKey: queryKeys.departments.list(),
    queryFn: () => assetApiClient.getDepartmentOptions(),
  });
}

/** One page of departments, for the departments list. */
export function useDepartmentsPage(params?: PageParams) {
  return useQuery<Paginated<DepartmentWithCount>, ApiError>({
    queryKey: queryKeys.departments.page(params ?? {}),
    queryFn: () => assetApiClient.getDepartments(params),
    placeholderData: (previous) => previous,
  });
}

export function useCreateDepartment() {
  const queryClient = useQueryClient();
  return useMutation<
    { id: string; name: string },
    ApiError,
    { name: string; description?: string }
  >({
    mutationFn: (data) => assetApiClient.createDepartment(data),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: queryKeys.departments.all });
    },
  });
}

export function useDeleteDepartment() {
  const queryClient = useQueryClient();
  return useMutation<void, ApiError, string>({
    mutationFn: (id) => assetApiClient.deleteDepartment(id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: queryKeys.departments.all });
    },
  });
}

export function useUpdateDepartment() {
  const queryClient = useQueryClient();
  return useMutation<
    { id: string; name: string },
    ApiError,
    { id: string; data: { name: string; description?: string } }
  >({
    mutationFn: ({ id, data }) => assetApiClient.updateDepartment(id, data),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: queryKeys.departments.all });
    },
  });
}

// ── Categories ───────────────────────────────────────────────

export function useCategories() {
  return useQuery<CategoryWithCount[], ApiError>({
    queryKey: queryKeys.categories.list(),
    queryFn: () => assetApiClient.getCategories(),
  });
}

export function useCreateCategory() {
  const queryClient = useQueryClient();
  return useMutation<
    { id: string; name: string },
    ApiError,
    { name: string; description?: string }
  >({
    mutationFn: (data) => assetApiClient.createCategory(data),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: queryKeys.categories.all });
    },
  });
}

export function useDeleteCategory() {
  const queryClient = useQueryClient();
  return useMutation<void, ApiError, string>({
    mutationFn: (id) => assetApiClient.deleteCategory(id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: queryKeys.categories.all });
    },
  });
}

export function useUpdateCategory() {
  const queryClient = useQueryClient();
  return useMutation<
    { id: string; name: string },
    ApiError,
    { id: string; data: { name: string; description?: string } }
  >({
    mutationFn: ({ id, data }) => assetApiClient.updateCategory(id, data),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: queryKeys.categories.all });
    },
  });
}

// ── Assets ───────────────────────────────────────────────────

export function useCreateAsset() {
  const queryClient = useQueryClient();
  return useMutation<Asset, ApiError, CreateAssetInput>({
    mutationFn: (data) => assetApiClient.createAsset(data),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: queryKeys.assets.all });
    },
  });
}

export function useUpdateAsset(id: string) {
  const queryClient = useQueryClient();
  return useMutation<Asset, ApiError, Partial<CreateAssetInput>>({
    mutationFn: (data) => assetApiClient.updateAsset(id, data),
    onSuccess: (updated) => {
      queryClient.setQueryData(queryKeys.assets.detail(id), updated);
      queryClient.invalidateQueries({ queryKey: queryKeys.assets.all });
    },
  });
}

export function useUpdateAssetStatus(id: string) {
  const queryClient = useQueryClient();
  return useMutation<Asset, ApiError, UpdateAssetStatusInput>({
    mutationFn: (data) => assetApiClient.updateAssetStatus(id, data),
    onSuccess: (updated) => {
      queryClient.setQueryData(queryKeys.assets.detail(id), updated);
      queryClient.invalidateQueries({ queryKey: queryKeys.assets.all });
    },
  });
}

export function useTransferAsset(id: string) {
  const queryClient = useQueryClient();
  return useMutation<Asset, ApiError, TransferAssetInput>({
    mutationFn: (data) => assetApiClient.transferAsset(id, data),
    onSuccess: (updated) => {
      queryClient.setQueryData(queryKeys.assets.detail(id), updated);
      queryClient.invalidateQueries({ queryKey: queryKeys.assets.all });
    },
  });
}

// ── Users ───────────────────────────────────────────────────

export function useUsers() {
  return useQuery<AssetUser[], ApiError>({
    queryKey: ['users'], // Wait, let's see if queryKeys has users
    queryFn: () => assetApiClient.getUsers(),
  });
}
