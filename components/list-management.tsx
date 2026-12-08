"use client"

import { useEffect, useState } from "react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { Checkbox } from "@/components/ui/checkbox"
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group"
import { Switch } from "@/components/ui/switch"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog"
import { Plus, Edit, Trash2, Loader2 } from 'lucide-react'
import type { ListPermissionInput, Member, UserList } from "@/lib/neon"
import { useTranslation } from "./i18n-provider"

export type { ListPermissionInput }

type VisibilityMode = "all" | "hidden_from" | "visible_to"
/** Editable list fields (PUT /api/lists/[id]). */
export type ListFields = { name: string; description: string | null; is_public: boolean }
/** A new list with its visibility rules (POST /api/lists). */
export type NewListData = ListFields & { permissions: ListPermissionInput[] }

type ListForm = { name: string; description: string; isPublic: boolean; visibilityMode: VisibilityMode; selectedUsers: string[] }
const emptyForm: ListForm = { name: "", description: "", isPublic: false, visibilityMode: "all", selectedUsers: [] }

/**
 * "Visible only to" with nobody ticked would store no rules, and a list with no rules is visible to everyone
 * (the mode is read back from the rows). So that choice can't be saved until someone is ticked.
 */
const needsViewer = (form: ListForm) => form.visibilityMode === "visible_to" && form.selectedUsers.length === 0

/** Only the exceptions are stored: can_view=false for "hidden from", can_view=true for "visible only to". */
const toPermissions = (form: ListForm): ListPermissionInput[] =>
  form.visibilityMode === "all" ? [] : form.selectedUsers.map(user_id => ({ user_id, can_view: form.visibilityMode === "visible_to" }))

/** The form's mode from stored rules, read the way canView (lib/gift-privacy.ts) applies them: any grant wins. */
function fromPermissions(rows: ListPermissionInput[]): Pick<ListForm, 'visibilityMode' | 'selectedUsers'> {
  const grants = rows.filter(p => p.can_view)
  if (grants.length) return { visibilityMode: "visible_to", selectedUsers: grants.map(p => p.user_id) }
  if (rows.length) return { visibilityMode: "hidden_from", selectedUsers: rows.map(p => p.user_id) }
  return { visibilityMode: "all", selectedUsers: [] }
}

const toFields = (form: ListForm): ListFields =>
  ({ name: form.name.trim(), description: form.description.trim() || null, is_public: form.isPublic })

interface ListManagementProps {
  userLists: UserList[]
  otherMembers: Member[]
  /** Resolves true only when the list saved; the dialog stays open otherwise */
  onCreateList: (listData: NewListData) => Promise<boolean>
  onUpdateList: (listId: string, listData: ListFields, permissions: ListPermissionInput[]) => Promise<boolean>
  onDeleteList: (listId: string) => Promise<void>
  fetchListPermissions: (listId: string) => Promise<{ permissions?: ListPermissionInput[] }>
  /** The list whose edit dialog is open (opened from the list's own edit button) */
  editingListId: string | null
  onEditingListIdChange: (listId: string | null) => void
  isSubmitting: boolean
}

export default function ListManagement({
  userLists,
  otherMembers,
  onCreateList,
  onUpdateList,
  onDeleteList,
  fetchListPermissions,
  isSubmitting,
  editingListId,
  onEditingListIdChange,
}: ListManagementProps) {
  const { t } = useTranslation('lists')
  const { t: tCommon } = useTranslation('common')

  const [isCreateListDialogOpen, setIsCreateListDialogOpen] = useState(false)
  const [newListForm, setNewListForm] = useState(emptyForm)

  const handleCreateList = async () => {
    if (!newListForm.name.trim() || isSubmitting) return
    if (!(await onCreateList({ ...toFields(newListForm), permissions: toPermissions(newListForm) }))) return
    setNewListForm(emptyForm)
    setIsCreateListDialogOpen(false)
  }

  const editingList = userLists.find(l => l.id === editingListId)

  return (
    <>
    {/* Create New List Dialog */}
    <Dialog open={isCreateListDialogOpen} onOpenChange={setIsCreateListDialogOpen}>
      <DialogTrigger asChild>
        <Button variant="outline" size="sm">
          <Plus className="size-4" aria-hidden="true" />
          {t.newList || 'New list'}
        </Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-[425px] max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{t.createDialog?.title}</DialogTitle>
          <DialogDescription>
            {t.createDialog?.description}
          </DialogDescription>
        </DialogHeader>
        <ListFormFields form={newListForm} setForm={setNewListForm} idPrefix="" otherMembers={otherMembers} disabled={isSubmitting} />
        <div className="flex justify-end gap-3">
          <Button
            variant="outline"
            onClick={() => setIsCreateListDialogOpen(false)}
            disabled={isSubmitting}
          >
            {t.createDialog?.cancelButton || tCommon.cancel}
          </Button>
          <Button
            onClick={handleCreateList}
            disabled={!newListForm.name.trim() || isSubmitting || needsViewer(newListForm)}
          >
            {isSubmitting ? (
              <>
                <Loader2 className="w-4 h-4 mr-2 animate-spin" />
                {t.createDialog?.submittingButton || "Creating..."}
              </>
            ) : (
              <>
                <Plus className="w-4 h-4 mr-2" />
                {t.createDialog?.submitButton || "Create List"}
              </>
            )}
          </Button>
        </div>
      </DialogContent>
    </Dialog>

      {/* Keyed by list: the form starts from the list being edited */}
      {editingList && (
        <EditListDialog
          key={editingList.id}
          list={editingList}
          canDelete={userLists.length > 1}
          otherMembers={otherMembers}
          onUpdateList={onUpdateList}
          onDeleteList={onDeleteList}
          fetchListPermissions={fetchListPermissions}
          isSubmitting={isSubmitting}
          onClose={() => onEditingListIdChange(null)}
        />
      )}
    </>
  )
}

/** Name, description, purchase visibility and who can see the list: the same in both dialogs. */
function ListFormFields({ form, setForm, idPrefix, otherMembers, disabled }: {
  form: ListForm
  setForm: React.Dispatch<React.SetStateAction<ListForm>>
  /** Keeps element ids unique per dialog ("" or "edit-") */
  idPrefix: string
  otherMembers: Member[]
  disabled: boolean
}) {
  const { t } = useTranslation('lists')
  const id = (name: string) => `${idPrefix}${name}`
  const visibilityOptions: [VisibilityMode, string, string][] = [
    ["all", "visibility-all", t.visibility?.visibleToAll],
    ["hidden_from", "visibility-hidden", t.visibility?.hiddenFromSpecific],
    ["visible_to", "visibility-visible", t.visibility?.visibleOnlyToSpecific],
  ]

  return (
    <div className="grid gap-4 py-4">
      <div className="grid gap-2">
        <Label htmlFor={id("list-name")}>{t.form?.listName}</Label>
        <Input
          id={id("list-name")}
          value={form.name}
          onChange={(e) => setForm(prev => ({ ...prev, name: e.target.value }))}
          placeholder={t.form?.listNamePlaceholder || ""}
          disabled={disabled}
        />
      </div>
      <div className="grid gap-2">
        <Label htmlFor={id("list-description")}>{t.form?.description}</Label>
        <Textarea
          id={id("list-description")}
          value={form.description}
          onChange={(e) => setForm(prev => ({ ...prev, description: e.target.value }))}
          placeholder={t.form?.descriptionPlaceholder || ""}
          disabled={disabled}
        />
      </div>
      <div className="flex items-center justify-between p-4 border rounded-lg">
        <div className="space-y-0.5">
          <Label htmlFor={id("list-privacy")}>{t.form?.purchaseVisibility}</Label>
          <p className="text-sm text-muted-foreground">
            {form.isPublic
              ? (t.form?.trackPurchasesHelp || "You'll see which gifts have been bought.")
              : (t.form?.keepSurpriseHelp || "Kept a surprise: you won't see what's been bought.")}
          </p>
        </div>
        <Switch
          id={id("list-privacy")}
          checked={form.isPublic}
          onCheckedChange={(checked) => setForm(prev => ({ ...prev, isPublic: checked }))}
          disabled={disabled}
        />
      </div>
      <div className="p-4 border rounded-lg space-y-4">
        <div>
          <Label>{t.form?.listVisibility}</Label>
          <p className="text-sm text-muted-foreground mb-3">
            {t.form?.listVisibilityDescription}
          </p>
        </div>

        <RadioGroup
          value={form.visibilityMode}
          onValueChange={(value: VisibilityMode) => setForm(prev => ({ ...prev, visibilityMode: value, selectedUsers: [] }))}
          disabled={disabled}
          className="space-y-2"
        >
          {visibilityOptions.map(([value, optionId, label]) => (
            <div key={value} className="flex items-center space-x-2">
              <RadioGroupItem value={value} id={id(optionId)} />
              <Label htmlFor={id(optionId)} className="text-sm font-normal cursor-pointer">
                {label}
              </Label>
            </div>
          ))}
        </RadioGroup>

        {form.visibilityMode !== "all" && (
          <div className="mt-4 p-3 bg-muted rounded-lg space-y-2">
            <Label className="text-sm font-medium">
              {form.visibilityMode === "hidden_from"
                ? (t.visibility?.selectToHide || "Select members to hide from")
                : (t.visibility?.selectToShow || "Select members who can view")}
            </Label>
            <div className="space-y-2 mt-2">
              {otherMembers.map((member) => (
                <div key={member.id} className="flex items-center space-x-2">
                  <Checkbox
                    id={id(`member-${member.id}`)}
                    checked={form.selectedUsers.includes(member.id)}
                    onCheckedChange={(checked) => setForm(prev => ({
                      ...prev,
                      selectedUsers: checked
                        ? [...prev.selectedUsers, member.id]
                        : prev.selectedUsers.filter(userId => userId !== member.id),
                    }))}
                    disabled={disabled}
                  />
                  <Label htmlFor={id(`member-${member.id}`)} className="text-sm font-normal cursor-pointer">
                    {member.name}
                  </Label>
                </div>
              ))}
            </div>
            {needsViewer(form) && (
              <p className="text-sm text-muted-foreground">
                {t.visibility?.pickAtLeastOne || "Pick at least one person who can see this list."}
              </p>
            )}
          </div>
        )}
      </div>
    </div>
  )
}

type EditListDialogProps = Pick<ListManagementProps, 'otherMembers' | 'onUpdateList' | 'onDeleteList' | 'fetchListPermissions' | 'isSubmitting'> & {
  list: UserList
  /** The last list can't be deleted */
  canDelete: boolean
  onClose: () => void
}

function EditListDialog({ list, canDelete, otherMembers, onUpdateList, onDeleteList, fetchListPermissions, isSubmitting, onClose }: EditListDialogProps) {
  const { t } = useTranslation('lists')
  const { t: tCommon } = useTranslation('common')
  const [editListForm, setEditListForm] = useState<ListForm>({
    ...emptyForm,
    name: list.name,
    description: list.description || "",
    isPublic: list.is_public,
  })
  // Saving before the rules load would overwrite them with "visible to all", so wait for them
  const [permissionsLoaded, setPermissionsLoaded] = useState(false)
  const [permissionsFailed, setPermissionsFailed] = useState(false)

  useEffect(() => {
    let ignore = false
    fetchListPermissions(list.id)
      .then(response => {
        if (ignore) return
        setEditListForm(prev => ({ ...prev, ...fromPermissions(response?.permissions || []) }))
        setPermissionsLoaded(true)
      })
      .catch(err => {
        console.error("Failed to fetch list permissions", err)
        if (!ignore) setPermissionsFailed(true)
      })
    return () => { ignore = true }
  }, [list.id, fetchListPermissions])

  const handleUpdateList = async () => {
    if (!editListForm.name.trim() || isSubmitting || !permissionsLoaded) return
    if (await onUpdateList(list.id, toFields(editListForm), toPermissions(editListForm))) onClose()
  }

  return (
      <Dialog open onOpenChange={(open) => { if (!open) onClose() }}>
        <DialogContent className="sm:max-w-[425px] overflow-y-scroll max-h-[90vh]">
          <DialogHeader>
            <DialogTitle>{t.editDialog?.title}</DialogTitle>
            <DialogDescription>
              {t.editDialog?.description}
            </DialogDescription>
          </DialogHeader>
          <ListFormFields form={editListForm} setForm={setEditListForm} idPrefix="edit-" otherMembers={otherMembers} disabled={isSubmitting} />
          {permissionsFailed && (
            <p className="text-sm text-destructive">
              {t.editDialog?.loadFailed || "Couldn’t load who can see this list. Close this and try again."}
            </p>
          )}
          <div className="flex flex-wrap justify-end gap-3">
            {canDelete && (
              <Button
                variant="outline"
                onClick={() => onDeleteList(list.id)}
                disabled={isSubmitting}
                className="mr-auto text-destructive hover:text-destructive hover:bg-destructive/10"
              >
                <Trash2 className="size-4" aria-hidden="true" />
                {t.deleteList || 'Delete list'}
              </Button>
            )}
            <Button
              variant="outline"
              onClick={onClose}
              disabled={isSubmitting}
            >
              {t.editDialog?.cancelButton || tCommon.cancel}
            </Button>
            <Button
              onClick={handleUpdateList}
              disabled={!editListForm.name.trim() || isSubmitting || !permissionsLoaded || needsViewer(editListForm)}
            >
              {isSubmitting ? (
                <>
                  <Loader2 className="w-4 h-4 mr-2 animate-spin" />
                  {t.editDialog?.submittingButton || "Updating..."}
                </>
              ) : (
                <>
                  <Edit className="w-4 h-4 mr-2" />
                  {t.editDialog?.submitButton || "Update List"}
                </>
              )}
            </Button>
          </div>
        </DialogContent>
      </Dialog>
  )
}
