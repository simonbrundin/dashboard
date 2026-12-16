<script setup lang="ts">
import type { Component } from 'vue'
import {
  HomeAlerts,
  HomeBackupStatus,
  HomeCatalogHealth,
  HomeDiskStatus,
  HomeFluxStatus,
  HomeOpenPrs,
  HomePxeStatus,
  HomeSecurityAlerts,
  HomeUptimeKuma,
  TalosClusterOverview
} from '#components'
import { moveWidget, normalizeWidgetOrder, splitWidgetColumns } from '~/utils/widgetOrder'

interface HomeWidget {
  id: string
  title: string
  component: Component
  /**
   * Komponenten hämtar all data i klienten och ska inte SSR-renderas:
   * annars visar servern ett tomt tillstånd tills klienten laddat klart,
   * och hydreringen mismatchar.
   */
  clientOnly?: boolean
}

/**
 * Widgetarna på startsidan. Ordningen här är standardordningen - den som
 * användaren själv väljer sparas i en cookie och läses tillbaka vid render.
 */
const WIDGETS: HomeWidget[] = [
  {
    id: 'uptime',
    title: 'System Status',
    component: HomeUptimeKuma
  },
  {
    id: 'alerts',
    title: 'Larm',
    component: HomeAlerts
  },
  {
    id: 'security',
    title: 'Säkerhet',
    component: HomeSecurityAlerts,
    clientOnly: true
  },
  {
    id: 'prs',
    title: 'Öppna PR:er',
    component: HomeOpenPrs,
    clientOnly: true
  },
  {
    id: 'catalog',
    title: 'Kataloghälsa',
    component: HomeCatalogHealth,
    clientOnly: true
  },
  {
    id: 'flux',
    title: 'Flux',
    component: HomeFluxStatus,
    clientOnly: true
  },
  {
    id: 'backup',
    title: 'Backup',
    component: HomeBackupStatus,
    clientOnly: true
  },
  {
    id: 'disks',
    title: 'Diskar',
    component: HomeDiskStatus,
    clientOnly: true
  },
  {
    id: 'pxe',
    title: 'PXE',
    component: HomePxeStatus,
    clientOnly: true
  },
  {
    id: 'talos',
    title: 'Talos-klustret',
    component: TalosClusterOverview,
    clientOnly: true
  }
]

const WIDGET_IDS = WIDGETS.map(widget => widget.id)
const WIDGET_BY_ID = new Map(WIDGETS.map(widget => [widget.id, widget]))


/**
 * Sparad ordning. Cookien läses redan på servern, så sidan renderas i rätt
 * ordning direkt och ingen omkastning sker vid hydrering.
 */
const savedOrder = useCookie<string[]>('dashboard_home_widget_order', {
  default: () => [],
  maxAge: 60 * 60 * 24 * 365,
  sameSite: 'lax',
  path: '/'
})

const widgets = computed(() =>
  normalizeWidgetOrder(savedOrder.value, WIDGET_IDS)
    .map(id => WIDGET_BY_ID.get(id))
    .filter((widget): widget is HomeWidget => widget !== undefined)
)

/**
 * Antalet kolumner på breda skärmar. Korten delas så jämnt som möjligt och
 * varje kolumn fyller den höjd dashboardens body ger - då syns alla widgets
 * utan att sidan behöver scrolla. På smala skärmar blir kolumnerna
 * display: contents och korten staplas i ordning med naturlig höjd.
 */
const WIDGET_COLUMNS = 3
const widgetColumns = computed(() =>
  splitWidgetColumns(widgets.value, WIDGET_COLUMNS)
)

/**
 * Redigeringsläge: först när det är på går korten att dra. Som "redigera
 * hemskärm" på mobilen - ett medvetet läge, så att ett kort aldrig flyttas
 * av misstag när man klickar runt i dashboarden.
 */
const editing = ref(false)
const draggedId = ref<string | null>(null)
const dropTargetId = ref<string | null>(null)

function toggleEditing() {
  editing.value = !editing.value
  if (!editing.value) resetDrag()
}

/** Knappar och fält ska gå att klicka i utan att kortet börjar dras. */
function isInteractiveTarget(target: EventTarget | null): boolean {
  return target instanceof Element
    && Boolean(target.closest('button, a, input, select, textarea, [role="button"]'))
}

function startDrag(event: DragEvent, id: string) {
  if (!editing.value || isInteractiveTarget(event.target)) {
    event.preventDefault()
    return
  }

  draggedId.value = id
  dropTargetId.value = null
  event.dataTransfer?.setData('text/plain', id)

  if (event.dataTransfer) event.dataTransfer.effectAllowed = 'move'
}

function dragOver(id: string) {
  if (!editing.value || !draggedId.value || draggedId.value === id) return
  dropTargetId.value = id
}

function dragLeave(event: DragEvent, id: string) {
  const element = event.currentTarget as HTMLElement | null
  const next = event.relatedTarget

  if (element && next instanceof Node && element.contains(next)) return
  if (dropTargetId.value === id) dropTargetId.value = null
}

function drop(id: string) {
  if (editing.value && draggedId.value) {
    savedOrder.value = moveWidget(
      normalizeWidgetOrder(savedOrder.value, WIDGET_IDS),
      draggedId.value,
      id
    )
  }

  resetDrag()
}

function resetDrag() {
  draggedId.value = null
  dropTargetId.value = null
}

function onKeydown(event: KeyboardEvent) {
  if (event.key === 'Escape' && editing.value) toggleEditing()
}

onMounted(() => window.addEventListener('keydown', onKeydown))
onBeforeUnmount(() => window.removeEventListener('keydown', onKeydown))
</script>

<template>
  <UDashboardPanel id="home">
    <template #header>
      <UDashboardNavbar title="Start">
        <template #leading>
          <UDashboardSidebarCollapse />
        </template>
        <template #right>
          <UButton
            :icon="editing ? 'i-lucide-check' : 'i-lucide-layout-grid'"
            :label="editing ? 'Klar' : 'Anpassa'"
            :color="editing ? 'primary' : 'neutral'"
            :variant="editing ? 'solid' : 'ghost'"
            :aria-pressed="editing"
            @click="toggleEditing()"
          />
        </template>
      </UDashboardNavbar>
    </template>

    <template #body>
      <div class="flex min-h-0 flex-1 flex-col gap-4">
        <div
          v-if="editing"
          class="flex items-center gap-2 text-sm text-muted"
        >
          <UIcon name="i-lucide-move" class="size-4 shrink-0" />
          Dra och släpp korten för att ändra ordning. Klicka på Klar när du är nöjd.
        </div>
        <div class="home-content">
          <div
            v-for="(column, columnIndex) in widgetColumns"
            :key="columnIndex"
            class="home-column"
          >
            <div
              v-for="widget in column"
              :key="widget.id"
              class="widget"
              :class="{
                'widget--editing': editing,
                'widget--dragging': editing && draggedId === widget.id,
                'widget--drop-target': editing && dropTargetId === widget.id
              }"
              :draggable="editing ? 'true' : 'false'"
              @dragstart="startDrag($event, widget.id)"
              @dragend="resetDrag"
              @dragover.prevent="dragOver(widget.id)"
              @dragleave="dragLeave($event, widget.id)"
              @drop.prevent="drop(widget.id)"
            >
              <span
                class="widget-handle"
                :title="`Dra för att flytta ${widget.title}`"
              >
                <UIcon name="i-lucide-grip-horizontal" class="size-4" />
              </span>
              <div class="widget-content">
                <ClientOnly v-if="widget.clientOnly">
                  <component :is="widget.component" />
                </ClientOnly>
                <component :is="widget.component" v-else />
              </div>
            </div>
          </div>
        </div>
      </div>
    </template>
  </UDashboardPanel>
</template>

<style scoped>
.home-content {
  display: flex;
  flex: 1 1 0;
  gap: 0.75rem;
  min-height: 0;
  min-width: 0;
}

.home-column {
  display: flex;
  flex: 1 1 0;
  flex-direction: column;
  gap: 0.75rem;
  min-height: 0;
  min-width: 0;
}

.home-content .widget {
  flex: 1 1 0;
  min-height: 0;
  min-width: 0;
}

.widget-content {
  height: 100%;
  min-height: 0;
}

/*
 * Smala skärmar: kolumnerna blir display: contents så korten staplas i
 * listordning och får sin naturliga höjd (sidan får scrolla).
 */
@media (max-width: 1099px) {
  .home-content {
    flex: none;
    flex-direction: column;
  }

  .home-column {
    display: contents;
  }

  .home-content .widget {
    flex: none;
  }

  .widget-content {
    height: auto;
  }
}

.widget {
  position: relative;
  transition: opacity 0.15s ease;
}

.widget--editing {
  cursor: grab;
  user-select: none;
  border-radius: var(--ui-radius, 0.5rem);
  outline: 1px dashed var(--ui-border);
  outline-offset: 4px;
}

/* I redigeringsläget är korten inte klickbara - hela kortet går att dra. */
.widget--editing .widget-content {
  pointer-events: none;
}

.widget--editing.widget--dragging {
  cursor: grabbing;
  opacity: 0.4;
}

.widget--editing.widget--drop-target {
  outline: 2px dashed var(--ui-primary);
}

.widget-handle {
  position: absolute;
  top: -0.5rem;
  left: 50%;
  z-index: 10;
  display: flex;
  padding: 0.125rem 0.5rem;
  translate: -50% 0;
  border-radius: 9999px;
  border: 1px solid var(--ui-border);
  background: var(--ui-bg);
  color: var(--ui-text-muted);
  opacity: 0;
  pointer-events: none;
  transition: opacity 0.15s ease;
}

.widget--editing .widget-handle,
.widget--editing.widget--dragging .widget-handle {
  opacity: 1;
  pointer-events: auto;
}
</style>
