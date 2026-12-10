<script setup lang="ts">
import type { SaveRecoveryItem } from '~/main/types/ipc'
import { Button } from '@/components/ui/shadcn/button'
import * as Dialog from '@/components/ui/shadcn/dialog'
import { useCopyToClipboard, useSaveRecovery } from '@/composables'
import { useDateFormat } from '@/composables/useDateFormat'
import { i18n } from '@/electron'

const {
  busyRecoveryId,
  closeSaveRecovery,
  discardItem,
  recoverItem,
  recoveryItems,
} = useSaveRecovery()
const copy = useCopyToClipboard()
const { formatDateTime } = useDateFormat()

const isOpen = computed(() => recoveryItems.value.length > 0)

function getTitle(item: SaveRecoveryItem) {
  const { draft } = item
  if (draft.kind === 'note-content')
    return item.name || i18n.t('notes.untitled')
  const name = item.name || i18n.t('snippet.untitled')
  return draft.data.label ? `${name} · ${draft.data.label}` : name
}

function getNotice(item: SaveRecoveryItem) {
  if (item.status === 'missing')
    return i18n.t('saveRecovery.missing')
  if (item.status === 'conflict')
    return i18n.t('saveRecovery.conflict')
  return ''
}

function getText(item: SaveRecoveryItem) {
  return item.draft.kind === 'note-content'
    ? item.draft.content
    : (item.draft.data.value ?? '')
}
</script>

<template>
  <Dialog.Dialog
    :open="isOpen"
    @update:open="!$event && closeSaveRecovery()"
  >
    <Dialog.DialogContent
      class="grid max-h-[calc(100dvh-4rem)] grid-rows-[auto_minmax(0,1fr)_auto] gap-4 overflow-hidden sm:max-w-xl"
      @open-auto-focus="(e) => e.preventDefault()"
      @close-auto-focus="(e) => e.preventDefault()"
    >
      <Dialog.DialogHeader class="pr-8">
        <Dialog.DialogTitle>
          {{ i18n.t("saveRecovery.title") }}
        </Dialog.DialogTitle>
        <Dialog.DialogDescription>
          {{ i18n.t("saveRecovery.description") }}
        </Dialog.DialogDescription>
      </Dialog.DialogHeader>
      <div class="min-h-0 space-y-2 overflow-y-auto">
        <div
          v-for="item in recoveryItems"
          :key="item.id"
          class="flex items-start gap-3 rounded-md border p-3"
        >
          <div class="min-w-0 flex-1">
            <UiText
              as="div"
              variant="sm"
              weight="medium"
              class="truncate"
            >
              {{ getTitle(item) }}
            </UiText>
            <UiText
              as="div"
              variant="xs"
              muted
            >
              {{ formatDateTime(item.updatedAt) }}
            </UiText>
            <UiText
              v-if="getNotice(item)"
              as="p"
              variant="xs"
              class="text-destructive mt-1"
            >
              {{ getNotice(item) }}
            </UiText>
          </div>
          <div class="flex shrink-0 gap-2">
            <Button
              variant="outline"
              size="sm"
              @click="copy(getText(item))"
            >
              {{ i18n.t("button.copy") }}
            </Button>
            <Button
              variant="outline"
              size="sm"
              :disabled="busyRecoveryId === item.id"
              @click="discardItem(item)"
            >
              {{ i18n.t("saveRecovery.discard") }}
            </Button>
            <Button
              v-if="item.status !== 'missing'"
              :variant="item.status === 'conflict' ? 'destructive' : 'default'"
              size="sm"
              :disabled="!!busyRecoveryId"
              @click="recoverItem(item)"
            >
              {{
                item.status === "conflict"
                  ? i18n.t("saveRecovery.overwrite")
                  : i18n.t("saveRecovery.recover")
              }}
            </Button>
          </div>
        </div>
      </div>
      <Dialog.DialogFooter>
        <Button
          variant="outline"
          @click="closeSaveRecovery"
        >
          {{ i18n.t("saveRecovery.later") }}
        </Button>
      </Dialog.DialogFooter>
    </Dialog.DialogContent>
  </Dialog.Dialog>
</template>
