'use client';

import { useState } from 'react';
import { Plus, Trash2, Building2, Tag, Package } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { Pagination } from '@/components/ui/pagination';
import {
  useDepartmentsPage,
  useCreateDepartment,
  useDeleteDepartment,
  useCategories,
  useCreateCategory,
  useDeleteCategory,
} from '@/lib/query/hooks/useAssets';
import type { DepartmentWithCount, CategoryWithCount } from '@/lib/api/assets';

type Tab = 'departments' | 'categories';

interface EntityItem {
  id: string;
  name: string;
  description?: string | null;
  assetCount: number;
}

interface CreateEntityPayload {
  name: string;
  description?: string;
}

function extractErrorMessage(err: unknown, fallback: string): string {
  const responseMsg = (
    err as { response?: { data?: { message?: string; error?: { message?: string } } } }
  )?.response?.data;
  return responseMsg?.error?.message || responseMsg?.message || fallback;
}

export default function DepartmentsPage() {
  const [tab, setTab] = useState<Tab>('departments');

  return (
    <div>
      {/* Header */}
      <div className="mb-6">
        <h1 className="text-2xl font-bold text-gray-900">Organisation</h1>
        <p className="text-sm text-gray-500 mt-1">
          Manage departments and asset categories
        </p>
      </div>

      {/* Tabs */}
      <div
        role="tablist"
        aria-label="Organisation sections"
        className="flex gap-1 mb-6 border-b border-gray-200"
      >
        {(
          [
            { key: 'departments' as Tab, label: 'Departments', icon: <Building2 size={15} /> },
            { key: 'categories' as Tab, label: 'Categories', icon: <Tag size={15} /> },
          ] as const
        ).map(({ key, label, icon }) => {
          const active = tab === key;
          return (
            <button
              key={key}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => setTab(key)}
              className={`flex items-center gap-1.5 px-4 py-2.5 text-sm font-medium border-b-2 transition-colors -mb-px ${
                active
                  ? 'border-gray-900 text-gray-900'
                  : 'border-transparent text-gray-500 hover:text-gray-700'
              }`}
            >
              {icon}
              {label}
            </button>
          );
        })}
      </div>

      {tab === 'departments' && <DepartmentsTab />}
      {tab === 'categories' && <CategoriesTab />}
    </div>
  );
}

// ── Tab Wrappers ─────────────────────────────────────────────

function DepartmentsTab() {
  const [page, setPage] = useState(1);
  const { data, isLoading } = useDepartmentsPage({ page, limit: 20 });
  const createDept = useCreateDepartment();
  const deleteDept = useDeleteDepartment();

  return (
    <EntityTab<DepartmentWithCount>
      nounSingular="department"
      nounPlural="departments"
      addLabel="Add Department"
      createTitle="New Department"
      createSubmitLabel="Create Department"
      nameInputId="dept-name"
      namePlaceholder="e.g. Engineering"
      descInputId="dept-desc"
      emptyIcon={<Building2 size={32} className="text-gray-300" />}
      emptyTitle="No departments yet"
      emptyMessage='Click "Add Department" to create your first one.'
      deleteTitle="Delete department?"
      deleteMessage={(item) =>
        `"${item.name}" will be permanently deleted. Assets in this department will need to be reassigned.`
      }
      items={data?.items ?? []}
      totalCount={data?.total ?? 0}
      isLoading={isLoading}
      createMutation={{
        isPending: createDept.isPending,
        mutateAsync: (payload) => createDept.mutateAsync(payload),
      }}
      deleteMutation={{
        isPending: deleteDept.isPending,
        mutateAsync: (id) => deleteDept.mutateAsync(id),
      }}
      pagination={
        <Pagination
          page={data?.page ?? page}
          totalPages={data?.totalPages ?? 1}
          total={data?.total ?? 0}
          onPageChange={setPage}
        />
      }
    />
  );
}

function CategoriesTab() {
  const { data: categories = [], isLoading } = useCategories();
  const createCat = useCreateCategory();
  const deleteCat = useDeleteCategory();

  return (
    <EntityTab<CategoryWithCount>
      nounSingular="category"
      nounPlural="categories"
      addLabel="Add Category"
      createTitle="New Category"
      createSubmitLabel="Create Category"
      nameInputId="cat-name"
      namePlaceholder="e.g. Laptops"
      descInputId="cat-desc"
      emptyIcon={<Tag size={32} className="text-gray-300" />}
      emptyTitle="No categories yet"
      emptyMessage='Click "Add Category" to create your first one.'
      deleteTitle="Delete category?"
      deleteMessage={(item) =>
        `"${item.name}" will be permanently deleted. Assets in this category will need to be recategorised.`
      }
      items={categories}
      totalCount={categories.length}
      isLoading={isLoading}
      createMutation={{
        isPending: createCat.isPending,
        mutateAsync: (payload) => createCat.mutateAsync(payload),
      }}
      deleteMutation={{
        isPending: deleteCat.isPending,
        mutateAsync: (id) => deleteCat.mutateAsync(id),
      }}
    />
  );
}

// ── Shared Tab Logic ─────────────────────────────────────────

interface EntityTabProps<T extends EntityItem> {
  nounSingular: string;
  nounPlural: string;
  addLabel: string;
  createTitle: string;
  createSubmitLabel: string;
  nameInputId: string;
  namePlaceholder: string;
  descInputId: string;
  emptyIcon: React.ReactNode;
  emptyTitle: string;
  emptyMessage: string;
  deleteTitle: string;
  deleteMessage: (item: T) => string;
  items: T[];
  totalCount: number;
  isLoading: boolean;
  createMutation: {
    isPending: boolean;
    mutateAsync: (payload: CreateEntityPayload) => Promise<unknown>;
  };
  deleteMutation: {
    isPending: boolean;
    mutateAsync: (id: string) => Promise<unknown>;
  };
  pagination?: React.ReactNode;
}

function EntityTab<T extends EntityItem>({
  nounSingular,
  nounPlural,
  addLabel,
  createTitle,
  createSubmitLabel,
  nameInputId,
  namePlaceholder,
  descInputId,
  emptyIcon,
  emptyTitle,
  emptyMessage,
  deleteTitle,
  deleteMessage,
  items,
  totalCount,
  isLoading,
  createMutation,
  deleteMutation,
  pagination,
}: EntityTabProps<T>) {
  const [showForm, setShowForm] = useState(false);
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [formError, setFormError] = useState('');
  const [deleteError, setDeleteError] = useState('');
  const [deleteTarget, setDeleteTarget] = useState<T | null>(null);

  const resetForm = () => {
    setShowForm(false);
    setName('');
    setDescription('');
    setFormError('');
  };

  const handleCreate = async () => {
    const trimmedName = name.trim();
    if (!trimmedName) {
      setFormError('Name is required');
      return;
    }
    setFormError('');
    try {
      await createMutation.mutateAsync({
        name: trimmedName,
        description: description.trim() || undefined,
      });
      resetForm();
    } catch (err: unknown) {
      setFormError(extractErrorMessage(err, `Failed to create ${nounSingular}.`));
    }
  };

  const handleDelete = async () => {
    if (!deleteTarget) return;
    setDeleteError('');
    try {
      await deleteMutation.mutateAsync(deleteTarget.id);
      setDeleteTarget(null);
    } catch (err: unknown) {
      setDeleteError(extractErrorMessage(err, `Failed to delete ${nounSingular}.`));
    }
  };

  return (
    <div>
      <div className="flex items-center justify-between mb-4">
        <p className="text-sm text-gray-500">
          {totalCount} {totalCount === 1 ? nounSingular : nounPlural}
        </p>
        <Button
          size="sm"
          onClick={() => {
            setShowForm(true);
            setFormError('');
          }}
        >
          <Plus size={15} className="mr-1" />
          {addLabel}
        </Button>
      </div>

      {deleteError && (
        <div
          role="alert"
          className="mb-4 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-700"
        >
          {deleteError}
        </div>
      )}

      {showForm && (
        <div className="bg-white border border-gray-200 rounded-xl p-4 mb-4">
          <h3 className="text-sm font-semibold text-gray-900 mb-3">{createTitle}</h3>
          <div className="space-y-3">
            <Input
              id={nameInputId}
              label="Name *"
              placeholder={namePlaceholder}
              value={name}
              onChange={(e) => setName(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  void handleCreate();
                }
              }}
            />
            <Input
              id={descInputId}
              label="Description"
              placeholder="Optional description"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
            />
            {formError && (
              <p role="alert" className="text-xs text-red-500">
                {formError}
              </p>
            )}
            <div className="flex gap-2 pt-1">
              <Button variant="outline" size="sm" onClick={resetForm}>
                Cancel
              </Button>
              <Button
                size="sm"
                loading={createMutation.isPending}
                onClick={handleCreate}
              >
                {createSubmitLabel}
              </Button>
            </div>
          </div>
        </div>
      )}

      {isLoading ? (
        <div className="text-sm text-gray-400 text-center py-12">
          Loading {nounPlural}...
        </div>
      ) : items.length === 0 ? (
        <EmptyState
          icon={emptyIcon}
          title={emptyTitle}
          message={emptyMessage}
        />
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
          {items.map((item) => (
            <EntityCard
              key={item.id}
              name={item.name}
              description={item.description}
              count={item.assetCount}
              countLabel="asset"
              onDelete={() => {
                setDeleteError('');
                setDeleteTarget(item);
              }}
            />
          ))}
        </div>
      )}

      {pagination}

      {deleteTarget && (
        <ConfirmDialog
          title={deleteTitle}
          message={deleteMessage(deleteTarget)}
          onConfirm={handleDelete}
          onCancel={() => {
            setDeleteError('');
            setDeleteTarget(null);
          }}
          loading={deleteMutation.isPending}
        />
      )}
    </div>
  );
}

// ── Shared components ────────────────────────────────────────

function EntityCard({
  name,
  description,
  count,
  countLabel,
  onDelete,
}: {
  name: string;
  description?: string | null;
  count: number;
  countLabel: string;
  onDelete: () => void;
}) {
  return (
    <div className="bg-white rounded-xl border border-gray-200 p-4 flex items-start justify-between group">
      <div className="min-w-0">
        <p className="font-medium text-gray-900 truncate">{name}</p>
        {description && (
          <p className="text-xs text-gray-400 mt-0.5 truncate">{description}</p>
        )}
        <div className="flex items-center gap-1 mt-2 text-xs text-gray-400">
          <Package size={12} />
          {count} {countLabel}
          {count !== 1 ? 's' : ''}
        </div>
      </div>
      <button
        type="button"
        onClick={onDelete}
        aria-label={`Delete ${name}`}
        className="opacity-70 group-hover:opacity-100 focus-visible:opacity-100 transition-opacity ml-3 p-1.5 text-gray-400 hover:text-red-500 hover:bg-red-50 rounded-lg flex-shrink-0"
        title={`Delete ${name}`}
      >
        <Trash2 size={15} />
      </button>
    </div>
  );
}

function EmptyState({
  icon,
  title,
  message,
}: {
  icon: React.ReactNode;
  title: string;
  message: string;
}) {
  return (
    <div className="text-center py-16 bg-white rounded-xl border border-gray-200">
      <div className="flex justify-center mb-3">{icon}</div>
      <p className="text-sm font-medium text-gray-700">{title}</p>
      <p className="text-xs text-gray-400 mt-1">{message}</p>
    </div>
  );
}
